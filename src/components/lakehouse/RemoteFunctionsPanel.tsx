// Lakehouse → Functions → Remote (SQL round 6): functions your statements
// call by name and an HTTPS endpoint answers. List, write, test and delete
// them. The shape (name, types, URL against the admin's hosts, header from a
// secret, limits) is checked here as you type and again by the server, which
// also checks the name is free and the secret resolves toward the host.
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Play, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { SecretHeaderValue } from "@/components/secrets/SecretHeaderValue";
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
import { useAuth } from "@/hooks/use-auth";
import { useTokenRef } from "@/hooks/use-token-ref";
import {
  REMOTE_FUNCTION_BATCH,
  REMOTE_FUNCTION_CACHE_HOURS,
  REMOTE_FUNCTION_TIMEOUT_S,
  REMOTE_FUNCTIONS_OFF,
  remoteFunctionShapeProblem,
  remoteFunctionSignature,
} from "@/lib/remoteFunctions";
import {
  SQL_FUNCTION_MAX_PARAMS,
  SQL_FUNCTION_TYPES,
  type SqlFunctionParam,
} from "@/lib/sqlFunctions";
import {
  deleteRemoteFunction,
  listRemoteFunctions,
  saveRemoteFunction,
  type RemoteFunctionList,
  type RemoteFunctionView,
} from "@/utils/remoteFunctions.functions";
import { testSqlFunction } from "@/utils/sqlFunctions.functions";

const TYPES = SQL_FUNCTION_TYPES.filter((t) => t !== "any");

type Draft = {
  id: string | null;
  name: string;
  params: SqlFunctionParam[];
  returns: string;
  url: string;
  headerName: string;
  headerValue: string;
  batchSize: number;
  timeoutSeconds: number;
  cacheHours: number;
  description: string;
};

const EMPTY: Draft = {
  id: null,
  name: "",
  params: [{ name: "", type: "VARCHAR" }],
  returns: "VARCHAR",
  url: "https://",
  headerName: "Authorization",
  headerValue: "",
  batchSize: REMOTE_FUNCTION_BATCH.default,
  timeoutSeconds: REMOTE_FUNCTION_TIMEOUT_S.default,
  cacheHours: REMOTE_FUNCTION_CACHE_HOURS.default,
  description: "",
};

function savedTimeZone(): string | undefined {
  try {
    return localStorage.getItem("lakehouse.timeZone") || undefined;
  } catch {
    return undefined;
  }
}

