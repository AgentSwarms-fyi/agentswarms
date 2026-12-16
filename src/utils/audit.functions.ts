// Server functions for the audit trail and admin spend analytics.
//
// The audit timeline merges two streams at read time: audit_events (user
// activities — dashboard views, dataset/warehouse queries, catalog crawls)
// and execution_traces (every LLM call, mapped to "model.call" events).
// Regular users see their own trail; superadmins see everyone's with
// emails resolved. Retention is set under Admin → IAM → Settings → Data
// retention (retention.functions.ts); the purge runs on the shared scheduler
// (see audit.server.ts).
import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { Database, Json } from "@/integrations/supabase/types";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requireSuperadmin } from "@/utils/iam.server";
import { AUDIT_RETENTION_DEFAULT_DAYS } from "@/lib/retention";

function userClient(accessToken: string) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Server is missing Supabase configuration");
  return createClient<Database>(
    url,
    key,
    withNulSafeFetch({
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    }),
  );
}

async function requireUser(accessToken: string) {
  const sb = userClient(accessToken);
  const { data, error } = await sb.auth.getUser(accessToken);
  if (error || !data?.user) throw new Error(callerFailure(error, "Unauthorized"));
  return { sb, userId: data.user.id };
}

/**
 * Emails for a set of user ids (service role; self-hosted scale).
 *
 * A failed page is reported, not skipped: this used to `break` on error and
 * hand back a SHORT map, and the audit list then showed an 8-character id
 * where it should show a person — for every trace and swarm row after the
 * failure — under an ok: true answer. A short page really is the end; a
 * failed one is not.
 */
async function emailMap(): Promise<{ map: Map<string, string>; error: string | null }> {
  const map = new Map<string, string>();
  for (let page = 1; page <= 5; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) return { map, error: `could not list users for attribution: ${error.message}` };
    if (!data.users.length) break;
    for (const u of data.users) if (u.email) map.set(u.id, u.email);
    if (data.users.length < 1000) break;
  }
  return { map, error: null };
}

export type AuditRow = {
  id: string;
  /**
   * Null once the account is deleted. The audit trail deliberately outlives the
   * account (FK is ON DELETE SET NULL), so this is a normal state, not an
   * anomaly — `user_email` falls back to the actor_email captured at write time.
   */
  user_id: string | null;
  user_email: string | null;
  action: string;
  resource_type: string | null;
  resource_name: string | null;
  detail: Json;
  created_at: string;
};

import { trimToUniformWindow, uniformBoundary } from "@/lib/auditWindow";
import { callerFailure } from "@/utils/callerLookup.server";
import { withNulSafeFetch } from "@/integrations/supabase/nulSafeFetch";

const FETCH_CAP = 300;

