// Server functions for Data retention (Admin → IAM → Settings): how long
// traces, query history, audit events and the evidence behind answers are kept. One place,
// one writer: the IAM settings and the Audit page used to hold separate
// controls with separate bounds (0-3650 and 1-365), and the Audit page's
// saved a change without auditing it.
//
// Rules and defaults live in src/lib/retention.ts; the purges in
// observability/retention.server.ts and audit.server.ts. The deleted-account
// window (how long the sign-in page says an address belonged to a deleted
// account) is purged in the database: migration 20270101000000.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import {
  AUDIT_RETENTION_DEFAULT_DAYS,
  DELETED_ACCOUNT_MIGRATION,
  DELETED_ACCOUNT_NOTICE_DEFAULT_DAYS,
  DELETED_ACCOUNT_NOTICE_MIN_DAYS,
  PROVENANCE_MAX_DAYS,
  PROVENANCE_RETENTION_DEFAULT_DAYS,
  QUERY_HISTORY_MAX_DAYS,
  QUERY_HISTORY_MIGRATION,
  QUERY_HISTORY_RETENTION_DEFAULT_DAYS,
  RETENTION_MAX_DAYS,
  RETENTION_MIGRATION,
  RETENTION_MIN_DAYS,
  TRACE_RETENTION_DEFAULT_DAYS,
} from "@/lib/retention";
import { auditEvent } from "@/utils/audit.server";
import { requireSuperadmin } from "@/utils/iam.server";

/** The earlier rule for one kind of record, when it still governs some. */
export type EarlierRule = {
  /** 0 = kept until deleted. */
  days: number;
  /** Records written before this follow it. */
  before: string;
};

export type RetentionSettings = {
  traceDays: number;
  /** Null until migration 20261231010000, which brings the query history rule. */
  queryHistoryDays: number | null;
  /** Query history written before its rule began, still kept to the trace rule. */
  earlierQueryHistory: { before: string } | null;
  auditDays: number;
  provenanceDays: number;
  /** Present only while records written under a different earlier rule remain. */
  earlierTraces: EarlierRule | null;
  earlierAudit: EarlierRule | null;
  /**
   * Days the sign-in page says an address belonged to a deleted account; 0 =
   * off. Null while migration 20270101000000 is not applied: the card says so
   * and the other windows still work.
   */
  deletedAccountDays: number | null;
};

type Failure = { ok: false; error: string };

const SETTINGS_COLUMNS =
  "trace_retention_days, audit_retention_days, provenance_retention_days, retention_rules_from, earlier_trace_retention_days, earlier_audit_retention_days";

type SettingsRow = {
  trace_retention_days: number | null;
  audit_retention_days: number | null;
  provenance_retention_days: number | null;
  retention_rules_from: string | null;
  earlier_trace_retention_days: number | null;
  earlier_audit_retention_days: number | null;
};

const MISSING_SCHEMA = /column|does not exist|schema cache/i;

function missingMigration(message: string): string {
  return MISSING_SCHEMA.test(message)
    ? `The retention settings are not in the database yet: apply migration ${RETENTION_MIGRATION}.`
    : message;
}

/**
 * The deleted-account window, read on its own so that an install without its
 * migration keeps the rest of the card: null when the column is not there
 * yet. Any other failure throws, as a failed read is not the default.
 */
async function readDeletedAccountDays(): Promise<number | null> {
  const { data, error } = await supabaseAdmin
    .from("iam_settings")
    .select("deleted_account_notice_days")
    .eq("id", true)
    .maybeSingle();
  if (error) {
    if (MISSING_SCHEMA.test(error.message)) return null;
    throw new Error(error.message);
  }
  return Number(data?.deleted_account_notice_days ?? DELETED_ACCOUNT_NOTICE_DEFAULT_DAYS);
}

/**
 * Whether any record written before `before` is left in `table`. One
 * index-backed row, not a count: the card only needs to know whether the
 * earlier rule still governs anything.
 */
async function anyBefore(table: "execution_traces" | "audit_events" | "query_log", before: string) {
  const { data, error } = await supabaseAdmin
    .from(table)
    .select("id")
    .lt("created_at", before)
    .limit(1);
  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
}

async function earlierRule(
  table: "execution_traces" | "audit_events",
  earlierDays: number | null,
  currentDays: number,
  rulesFrom: string | null,
): Promise<EarlierRule | null> {
  if (earlierDays === null || rulesFrom === null || earlierDays === currentDays) return null;
  return (await anyBefore(table, rulesFrom)) ? { days: earlierDays, before: rulesFrom } : null;
}

export const retentionGetSettings = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<Failure | ({ ok: true } & RetentionSettings)> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    try {
      const { data: row, error } = await supabaseAdmin
        .from("iam_settings")
        .select(SETTINGS_COLUMNS)
        .eq("id", true)
        .maybeSingle();
      if (error) return { ok: false, error: missingMigration(error.message) };
      const s: Partial<SettingsRow> = row ?? {};
      const traceDays = Number(s.trace_retention_days ?? TRACE_RETENTION_DEFAULT_DAYS);
      const auditDays = Number(s.audit_retention_days ?? AUDIT_RETENTION_DEFAULT_DAYS);
      const rulesFrom = s.retention_rules_from ?? null;
      // The query history rule is read on its own: an install without its
      // migration still sees and saves the rest of the card.
      const history = await supabaseAdmin
        .from("iam_settings")
        .select("query_history_retention_days, query_history_rules_from")
        .eq("id", true)
        .maybeSingle();
      const queryHistoryDays = history.error
        ? null
        : Number(
            history.data?.query_history_retention_days ?? QUERY_HISTORY_RETENTION_DEFAULT_DAYS,
          );
      const historyFrom = history.error ? null : (history.data?.query_history_rules_from ?? null);
      const earlierQueryHistory =
        historyFrom && (await anyBefore("query_log", historyFrom)) ? { before: historyFrom } : null;
      const [earlierTraces, earlierAudit, deletedAccountDays] = await Promise.all([
        earlierRule(
          "execution_traces",
          s.earlier_trace_retention_days ?? null,
          traceDays,
          rulesFrom,
        ),
        earlierRule("audit_events", s.earlier_audit_retention_days ?? null, auditDays, rulesFrom),
        readDeletedAccountDays(),
      ]);
      return {
        ok: true,
        traceDays,
        queryHistoryDays,
        earlierQueryHistory,
        auditDays,
        provenanceDays: Number(s.provenance_retention_days ?? PROVENANCE_RETENTION_DEFAULT_DAYS),
        earlierTraces,
        earlierAudit,
        deletedAccountDays,
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Failed" };
    }
  });