function hostOfUrl(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function TypeSelect({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-8 w-44 text-xs" aria-label={label}>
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
  );
}

function NumberBox({
  id,
  label,
  value,
  onChange,
  hint,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (n: number) => void;
  hint: string;
}) {
  return (
    <div className="space-y-1">
      <label className="text-xs font-medium" htmlFor={id}>
        {label}
      </label>
      <Input
        id={id}
        type="number"
        className="h-8 text-xs"
        value={Number.isFinite(value) ? value : ""}
        onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
      />
      <p className="text-[11px] text-muted-foreground">{hint}</p>
    </div>
  );
}

export function RemoteFunctionsPanel({ open }: { open: boolean }) {
  const { session } = useAuth();
  const { tokenRef, signedIn } = useTokenRef(session?.access_token);
  const listFn = useServerFn(listRemoteFunctions);
  const saveFn = useServerFn(saveRemoteFunction);
  const deleteFn = useServerFn(deleteRemoteFunction);
  const testFn = useServerFn(testSqlFunction);
  const [list, setList] = useState<RemoteFunctionList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState<RemoteFunctionView | null>(null);
  const [values, setValues] = useState<string[]>([]);
  const [answer, setAnswer] = useState<{ value: string | null; type: string } | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const load = async () => {
    if (!tokenRef.current) return;
    try {
      setList(await listFn({ data: { access_token: tokenRef.current } }));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
      setList({ functions: [], hosts: [], max_rows: 0 });
    }
  };
  useEffect(() => {
    if (open) void load();
    // load reads the token from a ref; open and signedIn are what change it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, signedIn]);

  const hosts = list?.hosts ?? [];
  const shape = draft
    ? remoteFunctionShapeProblem(
        {
          name: draft.name.trim(),
          params: draft.params.map((p) => ({ name: p.name.trim(), type: p.type })),
          returns: draft.returns,
          url: draft.url.trim(),
          headerName: draft.headerName.trim() || null,
          headerValue: draft.headerValue.trim() || null,
          batchSize: draft.batchSize,
          timeoutSeconds: draft.timeoutSeconds,
          cacheHours: draft.cacheHours,
        },
        hosts,
      )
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
          returns: draft.returns,
          url: draft.url.trim(),
          header_name: draft.headerName.trim() || null,
          header_value: draft.headerValue.trim() || null,
          batch_size: draft.batchSize,
          timeout_seconds: draft.timeoutSeconds,
          cache_hours: draft.cacheHours,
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

  const remove = async (f: RemoteFunctionView) => {
    const ok = await confirmAsk({
      title: `Delete ${f.name}()?`,
      body: `Statements and workflow steps that call ${f.name}() will stop working. Answers it kept are no longer used. Nothing else is changed.`,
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

  const runTest = async (f: RemoteFunctionView) => {
    setBusy(true);
    setAnswer(null);
    setTestError(null);
    try {
      setAnswer(
        await testFn({
          data: {
            access_token: tokenRef.current,
            name: f.name,
            values,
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
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        A remote function is called by name in your statements, like{" "}
        <code className="font-mono">score_lead(company, employees)</code>, and answered by an HTTPS
        endpoint you name. The rows it is asked about are sent in batches as{" "}
        <code className="font-mono">{'{"function": …, "rows": [[…], …]}'}</code>; the endpoint
        answers <code className="font-mono">{'{"results": […]}'}</code>, one value per row, in
        order. The values leave this platform, so send only what that endpoint may see.
      </p>
      {list && (
        <p className="text-xs text-muted-foreground" data-testid="remote-hosts">
          {hosts.length ? (
            <>
              Hosts this instance allows: <span className="font-mono">{hosts.join(", ")}</span> · up
              to {list.max_rows.toLocaleString()} values per statement.
            </>
          ) : (
            <span className="text-amber-600 dark:text-amber-400">{REMOTE_FUNCTIONS_OFF}</span>
          )}
        </p>
      )}

      {draft ? (
        <div className="space-y-3 rounded-md border p-3">
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="remote-name">
              Name
            </label>
            <Input
              id="remote-name"
              className="h-8 font-mono text-xs"
              placeholder="score_lead"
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
                setDraft({ ...draft, params: [...draft.params, { name: "", type: "VARCHAR" }] })
              }
            >
              <Plus className="mr-1 h-3.5 w-3.5" /> Add parameter
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium">Returns</span>
            <TypeSelect
              value={draft.returns}
              onChange={(returns) => setDraft({ ...draft, returns })}
              label="Returns"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="remote-url">
              URL
            </label>
            <Input
              id="remote-url"
              className="h-8 font-mono text-xs"
              placeholder="https://scoring.example.com/lead"
              value={draft.url}
              onChange={(e) => setDraft({ ...draft, url: e.target.value })}
            />
            <p className="text-[11px] text-muted-foreground">
              HTTPS, on one of the hosts above. It must answer itself: a redirect is refused.
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
            <div className="space-y-1">
              <label className="text-xs font-medium" htmlFor="remote-header">
                Header
              </label>
              <Input
                id="remote-header"
                className="h-8 font-mono text-xs"
                placeholder="Authorization"
                value={draft.headerName}
                onChange={(e) => setDraft({ ...draft, headerName: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <span className="text-xs font-medium">Header value</span>
              <SecretHeaderValue
                headerName={draft.headerName}
                value={draft.headerValue}
                onChange={(headerValue) => setDraft({ ...draft, headerValue })}
                destination={draft.url}
                index={0}
                textPlaceholder="Bearer {{secret:NAME}}"
              />
              <p className="text-[11px] text-muted-foreground">
                From a saved secret, sent only to this URL&apos;s host. Leave both empty for an
                endpoint that needs no credential.
              </p>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <NumberBox
              id="remote-batch"
              label="Rows per request"
              value={draft.batchSize}
              onChange={(batchSize) => setDraft({ ...draft, batchSize })}
              hint={`${REMOTE_FUNCTION_BATCH.min} to ${REMOTE_FUNCTION_BATCH.max.toLocaleString()}.`}
            />
            <NumberBox
              id="remote-timeout"
              label="Wait for an answer (seconds)"
              value={draft.timeoutSeconds}
              onChange={(timeoutSeconds) => setDraft({ ...draft, timeoutSeconds })}
              hint={`Per request, ${REMOTE_FUNCTION_TIMEOUT_S.min} to ${REMOTE_FUNCTION_TIMEOUT_S.max}.`}
            />
            <NumberBox
              id="remote-cache"
              label="Keep answers (hours)"
              value={draft.cacheHours}
              onChange={(cacheHours) => setDraft({ ...draft, cacheHours })}
              hint="The same row is not sent again for this long; 0 asks every time."
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="remote-description">
              Description (optional)
            </label>
            <Input
              id="remote-description"
              className="h-8 text-xs"
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
          </div>
          {shape && (draft.name || draft.url !== "https://") && (
            <p className="text-xs text-destructive">{shape}</p>
          )}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button size="sm" disabled={busy || !!shape} onClick={() => void save()}>
              {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />} Save remote function
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            disabled={!hosts.length}
            onClick={() => setDraft(EMPTY)}
          >
            <Plus className="mr-1 h-4 w-4" /> New remote function
          </Button>
        </div>
      )}

      <div className="space-y-1.5">
        {error && <p className="text-xs text-destructive">{error}</p>}
        {list === null ? (
          <Skeleton className="h-10 w-full" />
        ) : list.functions.length === 0 && !error ? (
          <p className="text-xs text-muted-foreground">No remote functions yet.</p>
        ) : (
          list.functions.map((f) => (
            <div key={f.id} className="rounded-md border px-3 py-2 text-xs">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="font-mono font-medium">{remoteFunctionSignature(f)}</div>
                  <div className="text-muted-foreground">
                    {hostOfUrl(f.url)} · {f.batch_size.toLocaleString()} rows per request ·{" "}
                    {f.cache_hours ? `answers kept ${f.cache_hours} h` : "asks every time"}
                    {f.description ? ` · ${f.description}` : ""}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  aria-label={`Test ${f.name}()`}
                  onClick={() => {
                    setTesting(f);
                    setValues(f.params.map(() => ""));
                    setAnswer(null);
                    setTestError(null);
                  }}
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
                      returns: f.returns,
                      url: f.url,
                      headerName: f.header_name ?? "",
                      headerValue: f.header_value ?? "",
                      batchSize: f.batch_size,
                      timeoutSeconds: f.timeout_seconds,
                      cacheHours: f.cache_hours,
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
                    {f.params.map((x, i) => (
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
                      aria-label={`Call it: ${f.name}()`}
                      onClick={() => void runTest(f)}
                    >
                      {busy ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null} Call it
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Each value as SQL: 12.5, &apos;text&apos;, DATE &apos;2026-01-31&apos; or NULL.
                    The call goes to the endpoint, like a statement&apos;s.
                  </p>
                  {answer && (
                    <p className="font-mono">
                      = {answer.value === null ? "NULL" : answer.value}{" "}
                      <span className="text-muted-foreground">({answer.type})</span>
                    </p>
                  )}
                  {testError && (
                    <p className="whitespace-pre-wrap rounded-md bg-red-500/10 p-2 font-mono text-[11px] text-red-500">
                      {testError}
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
