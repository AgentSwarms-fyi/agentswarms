// What a pipeline's stream sources and targets found while running, and what
// the platform does with it.
//
// Three things, each told to the owner once:
//
//   QUARANTINE   messages a source could not read (streamPython.ts). The
//                sandbox posts them before its load; they are kept here,
//                sealed under the owner's key, for 30 days.
//   NEW SCHEMA   a schema id the node had not met before, read through the
//                registry. The first run records what it meets and says
//                nothing; after that, a new id is a new version of what the
//                topic carries, and the owner hears which fields changed.
//   DRIFT        a target set to "warn" that logged a change of shape. It used
//                to be a log line only; strict already stops the run.
//
// A continuous run reports after every tick: a new schema is told at once,
// a quarantine once per run (the tab keeps the count), drift once per
// change, because the baseline it is judged against moves with each load.
import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import { sealJson, openJson, unreadableReason } from "@/utils/chat/sealedThreads.server";
import { DataKeyUnavailableError } from "@/utils/kms/keyHierarchy.server";
import { notifyUser } from "@/utils/notify.server";
import { QUARANTINE_DAYS } from "@/utils/etl/streaming";
import { describeFieldChanges } from "@/utils/etl/registrySchema";

export { describeFieldChanges };

/** Messages kept per run; past it they are counted, not kept. */
export const QUARANTINE_KEEP_PER_RUN = 1000;
export { QUARANTINE_DAYS };
/** Registry schema ids remembered per node, newest first. */
const REGISTRY_BASELINE_IDS = 50;

export const quarantineWhere = (id: string) => `etl_quarantine/${id}/message`;

const quarantineRow = z.object({
  position: z.string().min(1).max(256),
  reason: z.string().min(1).max(600),
  schema_id: z.number().int().nullable().optional(),
  // base64 of at most 16 KB is 21,848 characters.
  payload: z.string().max(22_000),
  payload_bytes: z.number().int().min(0),
  key: z.string().max(1000).nullable().optional(),
  time: z.union([z.number(), z.string()]).nullable().optional(),
  source: z.string().max(512).nullable().optional(),
});

const quarantinePost = z.object({
  node: z.string().min(1).max(64),
  rows: z.array(quarantineRow).max(100),
});

