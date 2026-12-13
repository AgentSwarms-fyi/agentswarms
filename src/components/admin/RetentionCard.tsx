// Data retention: how long traces, audit events and the evidence behind
// answers are kept (Admin → IAM → Settings). The one place these are set;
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
  PROVENANCE_MAX_DAYS,
  PROVENANCE_RETENTION_DEFAULT_DAYS,
  RETENTION_MAX_DAYS,
  TRACE_RETENTION_DEFAULT_DAYS,
  daysWords,
  earlierRuleWords,
  retentionDaysProblem,
} from "@/lib/retention";
import {
  retentionGetSettings,
  retentionUpdateSettings,
  type EarlierRule,
  type RetentionSettings,
} from "@/utils/retention.functions";

type FieldKey = "traceDays" | "auditDays" | "provenanceDays";

const FIELDS: {
  key: FieldKey;
  label: string;
  help: string;
  max: number;
  builtIn: number;
}[] = [
  {
    key: "traceDays",
    label: "Traces and runs",
    help: "AI calls, swarm runs with their steps, and the query log.",
    max: RETENTION_MAX_DAYS,
    builtIn: TRACE_RETENTION_DEFAULT_DAYS,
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
];

function EarlierNote({
  rule,
  noun,
  currentDays,
  busy,
  onApply,
}: {
  rule: EarlierRule;
  noun: string;
  currentDays: number;
  busy: boolean;
  onApply: () => void;
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
      <span className="min-w-0 flex-1">
        {noun} written before {format(new Date(rule.before), "d MMM yyyy")} follow the rule they
        were written under: {earlierRuleWords(rule.days)}.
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
    auditDays: "",
    provenanceDays: "",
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
    setDraft({
      traceDays: String(res.traceDays),
      auditDays: String(res.auditDays),
      provenanceDays: String(res.provenanceDays),
    });
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  const problems = FIELDS.map((f) => retentionDaysProblem(f.label, draft[f.key], f.max)).filter(
    (p): p is string => p !== null,
  );
  const changed =
    saved !== null && FIELDS.some((f) => draft[f.key].trim() !== String(saved[f.key]));

  const save = async () => {
    if (!saved || problems.length > 0) return;
    const patch: Partial<Record<FieldKey, number>> = {};
    for (const f of FIELDS) {
      const n = Number(draft[f.key].trim());
      if (n !== saved[f.key]) patch[f.key] = n;
    }
    // Shortening a window deletes what falls outside it: say how much first.
    const shorter = FIELDS.filter(
      (f) => patch[f.key] !== undefined && patch[f.key]! < saved[f.key],
    );
    if (shorter.length > 0) {
      const ok = await confirmAsk({
        title: "Delete records past the shorter window?",
        body: `${shorter
          .map((f) => `${f.label}: ${daysWords(saved[f.key])} → ${daysWords(patch[f.key]!)}`)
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

  const applyToEarlier = async (kind: "traces" | "audit") => {
    if (!saved) return;
    const rule = kind === "traces" ? saved.earlierTraces : saved.earlierAudit;
    if (!rule) return;
    const days = kind === "traces" ? saved.traceDays : saved.auditDays;
    const what = kind === "traces" ? "traces, runs and query-log rows" : "audit events";
    // Only a rule that keeps them for less time deletes anything. FOUND IN THE
    // UI TEST: earlier events kept 7 days, current rule 30, and the dialog
    // said applying 30 days would delete them, when it keeps them longer.
    const deletes = rule.days === 0 || rule.days > days;
    if (deletes) {
      const ok = await confirmAsk({
        title: `Apply ${daysWords(days)} to earlier ${kind === "traces" ? "traces" : "audit events"}?`,
        body: `The ${what} written before ${format(new Date(rule.before), "d MMM yyyy")} that are older than ${daysWords(days)} are deleted, starting now. This can't be undone.`,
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
        `Earlier ${kind === "traces" ? "traces" : "audit events"} are now kept ${daysWords(days)}`,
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
          maintenance pass.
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
            {FIELDS.map((f) => {
              const problem = retentionDaysProblem(f.label, draft[f.key], f.max);
              const id = `retention-${f.key}`;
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
                    {f.help} 1 to {f.max.toLocaleString()} days; built in {daysWords(f.builtIn)}.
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
            <div className="flex items-center justify-end gap-2">
              {changed && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    setDraft({
                      traceDays: String(saved.traceDays),
                      auditDays: String(saved.auditDays),
                      provenanceDays: String(saved.provenanceDays),
                    })
                  }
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
