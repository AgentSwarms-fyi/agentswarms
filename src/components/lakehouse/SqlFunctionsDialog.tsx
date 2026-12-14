// Lakehouse → Functions: your own SQL functions (SQL round 5). List, write,
// test and delete the named expressions your lakehouse statements can call.
// What a function may contain is checked by the server on the engine; the
// shape (name, parameters, types) is checked here first, as you type.
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Play, Plus, SquareFunction, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { ProceduresPanel } from "@/components/lakehouse/ProceduresPanel";
import { RemoteFunctionsPanel } from "@/components/lakehouse/RemoteFunctionsPanel";
import { Button } from "@/components/ui/button";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
import {
  SQL_FUNCTION_MAX_PARAMS,
  SQL_FUNCTION_TYPES,
  sqlFunctionShapeProblem,
  sqlFunctionSignature,
  type SqlFunctionParam,
} from "@/lib/sqlFunctions";
import {
  deleteSqlFunction,
  listSqlFunctions,
  saveSqlFunction,
  testSqlFunction,
  type SqlFunctionView,
} from "@/utils/sqlFunctions.functions";

const AS_GIVEN = "__as_given__";

/** The Query tab's time zone (lakehouse.tsx keeps it under this key), or none. */
function savedTimeZone(): string | undefined {
  try {
    return localStorage.getItem("lakehouse.timeZone") || undefined;
  } catch {
    return undefined;
  }
}

type Draft = {
  id: string | null;
  name: string;
  params: SqlFunctionParam[];
  body: string;
  returns: string | null;
  description: string;
};

const EMPTY: Draft = {
  id: null,
  name: "",
  params: [{ name: "", type: "any" }],
  body: "",
  returns: null,
  description: "",
};

