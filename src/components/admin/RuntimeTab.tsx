// Admin UI for the Developer-workspace server runtime (/admin/runtime).
// Superadmins enable it, tune limits + the egress allowlist, and grant access —
// no environment editing required.
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AlertTriangle,
  Boxes,
  Cpu,
  Database,
  KeyRound,
  Loader2,
  Plus,
  Power,
  Sparkles,
  Trash2,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { VectorStorePanel } from "@/components/admin/VectorStorePanel";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { normalizeEgressHost, normalizeEgressIp } from "@/utils/notebookRuntime/egress";
import { useTokenRef } from "@/hooks/use-token-ref";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  nbRuntimeAddGrant,
  nbRuntimeGetState,
  nbRuntimePreflight,
  nbRuntimeRemoveGrant,
  nbRuntimeUpdateSettings,
  type EnvBackedSetting,
  type NbRuntimeSettings,
  type NbRuntimeState,
  type PreflightCheck,
  type ServingEnvView,
  type SettingSource,
} from "@/utils/notebookRuntimeAdmin.functions";
import { settingsPatch } from "@/lib/runtimeSettingsPatch";
import { durationWords } from "@/lib/statementRun";
import { reportFailure } from "@/lib/silentFailureNet";
import { RUNTIME_TABS } from "./runtimeTabs";
import { RuntimeTabId } from "./runtimeTabs";
import { DefaultModelCard } from "./DefaultModelCard";

/**
 * What to say when the schema refuses a save.
 *
 * A rejected save used to show nothing at all: the validator throws before the
 * handler runs, the promise rejected into the console, and the page sat there
 * looking saved. On a form of thirty numbers, "invalid input" is not an answer
 * either - the field has to be named, so this digs the issues out of the zod
 * payload and reads the column name back as words.
 */
function refusalMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  try {
    const issues = JSON.parse(raw) as { path?: (string | number)[]; message?: string }[];
    if (Array.isArray(issues) && issues.length > 0) {
      return issues
        .slice(0, 3)
        .map((i) => {
          const field = (i.path ?? []).join(".").replace(/_/g, " ") || "A value";
          return `${field}: ${i.message ?? "not allowed"}`;
        })
        .join("; ");
    }
  } catch {
    // Not a zod payload. The plain message is the best there is.
  }
  return raw || "The settings could not be saved";
}

/** Where a setting's value comes from, as a field says it (R550). */
type FieldSource = {
  source: SettingSource;
  envName: string;
  /** The value without the one saved here: what Reset puts back. */
  fallback: number;
  /** Reset was pressed and is not saved yet. */
  resetPending: boolean;
  onReset: () => void;
  /** How a person reads the fallback, where a bare number is not it (seconds). */
  words?: (n: number) => string;
};

function SourceLine({ s, fallbackFrom }: { s: FieldSource; fallbackFrom: "env" | "default" }) {
  // FOUND IN THE UI TEST (R550): "the built-in 2000000", unformatted.
  // FOUND IN THE R699 UI TEST: "Reset to the built-in 7200", meaning 2 hours.
  const n = s.words ? s.words(s.fallback) : s.fallback.toLocaleString();
  const back = fallbackFrom === "env" ? `${n} from ${s.envName}` : `the built-in ${n}`;
  if (s.resetPending) {
    return <p className="text-[10px] text-amber-700 dark:text-amber-400">Reset on save: {back}</p>;
  }
  if (s.source === "saved") {
    return (
      <p className="text-[10px] text-muted-foreground">
        Saved here ·{" "}
        <button
          type="button"
          onClick={s.onReset}
          className="underline underline-offset-2 hover:text-foreground"
        >
          Reset
        </button>{" "}
        to {back}
      </p>
    );
  }
  return (
    <p className="text-[10px] text-muted-foreground">
      {s.source === "env" ? `From ${s.envName} in the server's environment` : "Built in"}
    </p>
  );
}

/**
 * Serving and cluster settings only the server's environment sets (R550):
 * shown with the value in force, never edited here.
 */