export const auditListEvents = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        days: z.number().int().min(1).max(365).optional(),
        action: z.string().max(40).optional(),
      })
      .parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<
      | { ok: false; error: string }
      | {
          ok: true;
          rows: AuditRow[];
          is_admin: boolean;
          /** Days the current rule keeps events written since it began. */
          retention_days: number;
          /** Days the list reaches back: the longer of the current and the earlier rule. */
          window_days: number;
          /** Exact event count in the window for the active filter. */
          total: number;
          /** Uniform-completeness boundary (ISO), or null = whole window complete. */
          boundary: string | null;
        }
    > => {
      try {
        const { sb } = await requireUser(data.access_token);
        const admin = (await requireSuperadmin(data.access_token)).ok;

        // "*": the earlier rule's column arrives with migration 20261222000000,
        // and a named column would fail the whole read before it.
        const { data: settings } = await supabaseAdmin
          .from("iam_settings")
          .select("*")
          .limit(1)
          .maybeSingle();
        const s = settings as {
          audit_retention_days?: number | null;
          earlier_audit_retention_days?: number | null;
        } | null;
        // The same default the purge uses (it was 14 here and 365 there).
        const retention = Number(s?.audit_retention_days ?? AUDIT_RETENTION_DEFAULT_DAYS);
        // Events written before the current rule began keep the earlier one,
        // so the list reaches back as far as either rule keeps events.
        const longest = Math.max(retention, Number(s?.earlier_audit_retention_days ?? 0));
        const windowDays = Math.min(data.days ?? longest, longest);
        const since = new Date(Date.now() - windowDays * 86_400_000).toISOString();

        // RLS does the scoping for non-admins; the service client sees all.
        const client = admin ? supabaseAdmin : sb;

        // Three sources: audit_events (activities incl. agent.chat),
        // execution_traces (model calls) and swarm_runs (swarm executions).
        const derived = ["model.call", "swarm.run"];
        const wantEvents = !data.action || !derived.includes(data.action);
        const wantModels = !data.action || data.action === "model.call";
        const wantSwarms = !data.action || data.action === "swarm.run";

        const head = { count: "exact" as const, head: true };
        const [eventsRes, tracesRes, swarmsRes, eventsCnt, tracesCnt, swarmsCnt] =
          await Promise.all([
            wantEvents
              ? client
                  .from("audit_events")
                  .select(
                    "id, user_id, actor_email, action, resource_type, resource_name, detail, created_at",
                  )
                  .gte("created_at", since)
                  .order("created_at", { ascending: false })
                  .limit(FETCH_CAP)
              : Promise.resolve({ data: [], error: null }),
            wantModels
              ? client
                  .from("execution_traces")
                  .select(
                    "id, user_id, agent_name, llm_provider, llm_model, tokens_in, tokens_out, cost_usd, status, created_at",
                  )
                  .gte("created_at", since)
                  .order("created_at", { ascending: false })
                  .limit(FETCH_CAP)
              : Promise.resolve({ data: [], error: null }),
            wantSwarms
              ? client
                  .from("swarm_runs")
                  .select("id, user_id, swarm_name, status, step_count, total_cost_usd, started_at")
                  .gte("started_at", since)
                  .order("started_at", { ascending: false })
                  .limit(FETCH_CAP)
              : Promise.resolve({ data: [], error: null }),
            // Exact counts over the SAME filters, so the page can disclose what
            // the caps hid. MEASURED before this change: 400 merged rows shown
            // to a window holding 1,922, with nothing on screen saying so.
            wantEvents
              ? client.from("audit_events").select("id", head).gte("created_at", since)
              : Promise.resolve({ count: 0, error: null }),
            wantModels
              ? client.from("execution_traces").select("id", head).gte("created_at", since)
              : Promise.resolve({ count: 0, error: null }),
            wantSwarms
              ? client.from("swarm_runs").select("id", head).gte("started_at", since)
              : Promise.resolve({ count: 0, error: null }),
          ]);
        if (eventsRes.error) return { ok: false, error: eventsRes.error.message };
        if (tracesRes.error) return { ok: false, error: tracesRes.error.message };
        if (swarmsRes.error) return { ok: false, error: swarmsRes.error.message };

        let emails: Map<string, string> | null = null;
        if (admin) {
          const people = await emailMap();
          if (people.error) return { ok: false, error: people.error };
          emails = people.map;
        }
        const emailFor = (uid: string | null) => (uid ? (emails?.get(uid) ?? null) : null);

        const rows: AuditRow[] = [
          ...(eventsRes.data ?? []).map((e) => ({
            id: e.id,
            user_id: e.user_id,
            // actor_email is the whole point of that column: it is captured at
            // write time so a deleted account still has a name against its
            // actions. Rows written before the column existed have neither, and
            // the UI says "deleted account" rather than inventing an identity.
            user_email: emailFor(e.user_id) ?? e.actor_email ?? null,
            action: e.action,
            resource_type: e.resource_type,
            resource_name: e.resource_name,
            detail: (e.detail ?? {}) as Json,
            created_at: e.created_at,
          })),
          ...(tracesRes.data ?? []).map((t) => ({
            id: `trace:${t.id}`,
            user_id: t.user_id,
            user_email: emailFor(t.user_id),
            action: "model.call",
            resource_type: "model",
            resource_name: `${t.llm_provider}/${t.llm_model}`,
            detail: {
              surface: t.agent_name,
              tokens: (t.tokens_in ?? 0) + (t.tokens_out ?? 0),
              cost_usd: Number(t.cost_usd ?? 0),
              status: t.status,
            } as Json,
            created_at: t.created_at,
          })),
          ...(swarmsRes.data ?? []).map((s) => ({
            id: `swarm:${s.id}`,
            user_id: s.user_id,
            user_email: emailFor(s.user_id),
            action: "swarm.run",
            resource_type: "swarm",
            resource_name: s.swarm_name ?? "Untitled swarm",
            detail: {
              status: s.status,
              steps: s.step_count,
              cost_usd: Number(s.total_cost_usd ?? 0),
            } as Json,
            created_at: s.started_at,
          })),
        ]
          .filter((r) => (data.action ? r.action === data.action : true))
          .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));

        // A merged feed of capped sources is only complete down to the newest
        // "oldest fetched" among the sources that hit their cap; rows older
        // than that have gaps per action type and must not be shown as
        // history. Trim there so the visible window is uniform — an auditor
        // reading absence off this screen is reading the record, not the cap.
        const srcWindow = (list: { created_at: string }[] | { started_at: string }[]) => {
          const arr = list as Array<{ created_at?: string; started_at?: string }>;
          const last = arr[arr.length - 1];
          return {
            oldest: last ? (last.created_at ?? last.started_at ?? null) : null,
            capped: arr.length === FETCH_CAP,
          };
        };
        const boundary = uniformBoundary([
          srcWindow(eventsRes.data ?? []),
          srcWindow(tracesRes.data ?? []),
          srcWindow(swarmsRes.data ?? []),
        ]);
        const trimmed = trimToUniformWindow(rows, boundary);
        const total = (eventsCnt.count ?? 0) + (tracesCnt.count ?? 0) + (swarmsCnt.count ?? 0);

        return {
          ok: true,
          rows: trimmed,
          is_admin: admin,
          retention_days: retention,
          window_days: longest,
          total,
          boundary,
        };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : "Failed" };
      }
    },
  );

