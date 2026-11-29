// Sync engine for KB connector sources (Drive / Notion / SharePoint / Dropbox).
//
// The dedup contract has two levels, and both exist to make scheduled
// ingestion safe to run forever:
//
//   1. `version` — the provider's cheap change marker (mtime, revision,
//      native hash), stamped on the document at ingest. If it matches, the
//      item is skipped WITHOUT downloading. This is what makes an hourly sync
//      over a 400-file folder cost a listing, not 400 downloads.
//   2. `content_hash` — sha256 of the ingested text. Providers bump mtimes
//      without content changes (moves, permission edits, comment activity);
//      when the downloaded text hashes to what is already stored, the version
//      stamp is refreshed and the document is NOT re-embedded. Embedding spend
//      follows actual content change, nothing else.
//
// Documents are updated IN PLACE (stable document id) so kb_chunks replacement
// stays keyed by document_id, exactly as embedAndStoreDocuments expects.
// Remotely-deleted items delete their documents; kb_chunks cascade.
//
// Mirrors saas/sync.server.ts's shape on purpose — same schedule vocabulary,
// same "record the outcome on the row" contract, same notification policy.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import { openEnvelope, SealedForAnotherAccount } from "@/utils/providers/crypto.server";
import { containsSecretRef, resolveSecretRefsInObject } from "@/utils/secrets.server";
import { kbCredentialHosts } from "@/lib/kbCredentialHosts";
import { nextSyncAt } from "@/utils/saas/sync.server";
import { embedAndStoreDocuments } from "@/utils/tools/embedding.server";
import { resolveEmbedArgs } from "@/utils/tools/embedTarget.server";
import { KB_CONNECTORS, isConnectorKind } from "./connectors.server";
import { diffRemoteItems, sha256Hex } from "./dedup";
import { KB_SYNC_RUNNING, claimKbSync } from "./syncClaim.server";

export { nextSyncAt, diffRemoteItems, sha256Hex };

export type KbSyncStats = {
  listed: number;
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
  /** Items the connector saw but did not ingest, with reasons — never silent. */
  skipped: Array<{ name: string; reason: string }>;
  /** Items whose provider exposes no ACL while the source wants source_acl. */
  acl_unavailable: number;
  /**
   * Documents not seen this sync but kept, because the listing could not read
   * everything (R371), and why. Removed only by a sync that read it all.
   */
  kept?: number;
  incomplete?: string;
};

export type KbSyncOutcome = {
  ok: boolean;
  /** "running": another sync holds the source, so this one did not start (R313). */
  status: "ok" | "error" | "embedding_failed" | "running";
  error: string | null;
  stats: KbSyncStats;
};

type SourceRow = {
  id: string;
  user_id: string | null;
  knowledge_base_id: string;
  kind: string;
  label: string | null;
  config: unknown;
  credentials: unknown;
  access_scope: string;
};

/**
 * The credentials with every `{{secret:NAME}}` resolved for the source's
 * owner. A secret shared with the owner resolves where its owner allowed every
 * host the connector sends credentials to (src/lib/kbCredentialHosts.ts).
 */
async function resolveKbCredentials(
  source: Pick<SourceRow, "user_id" | "kind">,
  config: Record<string, unknown>,
  creds: Record<string, string>,
): Promise<{ creds: Record<string, string> } | { error: string }> {
  if (!Object.values(creds).some((v) => typeof v === "string" && containsSecretRef(v))) {
    return { creds };
  }
  if (!source.user_id)
    return { error: "This source's credentials name a secret, but it has no owner." };
  const hosts = kbCredentialHosts(source.kind, config);
  try {
    return {
      creds: await resolveSecretRefsInObject(
        source.user_id,
        creds,
        hosts.length > 0 ? { sendTo: hosts } : undefined,
      ),
    };
  } catch (e) {
    return { error: `A credential could not be read: ${(e as Error).message}` };
  }
}