function ServingEnvPanel({ view }: { view: ServingEnvView }) {
  return (
    <div className="space-y-2 rounded-lg border border-border/60 p-3">
      <p className="text-sm font-medium">Set in the server&apos;s environment</p>
      <p className="text-xs text-muted-foreground">
        Where models are served, and which nodes a GPU sandbox lands on. These decide the Kubernetes
        namespace, service account and image the app deploys with, so they are set with the cluster
        by the installer, Helm or Terraform, not on this page: change them in the server&apos;s
        environment and restart.
        {view.backend === "sandbox"
          ? " Warm endpoints run as sandboxes; ML_SERVING_BACKEND=kserve serves them on KServe."
          : ""}
      </p>
      {view.problems.length ? (
        <ul className="list-disc space-y-0.5 pl-4 text-xs text-destructive">
          {view.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <tbody>
            {view.rows.map((r) => (
              <tr key={r.name} className="border-t border-border/60">
                <td className="py-1 pr-3 font-mono text-[11px]">{r.name}</td>
                <td className="break-all py-1 pr-3">{r.value}</td>
                <td className="whitespace-nowrap py-1 text-muted-foreground">
                  {r.fromEnv ? "set" : "built in"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** A value the server's environment sets, which wins over the field above it (R645, R647). */
function PinnedNote({ text }: { text: string }) {
  return <p className="text-[10px] text-amber-600 dark:text-amber-500">{text}</p>;
}

function NumberField({
  label,
  value,
  onChange,
  hint,
  warn,
  step,
  source,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  hint?: string;
  /** Decimal knobs say so, or the browser marks every fraction invalid. */
  step?: number;
  /** Shown when the value exceeds what this host reports — advice, not a block. */
  warn?: string | null;
  /** For a setting the server's environment may also set: where its value comes from. */
  source?: FieldSource & { fallbackFrom: "env" | "default" };
}) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Input
        aria-label={label}
        type="number"
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className={`h-8 ${warn ? "border-amber-500/60" : ""}`}
      />
      {source ? <SourceLine s={source} fallbackFrom={source.fallbackFrom} /> : null}
      {warn ? (
        <p className="text-[10px] text-amber-600 dark:text-amber-500">{warn}</p>
      ) : hint ? (
        <p className="text-[10px] text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

/**
 * A DuckDB memory-limit string ("2GB", "512MB", "1.5 GiB") as GB, or null when
 * it is not parseable — in which case the capacity readout stays hidden rather
 * than guessing. Bare numbers are GB, matching how the field is documented.
 */
function memoryLimitGb(raw: string): number | null {
  const m = /^\s*([\d.]+)\s*([kmgt])?i?b?\s*$/i.exec(raw ?? "");
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const perUnit: Record<string, number> = { k: 1 / 1024 ** 2, m: 1 / 1024, g: 1, t: 1024 };
  return n * (perUnit[(m[2] ?? "g").toLowerCase()] ?? 1);
}

export function RuntimeTab({
  token,
  tab,
  onTabChange,
}: {
  token: string;
  /** Controlled tab, when the route keeps it in the URL. */
  tab?: RuntimeTabId;
  onTabChange?: (tab: RuntimeTabId) => void;
}) {
  const { tokenRef, signedIn } = useTokenRef(token);
  const [localTab, setLocalTab] = useState<RuntimeTabId>(tab ?? "runtime");
  const activeTab = tab ?? localTab;
  const changeTab = (next: RuntimeTabId) => {
    setLocalTab(next);
    onTabChange?.(next);
  };
  const getStateFn = useServerFn(nbRuntimeGetState);
  const updateFn = useServerFn(nbRuntimeUpdateSettings);
  const addGrantFn = useServerFn(nbRuntimeAddGrant);
  const removeGrantFn = useServerFn(nbRuntimeRemoveGrant);

  const [state, setState] = useState<NbRuntimeState | null>(null);
  const [form, setForm] = useState<NbRuntimeSettings | null>(null);
  // Settings whose saved value Reset clears on the next save (R550).
  const [reset, setReset] = useState<ReadonlySet<string>>(new Set());
  const [egressText, setEgressText] = useState("");
  const [fallbackText, setFallbackText] = useState("");
  // Lines the allow-list renderer will drop. Uses the SAME functions that do the
  // dropping, so the warning cannot disagree with the behaviour.
  //
  // BOTH of them, which is the whole subtlety: the list is rendered into two
  // files — hostnames into allowed_domains, addresses into allowed_ips — so an entry is
  // only really discarded when neither claims it. Checking normalizeEgressHost
  // alone (as this did) reported every IP as ignored, including the self-hosted
  // MinIO address that the address list was added to support and that the proxy was
  // already honouring. A security control that under-reports its own coverage
  // sends operators looking for a problem that is not there.
  const rejectedEgress = egressText
    .split("\n")
    .map((s) => s.trim())
    .filter(
      (s) =>
        s && !s.startsWith("#") && normalizeEgressHost(s) === null && normalizeEgressIp(s) === null,
    );
  // Worker processes, reported by the server rather than derived from the CPU
  // count — WEB_CONCURRENCY and a container's CPU quota both move it.
  const workers = state?.host?.workers ?? 1;
  const lakehousePerWorkerGb = form ? memoryLimitGb(form.lakehouse_memory_limit) : null;
  const lakehouseTotalGb =
    lakehousePerWorkerGb === null ? null : lakehousePerWorkerGb * Math.max(1, workers);
  const lakehouseOverHost =
    lakehouseTotalGb !== null && !!state?.host && lakehouseTotalGb > state.host.totalMemMb / 1024;
  const [saving, setSaving] = useState(false);
  // The form is ONE object across every tab; whether anything on any tab has
  // changed since the last load is one comparison, and the save bar says so —
  // otherwise a change made three tabs ago is invisible from where you stand.
  // Only what changed is saved (R550), so "unsaved" is whether there is any.
  const egressChanged = !!state && egressText !== state.settings.egress_allowlist.join("\n");
  const fallbackChanged =
    !!state && fallbackText !== (state.settings.gateway_fallback_models ?? []).join("\n");
  const patch =
    state && form
      ? settingsPatch(
          state.settings as unknown as Record<string, unknown>,
          form as unknown as Record<string, unknown>,
          reset,
        )
      : {};
  const dirty =
    !!state && !!form && (Object.keys(patch).length > 0 || egressChanged || fallbackChanged);
  const [grantType, setGrantType] = useState<"user" | "group">("group");
  const [grantId, setGrantId] = useState("");
  const [busyGrant, setBusyGrant] = useState(false);
  const preflightFn = useServerFn(nbRuntimePreflight);
  const [checks, setChecks] = useState<PreflightCheck[] | null>(null);
  const [checking, setChecking] = useState(false);
  // Why the runtime state could not be read, or null. MEASURED: without this a
  // failed read raised a toast and left `state` null, so the gate below showed
  // two skeletons for ever — and once the toast expired there was no error and
  // no retry anywhere, on the page that governs whether the Python runtime is
  // enabled and who may use it.
  const [loadError, setLoadError] = useState<string | null>(null);

  // Read on opening the page (and after a save), not when the session
  // refreshes (R125): that put the saved settings back over every unsaved
  // field on every tab, and the save bar then said there was nothing to save.
  const load = useCallback(() => {
    setLoadError(null);
    getStateFn({ data: { access_token: tokenRef.current } })
      .then((res) => {
        if (!res.ok) {
          toast.error(res.error);
          setLoadError(res.error);
          return;
        }
        setState(res);
        setForm(res.settings);
        setReset(new Set());
        setEgressText(res.settings.egress_allowlist.join("\n"));
        setFallbackText((res.settings.gateway_fallback_models ?? []).join("\n"));
      })
      .catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : "Could not reach the server";
        toast.error(msg);
        setLoadError(msg);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getStateFn, signedIn]);

  useEffect(() => {
    load();
  }, [load]);

  if (loadError !== null) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-dashed border-destructive/40 p-8 text-center"
      >
        <p className="text-sm text-destructive">
          The runtime settings could not be loaded — {loadError}.
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          The runtime&rsquo;s current configuration is unchanged and still in force; this page just
          cannot read it right now.
        </p>
        <Button variant="outline" size="sm" className="mt-3" onClick={load}>
          Try again
        </Button>
      </div>
    );
  }

  if (!state || !form) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const set = <K extends keyof NbRuntimeSettings>(k: K, v: NbRuntimeSettings[K]) => {
    setForm((f) => (f ? { ...f, [k]: v } : f));
    // Typing a value after Reset means that value, not the reset.
    setReset((r) => {
      if (!r.has(k)) return r;
      const next = new Set(r);
      next.delete(k);
      return next;
    });
  };
  // Where a setting the environment may also set takes its value from.
  const src = (k: EnvBackedSetting): NonNullable<Parameters<typeof NumberField>[0]["source"]> => ({
    source: state.sources[k],
    envName: state.envNames[k],
    fallback: state.fallbacks[k],
    fallbackFrom: state.fallbackSources[k] === "env" ? "env" : "default",
    resetPending: reset.has(k),
    onReset: () => {
      setForm((f) => (f ? { ...f, [k]: state.fallbacks[k] } : f));
      setReset((r) => new Set(r).add(k));
    },
  });

  async function save() {
    if (!form) return;
    setSaving(true);
    const egress_allowlist = egressText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const gateway_fallback_models = fallbackText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      // Only what changed (R550): a save never writes a value it did not touch
      // over the one the server's environment sets.
      const res = await updateFn({
        data: {
          access_token: token,
          ...(patch as Partial<NbRuntimeSettings>),
          ...(egressChanged ? { egress_allowlist } : {}),
          ...(fallbackChanged ? { gateway_fallback_models } : {}),
        },
      });
      if (!res.ok) return toast.error(res.error);

      // Saving the list and APPLYING it to the proxy are different things, and
      // the old behaviour silently did only the first. Say which happened.
      const eg = res.egress;
      if (!eg) {
        toast.success("Runtime settings saved");
      } else if (eg.pulled) {
        toast.success(
          `Runtime settings saved — the egress proxy picks up the list (${eg.hosts} hosts) within a minute`,
        );
      } else if (eg.applied) {
        toast.success(`Runtime settings saved — egress applied (${eg.hosts} hosts)`);
      } else {
        toast.warning(
          eg.pendingRestart ? "Saved — egress pending proxy restart" : "Saved — egress NOT applied",
          { description: eg.reason, duration: 12000 },
        );
      }
      load();
    } catch (e) {
      toast.error(refusalMessage(e));
    } finally {
      setSaving(false);
    }
  }

  async function runPreflight() {
    if (!form) return;
    setChecking(true);
    try {
      const res = await preflightFn({
        data: { access_token: token, backend: form.backend as "docker" | "k8s" | "ecs" | "e2b" },
      });
      if (!res.ok) return toast.error(res.error);
      setChecks(res.checks);
    } catch (e) {
      reportFailure("run the preflight check", e);
    } finally {
      setChecking(false);
    }
  }

  async function addGrant() {
    if (!grantId) return;
    setBusyGrant(true);
    try {
      const res = await addGrantFn({
        data: { access_token: token, principal_type: grantType, principal_id: grantId },
      });
      if (!res.ok) return toast.error(res.error);
      setGrantId("");
      load();
    } catch (e) {
      reportFailure("add the grant", e);
    } finally {
      setBusyGrant(false);
    }
  }

  async function removeGrant(id: string) {
    const res = await removeGrantFn({ data: { access_token: token, id } });
    if (!res.ok) return toast.error(res.error);
    load();
  }

  const targets = grantType === "group" ? state.groups : state.users;

  return (
    <div className="space-y-5">
      {!state.secretConfigured && (
        <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <p>
            <strong>Runtime not fully set up yet.</strong> Enabling it below mints a signing secret
            automatically — no env var needed. To actually start kernels you also need the runtime
            services running (<code>docker compose up -d --build</code>). Only set{" "}
            <code>NOTEBOOK_RUNTIME_SECRET</code> yourself if you run replicas that don&apos;t share
            a database. See docs/DEVELOPER_WORKSPACE_RUNTIME.md.
          </p>
        </div>
      )}

      <Tabs value={activeTab} onValueChange={(v) => changeTab(v as RuntimeTabId)}>
        <TabsList className="h-auto flex-wrap justify-start gap-1">
          {RUNTIME_TABS.map((t) => (
            <TabsTrigger key={t.id} value={t.id} className="gap-1.5">
              <t.icon className="h-3.5 w-3.5" />
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>

        {/* Turn it on, choose where kernels run, prove it can start one. */}
        <TabsContent value="runtime" className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Switch the runtime on, choose where kernels run, and check that it can actually start
            one.
          </p>
          <div className="space-y-3 rounded-lg border border-border/60 p-3">
            <label className="flex items-center justify-between gap-3">
              <span>
                <span className="block text-sm font-medium">Enable server runtime</span>
                <span className="block text-xs text-muted-foreground">
                  Allow Developer-workspace notebooks to launch server kernels.
                </span>
              </span>
              <Switch
                checked={form.server_runtime_enabled}
                onCheckedChange={(v) => set("server_runtime_enabled", v)}
              />
            </label>
            {/* The server's variables win over these three fields (R647). */}
            {state?.runtimeEnv.enabled != null && (
              <PinnedNote
                text={`The server turns the runtime ${state.runtimeEnv.enabled ? "on" : "off"} (NOTEBOOK_RUNTIME_ENABLED), whatever this switch says.`}
              />
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs">Backend</Label>
                <Select value={form.backend} onValueChange={(v) => set("backend", v)}>
                  <SelectTrigger aria-label="Backend" className="h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="docker">Docker — needs Docker on this host</SelectItem>
                    <SelectItem value="k8s">Kubernetes — needs app running in-cluster</SelectItem>
                    <SelectItem value="ecs">Amazon ECS (Fargate) — set up by deploy/aws</SelectItem>
                    <SelectItem value="e2b">E2B — not implemented yet</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-muted-foreground">
                  Selecting a backend does <strong>not</strong> install anything — it only chooses
                  which API the orchestrator calls. Run the preflight below to confirm it can
                  actually launch kernels here.
                </p>
                {state?.runtimeEnv.backend && (
                  <PinnedNote
                    text={`The server sets ${state.runtimeEnv.backend} (NOTEBOOK_RUNTIME_BACKEND), which kernels use whatever is chosen here.`}
                  />
                )}
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Kernel image</Label>
                <Input
                  aria-label="Kernel image"
                  value={form.default_image}
                  onChange={(e) => set("default_image", e.target.value)}
                  className="h-8"
                />
                {state?.runtimeEnv.image && (
                  <PinnedNote
                    text={`The server sets ${state.runtimeEnv.image} (NOTEBOOK_RUNTIME_IMAGE), which kernels start from whatever is entered here. On Docker Compose that is this release's kernel image.`}
                  />
                )}
              </div>
            </div>
          </div>
          {/* Preflight — probes the selected backend instead of failing later. */}
          <div className="space-y-2 rounded-lg border border-border/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-medium">Backend readiness</p>
                <p className="text-xs text-muted-foreground">
                  Checks whether the selected backend can actually start a kernel right now.
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={runPreflight}
                disabled={checking}
              >
                {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Run preflight
              </Button>
            </div>
            {checks && (
              <ul className="space-y-1 pt-1">
                {checks.map((c) => (
                  <li key={c.name} className="flex items-start gap-2 text-xs">
                    <span
                      className={cn(
                        "mt-0.5 inline-block h-2 w-2 shrink-0 rounded-full",
                        c.status === "pass"
                          ? "bg-emerald-500"
                          : c.status === "warn"
                            ? "bg-amber-500"
                            : "bg-destructive",
                      )}
                    />
                    <span className="min-w-0">
                      <span className="font-medium">{c.name}</span>{" "}
                      <span className="text-muted-foreground">— {c.detail}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </TabsContent>

        {/* How many kernels, how big, how long, and what they may reach. */}
        <TabsContent value="sandboxes" className="space-y-4">
          <p className="text-xs text-muted-foreground">
            How many kernels may run at once, how much of the machine each may take, how long one
            lives, and what it may reach.
          </p>
          {/* Limits */}
          <div className="space-y-3 rounded-lg border border-border/60 p-3">
            <p className="text-sm font-medium">Limits</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <NumberField
                label="Max sessions / user"
                value={form.max_sessions_per_user}
                onChange={(n) => set("max_sessions_per_user", n)}
              />
              <NumberField
                label="Max sessions (total)"
                value={form.max_sessions_total}
                onChange={(n) => set("max_sessions_total", n)}
              />
              <NumberField
                label="Cell timeout (s)"
                value={form.cell_timeout_seconds}
                onChange={(n) => set("cell_timeout_seconds", n)}
                hint="A cell running longer is stopped. Applies to notebooks opened after saving."
                // The server's variable wins over this field (R645): say so,
                // rather than let a saved value look like it took effect.
                warn={
                  state?.cellTimeoutEnvSeconds
                    ? `The server sets ${state.cellTimeoutEnvSeconds} s (NOTEBOOK_CELL_TIMEOUT_SECONDS), which cells keep while it is set.`
                    : null
                }
              />
              <NumberField
                label="Idle TTL (min)"
                value={form.idle_ttl_minutes}
                onChange={(n) => set("idle_ttl_minutes", n)}
              />
              <NumberField
                label="Session max (min)"
                value={form.session_max_minutes}
                onChange={(n) => set("session_max_minutes", n)}
              />
              <div />
              <NumberField
                label="Interactive CPU"
                value={Number(form.cpu_limit)}
                onChange={(n) => set("cpu_limit", String(n))}
                hint="cores"
              />
              <NumberField
                label="Interactive memory (MB)"
                value={form.mem_limit_mb}
                onChange={(n) => set("mem_limit_mb", n)}
                warn={
                  state?.host && form.mem_limit_mb > state.host.totalMemMb
                    ? `More than this host's ${(state.host.totalMemMb / 1024).toFixed(1)} GB`
                    : null
                }
              />
              <div />
              <NumberField
                label="Batch CPU"
                value={Number(form.batch_cpu_limit)}
                onChange={(n) => set("batch_cpu_limit", String(n))}
                hint="cores"
                warn={
                  state?.host && Number(form.batch_cpu_limit) > state.host.cpus
                    ? `More than the ${state.host.cpus} CPU this host reports`
                    : null
                }
              />
              <NumberField
                label="Batch memory (MB)"
                value={form.batch_mem_limit_mb}
                onChange={(n) => set("batch_mem_limit_mb", n)}
                warn={
                  state?.host && form.batch_mem_limit_mb > state.host.totalMemMb
                    ? `More than this host's ${(state.host.totalMemMb / 1024).toFixed(1)} GB`
                    : null
                }
              />
              <NumberField
                label="Batch max (min)"
                value={form.batch_max_minutes}
                onChange={(n) => set("batch_max_minutes", n)}
              />
              <NumberField
                label="Sandbox scratch (MB)"
                value={form.sandbox_tmpfs_mb}
                onChange={(n) => set("sandbox_tmpfs_mb", n)}
                hint="~/.local + ~/work per sandbox"
                warn={
                  form.sandbox_tmpfs_mb < 1024
                    ? "Under 1 GB, a pipeline using both the SQL transform and a lakehouse node can run out mid-install"
                    : null
                }
              />
            </div>
          </div>

          {/* Egress */}
          <div className="space-y-2 rounded-lg border border-border/60 p-3">
            <p className="text-sm font-medium">Egress allowlist</p>
            <p className="text-xs text-muted-foreground">
              Hosts kernels may reach, one per line. Everything else is denied. Saving applies the
              list to the egress proxy, and says so if it could not. PyPI (pypi.org,
              files.pythonhosted.org) and duckdb.org are always allowed, because pipelines install
              packages and DuckDB extensions as they run, and so is the lakehouse&apos;s object
              store.
            </p>
            <p className="text-xs text-muted-foreground">
              A host covers its subdomains too, except a shared domain where anyone can have a site,
              such as github.io or s3.amazonaws.com: that covers only itself, so list each site (for
              example my-bucket.s3.eu-west-1.amazonaws.com). An IP address is reached on ports 80,
              443, 9000 and 19000.
            </p>
            <Textarea
              aria-label="Egress allowlist"
              value={egressText}
              onChange={(e) => setEgressText(e.target.value)}
              rows={5}
              className="font-mono text-xs"
            />
            {/*
              SAY WHICH LINES WILL BE DISCARDED. The list is normalised into two
              files — hostnames into allowed_domains, addresses into allowed_ips — and
              anything neither file can take is dropped. Until this warning existed
              that happened silently: an operator typed a typo, watched it save, and
              believed egress to it was permitted. It was not, and nothing said so.
              Rejecting an entry correctly is only half the job on a security
              control; the other half is telling the person who typed it — and not
              crying wolf over entries that ARE being honoured.
            */}
            {rejectedEgress.length > 0 && (
              <p className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                Ignored — neither a hostname nor an IP address:{" "}
                <span className="font-mono">{rejectedEgress.join(", ")}</span>. A hostname matches
                that domain and its subdomains; an IP address is matched exactly.
              </p>
            )}
          </div>
        </TabsContent>

        {/* Capacity for the lakehouse, pipelines and monitors; the Spark engine. */}
        <TabsContent value="data" className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Capacity for the lakehouse engine, pipeline runs and data monitors — and where a
            pipeline on the Spark engine gets its cluster.
          </p>
          <div className="space-y-3 rounded-lg border border-border/60 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-medium">Data platform</p>
              {state?.host && (
                <p className="text-[11px] text-muted-foreground">
                  This host reports{" "}
                  <span className="font-medium text-foreground">{state.host.cpus} CPU</span> and{" "}
                  <span className="font-medium text-foreground">
                    {(state.host.totalMemMb / 1024).toFixed(1)} GB
                  </span>{" "}
                  RAM
                </p>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Nothing here is capped by the application — a bigger machine can be used in full.
              Values above what the host reports are flagged but still allowed, because a
              container&apos;s view of its host is not always the whole story.
            </p>

            <p className="text-xs font-medium text-muted-foreground">Lakehouse query engine</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label className="text-xs">Memory limit</Label>
                <Input
                  aria-label="Memory limit"
                  value={form.lakehouse_memory_limit}
                  onChange={(e) => set("lakehouse_memory_limit", e.target.value)}
                  placeholder="2GB"
                  className="h-8"
                />
                <p className="text-[10px] text-muted-foreground">
                  e.g. 48GB. Queries past it spill to disk rather than failing.
                </p>
              </div>
              <NumberField
                label="Threads"
                value={form.lakehouse_threads}
                onChange={(n) => set("lakehouse_threads", n)}
                source={src("lakehouse_threads")}
                hint="per query engine"
                warn={
                  state?.host && form.lakehouse_threads > state.host.cpus
                    ? `More than the ${state.host.cpus} CPU this host reports`
                    : null
                }
              />
              <NumberField
                label="Longest read (seconds)"
                value={form.lakehouse_query_timeout_seconds}
                onChange={(n) => set("lakehouse_query_timeout_seconds", n)}
                source={{ ...src("lakehouse_query_timeout_seconds"), words: durationWords }}
                hint={`A SELECT run from the Lakehouse Query editor stops after ${durationWords(form.lakehouse_query_timeout_seconds)}. At most a day.`}
              />
              <NumberField
                label="Longest write (seconds)"
                value={form.lakehouse_write_timeout_seconds}
                onChange={(n) => set("lakehouse_write_timeout_seconds", n)}
                source={{ ...src("lakehouse_write_timeout_seconds"), words: durationWords }}
                hint={`An INSERT, CREATE TABLE … AS or other write run from the Query editor stops after ${durationWords(form.lakehouse_write_timeout_seconds)}, and nothing of it is applied. At most a day.`}
              />
              {/*
                THE MULTIPLIER, SPELLED OUT. The engine lives in each app PROCESS
                and the server forks one worker per CPU, so this limit is charged
                once per worker — a number that used to be invisible here and reads
                as a per-machine budget. On a 16-core host, "16GB" is 256 GB of
                intent. The batch row below has always shown its product; this is
                the same courtesy for the setting most likely to OOM a box.
              */}
              {lakehouseTotalGb !== null && (
                <div className="space-y-1 sm:col-span-3">
                  <Label className="text-xs">Lakehouse capacity</Label>
                  <p
                    className={
                      "rounded-md border px-2 py-1.5 text-[11px] " +
                      (lakehouseOverHost
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                        : "border-border/60 bg-muted/40 text-muted-foreground")
                    }
                  >
                    {form.lakehouse_memory_limit} × {workers} worker{workers === 1 ? "" : "s"} ={" "}
                    <span
                      className={lakehouseOverHost ? "font-medium" : "font-medium text-foreground"}
                    >
                      {lakehouseTotalGb.toFixed(1)} GB
                    </span>{" "}
                    if every worker runs a heavy query at once
                    {lakehouseOverHost && state?.host
                      ? ` — more than the ${(state.host.totalMemMb / 1024).toFixed(1)} GB this host reports. It is a ceiling rather than a reservation, so idle workers hold nothing, but that is the figure an out-of-memory kill cares about.`
                      : "."}
                  </p>
                </div>
              )}
            </div>

            <p className="text-xs font-medium text-muted-foreground">Remote functions</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs" htmlFor="remote-function-hosts">
                  Remote function hosts
                </Label>
                <Input
                  id="remote-function-hosts"
                  aria-label="Remote function hosts"
                  value={form.remote_function_hosts}
                  onChange={(e) => set("remote_function_hosts", e.target.value)}
                  placeholder="Empty: none, so remote functions are off"
                  className="h-8 font-mono text-xs"
                />
                <p className="text-[10px] text-muted-foreground">
                  The only hosts a remote function may call, separated by commas, such as
                  scoring.example.com or *.models.example.com for its subdomains. Each statement
                  that calls one sends its rows there. Empty here: the REMOTE_FUNCTION_HOSTS
                  environment variable decides, then none.
                </p>
              </div>
              <NumberField
                label="Values per statement"
                value={form.remote_function_max_rows_per_statement}
                onChange={(n) => set("remote_function_max_rows_per_statement", n)}
                source={src("remote_function_max_rows_per_statement")}
                hint="Values one statement may send to remote functions (distinct inputs only; answers already kept are free)."
              />
            </div>

            <p className="text-xs font-medium text-muted-foreground">ETL throughput</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <NumberField
                label="Concurrent runs / user"
                value={form.etl_max_concurrent_runs_per_user}
                onChange={(n) => set("etl_max_concurrent_runs_per_user", n)}
                source={src("etl_max_concurrent_runs_per_user")}
              />
              <NumberField
                label="Pipelines started per sweep"
                value={form.etl_pipelines_per_sweep}
                onChange={(n) => set("etl_pipelines_per_sweep", n)}
                source={src("etl_pipelines_per_sweep")}
                hint="sweeps run every 60s"
              />
              <div className="space-y-1">
                <Label className="text-xs">Batch capacity</Label>
                <p className="rounded-md border border-border/60 bg-muted/40 px-2 py-1.5 text-[11px] text-muted-foreground">
                  {form.etl_max_concurrent_runs_per_user} runs × {Number(form.batch_cpu_limit) || 0}{" "}
                  CPU / {(form.batch_mem_limit_mb / 1024).toFixed(1)} GB ={" "}
                  <span className="font-medium text-foreground">
                    {(
                      form.etl_max_concurrent_runs_per_user * (Number(form.batch_cpu_limit) || 0)
                    ).toFixed(1)}{" "}
                    CPU /{" "}
                    {(
                      (form.etl_max_concurrent_runs_per_user * form.batch_mem_limit_mb) /
                      1024
                    ).toFixed(1)}{" "}
                    GB
                  </span>{" "}
                  per user at full tilt
                </p>
              </div>
            </div>
            <p className="text-xs font-medium text-muted-foreground">Data monitors</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <NumberField
                label="Monitors per sweep"
                value={form.data_monitors_per_sweep}
                onChange={(n) => set("data_monitors_per_sweep", n)}
                source={src("data_monitors_per_sweep")}
                hint="Due data monitors one scheduler sweep runs (sweeps run every 60 s)."
              />
              <NumberField
                label="Anomaly threshold (sigma)"
                value={form.data_monitor_anomaly_sigma}
                onChange={(n) => set("data_monitor_anomaly_sigma", n)}
                source={src("data_monitor_anomaly_sigma")}
                step={0.1}
                hint="Standard deviations from the learned baseline beyond which a volume check alerts. 3 is the usual choice."
              />
            </div>
            <p className="text-xs font-medium text-muted-foreground">Sheets</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <NumberField
                label="Cells per grid sheet"
                value={form.sheets_max_cells}
                onChange={(n) => set("sheets_max_cells", n)}
                source={src("sheets_max_cells")}
                hint="Most non-empty cells one grid sheet may hold. Large data belongs in a table sheet, which lives in the lakehouse."
              />
              <NumberField
                label="Table sheet page (rows)"
                value={form.sheets_page_rows}
                onChange={(n) => set("sheets_page_rows", n)}
                source={src("sheets_page_rows")}
                hint="Rows a table sheet fetches from the lakehouse at a time while you scroll."
              />
              <NumberField
                label="Lakehouse upload size (MB)"
                value={form.sheets_upload_max_mb}
                onChange={(n) => set("sheets_upload_max_mb", n)}
                source={src("sheets_upload_max_mb")}
                hint="Largest file one upload brings into a new lakehouse table, from Sheets, the Lakehouse page or the Data Catalog. The file waits on this server's disk while it loads."
              />
              <NumberField
                label="Sheets per file import"
                value={form.sheets_import_max_sheets}
                onChange={(n) => set("sheets_import_max_sheets", n)}
                source={src("sheets_import_max_sheets")}
                hint="Most sheets one Excel or CSV import may bring into a workbook."
              />
              <NumberField
                label="Rows per table in a download"
                value={form.sheets_export_max_rows}
                onChange={(n) => set("sheets_export_max_rows", n)}
                source={src("sheets_export_max_rows")}
                hint="Most rows of a table sheet written into a downloaded .xlsx or .csv. Save larger tables to the lakehouse instead."
              />
              <NumberField
                label="Minutes between automatic versions"
                value={form.sheets_version_interval_minutes}
                onChange={(n) => set("sheets_version_interval_minutes", n)}
                source={src("sheets_version_interval_minutes")}
                hint="A workbook keeps a version of itself as people edit, at most one this often. Named versions are taken whenever someone asks."
              />
              <NumberField
                label="Automatic versions kept per workbook"
                value={form.sheets_versions_max}
                onChange={(n) => set("sheets_versions_max", n)}
                source={src("sheets_versions_max")}
                hint="The oldest automatic versions beyond this are removed; named versions are kept."
              />
              <div className="space-y-1">
                <Label className="text-xs">Assistant model</Label>
                <Input
                  aria-label="Assistant model"
                  value={form.sheets_assist_model}
                  onChange={(e) => set("sheets_assist_model", e.target.value)}
                  placeholder="Empty: the default model"
                  className="h-8 font-mono text-xs"
                />
                <p className="text-[10px] text-muted-foreground">
                  The provider/model for the Sheets assistant and Fill with AI; empty runs them on
                  the default model (AI services). Each person may pick another in the panel. It
                  goes through the chat channel, so each person's IAM model rules and budget apply.
                </p>
              </div>
              <NumberField
                label="Assistant requests per person a minute"
                value={form.sheets_assist_per_minute}
                onChange={(n) => set("sheets_assist_per_minute", n)}
                source={src("sheets_assist_per_minute")}
                hint="Model calls one person's Sheets assistant and Fill with AI may make in a minute (each step of a question is one call)."
              />
              <NumberField
                label="Rows one Fill with AI may write"
                value={form.sheets_ai_fill_max_rows}
                onChange={(n) => set("sheets_ai_fill_max_rows", n)}
                source={src("sheets_ai_fill_max_rows")}
                hint="Most rows one Fill with AI works through, sent to the model 50 at a time."
              />
            </div>
          </div>
          {/* The Spark engine: where a run's cluster comes from, and how big it is. */}
          <div className="space-y-3 rounded-lg border border-border/60 p-3">
            <div>
              <p className="text-sm font-medium">Spark engine</p>
              <p className="text-xs text-muted-foreground">
                A pipeline that chooses the Spark engine drives a cluster over Spark Connect from
                its sandbox. Pipelines on the default engine are unaffected either way.
              </p>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Clusters come from</Label>
              <Select
                value={form.spark_provider}
                onValueChange={(v) =>
                  set("spark_provider", v as NbRuntimeSettings["spark_provider"])
                }
              >
                <SelectTrigger aria-label="Clusters come from" className="h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="static">An endpoint you run — shared by every run</SelectItem>
                  <SelectItem value="k8s">Kubernetes — one cluster per run</SelectItem>
                </SelectContent>
              </Select>
              {state?.sparkEnv.provider === "k8s" && (
                <PinnedNote text="The server sets k8s (SPARK_PROVIDER), which runs use until a choice is saved here." />
              )}
            </div>

            {form.spark_provider === "static" ? (
              <>
                <Input
                  aria-label="Spark Connect URL"
                  className="font-mono text-xs"
                  value={form.spark_connect_url}
                  onChange={(e) => set("spark_connect_url", e.target.value)}
                  placeholder="sc://spark-connect:15002"
                />
                {state?.sparkEnv.connectUrl && (
                  <PinnedNote
                    text={`The server sets ${state.sparkEnv.connectUrl} (SPARK_CONNECT_URL), which runs use until a URL is saved here.`}
                  />
                )}
                <p className="text-[11px] text-muted-foreground">
                  With no URL here or in <code>SPARK_CONNECT_URL</code>, the engine picker says
                  Spark is unavailable. gRPC cannot go through the egress proxy, so the host must be
                  reachable from the kernel network directly — the Compose <code>spark</code>{" "}
                  profile is; a remote cluster needs a route to it. A token in the URL (
                  <code>;token=…</code>) is kept out of every run log.
                </p>
              </>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1 sm:col-span-2">
                    <Label className="text-xs">Spark image</Label>
                    <Input
                      aria-label="Spark image"
                      className="h-8 font-mono text-xs"
                      value={form.spark_image}
                      onChange={(e) => set("spark_image", e.target.value)}
                      placeholder="apache/spark:4.1.4-python3"
                    />
                    {state?.sparkEnv.image && (
                      <PinnedNote
                        text={`The server sets ${state.sparkEnv.image} (SPARK_IMAGE), which runs use until an image is saved here.`}
                      />
                    )}
                    <p className="text-[10px] text-muted-foreground">
                      Driver and executors. Must be Spark 4.1 — the client in the sandbox image
                      speaks that protocol version, and Delta and Iceberg are built for it.
                    </p>
                  </div>
                  <NumberField
                    label="Executors per run"
                    value={form.spark_executors}
                    onChange={(n) => set("spark_executors", n)}
                    source={src("spark_executors")}
                    hint="pods asked for per run"
                  />
                  <NumberField
                    label="Cores per executor"
                    value={form.spark_executor_cores}
                    onChange={(n) => set("spark_executor_cores", n)}
                    source={src("spark_executor_cores")}
                  />
                  <NumberField
                    label="Executor memory (MB)"
                    value={form.spark_executor_mem_mb}
                    onChange={(n) => set("spark_executor_mem_mb", n)}
                    source={src("spark_executor_mem_mb")}
                  />
                  <NumberField
                    label="Driver memory (MB)"
                    value={form.spark_driver_mem_mb}
                    onChange={(n) => set("spark_driver_mem_mb", n)}
                    source={src("spark_driver_mem_mb")}
                    hint="collected results land here"
                  />
                </div>
                {(state?.runtimeEnv.backend ?? form.backend) !== "k8s" ? (
                  <p className="text-[11px] text-amber-600 dark:text-amber-500">
                    The backend in force is <code>{state?.runtimeEnv.backend ?? form.backend}</code>
                    , so this app is probably not running in a cluster — and per-run clusters need
                    it to be. Until it is, the engine picker shows Spark as unavailable rather than
                    offering an engine every run would fail on.
                  </p>
                ) : null}
                <p className="text-[11px] text-muted-foreground">
                  Each run gets its own driver and executors in the <code>agentswarms-spark</code>{" "}
                  namespace, and they are deleted when it ends — so a run's size is the node pool,
                  not one box. Apply <code>deploy/k8s/spark/spark-runtime.yaml</code> first: it
                  carries the namespace, the service account the driver needs to ask for executors,
                  the quota that bounds all of this, and the network policy that lets sandboxes
                  reach a driver. The first run on a new image resolves the connector jars, which is
                  slow; bake them in and set <code>SPARK_PACKAGES=</code> to skip it.
                </p>
              </>
            )}
          </div>
        </TabsContent>

        <TabsContent value="ml" className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Budgets for training, prediction and serving, and when an alert fires. A value saved
            here wins over the server&apos;s environment; each field says where its value comes
            from.
          </p>
          <div className="space-y-3 rounded-lg border border-border/60 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-medium">Machine learning</p>
              {state?.host && (
                <p className="text-[11px] text-muted-foreground">
                  This host reports{" "}
                  <span className="font-medium text-foreground">{state.host.cpus} CPU</span> and{" "}
                  <span className="font-medium text-foreground">
                    {(state.host.totalMemMb / 1024).toFixed(1)} GB
                  </span>{" "}
                  RAM
                </p>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Nothing here is capped by the application — a bigger machine can be used in full.
              Values above what the host reports are flagged but still allowed, because a
              container&apos;s view of its host is not always the whole story.
            </p>

            <p className="text-xs font-medium text-muted-foreground">Machine learning</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <NumberField
                label="Training rows"
                value={form.ml_train_max_rows}
                onChange={(n) => set("ml_train_max_rows", n)}
                source={src("ml_train_max_rows")}
                hint="larger tables are reservoir-sampled to this"
              />
              <NumberField
                label="Training time budget (min)"
                value={form.ml_train_time_budget_minutes}
                onChange={(n) => set("ml_train_time_budget_minutes", n)}
                source={src("ml_train_time_budget_minutes")}
                hint="default per run; the wizard can lower it"
              />
              <NumberField
                label="Training sandbox memory (MB)"
                value={form.ml_train_mem_limit_mb}
                onChange={(n) => set("ml_train_mem_limit_mb", n)}
                source={src("ml_train_mem_limit_mb")}
              />
              <NumberField
                label="Serving sandbox memory (MB)"
                value={form.ml_serve_mem_limit_mb}
                onChange={(n) => set("ml_serve_mem_limit_mb", n)}
                source={src("ml_serve_mem_limit_mb")}
                hint="A scorer holds ONE fitted model resident and answers requests; measured at 169 MB against the 8 GB it used to borrow from the training budget. On Kubernetes this is the number a namespace quota counts per copy, so it decides how many copies of a model you may run. The default leaves room for the largest artifact the platform accepts, unpickled."
              />
              <NumberField
                label="Concurrent trainings / user"
                value={form.ml_max_concurrent_trainings_per_user}
                onChange={(n) => set("ml_max_concurrent_trainings_per_user", n)}
                source={src("ml_max_concurrent_trainings_per_user")}
              />
              <NumberField
                label="Batch prediction rows"
                value={form.ml_predict_max_rows}
                onChange={(n) => set("ml_predict_max_rows", n)}
                source={src("ml_predict_max_rows")}
              />
              <NumberField
                label="Search workers"
                value={form.ml_train_workers}
                onChange={(n) => set("ml_train_workers", n)}
                source={src("ml_train_workers")}
                hint="Sandboxes one training job spreads its algorithm search across. Each worker trains its own share of the candidates and the job keeps the best; a single model still trains in one container. Bounded by sessions per user above, and only classification and regression have a search to split."
              />
              <NumberField
                label="Training GPUs"
                value={form.ml_train_gpus}
                onChange={(n) => set("ml_train_gpus", n)}
                source={src("ml_train_gpus")}
                hint={
                  (state?.runtimeEnv.backend ?? form.backend) === "ecs"
                    ? "Fargate has no GPUs, so on this backend keep this at 0; GPU training runs on the Kubernetes backend (EKS) or a single GPU host with Docker."
                    : "GPUs for a classification or regression search, where XGBoost joins the candidates and trains on them. Only the sandbox that runs XGBoost asks for one; imports, forecasts and predictions never do. A Docker device request, or nvidia.com/gpu on Kubernetes."
                }
              />
              <NumberField
                label="Notebook artifact size (MB)"
                value={form.ml_artifact_max_mb}
                onChange={(n) => set("ml_artifact_max_mb", n)}
                source={src("ml_artifact_max_mb")}
                hint="Largest model a notebook run may save into the lake bucket through the platform. The kernel holds no bucket credentials, so the bytes travel through the app."
              />
              <NumberField
                label="Drift alert threshold (PSI)"
                value={form.ml_drift_alert_psi}
                onChange={(n) => set("ml_drift_alert_psi", n)}
                source={src("ml_drift_alert_psi")}
                hint="A batch prediction whose rows drift past this population stability index notifies the model's owner. 0.25 is the usual line."
              />
              <NumberField
                label="Fairness review threshold (ratio)"
                value={form.ml_fairness_min_ratio}
                onChange={(n) => set("ml_fairness_min_ratio", n)}
                source={src("ml_fairness_min_ratio")}
                hint="A group selected less often than this share of the best-treated group's rate asks for review. 0.8 is the four-fifths rule from the US EEOC guidelines — a rule of thumb rather than a law, and not the standard everywhere."
              />
              <NumberField
                label="Cross-validate below this many holdout rows"
                value={form.ml_cv_min_holdout_rows}
                onChange={(n) => set("ml_cv_min_holdout_rows", n)}
                source={src("ml_cv_min_holdout_rows")}
                hint="Picking a model never reads the holdout — it scores candidates inside the training rows. Above this many held-out rows one inner split already pins the score, so k-fold would cost k times the fits to buy almost nothing; below it, folds earn their keep. Time-ordered data always uses time-series folds."
              />
              <NumberField
                label="Split training above this many rows per worker"
                value={form.ml_parallel_min_rows}
                onChange={(n) => set("ml_parallel_min_rows", n)}
                source={src("ml_parallel_min_rows")}
                hint="A dataset too large for one container is refitted across several, each on its own hashed slice, and their fits averaged. Each worker still has to see enough rows to learn from: measured, a slice of 25,000 costs about half a point of F1 against a single fit while beating the sample fit that is the alternative, and a slice of 2,500 costs three points. Below this the trainer samples the old way instead."
              />
              <NumberField
                label="Decay alert threshold (ratio)"
                value={form.ml_decay_alert_ratio}
                onChange={(n) => set("ml_decay_alert_ratio", n)}
                source={src("ml_decay_alert_ratio")}
                hint="How much worse than its training score a model may do against real outcomes before its owner is told. A ratio, so 0.1 means ten per cent worse — and it reads the same way for a metric that should rise and one that should fall."
              />
            </div>

            <p className="text-xs font-medium text-muted-foreground">Serving</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <NumberField
                label="Warm endpoints per person"
                value={form.ml_max_deployments_per_user}
                onChange={(n) => set("ml_max_deployments_per_user", n)}
                source={src("ml_max_deployments_per_user")}
                hint="Each holds a model in memory whether or not anyone is scoring, which is why this is small; an idle timer takes one down when it stops earning it."
              />
              <NumberField
                label="Warm endpoints in total"
                value={form.ml_max_deployments_total}
                onChange={(n) => set("ml_max_deployments_total", n)}
                source={src("ml_max_deployments_total")}
                hint="Across everyone on this instance."
              />
              <NumberField
                label="Requests a minute per copy"
                value={form.ml_serve_target_rpm_per_replica}
                onChange={(n) => set("ml_serve_target_rpm_per_replica", n)}
                source={src("ml_serve_target_rpm_per_replica")}
                hint="What one copy of a warm endpoint is sized for: past it a copy is added, up to the endpoint's own maximum. On KServe the cluster scales instead, on KSERVE_SCALE_TARGET in the server's environment."
              />
              <NumberField
                label="Wait between resizes (s)"
                value={form.ml_serve_scale_cooldown_seconds}
                onChange={(n) => set("ml_serve_scale_cooldown_seconds", n)}
                source={src("ml_serve_scale_cooldown_seconds")}
                hint="So a short burst does not start a copy that is stopped again a minute later."
              />
            </div>

            <p className="text-xs font-medium text-muted-foreground">
              Explanations and reason codes
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <NumberField
                label="Rows one request may explain"
                value={form.ml_explain_max_rows}
                onChange={(n) => set("ml_explain_max_rows", n)}
                source={src("ml_explain_max_rows")}
                hint="Every feature of every row costs one more prediction, so this bounds work, not who may ask."
              />
              <NumberField
                label="Features per explanation"
                value={form.ml_explain_top_k}
                onChange={(n) => set("ml_explain_top_k", n)}
                source={src("ml_explain_top_k")}
                hint="How many features an explanation lists, largest effect first."
              />
              <NumberField
                label="Rows a batch may write reason codes for"
                value={form.ml_explain_batch_max_rows}
                onChange={(n) => set("ml_explain_batch_max_rows", n)}
                source={src("ml_explain_batch_max_rows")}
                hint="Above it the batch is refused before a sandbox starts, rather than leaving most rows without reasons."
              />
              <NumberField
                label="Reason codes per row in a batch"
                value={form.ml_explain_batch_top_k}
                onChange={(n) => set("ml_explain_batch_top_k", n)}
                source={src("ml_explain_batch_top_k")}
                hint="Each is two columns on the scored table."
              />
              <NumberField
                label="Rows explained together"
                value={form.ml_explain_chunk_rows}
                onChange={(n) => set("ml_explain_chunk_rows", n)}
                source={src("ml_explain_chunk_rows")}
                hint="Rows that share one stacked frame while a batch writes reason codes: higher is faster and takes more memory."
              />
            </div>

            <p className="text-xs font-medium text-muted-foreground">
              API, imports and accuracy checks
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <NumberField
                label="API calls a minute per key"
                value={form.ml_api_rate_limit_per_min}
                onChange={(n) => set("ml_api_rate_limit_per_min", n)}
                source={src("ml_api_rate_limit_per_min")}
                hint="For /api/ml/*, per ML API key."
              />
              <NumberField
                label="Largest MLflow import (MB)"
                value={form.ml_import_max_mb}
                onChange={(n) => set("ml_import_max_mb", n)}
                source={src("ml_import_max_mb")}
                hint="1 to 4096. The model file is checked again after unzipping."
              />
              <NumberField
                label="Accuracy checks per sweep"
                value={form.ml_evaluations_per_sweep}
                onChange={(n) => set("ml_evaluations_per_sweep", n)}
                source={src("ml_evaluations_per_sweep")}
                hint="Prediction runs re-measured against real outcomes in one pass of the platform clock."
              />
            </div>
          </div>
          <ServingEnvPanel view={state.serving} />
        </TabsContent>

        <TabsContent value="ai" className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Models and limits for AI in SQL, document reading on upload, and the AI gateway — and
            where knowledge-base embeddings are searched.
          </p>
          <DefaultModelCard token={token} />
          <div className="space-y-3 rounded-lg border border-border/60 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-medium">AI services</p>
              {state?.host && (
                <p className="text-[11px] text-muted-foreground">
                  This host reports{" "}
                  <span className="font-medium text-foreground">{state.host.cpus} CPU</span> and{" "}
                  <span className="font-medium text-foreground">
                    {(state.host.totalMemMb / 1024).toFixed(1)} GB
                  </span>{" "}
                  RAM
                </p>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Nothing here is capped by the application — a bigger machine can be used in full.
              Values above what the host reports are flagged but still allowed, because a
              container&apos;s view of its host is not always the whole story.
            </p>

            <p className="text-xs font-medium text-muted-foreground">AI in SQL</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <NumberField
                label="AI calls per statement"
                value={form.ai_sql_max_calls_per_statement}
                onChange={(n) => set("ai_sql_max_calls_per_statement", n)}
                source={src("ai_sql_max_calls_per_statement")}
                hint="Model calls one lakehouse statement may make through ai_* functions (distinct inputs only; cached answers are free)."
              />
              <div className="space-y-1">
                <Label className="text-xs">Default model</Label>
                <Input
                  aria-label="Default model"
                  value={form.ai_sql_default_model}
                  onChange={(e) => set("ai_sql_default_model", e.target.value)}
                  placeholder="Empty: the default model"
                  className="h-8 font-mono text-xs"
                />
                <p className="text-[10px] text-muted-foreground">
                  provider/model an ai_* function uses when the statement names none; empty uses the
                  default model above.
                </p>
              </div>
              <NumberField
                label="Answer cache (days)"
                value={form.ai_sql_cache_ttl_days}
                onChange={(n) => set("ai_sql_cache_ttl_days", n)}
                source={src("ai_sql_cache_ttl_days")}
                hint="How long an ai_* answer is reused for the same input and model before the model is asked again."
              />
            </div>
            <p className="text-xs font-medium text-muted-foreground">Document intelligence</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Vision model</Label>
                <Input
                  aria-label="Vision model"
                  value={form.document_vision_model}
                  onChange={(e) => set("document_vision_model", e.target.value)}
                  placeholder="Empty: the default model"
                  className="h-8 font-mono text-xs"
                />
                <p className="text-[10px] text-muted-foreground">
                  provider/model that reads scanned PDF pages and images uploaded to a knowledge
                  base; it must accept images.
                </p>
              </div>
              <NumberField
                label="Pages per document"
                value={form.document_vision_max_pages}
                onChange={(n) => set("document_vision_max_pages", n)}
                source={src("document_vision_max_pages")}
                hint="Pages one uploaded document may have read by the vision model (one model call per page)."
              />
            </div>
            <p className="text-xs font-medium text-muted-foreground">AI gateway</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <NumberField
                label="Gateway calls per minute"
                value={form.gateway_rate_limit_per_min}
                onChange={(n) => set("gateway_rate_limit_per_min", n)}
                source={src("gateway_rate_limit_per_min")}
                hint="Calls a minute one AI-gateway key may make unless the key sets its own limit (Integrations → LLM gateway → API access)."
              />
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Gateway fallback chain</Label>
                <Textarea
                  aria-label="Gateway fallback chain"
                  value={fallbackText}
                  onChange={(e) => setFallbackText(e.target.value)}
                  rows={2}
                  className="font-mono text-xs"
                  placeholder={
                    "openrouter/openai/gpt-4o-mini\nopenrouter/anthropic/claude-haiku-5.5"
                  }
                />
                <p className="text-xs text-muted-foreground">
                  provider/model entries, one per line, tried in order when a gateway call&apos;s
                  model fails with a provider error, after the key&apos;s own chain.
                  {state?.gatewayFallbackEnv.length ? "" : " Empty = none."}
                </p>
                {state?.gatewayFallbackEnv.length ? (
                  <PinnedNote
                    text={`The server sets ${state.gatewayFallbackEnv.join(" → ")} (AI_GATEWAY_FALLBACK_MODELS), which calls use until a chain is saved here.`}
                  />
                ) : null}
              </div>
              <NumberField
                label="Metrics API rows per query"
                value={form.gateway_metrics_max_rows}
                onChange={(n) => set("gateway_metrics_max_rows", n)}
                source={src("gateway_metrics_max_rows")}
                hint="Rows one /api/v1/metrics/query call may return; a smaller limit in the request wins."
              />
            </div>
            <p className="text-xs font-medium text-muted-foreground">
              Semantic cache
              <span className="ml-2 font-normal">
                Applies only to keys that switch it on (Integrations &rarr; LLM gateway &rarr; API
                access).
              </span>
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <NumberField
                label="Similarity to reuse an answer"
                value={form.gateway_cache_similarity}
                onChange={(n) => set("gateway_cache_similarity", n)}
                source={src("gateway_cache_similarity")}
                step={0.01}
                hint="Cosine similarity a cached question must reach before its answer is reused. Lower reuses more and risks answering a near-miss."
              />
              <NumberField
                label="Answer lifetime (hours)"
                value={form.gateway_cache_ttl_hours}
                onChange={(n) => set("gateway_cache_ttl_hours", n)}
                source={src("gateway_cache_ttl_hours")}
                hint="How long a cached answer stays reusable before the model is asked again."
              />
              <NumberField
                label="Temperature ceiling"
                value={form.gateway_cache_max_temperature}
                onChange={(n) => set("gateway_cache_max_temperature", n)}
                source={src("gateway_cache_max_temperature")}
                step={0.1}
                hint="Above this temperature a turn is never served from, or written to, the cache: a high temperature asks for variety."
              />
            </div>
          </div>

          <VectorStorePanel token={token} />
        </TabsContent>

        {/* Who may start a kernel. */}
        <TabsContent value="access" className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Who may start a kernel once the runtime is on. Superadmins always can; everyone else
            needs a grant when the switch below is on.
          </p>
          <div className="space-y-3 rounded-lg border border-border/60 p-3">
            <label className="flex items-center justify-between gap-3">
              <span>
                <span className="block text-sm font-medium">Require an access grant</span>
                <span className="block text-xs text-muted-foreground">
                  When on, only superadmins and granted users/groups (below) may start a kernel.
                </span>
              </span>
              <Switch
                checked={form.require_grant}
                onCheckedChange={(v) => set("require_grant", v)}
              />
            </label>
          </div>
          {/* Grants */}
          <div className="space-y-3 rounded-lg border border-border/60 p-3">
            <div>
              <p className="text-sm font-medium">Access grants</p>
              <p className="text-xs text-muted-foreground">
                Used only when &ldquo;Require an access grant&rdquo; is on. Superadmins always have
                access.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label className="text-xs">Type</Label>
                <Select
                  value={grantType}
                  onValueChange={(v) => {
                    setGrantType(v as "user" | "group");
                    setGrantId("");
                  }}
                >
                  <SelectTrigger aria-label="Type" className="h-8 w-28">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="group">Group</SelectItem>
                    <SelectItem value="user">User</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <Label className="text-xs">{grantType === "group" ? "Group" : "User"}</Label>
                <Select value={grantId} onValueChange={setGrantId}>
                  <SelectTrigger
                    aria-label={grantType === "group" ? "Group" : "User"}
                    className="h-8"
                  >
                    <SelectValue placeholder={`Select a ${grantType}…`} />
                  </SelectTrigger>
                  <SelectContent>
                    {targets.length === 0 ? (
                      <div className="px-2 py-1.5 text-xs text-muted-foreground">
                        None available
                      </div>
                    ) : (
                      targets.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {"name" in t ? t.name : (t.email ?? t.id)}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>
              <Button
                size="sm"
                onClick={addGrant}
                disabled={busyGrant || !grantId}
                className="h-8 gap-1"
              >
                <Plus className="h-3.5 w-3.5" /> Grant
              </Button>
            </div>

            {state.grants.length === 0 ? (
              <p className="text-xs text-muted-foreground">No grants yet.</p>
            ) : (
              <ul className="space-y-1">
                {state.grants.map((g) => (
                  <li
                    key={g.id}
                    className="flex items-center justify-between gap-2 rounded border border-border/50 px-2 py-1 text-sm"
                  >
                    <span className="flex items-center gap-2">
                      <Badge variant="outline" className="text-[10px] capitalize">
                        {g.principal_type}
                      </Badge>
                      {g.name}
                    </span>
                    <button
                      aria-label={`Remove the grant to ${g.name}`}
                      type="button"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => void removeGrant(g.id)}
                      title="Remove grant"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* One form across every tab, so one save covers them all — and says so. */}
      <div className="sticky bottom-0 z-10 flex items-center justify-between gap-3 border-t border-border/60 bg-background/95 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {dirty
            ? "Unsaved changes — one save covers every tab."
            : "Everything on every tab is saved."}
        </p>
        <Button size="sm" onClick={save} disabled={saving} className="gap-1.5">
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          Save settings
        </Button>
      </div>
    </div>
  );
}
