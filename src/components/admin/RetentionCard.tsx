// Data retention: how long traces, query history, audit events and the
// evidence behind answers are kept, and how long the sign-in page says an
// address belonged to a deleted account (Admin → IAM → Settings). The one place these are set;
// rules and defaults in src/lib/retention.ts, writes in retention.functions.ts.
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { format } from "date-fns";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { useTokenRef } from "@/hooks/use-token-ref";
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
  RETENTION_MIN_DAYS,
  TRACE_RETENTION_DEFAULT_DAYS,
  daysWords,
  earlierRuleWords,
  retentionDaysProblem,
} from "@/lib/retention";
import {
  retentionGetSettings,
  retentionUpdateSettings,
  type RetentionSettings,
} from "@/utils/retention.functions";

type FieldKey =
  "traceDays" | "queryHistoryDays" | "auditDays" | "provenanceDays" | "deletedAccountDays";

const FIELDS: {
  key: FieldKey;
  label: string;
  help: string;
  max: number;
  /** Lowest value; RETENTION_MIN_DAYS unless 0 means something. */
  min?: number;
  builtIn: number;
}[] = [
  {
    key: "traceDays",
    label: "Traces and runs",
    help: "AI calls, and swarm runs with their steps.",
    max: RETENTION_MAX_DAYS,
    builtIn: TRACE_RETENTION_DEFAULT_DAYS,
  },
  {
    key: "queryHistoryDays",
    label: "Query history",
    help: "Every query run, with the plans and faster versions asked for on it.",
    max: QUERY_HISTORY_MAX_DAYS,
    builtIn: QUERY_HISTORY_RETENTION_DEFAULT_DAYS,
  },
  {
    key: "auditDays",
    label: "Audit log",
    help: "Who did what. Each event is written to the server log (audit-archive) before it is deleted.",
    max: RETENTION_MAX_DAYS,
    builtIn: AUDIT_RETENTION_DEFAULT_DAYS,
  },
  {
    key: "provenanceDays",
    label: "Answer evidence",
    help: "Traces and audit events behind an answer someone was given are kept at least this long, even where the windows above are shorter.",
    max: PROVENANCE_MAX_DAYS,
    builtIn: PROVENANCE_RETENTION_DEFAULT_DAYS,
  },
  {
    key: "deletedAccountDays",
    label: "Deleted accounts",
    help: "How long a deleted account is kept so you can recover it in Users (same email and password, everything it owns), before it is permanently deleted. Meanwhile the sign-in page says it was deleted. A change applies to accounts deleted from then on. 0 deletes at once, with no recovery.",
    max: RETENTION_MAX_DAYS,
    min: DELETED_ACCOUNT_NOTICE_MIN_DAYS,
    builtIn: DELETED_ACCOUNT_NOTICE_DEFAULT_DAYS,
  },
];

/**
 * The fields this database can hold. The deleted-account window needs its
 * migration; until then the card leaves it out and says so, and the other
 * windows still save.
 */
function fieldsFor(saved: RetentionSettings | null) {
  return FIELDS.filter((f) => f.key !== "deletedAccountDays" || saved?.deletedAccountDays != null);
}

function EarlierNote({
  rule,
  noun,
  currentDays,
  busy,
  onApply,
}: {
  /** days: null when the earlier rule is the trace rule (query history). */
  rule: { before: string; days: number | null };
  noun: string;
  currentDays: number;
  busy: boolean;
  onApply: () => void;
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
      <span className="min-w-0 flex-1">
        {noun} written before {format(new Date(rule.before), "d MMM yyyy")}{" "}
        {rule.days === null
          ? "follows the trace rule it was written under."
          : `follow the rule they were written under: ${earlierRuleWords(rule.days)}.`}
      </span>
      <Button
        size="sm"
        variant="outline"
        className="h-7 px-2.5 text-xs"
        disabled={busy}
        onClick={onApply}
      >
        Apply {daysWords(currentDays)} to them
      </Button>
    </div>
  );
}

