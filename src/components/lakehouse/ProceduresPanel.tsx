// Lakehouse → Functions → Procedures (SQL round 5): several statements saved
// under one name, run as one with CALL name(values), all or nothing. Shape is
// checked here as you type; each statement is checked by the server when the
// procedure is saved, and again, with every Query-tab check, when it runs.
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Play, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { useTokenRef } from "@/hooks/use-token-ref";
import { SQL_FUNCTION_TYPES, type SqlFunctionParam } from "@/lib/sqlFunctions";
import {
  procedureStepsInWords,
  splitStatements,
  sqlProcedureShapeProblem,
} from "@/lib/sqlProcedures";
import {
  deleteSqlProcedure,
  listSqlProcedures,
  runSqlProcedure,
  saveSqlProcedure,
  type SqlProcedureRun,
  type SqlProcedureView,
} from "@/utils/sqlProcedures.functions";

type Draft = {
  id: string | null;
  name: string;
  params: SqlFunctionParam[];
  body: string;
  description: string;
};

const EMPTY: Draft = { id: null, name: "", params: [], body: "", description: "" };
const TYPES = SQL_FUNCTION_TYPES.filter((t) => t !== "any");

function savedTimeZone(): string | undefined {
  try {
    return localStorage.getItem("lakehouse.timeZone") || undefined;
  } catch {
    return undefined;
  }
}

function statementsInWords(n: number): string {
  return `${n} ${n === 1 ? "statement" : "statements"}`;
}

function callText(p: Pick<SqlProcedureView, "name" | "params">): string {
  return `CALL ${p.name}(${p.params.map((x) => `${x.name} ${x.type}`).join(", ")})`;
}

