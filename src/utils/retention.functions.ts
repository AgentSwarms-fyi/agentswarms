// Server functions for Data retention (Admin → IAM → Settings): how long
// traces, audit events and the evidence behind answers are kept. One place,
// one writer: the IAM settings and the Audit page used to hold separate
// controls with separate bounds (0-3650 and 1-365), and the Audit page's
// saved a change without auditing it.
//
// Rules and defaults live in src/lib/retention.ts; the purges in
// observability/retention.server.ts and audit.server.ts.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import {
  AUDIT_RETENTION_DEFAULT_DAYS,
  PROVENANCE_MAX_DAYS,
  PROVENANCE_RETENTION_DEFAULT_DAYS,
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
  auditDays: number;
  provenanceDays: number;
  /** Present only while records written under a different earlier rule remain. */
  earlierTraces: EarlierRule | null;
  earlierAudit: EarlierRule | null;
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

function missingMigration(message: string): string {
  return /column|does not exist|schema cache/i.test(message)
    ? `The retention settings are not in the database yet: apply migration ${RETENTION_MIGRATION}.`
    : message;
}

/**
 * Whether any record written before `before` is left in `table`. One
 * index-backed row, not a count: the card only needs to know whether the
 * earlier rule still governs anything.
 */
async function anyBefore(table: "execution_traces" | "audit_events", before: string) {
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
      const [earlierTraces, earlierAudit] = await Promise.all([
        earlierRule(
          "execution_traces",
          s.earlier_trace_retention_days ?? null,
          traceDays,
          rulesFrom,
        ),
        earlierRule("audit_events", s.earlier_audit_retention_days ?? null, auditDays, rulesFrom),
      ]);
      return {
        ok: true,
        traceDays,
        auditDays,
        provenanceDays: Number(s.provenance_retention_days ?? PROVENANCE_RETENTION_DEFAULT_DAYS),
        earlierTraces,
        earlierAudit,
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
        auditDays: days(RETENTION_MAX_DAYS, "Audit log").optional(),
        provenanceDays: days(PROVENANCE_MAX_DAYS, "Answer evidence").optional(),
        /** Apply the current rule to records written before it began. Deletes. */
        applyToEarlier: z.enum(["traces", "audit"]).optional(),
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
    if (data.applyToEarlier === "traces") patch.earlier_trace_retention_days = null;
    if (data.applyToEarlier === "audit") patch.earlier_audit_retention_days = null;
    if (Object.keys(patch).length === 1) return { ok: true };

    const { error } = await supabaseAdmin.from("iam_settings").update(patch).eq("id", true);
    if (error) return { ok: false, error: missingMigration(error.message) };
    auditEvent({
      userId: guard.userId,
      actorEmail: guard.email,
      action: "retention.settings.update",
      resourceType: "iam_settings",
      detail: {
        trace_retention_days: data.traceDays,
        audit_retention_days: data.auditDays,
        provenance_retention_days: data.provenanceDays,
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
    })().catch((e) =>
      console.warn("[retention] purge after save failed:", e instanceof Error ? e.message : e),
    );
    return { ok: true };
  });