// ── Admin spend analytics ────────────────────────────────────────────────

export type UserSpendRow = {
  user_id: string;
  email: string | null;
  calls: number;
  tokens: number;
  cost: number;
};

export type GroupSpendRow = {
  group_id: string;
  name: string;
  members: number;
  calls: number;
  tokens: number;
  cost: number;
};

export const adminSpendBreakdown = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({ access_token: z.string().min(1), days: z.number().int().min(1).max(365) })
      .parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<
      { ok: false; error: string } | { ok: true; users: UserSpendRow[]; groups: GroupSpendRow[] }
    > => {
      const guard = await requireSuperadmin(data.access_token);
      if (!guard.ok) return guard;
      try {
        const since = new Date(Date.now() - data.days * 86_400_000).toISOString();
        const [{ data: spend, error }, emails, groupsRes, membersRes] = await Promise.all([
          supabaseAdmin.rpc("admin_spend_by_user", { _since: since }),
          emailMap(),
          supabaseAdmin.from("iam_groups").select("id, name"),
          supabaseAdmin.from("iam_group_members").select("group_id, user_id"),
        ]);
        if (error) return { ok: false, error: error.message };
        // Three more reads feed this answer. Each used to be folded — a failed
        // user list attributed spend to ids, a failed groups or members read
        // answered ok: true with an empty group breakdown.
        if (emails.error) return { ok: false, error: emails.error };
        if (groupsRes.error) return { ok: false, error: groupsRes.error.message };
        if (membersRes.error) return { ok: false, error: membersRes.error.message };

        const users: UserSpendRow[] = (spend ?? [])
          .map((s) => ({
            user_id: s.user_id,
            email: emails.map.get(s.user_id) ?? null,
            calls: Number(s.calls),
            tokens: Number(s.tokens),
            cost: Number(s.cost),
          }))
          .sort((a, b) => b.cost - a.cost);

        const byUser = new Map(users.map((u) => [u.user_id, u]));
        const memberOf = new Map<string, string[]>();
        for (const m of membersRes.data ?? []) {
          memberOf.set(m.group_id, [...(memberOf.get(m.group_id) ?? []), m.user_id]);
        }
        const groups: GroupSpendRow[] = (groupsRes.data ?? [])
          .map((g) => {
            const members = memberOf.get(g.id) ?? [];
            const agg = members.reduce(
              (acc, uid) => {
                const u = byUser.get(uid);
                if (u) {
                  acc.calls += u.calls;
                  acc.tokens += u.tokens;
                  acc.cost += u.cost;
                }
                return acc;
              },
              { calls: 0, tokens: 0, cost: 0 },
            );
            return { group_id: g.id, name: g.name, members: members.length, ...agg };
          })
          .sort((a, b) => b.cost - a.cost);

        return { ok: true, users, groups };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : "Failed" };
      }
    },
  );