/** A message's time as the source gave it: Kafka's milliseconds, or ISO text. */
export function messageTime(t: unknown): string | null {
  if (typeof t === "number" && Number.isFinite(t) && t > 0) return new Date(t).toISOString();
  if (typeof t === "string" && t.trim()) {
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

const NO_KEY_NOTE = " (message not kept: the owner's data key could not be had)";

/**
 * Keep the messages a running pipeline set aside. Called from the runtime
 * result callback with the run's own session token checked; the sandbox stops
 * its run unless this answers ok, so a message is never dropped quietly.
 */
export async function recordEtlQuarantine(
  runId: string,
  body: unknown,
): Promise<{ ok: true; stored: number } | { ok: false; error: string }> {
  const parsed = quarantinePost.safeParse(body);
  if (!parsed.success) return { ok: false, error: "The quarantined messages were malformed." };
  const { data: run } = await supabaseAdmin
    .from("etl_runs")
    .select("id, status, pipeline_id, user_id")
    .eq("id", runId)
    .maybeSingle();
  if (!run || run.status !== "running") return { ok: false, error: "The run is not running." };

  const { count } = await supabaseAdmin
    .from("etl_quarantine")
    .select("id", { count: "exact", head: true })
    .eq("run_id", runId);
  const room = Math.max(0, QUARANTINE_KEEP_PER_RUN - (count ?? 0));
  const rows = parsed.data.rows.slice(0, room);
  if (!rows.length) return { ok: true, stored: 0 };

  const out = [];
  for (const r of rows) {
    const id = crypto.randomUUID();
    let message: Json | null = null;
    let reason = r.reason;
    try {
      message = await sealJson(
        { payload: r.payload, key: r.key ?? null },
        { owner: run.user_id, where: quarantineWhere(id) },
      );
    } catch (e) {
      // Never kept under another key, and never in the clear: the row says so.
      if (!(e instanceof DataKeyUnavailableError)) throw e;
      message = null;
    }
    if (!message) reason = (reason.slice(0, 600 - NO_KEY_NOTE.length) + NO_KEY_NOTE).trim();
    out.push({
      id,
      pipeline_id: run.pipeline_id,
      run_id: run.id,
      user_id: run.user_id,
      node_id: parsed.data.node,
      source: r.source ?? null,
      position: r.position,
      message_time: messageTime(r.time),
      schema_id: r.schema_id ?? null,
      reason,
      message,
      payload_bytes: r.payload_bytes,
    });
  }
  const { error } = await supabaseAdmin
    .from("etl_quarantine")
    .upsert(out, { onConflict: "pipeline_id,node_id,position", ignoreDuplicates: true });
  if (error) return { ok: false, error: error.message };
  return { ok: true, stored: out.length };
}

/** One quarantined message as the editor lists it: no payload. */
export type QuarantinedMessage = {
  id: string;
  run_id: string | null;
  node_id: string;
  source: string | null;
  position: string;
  message_time: string | null;
  schema_id: number | null;
  reason: string;
  payload_bytes: number;
  kept: boolean;
  created_at: string;
};

export async function listQuarantine(
  userId: string,
  pipelineId: string,
  limit = 200,
): Promise<{ rows: QuarantinedMessage[]; total: number }> {
  const { data, error, count } = await supabaseAdmin
    .from("etl_quarantine")
    .select(
      "id, run_id, node_id, source, position, message_time, schema_id, reason, payload_bytes, created_at, message",
      { count: "exact" },
    )
    .eq("pipeline_id", pipelineId)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .order("position", { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  return {
    total: count ?? 0,
    rows: (data ?? []).map(({ message, ...r }) => ({ ...r, kept: message !== null })),
  };
}

/** The messages themselves, opened, as JSON lines: for the owner to fix and send again. */
export async function exportQuarantine(
  userId: string,
  pipelineId: string,
  ids?: string[],
): Promise<{ text: string; count: number; unreadable: number }> {
  let q = supabaseAdmin
    .from("etl_quarantine")
    .select(
      "id, node_id, source, position, message_time, schema_id, reason, payload_bytes, message",
    )
    .eq("pipeline_id", pipelineId)
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(QUARANTINE_KEEP_PER_RUN);
  if (ids?.length) q = q.in("id", ids);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  let unreadable = 0;
  const lines: string[] = [];
  for (const r of data ?? []) {
    let opened: { payload?: string; key?: string | null } | null = null;
    let note: string | undefined;
    if (r.message !== null) {
      try {
        opened = await openJson<{ payload?: string; key?: string | null }>(
          r.message,
          quarantineWhere(r.id),
        );
      } catch (e) {
        unreadable++;
        note = unreadableReason(e);
      }
    }
    lines.push(
      JSON.stringify({
        node: r.node_id,
        source: r.source,
        position: r.position,
        time: r.message_time,
        schema_id: r.schema_id,
        reason: r.reason,
        key: opened?.key ?? null,
        payload_base64: opened?.payload ?? null,
        payload_bytes: r.payload_bytes,
        truncated: opened?.payload ? r.payload_bytes > 16384 : undefined,
        ...(note ? { unreadable: note } : {}),
      }),
    );
  }
  return { text: lines.join("\n") + (lines.length ? "\n" : ""), count: lines.length, unreadable };
}

export async function deleteQuarantine(
  userId: string,
  pipelineId: string,
  ids?: string[],
): Promise<number> {
  let q = supabaseAdmin
    .from("etl_quarantine")
    .delete({ count: "exact" })
    .eq("pipeline_id", pipelineId)
    .eq("user_id", userId);
  if (ids?.length) q = q.in("id", ids);
  const { error, count } = await q;
  if (error) throw new Error(error.message);
  return count ?? 0;
}

let lastPurge = 0;
/** The 30-day purge, at most hourly; the scheduler's pass calls it. */
export async function purgeExpiredEtlQuarantine(force = false): Promise<number | null> {
  const now = Date.now();
  if (!force && now - lastPurge < 60 * 60_000) return null;
  lastPurge = now;
  const { data, error } = await supabaseAdmin.rpc("purge_expired_etl_quarantine");
  if (error) {
    // A database that has not had the migration has nothing to purge.
    if (error.code === "PGRST202" || error.code === "42883") return null;
    throw new Error(`quarantine purge: ${error.message}`);
  }
  return typeof data === "number" ? data : 0;
}

// ── Findings → alerts ───────────────────────────────────────────────────────

type SchemaSeen = {
  type?: string;
  subject?: string | null;
  version?: number | null;
  fields?: Record<string, string>;
};
type StreamInfo = {
  quarantined?: number;
  first_reason?: string | null;
  schemas?: Record<string, SchemaSeen>;
};

/**
 * Compare the schemas a node met with the ones it met before. Pure: returns
 * what is new, described against the newest earlier version of the same
 * subject, and the baseline to keep.
 */
export function newRegistrySchemas(
  baseline: Record<string, SchemaSeen> | null,
  seen: Record<string, SchemaSeen>,
): {
  fresh: { id: string; schema: SchemaSeen; changes: string; previous: SchemaSeen | null }[];
  next: Record<string, SchemaSeen>;
} {
  const prior = baseline ?? {};
  const fresh: { id: string; schema: SchemaSeen; changes: string; previous: SchemaSeen | null }[] =
    [];
  if (baseline) {
    for (const [id, schema] of Object.entries(seen)) {
      if (id in prior) continue;
      const previous =
        Object.entries(prior)
          .filter(([, s]) => s.subject && s.subject === schema.subject)
          .sort((x, y) => (y[1].version ?? 0) - (x[1].version ?? 0))[0]?.[1] ?? null;
      fresh.push({
        id,
        schema,
        previous,
        changes: previous ? describeFieldChanges(previous.fields, schema.fields) : "",
      });
    }
  }
  const merged = { ...prior, ...seen };
  const next = Object.fromEntries(
    Object.entries(merged)
      .sort((x, y) => Number(y[0]) - Number(x[0]))
      .slice(0, REGISTRY_BASELINE_IDS),
  );
  return { fresh, next };
}

const registryStateKey = (nodeId: string) => `registry:${nodeId}`.slice(0, 64);

/**
 * Tell the owner what a run's sources and targets found, and keep the
 * registry baseline. `quarantineAlready` is how many the same run had
 * reported before this call (a continuous run's previous tick), so a run that
 * keeps quarantining is told once.
 */
export async function reportStreamFindings(
  pipeline: { id: string; user_id: string; name: string; alerts?: unknown },
  metrics: unknown,
  opts: { quarantineAlready?: number } = {},
): Promise<void> {
  const m = (metrics ?? {}) as { streams?: Record<string, StreamInfo>; drift?: unknown };
  const alertsOn = ((pipeline.alerts ?? {}) as { on_data_issue?: boolean }).on_data_issue !== false;
  const link = `/etl?open=${pipeline.id}`;
  const streams = m.streams && typeof m.streams === "object" ? m.streams : {};

  // Quarantine: once per run.
  const quarantined = Object.values(streams).reduce(
    (n, s) => n + (typeof s?.quarantined === "number" ? s.quarantined : 0),
    0,
  );
  if (alertsOn && quarantined > 0 && (opts.quarantineAlready ?? 0) === 0) {
    const first = Object.values(streams).find((s) => s?.first_reason)?.first_reason;
    void notifyUser(pipeline.user_id, {
      title: `Pipeline "${pipeline.name}" set aside ${quarantined} message(s)`,
      body:
        `They could not be read${first ? ` (the first: ${first})` : ""}. ` +
        `The run went on without them; they are on the pipeline's Quarantine tab for ${QUARANTINE_DAYS} days.`,
      link: `${link}&tab=quarantine`,
    }).catch(() => {});
  }

  // New schema versions, per node.
  for (const [nodeId, info] of Object.entries(streams)) {
    const seen = info?.schemas;
    if (!seen || typeof seen !== "object" || !Object.keys(seen).length) continue;
    const { data: state } = await supabaseAdmin
      .from("etl_pipeline_state")
      .select("cursor_value")
      .eq("pipeline_id", pipeline.id)
      .eq("node_id", registryStateKey(nodeId))
      .maybeSingle();
    let baseline: Record<string, SchemaSeen> | null = null;
    if (state?.cursor_value) {
      try {
        baseline = JSON.parse(state.cursor_value) as Record<string, SchemaSeen>;
      } catch {
        baseline = null;
      }
    }
    const { fresh, next } = newRegistrySchemas(baseline, seen);
    const { error } = await supabaseAdmin.from("etl_pipeline_state").upsert(
      {
        pipeline_id: pipeline.id,
        node_id: registryStateKey(nodeId),
        user_id: pipeline.user_id,
        cursor_value: JSON.stringify(next),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "pipeline_id,node_id" },
    );
    if (error) {
      console.warn(
        `[etl] pipeline ${pipeline.id}: the schemas seen at ${nodeId} could not be recorded: ${error.message}; the next run may report them again`,
      );
    }
    if (!alertsOn) continue;
    for (const f of fresh) {
      const what =
        f.schema.subject && f.schema.version
          ? `${f.schema.subject} version ${f.schema.version}`
          : `schema ${f.id}`;
      void notifyUser(pipeline.user_id, {
        title: `Pipeline "${pipeline.name}": a new schema arrived (${what})`,
        body: f.changes
          ? `Messages now use ${what}${f.schema.type ? ` (${f.schema.type})` : ""}: ${f.changes}.`
          : `Messages now use ${what}${f.schema.type ? ` (${f.schema.type})` : ""}, which this pipeline had not read before.`,
        link,
      }).catch(() => {});
    }
  }

  // Drift a "warn" target logged.
  if (alertsOn && m.drift && typeof m.drift === "object") {
    for (const msg of Object.values(m.drift as Record<string, unknown>)) {
      if (typeof msg !== "string" || !msg) continue;
      void notifyUser(pipeline.user_id, {
        title: `Pipeline "${pipeline.name}": the data changed shape`,
        body: `${msg.charAt(0).toUpperCase()}${msg.slice(1)}. The load went ahead (the target is set to warn).`,
        link,
      }).catch(() => {});
    }
  }
}