/** Sync one connector source and record the outcome on its row. */
export async function syncKbSource(
  sb: SupabaseClient<Database>,
  source: SourceRow,
): Promise<KbSyncOutcome> {
  const stats: KbSyncStats = {
    listed: 0,
    added: 0,
    updated: 0,
    unchanged: 0,
    removed: 0,
    skipped: [],
    acl_unavailable: 0,
  };

  const fail = async (message: string): Promise<KbSyncOutcome> => {
    await sb
      .from("kb_sources")
      .update({
        status: "error",
        error: message.slice(0, 2000),
        last_synced_at: new Date().toISOString(),
        last_sync_stats: stats as unknown as Json,
      })
      .eq("id", source.id);
    return { ok: false, status: "error", error: message, stats };
  };

  if (!isConnectorKind(source.kind)) {
    return fail(`"${source.kind}" is not a connector source`);
  }
  const connector = KB_CONNECTORS[source.kind];

  const enc = source.credentials as { ciphertext?: string; iv?: string; kid?: string } | null;
  let creds: Record<string, string> = {};
  if (!enc?.ciphertext || !enc?.iv) {
    // A website needs nothing pasted. For every other connector an absent
    // credential must stay a loud failure: treating it as {} would turn
    // "credentials revoked" into "zero documents" and delete the lot.
    if (!connector.credentialless) {
      return fail("No stored credentials — edit this source and save them again.");
    }
  } else {
    try {
      // As the source's owner's (R560): a connector's credentials copied from a
      // source of a knowledge base shared with someone do not open in theirs.
      creds = await openEnvelope<Record<string, string>>(
        { ciphertext: enc.ciphertext, iv: enc.iv, kid: enc.kid },
        { owner: source.user_id },
      );
    } catch (e) {
      if (e instanceof SealedForAnotherAccount) return fail(e.message);
      return fail("Stored credentials no longer decrypt — re-save this source.");
    }
  }
  const config = (source.config ?? {}) as Record<string, unknown>;
  const invalid = connector.validate(config, creds);
  if (invalid) return fail(invalid);

  // R494: a credential picked from the owner's secrets is a reference until
  // here, resolved for the owner toward the hosts this connector calls.
  const credsWithSecrets = await resolveKbCredentials(source, config, creds);
  if ("error" in credsWithSecrets) return fail(credsWithSecrets.error);
  creds = credsWithSecrets.creds;

  const claim = await claimKbSync(sb, source.id);
  if (claim.error) return fail(`The sync could not start: ${claim.error}`);
  if (claim.outcome === "running") {
    return { ok: false, status: "running", error: KB_SYNC_RUNNING, stats };
  }
  if (claim.outcome === "missing") {
    return { ok: false, status: "error", error: "This source no longer exists.", stats };
  }

  try {
    const { items, skipped, incomplete } = await connector.listItems(config, creds);
    stats.listed = items.length;
    stats.skipped = skipped;

    const { data: existingDocs } = await sb
      .from("knowledge_documents")
      .select("id, external_id, content_hash, metadata")
      .eq("source_id", source.id);
    const existing = (existingDocs ?? []).map((d) => ({
      id: d.id,
      external_id: d.external_id,
      content_hash: d.content_hash,
      version:
        ((d.metadata as { connector_version?: string } | null)?.connector_version as string) ??
        null,
    }));

    const { toFetch, unchanged, toRemoveExternalIds } = diffRemoteItems(items, existing);
    stats.unchanged = unchanged.length;

    // Remote deletions → document deletions (kb_chunks cascade on the FK).
    // A listing that could not read everything cannot say what was removed
    // (R371): a page that answered 503 deleted its document, its chunks and
    // its access list as "removed from the site". Nothing is removed then.
    const toRemove = incomplete ? [] : toRemoveExternalIds;
    if (incomplete) {
      stats.incomplete = incomplete;
      if (toRemoveExternalIds.length > 0) stats.kept = toRemoveExternalIds.length;
    }
    if (toRemove.length > 0) {
      const { error: delErr } = await sb
        .from("knowledge_documents")
        .delete()
        .eq("source_id", source.id)
        .in("external_id", toRemove);
      if (delErr) throw new Error(`removing deleted items: ${delErr.message}`);
      stats.removed = toRemove.length;
    }

    const wantAcl = source.access_scope === "source_acl" && connector.supportsAcl;
    if (source.access_scope === "source_acl" && !connector.supportsAcl) {
      // The provider cannot answer "who may see this". Documents keep
      // acl_principals = null and retrieval falls back to owner-only — the
      // stats surface it so the choice of scope is an informed one.
      stats.acl_unavailable = toFetch.length;
    }

    const byExternalId = new Map(existing.map((e) => [e.external_id, e]));
    const docsToEmbed: Array<{
      id: string;
      knowledge_base_id: string;
      user_id: string | null;
      is_sample: boolean;
      content: string;
    }> = [];

    for (const item of toFetch) {
      const fetched = await connector.fetchItem(config, creds, item, wantAcl);
      if (wantAcl && fetched.aclPrincipals === null) stats.acl_unavailable += 1;
      const hash = sha256Hex(fetched.text);
      const prior = byExternalId.get(item.externalId);

      if (prior && prior.content_hash === hash) {
        // Content identical — refresh the change marker (and ACL, which can
        // change without content changing) but do not touch chunks.
        const { error: upErr } = await sb
          .from("knowledge_documents")
          .update({
            name: item.name,
            metadata: {
              source: source.kind,
              connector_version: item.version,
              ingested_at: new Date().toISOString(),
            },
            ...(wantAcl ? { acl_principals: fetched.aclPrincipals } : {}),
          })
          .eq("id", prior.id);
        if (upErr) throw new Error(`updating ${item.name}: ${upErr.message}`);
        stats.unchanged += 1;
        continue;
      }

      if (prior) {
        const { error: upErr } = await sb
          .from("knowledge_documents")
          .update({
            name: item.name,
            content: fetched.text,
            content_hash: hash,
            acl_principals: wantAcl ? fetched.aclPrincipals : null,
            metadata: {
              source: source.kind,
              connector_version: item.version,
              ingested_at: new Date().toISOString(),
            },
          })
          .eq("id", prior.id);
        if (upErr) throw new Error(`updating ${item.name}: ${upErr.message}`);
        docsToEmbed.push({
          id: prior.id,
          knowledge_base_id: source.knowledge_base_id,
          user_id: source.user_id,
          is_sample: false,
          content: fetched.text,
        });
        stats.updated += 1;
      } else {
        const { data: inserted, error: insErr } = await sb
          .from("knowledge_documents")
          .insert({
            knowledge_base_id: source.knowledge_base_id,
            user_id: source.user_id,
            source_id: source.id,
            external_id: item.externalId,
            name: item.name,
            content: fetched.text,
            content_hash: hash,
            acl_principals: wantAcl ? fetched.aclPrincipals : null,
            metadata: {
              source: source.kind,
              connector_version: item.version,
              ingested_at: new Date().toISOString(),
            },
          })
          .select("id")
          .single();
        if (insErr || !inserted) {
          throw new Error(`inserting ${item.name}: ${insErr?.message ?? "no row returned"}`);
        }
        docsToEmbed.push({
          id: inserted.id,
          knowledge_base_id: source.knowledge_base_id,
          user_id: source.user_id,
          is_sample: false,
          content: fetched.text,
        });
        stats.added += 1;
      }
    }

    // Embed only what changed — the whole point of the content hash.
    let embedError: string | null = null;
    if (docsToEmbed.length > 0) {
      // Resolve the provider rather than reaching for OPENAI_API_KEY. A
      // scheduled sync is the path most likely to run into an exhausted quota,
      // because it runs unattended and repeatedly.
      const embed = await resolveEmbedArgs(source.user_id ?? undefined);
      if (!embed) {
        embedError =
          "No embedding provider is connected — documents saved, semantic search not updated.";
      } else {
        try {
          await embedAndStoreDocuments({
            sb,
            docs: docsToEmbed,
            ...embed,
            userId: source.user_id ?? undefined,
            surface: `KB: Sync ${connector.label}`,
          });
        } catch (err) {
          embedError = err instanceof Error ? err.message : String(err);
        }
      }
    }

    const status: KbSyncOutcome["status"] = embedError ? "embedding_failed" : "ok";
    await sb
      .from("kb_sources")
      .update({
        status,
        error: embedError,
        last_synced_at: new Date().toISOString(),
        last_sync_stats: stats as unknown as Json,
      })
      .eq("id", source.id);
    return { ok: !embedError, status, error: embedError, stats };
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}