/** When retention began recording what it removes (iam_settings), or null. */
async function recordingSince(): Promise<string | null> {
  const { data } = await supabaseAdmin.from("iam_settings").select("*").limit(1).maybeSingle();
  return (data as { retention_rules_from?: string | null } | null)?.retention_rules_from ?? null;
}

/**
 * Walk the audit hash chain and recompute every link (superadmin only — the
 * DB function enforces it too). NULL first_broken_seq = every link from the
 * oldest remaining row holds; a number = the first sequence where the chain
 * no longer matches its content, i.e. a row was edited or deleted in place.
 */
export const auditChainVerify = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(
    async ({
      data,
    }): Promise<
      | {
          ok: true;
          checked: number;
          firstBrokenSeq: number | null;
          /** Gaps crossed on retention's own record of what it removed (20261222000000). */
          retentionGaps: number;
          /**
           * Gaps with no record among events written before retention began
           * recording (20261223010000): counted, and the walk restarted after
           * each, since their links cannot be checked.
           */
          earlierGaps: number;
          /** When retention began recording its removals, for the message. */
          recordingSince: string | null;
          /** A benign explanation for the break, when the broken row shows one. */
          likelyCause: string | null;
        }
      | { ok: false; error: string }
    > => {
      const guard = await requireSuperadmin(data.access_token);
      if (!guard.ok) return { ok: false, error: "Superadmin only" };
      const { sb } = await requireUser(data.access_token);
      // Run under the CALLER's JWT so the function's own is_superadmin(auth.uid())
      // check is exercised — defense in depth, not service-role bypass.
      const { data: rows, error } = await (
        sb as unknown as {
          rpc: (fn: string) => Promise<{
            data:
              | {
                  checked: number;
                  first_broken_seq: number | null;
                  retention_gaps?: number;
                  earlier_gaps?: number;
                }[]
              | null;
            error: { message: string } | null;
          }>;
        }
      ).rpc("audit_chain_verify");
      if (error) return { ok: false, error: error.message };
      const row = rows?.[0];
      if (!row) return { ok: false, error: "No result from verification" };
      const firstBrokenSeq = row.first_broken_seq;

      // "An event was altered or removed" is a serious accusation, and there is
      // one benign cause we know of: until migration 20260850000000, deleting a
      // user set audit_events.user_id to NULL, and user_id is hashed into the
      // chain. Deleting one account therefore rewrote a hashed field on every
      // row it had produced. Naming that possibility where the evidence fits is
      // the difference between a useful check and one an operator learns to
      // ignore -- it is offered as a lead to check, never as a verdict.
      let likelyCause: string | null = null;
      if (firstBrokenSeq !== null) {
        /* eslint-disable @typescript-eslint/no-explicit-any */
        const { data: broken } = await (sb as any)
          .from("audit_events")
          .select("user_id, actor_email")
          .eq("chain_seq", Number(firstBrokenSeq))
          .maybeSingle();
        /* eslint-enable @typescript-eslint/no-explicit-any */
        if (broken && broken.user_id === null) {
          likelyCause =
            "This row has no user_id. Until the audit_events foreign key was dropped, deleting an account set that field to NULL on every row it had produced — and user_id is hashed into the chain, so the deletion rewrote it. That is the most likely explanation here, and it cannot be repaired: the value that would verify the row no longer exists. New deletions can no longer do this.";
        }
      }
      return {
        ok: true,
        checked: Number(row.checked),
        firstBrokenSeq,
        // Absent before migrations 20261222000000 / 20261223010000.
        retentionGaps: Number(row.retention_gaps ?? 0),
        earlierGaps: Number(row.earlier_gaps ?? 0),
        recordingSince: await recordingSince(),
        likelyCause,
      };
    },
  );