export function ProceduresPanel({ open }: { open: boolean }) {
  const { session } = useAuth();
  const { tokenRef, signedIn } = useTokenRef(session?.access_token);
  const listFn = useServerFn(listSqlProcedures);
  const saveFn = useServerFn(saveSqlProcedure);
  const runFn = useServerFn(runSqlProcedure);
  const deleteFn = useServerFn(deleteSqlProcedure);
  const [procs, setProcs] = useState<SqlProcedureView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState<SqlProcedureView | null>(null);
  const [values, setValues] = useState<string[]>([]);
  const [result, setResult] = useState<SqlProcedureRun | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const load = async () => {
    if (!tokenRef.current) return;
    try {
      setProcs(await listFn({ data: { access_token: tokenRef.current } }));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
      setProcs([]);
    }
  };
  useEffect(() => {
    if (open) void load();
    // load reads the token from a ref; open and signedIn are what change it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, signedIn]);

  const shape = draft
    ? sqlProcedureShapeProblem({
        name: draft.name.trim(),
        params: draft.params.map((p) => ({ name: p.name.trim(), type: p.type })),
        body: draft.body,
      })
    : null;
  const statementCount = draft ? splitStatements(draft.body).length : 0;

  const setParam = (i: number, patch: Partial<SqlFunctionParam>) =>
    setDraft((d) =>
      d ? { ...d, params: d.params.map((p, j) => (j === i ? { ...p, ...patch } : p)) } : d,
    );

  const save = async () => {
    if (!draft || shape) return;
    setBusy(true);
    try {
      const saved = await saveFn({
        data: {
          access_token: tokenRef.current,
          id: draft.id,
          name: draft.name.trim(),
          params: draft.params.map((p) => ({ name: p.name.trim(), type: p.type })),
          body: draft.body,
          description: draft.description.trim() || null,
        },
      });
      toast.success(`${saved.name}() saved`);
      setDraft(null);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (p: SqlProcedureView) => {
    const ok = await confirmAsk({
      title: `Delete ${p.name}()?`,
      body: `Statements and workflow steps that CALL ${p.name}() will stop working. Nothing else is changed.`,
      actionLabel: "Delete procedure",
    });
    if (!ok) return;
    try {
      await deleteFn({ data: { access_token: tokenRef.current, id: p.id } });
      toast.success(`${p.name}() deleted`);
      if (running?.id === p.id) setRunning(null);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  // FOUND IN THE UI TEST: a procedure without parameters took two clicks
  // on Run, the second in a box with nothing to fill in.
  const run = async (p: SqlProcedureView, vals: string[]) => {
    setBusy(true);
    setResult(null);
    setRunError(null);
    try {
      setResult(
        await runFn({
          data: {
            access_token: tokenRef.current,
            name: p.name,
            values: vals,
            time_zone: savedTimeZone(),
          },
        }),
      );
    } catch (e) {
      setRunError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        A procedure is several statements saved under one name, run as one with{" "}
        <code className="font-mono">CALL name(values)</code> in the Query tab or a workflow step.
        They run in one transaction: if any of them fails, none of them is applied. Use a parameter
        in a statement as <code className="font-mono">$name</code>.
      </p>

      {draft ? (
        <div className="space-y-3 rounded-md border p-3">
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="proc-name">
              Name
            </label>
            <Input
              id="proc-name"
              className="h-8 font-mono text-xs"
              placeholder="refresh_orders"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <div className="text-xs font-medium">Parameters</div>
            {draft.params.map((p, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input
                  className="h-8 flex-1 font-mono text-xs"
                  placeholder={`param_${i + 1}`}
                  aria-label={`Parameter ${i + 1} name`}
                  value={p.name}
                  onChange={(e) => setParam(i, { name: e.target.value })}
                />
                <Select value={p.type} onValueChange={(type) => setParam(i, { type })}>
                  <SelectTrigger
                    className="h-8 w-44 text-xs"
                    aria-label={`Parameter ${i + 1} type`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TYPES.map((t) => (
                      <SelectItem key={t} value={t} className="font-mono text-xs">
                        {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8"
                  aria-label={`Remove parameter ${i + 1}`}
                  onClick={() =>
                    setDraft({ ...draft, params: draft.params.filter((_, j) => j !== i) })
                  }
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs"
              disabled={draft.params.length >= 16}
              onClick={() =>
                setDraft({ ...draft, params: [...draft.params, { name: "", type: "VARCHAR" }] })
              }
            >
              <Plus className="mr-1 h-3.5 w-3.5" /> Add parameter
            </Button>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="proc-body">
              Statements
            </label>
            <Textarea
              id="proc-body"
              className="min-h-32 font-mono text-xs"
              placeholder={
                "DELETE FROM sales.daily WHERE day = $day;\nINSERT INTO sales.daily SELECT … WHERE day = $day"
              }
              value={draft.body}
              onChange={(e) => setDraft({ ...draft, body: e.target.value })}
            />
            <p className="text-[11px] text-muted-foreground">
              Separated by ; — {statementsInWords(statementCount)}. Each one is checked as the Query
              tab checks it, every time the procedure runs.
            </p>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="proc-description">
              Description (optional)
            </label>
            <Input
              id="proc-description"
              className="h-8 text-xs"
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
          </div>
          {shape && (draft.name || draft.body) && (
            <p className="text-xs text-destructive">{shape}</p>
          )}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button size="sm" disabled={busy || !!shape} onClick={() => void save()}>
              {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />} Save procedure
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={() => setDraft(EMPTY)}>
            <Plus className="mr-1 h-4 w-4" /> New procedure
          </Button>
        </div>
      )}

      <div className="space-y-1.5">
        {error && <p className="text-xs text-destructive">{error}</p>}
        {procs === null ? (
          <Skeleton className="h-10 w-full" />
        ) : procs.length === 0 && !error ? (
          <p className="text-xs text-muted-foreground">No procedures yet.</p>
        ) : (
          procs.map((p) => (
            <div key={p.id} className="rounded-md border px-3 py-2 text-xs">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="font-mono font-medium">{callText(p)}</div>
                  <div className="text-muted-foreground">
                    {statementsInWords(splitStatements(p.body).length)}
                    {p.description ? ` · ${p.description}` : ""}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  aria-label={`Run ${p.name}()`}
                  onClick={() => {
                    setRunning(p);
                    setValues(p.params.map(() => ""));
                    setResult(null);
                    setRunError(null);
                    if (p.params.length === 0) void run(p, []);
                  }}
                >
                  <Play className="mr-1 h-3 w-3" /> Run
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  aria-label={`Edit ${p.name}()`}
                  onClick={() =>
                    setDraft({
                      id: p.id,
                      name: p.name,
                      params: p.params,
                      body: p.body,
                      description: p.description ?? "",
                    })
                  }
                >
                  Edit
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7 text-destructive"
                  aria-label={`Delete ${p.name}()`}
                  onClick={() => void remove(p)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
              {running?.id === p.id && (
                <div className="mt-2 space-y-2 border-t pt-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {p.params.map((x, i) => (
                      <Input
                        key={x.name}
                        className="h-7 w-40 font-mono text-xs"
                        placeholder={`${x.name} ${x.type}`}
                        aria-label={`Value for ${x.name}`}
                        value={values[i] ?? ""}
                        onChange={(e) =>
                          setValues((vs) => vs.map((v, j) => (j === i ? e.target.value : v)))
                        }
                      />
                    ))}
                    <Button
                      size="sm"
                      className="h-7 text-xs"
                      disabled={busy}
                      aria-label={`${p.params.length ? "Run" : "Run again"} ${p.name}()`}
                      onClick={() => void run(p, values)}
                    >
                      {busy ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}{" "}
                      {p.params.length ? "Run" : "Run again"}
                    </Button>
                  </div>
                  {p.params.length > 0 && (
                    <p className="text-[11px] text-muted-foreground">
                      Each value as SQL: 12.5, &apos;text&apos;, DATE &apos;2026-01-31&apos; or
                      NULL.
                    </p>
                  )}
                  {result && (
                    <div className="space-y-1">
                      <p className="text-muted-foreground">
                        Applied, {result.duration_ms.toLocaleString()} ms:{" "}
                        {procedureStepsInWords(result.steps)}
                      </p>
                      {result.columns.length > 0 && result.rows.length > 0 && (
                        <div className="overflow-x-auto rounded border">
                          <table className="w-full font-mono text-[11px]">
                            <thead>
                              <tr className="bg-muted/40">
                                {result.columns.map((c) => (
                                  <th key={c} className="px-2 py-1 text-left font-medium">
                                    {c}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {result.rows.slice(0, 10).map((r, i) => (
                                <tr key={i} className="border-t">
                                  {r.map((v, j) => (
                                    <td key={j} className="px-2 py-1">
                                      {v === null ? "NULL" : String(v)}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                  {runError && (
                    // As the Query tab shows it: the engine's caret lines up under the
                    // place it means only with the line breaks and a fixed-width font.
                    <p className="whitespace-pre-wrap rounded-md bg-red-500/10 p-2 font-mono text-[11px] text-red-500">
                      {runError}
                    </p>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
