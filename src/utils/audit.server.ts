// Audit trail plumbing: fire-and-forget event emission for server-side
// activities, and the retention purge driven by the shared scheduler.
// Model calls are NOT duplicated here — execution_traces already records
// every LLM call with user/model/cost, and the audit view merges both
// streams at read time.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import {
  AUDIT_PURGE_ACTION,
  AUDIT_RETENTION_DEFAULT_DAYS,
  PROVENANCE_RETENTION_DEFAULT_DAYS,
  RETENTION_MIGRATION,
  purgeWindows,
  type PurgeWindow,
  type RetentionRule,
} from "@/lib/retention";

export type AuditEmit = {
  /**
   * Who did it. Null for an actor that is not a user — the identity
   * provider pushing users over SCIM signs with a token, and the row then
   * carries the token's label in actor_email instead.
   */
  userId: string | null;
  action: string;
  resourceType?: string;
  resourceName?: string;
  resourceId?: string;
  detail?: Record<string, unknown>;
  /**
   * The actor's email, when the caller already has it (requireSuperadmin
   * returns one). Saves the lookup below; otherwise it is resolved lazily.
   */
  actorEmail?: string | null;
  /**
   * The decision this event belongs to -- a chat turn, swarm run or dashboard
   * refresh -- so "where did this come from?" is two indexed reads rather than
   * a timestamp guess. Absent for events outside any decision (an IAM change,
   * a secret rotation), which is correct rather than missing.
   */
  decisionId?: string | null;
};

/**
 * Cache of user id → email, for attribution that survives account deletion.
 *
 * Audit events are per-ACTION, not per-token, so a cached lookup is affordable
 * where it would not be on the trace path. The TTL is long because an email
 * rarely changes and a slightly stale one is still better attribution than a
 * bare UUID that no longer resolves to anything.
 */
const emailCache = new Map<string, { at: number; email: string | null }>();
const EMAIL_TTL_MS = 30 * 60 * 1000;

async function actorEmailFor(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const hit = emailCache.get(userId);
  if (hit && Date.now() - hit.at < EMAIL_TTL_MS) return hit.email;
  try {
    const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
    const email = data.user?.email ?? null;
    emailCache.set(userId, { at: Date.now(), email });
    if (emailCache.size > 2000) {
      for (const [k, v] of emailCache) if (Date.now() - v.at > EMAIL_TTL_MS) emailCache.delete(k);
    }
    return email;
  } catch {
    return null;
  }
}

/**
 * Insert one audit event. Never throws, never blocks the caller's path.
 *
 * ATTRIBUTION IS DENORMALISED ON PURPOSE. user_id used to be
 * `REFERENCES auth.users(id) ON DELETE CASCADE`, so deleting an account
 * deleted everything that account had ever done — "offboard the leaver" and
 * "destroy the evidence" were the same button. The FK is SET NULL now
 * (migration 20260781000000) and the email is copied in here, so an orphaned
 * row still says who it was.
 */
export function auditEvent(args: AuditEmit): void {
  void (async () => {
    try {
      const email =
        args.actorEmail !== undefined ? args.actorEmail : await actorEmailFor(args.userId);
      const { error } = await supabaseAdmin.from("audit_events").insert({
        user_id: args.userId,
        action: args.action,
        resource_type: args.resourceType ?? null,
        resource_name: args.resourceName?.slice(0, 200) ?? null,
        resource_id: args.resourceId ?? null,
        detail: (args.detail ?? {}) as Json,
        // Cast: the generated types are rebuilt from a pushed schema. actor_email
        // ships in 20260781000000, decision_id in 20260848000000.
        ...({ actor_email: email, decision_id: args.decisionId ?? null } as Record<
          string,
          unknown
        >),
      });
      if (error) console.warn("[audit] insert failed:", error.message);
    } catch (e) {
      // "Never throws" was the documented contract and not quite the code:
      // supabaseAdmin is a LAZY getter that throws when the service-role env
      // vars are absent, and that throw escaped as an unhandled rejection
      // rather than a warning. An audit write must not be able to take down
      // the request it is describing -- nor a test that never touches a
      // database.
      console.warn("[audit] skipped:", (e as Error).message);
    }
  })();
}

// Daily: the purge records what it removes in the chain itself (one event per
// batch), so running it hourly would write 24 of those a day for no gain.
const PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
let lastPurge = 0;
let warnedMissing = false;

/** Rows archived and removed per batch. */
const PURGE_BATCH = 500;

type AuditWindow = PurgeWindow & {
  /** true: only rows behind an answer; false: only rows outside any. */
  withDecision: boolean;
};

/**
 * Delete audit events past their retention.
 *
 * Retention (src/lib/retention.ts, migration 20261222000000) is 30 days by
 * default for events written since iam_settings.retention_rules_from; events
 * written before it keep the earlier rule (earlier_audit_retention_days, 365 on
 * an install that upgraded), until an admin applies the current rule to them.
 *
 * Expiring rows are emitted to stdout as NDJSON (one JSON object per line,
 * prefixed `audit-archive`) BEFORE deletion, so an operator running any log
 * shipper retains them after the DB copy is gone. Set AUDIT_ARCHIVE_ON_PURGE=0
 * to skip that if you already export via /api/audit/export.
 *
 * EVIDENCE IS HELD LONGER. A row carrying a decision_id records a data access
 * made on behalf of an answer someone was given. Those are kept at least
 * iam_settings.provenance_retention_days (default 183 — the EU AI Act Article
 * 26(6) six-month deployer floor), so trimming ordinary audit noise cannot
 * silently empty an answer's provenance. The floor never shortens retention:
 * where the ordinary window is longer, the longer window wins.
 *
 * THE CHAIN. Both of those leave gaps in the middle of the hash chain, so
 * every batch is removed by audit_purge_events(), which deletes and writes one
 * 'audit.retention_purge' event recording the removed sequence numbers and the
 * hash before each gap, in one transaction. audit_chain_verify() crosses a gap
 * only on that record. The records themselves go once nothing older than them
 * remains (they then describe gaps before the oldest event, which need none).
 */