/** The form's strings for what is saved; a field the database lacks stays empty. */
function draftOf(s: RetentionSettings): Record<FieldKey, string> {
  return {
    traceDays: String(s.traceDays),
    queryHistoryDays: s.queryHistoryDays === null ? "" : String(s.queryHistoryDays),
    auditDays: String(s.auditDays),
    provenanceDays: String(s.provenanceDays),
    deletedAccountDays: s.deletedAccountDays === null ? "" : String(s.deletedAccountDays),
  };
}

export function RetentionCard({ token }: { token: string }) {
  // Read through a ref, loaded on sign-in: the token refreshes about hourly,
  // and a load keyed on it would put the saved numbers back over a value
  // being typed (the R125 trap the token-reload sweep guards).
  const { tokenRef, signedIn } = useTokenRef(token);
  const getFn = useServerFn(retentionGetSettings);
  const updateFn = useServerFn(retentionUpdateSettings);
  const [saved, setSaved] = useState<RetentionSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Held as draft strings so a half-typed number does not save, and a field
  // can be cleared while editing.
  const [draft, setDraft] = useState<Record<FieldKey, string>>({
    traceDays: "",
    queryHistoryDays: "",
    auditDays: "",
    provenanceDays: "",
    deletedAccountDays: "",
  });
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const token = tokenRef.current;
    if (!token) return;
    const res = await getFn({ data: { access_token: token } });
    if (!res.ok) {
      setLoadError(res.error);
      return;
    }
    setLoadError(null);
    setSaved(res);
    setDraft(draftOf(res));
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  // The deleted-account window is left out until its migration (fieldsFor);
  // a field the database cannot hold yet otherwise (query history before its
  // migration) is shown, not edited or checked.
  const fields = fieldsFor(saved);
  const editable = fields.filter((f) => saved !== null && saved[f.key] !== null);
  const problems = editable
    .map((f) => retentionDaysProblem(f.label, draft[f.key], f.max, f.min))
    .filter((p): p is string => p !== null);
  const changed =
    saved !== null && editable.some((f) => draft[f.key].trim() !== String(saved[f.key]));

  const save = async () => {
    if (!saved || problems.length > 0) return;
    const patch: Partial<Record<FieldKey, number>> = {};
    for (const f of editable) {
      const n = Number(draft[f.key].trim());
      if (n !== saved[f.key]) patch[f.key] = n;
    }
    // Shortening a window deletes what falls outside it: say how much first.
    const shorter = editable.filter(
      (f) => patch[f.key] !== undefined && patch[f.key]! < (saved[f.key] ?? 0),
    );
    if (shorter.length > 0) {
      const ok = await confirmAsk({
        title: "Delete records past the shorter window?",
        body: `${shorter
          .map((f) => `${f.label}: ${daysWords(saved[f.key] ?? 0)} → ${daysWords(patch[f.key]!)}`)
          .join(
            "; ",
          )}. Records older than the new window are deleted on the next pass, starting now. This can't be undone.`,
        actionLabel: "Save and delete",
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const res = await updateFn({ data: { access_token: tokenRef.current, ...patch } });
      if (!res.ok) throw new Error(res.error);
      toast.success("Retention saved");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save retention");
    } finally {
      setBusy(false);
    }
  };

  const applyToEarlier = async (kind: "traces" | "audit" | "query_history") => {
    if (!saved) return;
    const NOUN = {
      traces: { what: "traces and runs", plural: "traces" },
      audit: { what: "audit events", plural: "audit events" },
      query_history: { what: "queries in the query history", plural: "query history" },
    }[kind];
    const before =
      kind === "traces"
        ? saved.earlierTraces?.before
        : kind === "audit"
          ? saved.earlierAudit?.before
          : saved.earlierQueryHistory?.before;
    if (!before) return;
    const days =
      kind === "traces"
        ? saved.traceDays
        : kind === "audit"
          ? saved.auditDays
          : (saved.queryHistoryDays ?? QUERY_HISTORY_RETENTION_DEFAULT_DAYS);
    // Only a rule that keeps them for less time deletes anything. FOUND IN THE
    // UI TEST: earlier events kept 7 days, current rule 30, and the dialog
    // said applying 30 days would delete them, when it keeps them longer.
    // Earlier query history keeps to the trace rule, which may have an
    // earlier rule of its own: asked unless the trace rule is plainly shorter.
    let deletes: boolean;
    if (kind === "query_history") {
      deletes = saved.earlierTraces !== null || saved.traceDays > days;
    } else {
      const rule = kind === "traces" ? saved.earlierTraces : saved.earlierAudit;
      deletes = rule !== null && (rule.days === 0 || rule.days > days);
    }
    if (deletes) {
      const ok = await confirmAsk({
        title: `Apply ${daysWords(days)} to earlier ${NOUN.plural}?`,
        body: `The ${NOUN.what} written before ${format(new Date(before), "d MMM yyyy")} that are older than ${daysWords(days)} are deleted, starting now. This can't be undone.`,
        actionLabel: "Apply and delete",
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const res = await updateFn({
        data: { access_token: tokenRef.current, applyToEarlier: kind },
      });
      if (!res.ok) throw new Error(res.error);
      toast.success(
        `Earlier ${NOUN.plural} ${kind === "query_history" ? "is" : "are"} now kept ${daysWords(days)}`,
      );
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not apply the rule");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Data retention</CardTitle>
        <CardDescription>
          How long each kind of record is kept. Older records are deleted in batches by the
          maintenance pass; deleted-account records are removed by the database.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loadError ? (
          <p className="text-sm text-destructive">{loadError}</p>
        ) : !saved ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading
          </div>
        ) : (
          <div className="space-y-5">
            {fields.map((f) => {
              const id = `retention-${f.key}`;
              if (saved[f.key] === null) {
                return (
                  <div key={f.key}>
                    <p className="text-sm font-medium">{f.label}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {f.help} Not in the database yet: apply migration {QUERY_HISTORY_MIGRATION} to
                      set it. Until then it is kept like traces.
                    </p>
                  </div>
                );
              }
              const problem = retentionDaysProblem(f.label, draft[f.key], f.max, f.min);
              return (
                <div key={f.key}>
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                    <label htmlFor={id} className="text-sm font-medium">
                      {f.label}
                    </label>
                    <div className="flex items-center gap-2">
                      <Input
                        id={id}
                        name={id}
                        inputMode="numeric"
                        className="h-9 w-24 text-right tabular-nums"
                        value={draft[f.key]}
                        aria-invalid={problem !== null}
                        onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                      />
                      <span className="w-8 text-sm text-muted-foreground">days</span>
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {f.help} {f.min ?? RETENTION_MIN_DAYS} to {f.max.toLocaleString()} days; built
                    in {daysWords(f.builtIn)}.
                  </p>
                  {problem && <p className="mt-1 text-xs text-destructive">{problem}</p>}
                  {f.key === "traceDays" && saved.earlierTraces && (
                    <EarlierNote
                      rule={saved.earlierTraces}
                      noun="Traces"
                      currentDays={saved.traceDays}
                      busy={busy}
                      onApply={() => void applyToEarlier("traces")}
                    />
                  )}
                  {f.key === "queryHistoryDays" && saved.earlierQueryHistory && (
                    <EarlierNote
                      rule={{ before: saved.earlierQueryHistory.before, days: null }}
                      noun="Query history"
                      currentDays={saved.queryHistoryDays ?? QUERY_HISTORY_RETENTION_DEFAULT_DAYS}
                      busy={busy}
                      onApply={() => void applyToEarlier("query_history")}
                    />
                  )}
                  {f.key === "auditDays" && saved.earlierAudit && (
                    <EarlierNote
                      rule={saved.earlierAudit}
                      noun="Audit events"
                      currentDays={saved.auditDays}
                      busy={busy}
                      onApply={() => void applyToEarlier("audit")}
                    />
                  )}
                </div>
              );
            })}
            {saved.deletedAccountDays == null && (
              <p className="text-xs text-muted-foreground">
                Deleted accounts: apply migration {DELETED_ACCOUNT_MIGRATION} to choose how long the
                sign-in page says an account was deleted.
              </p>
            )}
            <div className="flex items-center justify-end gap-2">
              {changed && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setDraft(draftOf(saved))}
                >
                  Discard
                </Button>
              )}
              <Button
                size="sm"
                disabled={busy || !changed || problems.length > 0}
                onClick={() => void save()}
              >
                {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Save
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