function TypeSelect({
  value,
  onChange,
  label,
  allowAny = true,
  asGiven = false,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  allowAny?: boolean;
  asGiven?: boolean;
}) {
  const types = SQL_FUNCTION_TYPES.filter((t) => allowAny || t !== "any");
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-8 w-44 text-xs" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {asGiven && (
          <SelectItem value={AS_GIVEN} className="text-xs">
            as the body gives it
          </SelectItem>
        )}
        {types.map((t) => (
          <SelectItem key={t} value={t} className="font-mono text-xs">
            {t}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function SqlFunctionsDialog() {
  const { session } = useAuth();
  const { tokenRef, signedIn } = useTokenRef(session?.access_token);
  const listFn = useServerFn(listSqlFunctions);
  const saveFn = useServerFn(saveSqlFunction);
  const testFn = useServerFn(testSqlFunction);
  const deleteFn = useServerFn(deleteSqlFunction);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"functions" | "procedures" | "remote">("functions");
  const [fns, setFns] = useState<SqlFunctionView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState<SqlFunctionView | null>(null);
  const [values, setValues] = useState<string[]>([]);
  const [answer, setAnswer] = useState<{ value: string | null; type: string } | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const load = async () => {
    if (!tokenRef.current) return;
    try {
      setFns(await listFn({ data: { access_token: tokenRef.current } }));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
      setFns([]);
    }
  };
  useEffect(() => {
    if (open) void load();
    // load reads the token from a ref; open and signedIn are what change it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, signedIn]);

  const shape = draft
    ? sqlFunctionShapeProblem({
        name: draft.name.trim(),
        params: draft.params.map((p) => ({ name: p.name.trim(), type: p.type })),
        body: draft.body,
        returns: draft.returns,
      })
    : null;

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
          returns: draft.returns,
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

  const remove = async (f: SqlFunctionView) => {
    const ok = await confirmAsk({
      title: `Delete ${f.name}()?`,
      body: `Statements, SQL models and workflow steps that call ${f.name}() will stop working. Nothing else is changed.`,
      actionLabel: "Delete function",
    });
    if (!ok) return;
    try {
      await deleteFn({ data: { access_token: tokenRef.current, id: f.id } });
      toast.success(`${f.name}() deleted`);
      if (testing?.id === f.id) setTesting(null);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const startTest = (f: SqlFunctionView) => {
    setTesting(f);
    setValues(f.params.map(() => ""));
    setAnswer(null);
    setTestError(null);
  };

  const runTest = async () => {
    if (!testing) return;
    setBusy(true);
    setAnswer(null);
    setTestError(null);
    try {
      setAnswer(
        await testFn({
          data: {
            access_token: tokenRef.current,
            name: testing.name,
            values,
            // The zone the Query tab runs in, so a date function answers the same here.
            time_zone: savedTimeZone(),
          },
        }),
      );
    } catch (e) {
      setTestError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          title="Your own SQL functions, procedures and remote functions for the lakehouse"
        >
          <SquareFunction className="mr-1 h-4 w-4" /> Functions
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Your functions and procedures</DialogTitle>
        </DialogHeader>
        <div
          className="flex gap-1 border-b"
          role="tablist"
          aria-label="Functions, procedures or remote functions"
        >
          {(["functions", "procedures", "remote"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              className={`-mb-px border-b-2 px-3 py-1.5 text-xs font-medium ${
                tab === t
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => setTab(t)}
            >
              {t === "functions" ? "Functions" : t === "procedures" ? "Procedures" : "Remote"}
            </button>
          ))}
        </div>
        {tab === "procedures" ? (
          <ProceduresPanel open={open} />
        ) : tab === "remote" ? (
          <RemoteFunctionsPanel open={open} />
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              A function is a named expression over its parameters, like{" "}
              <code className="font-mono">net_amount(amount, tax_rate)</code> ={" "}
              <code className="font-mono">amount * (1 - tax_rate)</code>. Call it in your statements
              in the Query tab, in SQL models stored as tables and in workflow SQL steps. It reads
              only what it is given: no table, no SELECT inside it.
            </p>

            {draft ? (
              <div className="space-y-3 rounded-md border p-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium" htmlFor="fn-name">
                    Name
                  </label>
                  <Input
                    id="fn-name"
                    className="h-8 font-mono text-xs"
                    placeholder="net_amount"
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
                      <TypeSelect
                        value={p.type}
                        onChange={(type) => setParam(i, { type })}
                        label={`Parameter ${i + 1} type`}
                      />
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
                    disabled={draft.params.length >= SQL_FUNCTION_MAX_PARAMS}
                    onClick={() =>
                      setDraft({ ...draft, params: [...draft.params, { name: "", type: "any" }] })
                    }
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" /> Add parameter
                  </Button>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium" htmlFor="fn-body">
                    Body
                  </label>
                  <Textarea
                    id="fn-body"
                    className="min-h-20 font-mono text-xs"
                    placeholder="amount * (1 - tax_rate)"
                    value={draft.body}
                    onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    One expression, using the parameters by name; text in single quotes. Built-in
                    functions and your other functions may be called.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium">Returns</span>
                  <TypeSelect
                    value={draft.returns ?? AS_GIVEN}
                    onChange={(v) => setDraft({ ...draft, returns: v === AS_GIVEN ? null : v })}
                    label="Return type"
                    allowAny={false}
                    asGiven
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium" htmlFor="fn-description">
                    Description (optional)
                  </label>
                  <Input
                    id="fn-description"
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
                    {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />} Save function
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex justify-end">
                <Button size="sm" variant="outline" onClick={() => setDraft(EMPTY)}>
                  <Plus className="mr-1 h-4 w-4" /> New function
                </Button>
              </div>
            )}

            <div className="space-y-1.5">
              {error && <p className="text-xs text-destructive">{error}</p>}
              {fns === null ? (
                <Skeleton className="h-10 w-full" />
              ) : fns.length === 0 && !error ? (
                <p className="text-xs text-muted-foreground">No functions yet.</p>
              ) : (
                fns.map((f) => (
                  <div key={f.id} className="rounded-md border px-3 py-2 text-xs">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-mono font-medium">{sqlFunctionSignature(f)}</div>
                        <div className="truncate font-mono text-muted-foreground" title={f.body}>
                          = {f.body}
                        </div>
                        {f.description && (
                          <div className="mt-0.5 text-muted-foreground">{f.description}</div>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        aria-label={`Test ${f.name}()`}
                        onClick={() => startTest(f)}
                      >
                        <Play className="mr-1 h-3 w-3" /> Test
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        aria-label={`Edit ${f.name}()`}
                        onClick={() =>
                          setDraft({
                            id: f.id,
                            name: f.name,
                            params: f.params,
                            body: f.body,
                            returns: f.returns,
                            description: f.description ?? "",
                          })
                        }
                      >
                        Edit
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-destructive"
                        aria-label={`Delete ${f.name}()`}
                        onClick={() => void remove(f)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                    {testing?.id === f.id && (
                      <div className="mt-2 space-y-2 border-t pt-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {f.params.map((p, i) => (
                            <Input
                              key={p.name}
                              className="h-7 w-36 font-mono text-xs"
                              placeholder={p.type === "any" ? p.name : `${p.name} ${p.type}`}
                              aria-label={`Value for ${p.name}`}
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
                            aria-label={`Run ${f.name}()`}
                            onClick={() => void runTest()}
                          >
                            {busy ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null} Run
                          </Button>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Each value as SQL: 12.5, &apos;text&apos;, DATE &apos;2026-01-31&apos; or
                          NULL.
                        </p>
                        {answer && (
                          <p className="font-mono">
                            {f.name}(…) = {answer.value === null ? "NULL" : answer.value}{" "}
                            <span className="text-muted-foreground">{answer.type}</span>
                          </p>
                        )}
                        {testError && <p className="text-destructive">{testError}</p>}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