export async function purgeAuditEvents(force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - lastPurge < PURGE_INTERVAL_MS) return;
  lastPurge = now;
  // The retention columns arrive with migration 20261222000000.
  const { data: settings, error: settingsErr } = await supabaseAdmin
    .from("iam_settings")
    .select(
      "audit_retention_days, provenance_retention_days, retention_rules_from, earlier_audit_retention_days",
    )
    .limit(1)
    .maybeSingle();
  // FOUND IN R252. This dropped its error, so a failed read was "no settings"
  // and both windows fell back to their defaults: an operator who keeps seven
  // years of audit trail for a regulator had every row past 365 days DELETED,
  // and every piece of answer provenance past 183. Nothing brings a deleted
  // audit row back; the stdout archive only helps if something is shipping
  // it. A purge whose window could not be read waits for the next interval.
  // Before migration 20261222000000 the read fails on the missing columns,
  // which waits the same way (and says which migration to apply).
  if (settingsErr) {
    if (!warnedMissing) {
      warnedMissing = true;
      console.warn(
        `[audit] purge skipped: the retention settings could not be read: ${settingsErr.message}. If they are missing, apply migration ${RETENTION_MIGRATION}.`,
      );
    }
    return;
  }
  const earlier = settings?.earlier_audit_retention_days;
  const rule: RetentionRule = {
    days: Number(settings?.audit_retention_days ?? AUDIT_RETENTION_DEFAULT_DAYS),
    rulesFrom: settings?.retention_rules_from ?? null,
    earlierDays: earlier === null || earlier === undefined ? null : Number(earlier),
  };
  const floorDays = Number(
    settings?.provenance_retention_days ?? PROVENANCE_RETENTION_DEFAULT_DAYS,
  );
  const windows: AuditWindow[] = [
    ...purgeWindows(rule, now).map((w) => ({ ...w, withDecision: false })),
    ...purgeWindows(rule, now, floorDays).map((w) => ({ ...w, withDecision: true })),
  ];
  const archiveOn = !/^(0|false|no)$/i.test(process.env.AUDIT_ARCHIVE_ON_PURGE ?? "");
  const reason = { retention_days: rule.days, earlier_retention_days: rule.earlierDays };

  /**
   * Archive then remove one batch at a time. Returns false when a read or the
   * removal failed: never delete what could not be archived, and never loop on
   * a batch that will not go.
   */
  const drain = async (
    select: () => Promise<{
      data: Record<string, unknown>[] | null;
      error: { message: string } | null;
    }>,
    what: string,
  ): Promise<boolean> => {
    for (;;) {
      const { data: batch, error: readErr } = await select();
      if (readErr) {
        console.warn(`[audit] ${what}: read failed, purge stopped:`, readErr.message);
        return false;
      }
      if (!batch || batch.length === 0) return true;
      if (archiveOn) for (const row of batch) console.log("audit-archive " + JSON.stringify(row));
      const { data: removed, error } = await supabaseAdmin.rpc("audit_purge_events", {
        _ids: batch.map((r) => String(r.id)),
        _reason: reason,
      });
      if (error) {
        console.warn(`[audit] ${what}: removal failed, purge stopped:`, error.message);
        return false;
      }
      if (!Number(removed) || batch.length < PURGE_BATCH) return true;
    }
  };

  for (const w of windows) {
    const ok = await drain(
      async () => {
        let q = supabaseAdmin
          .from("audit_events")
          .select("*")
          .lt("created_at", w.until)
          .neq("action", AUDIT_PURGE_ACTION);
        if (w.from) q = q.gte("created_at", w.from);
        q = w.withDecision ? q.not("decision_id", "is", null) : q.is("decision_id", null);
        return await q.order("created_at", { ascending: true }).limit(PURGE_BATCH);
      },
      w.withDecision ? "evidence" : "events",
    );
    if (!ok) return;
  }

  // Retention's own records, once nothing older than them remains. With no
  // other chained event left they stay: they are then the trail's only links.
  const { data: oldest, error: oldestErr } = await supabaseAdmin
    .from("audit_events")
    .select("chain_seq")
    .not("chain_seq", "is", null)
    .neq("action", AUDIT_PURGE_ACTION)
    .order("chain_seq", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (oldestErr || oldest?.chain_seq == null) return;
  const floorSeq = Number(oldest.chain_seq);
  await drain(
    async () =>
      await supabaseAdmin
        .from("audit_events")
        .select("*")
        .eq("action", AUDIT_PURGE_ACTION)
        .lt("chain_seq", floorSeq)
        .order("chain_seq", { ascending: true })
        .limit(PURGE_BATCH),
    "retention records",
  );
}