const days = (max: number, label: string) =>
  z
    .number({ message: `${label} must be a number of days.` })
    .int({ message: `${label} must be a whole number of days.` })
    .min(RETENTION_MIN_DAYS, { message: `${label} must be at least ${RETENTION_MIN_DAYS} day.` })
    .max(max, { message: `${label} can be at most ${max.toLocaleString()} days.` });

export const retentionUpdateSettings = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        // Validated here rather than trusted from the form: these numbers
        // decide what gets permanently deleted on the next pass.
        traceDays: days(RETENTION_MAX_DAYS, "Traces and runs").optional(),
        queryHistoryDays: days(QUERY_HISTORY_MAX_DAYS, "Query history").optional(),
        auditDays: days(RETENTION_MAX_DAYS, "Audit log").optional(),
        provenanceDays: days(PROVENANCE_MAX_DAYS, "Answer evidence").optional(),
        // 0 is allowed here, unlike the windows above: it turns the notice off.
        deletedAccountDays: z
          .number({ message: "Deleted accounts must be a number of days." })
          .int({ message: "Deleted accounts must be a whole number of days." })
          .min(DELETED_ACCOUNT_NOTICE_MIN_DAYS, {
            message: `Deleted accounts must be at least ${DELETED_ACCOUNT_NOTICE_MIN_DAYS} days.`,
          })
          .max(RETENTION_MAX_DAYS, {
            message: `Deleted accounts can be at most ${RETENTION_MAX_DAYS} days.`,
          })
          .optional(),
        /** Apply the current rule to records written before it began. Deletes. */
        applyToEarlier: z.enum(["traces", "audit", "query_history"]).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<Failure | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const patch: Database["public"]["Tables"]["iam_settings"]["Update"] = {
      updated_at: new Date().toISOString(),
    };
    if (data.traceDays !== undefined) patch.trace_retention_days = data.traceDays;
    if (data.auditDays !== undefined) patch.audit_retention_days = data.auditDays;
    if (data.provenanceDays !== undefined) patch.provenance_retention_days = data.provenanceDays;
    if (data.deletedAccountDays !== undefined) {
      patch.deleted_account_notice_days = data.deletedAccountDays;
    }
    if (data.applyToEarlier === "traces") patch.earlier_trace_retention_days = null;
    if (data.applyToEarlier === "audit") patch.earlier_audit_retention_days = null;
    if (data.queryHistoryDays !== undefined) {
      patch.query_history_retention_days = data.queryHistoryDays;
    }
    if (data.applyToEarlier === "query_history") patch.query_history_rules_from = null;
    if (Object.keys(patch).length === 1) return { ok: true };

    const { error } = await supabaseAdmin.from("iam_settings").update(patch).eq("id", true);
    if (error) {
      if (
        data.deletedAccountDays !== undefined &&
        /deleted_account_notice_days/.test(error.message)
      ) {
        return {
          ok: false,
          error: `The deleted-account setting is not in the database yet: apply migration ${DELETED_ACCOUNT_MIGRATION}.`,
        };
      }
      const history =
        data.queryHistoryDays !== undefined || data.applyToEarlier === "query_history";
      return {
        ok: false,
        error:
          history && /query_history|column|schema cache/i.test(error.message)
            ? `Query history retention is not in the database yet: apply migration ${QUERY_HISTORY_MIGRATION}.`
            : missingMigration(error.message),
      };
    }
    auditEvent({
      userId: guard.userId,
      actorEmail: guard.email,
      action: "retention.settings.update",
      resourceType: "iam_settings",
      detail: {
        trace_retention_days: data.traceDays,
        query_history_retention_days: data.queryHistoryDays,
        audit_retention_days: data.auditDays,
        provenance_retention_days: data.provenanceDays,
        deleted_account_notice_days: data.deletedAccountDays,
        apply_to_earlier: data.applyToEarlier,
      },
    });

    // Apply now rather than at the next pass. In the background: a long
    // backlog is removed in batches and must not hold the request open.
    void (async () => {
      const [{ purgeTraces }, { purgeAuditEvents }] = await Promise.all([
        import("@/utils/observability/retention.server"),
        import("@/utils/audit.server"),
      ]);
      await purgeTraces(true);
      await purgeAuditEvents(true);
      // A shorter deleted-account window removes the older records now, not
      // at the next deletion.
      if (data.deletedAccountDays !== undefined) {
        const { error: purgeError } = await supabaseAdmin.rpc("purge_deleted_accounts");
        if (purgeError) throw new Error(purgeError.message);
      }
    })().catch((e) =>
      console.warn("[retention] purge after save failed:", e instanceof Error ? e.message : e),
    );
    return { ok: true };
  });
