// Data engineering -> Schema Registry -> one schema: its versions (and the
// ones refused, with why), any two side by side, a new version checked
// before it is kept, its compatibility mode and checkpoint, metadata, the
// pipelines that read it, and deletes.
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowLeft,
  CheckCircle2,
  CircleAlert,
  Eye,
  GitCompareArrows,
  Info,
  Pencil,
  RefreshCw,
  Settings2,
  Tags,
  Trash2,
  Waypoints,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Chip, ListTable, type ListColumn } from "@/components/list/ListPage";
import { PageHeader } from "@/components/PageHeader";
import {
  CompatibilityField,
  DefinitionField,
  MetadataField,
  metadataOut,
  modeChoiceOf,
  modeLabel,
  ReferencesField,
  referencesOut,
  SideBySide,
  type ModeChoice,
  type RefDraft,
} from "@/components/schemaRegistry/parts";
import { Button } from "@/components/ui/button";
import { confirmAsk, promptAsk } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/use-auth";
import { useTokenRef } from "@/hooks/use-token-ref";
import { ago } from "@/lib/listFormat";
import { reportFailure } from "@/lib/silentFailureNet";
import { cn } from "@/lib/utils";
import { FORMAT_LABELS, prettyDefinition, type SchemaFormat } from "@/utils/schemaRegistry/compat";
import {
  checkRegistryVersion,
  deleteRegistrySchema,
  deleteRegistryVersion,
  getRegistryDefinitions,
  getRegistrySchema,
  registerRegistryVersion,
  setRegistryVersionMetadata,
  updateRegistrySchema,
  type RegistryVersionView,
  type VersionCheck,
} from "@/utils/schemaRegistry.functions";

export const Route = createFileRoute("/_authenticated/schema-registry_/schemas/$schemaId")({
  head: () => ({ meta: [{ title: "Schema Registry — AgentSwarms" }] }),
  component: SchemaPage,
});

type Loaded = Extract<Awaited<ReturnType<typeof getRegistrySchema>>, { ok: true }>;
type Tab = "versions" | "compare" | "new" | "used";

const versionName = (v: RegistryVersionView) =>
  v.status === "failed"
    ? `Refused attempt (${new Date(v.last_attempt_at).toLocaleString()})`
    : `Version ${v.version}`;

function SchemaPage() {
  const { schemaId } = Route.useParams();
  const { session } = useAuth();
  const { tokenRef, signedIn } = useTokenRef(session?.access_token);
  const navigate = useNavigate();
  const getFn = useServerFn(getRegistrySchema);
  const deleteSchemaFn = useServerFn(deleteRegistrySchema);
  const deleteVersionFn = useServerFn(deleteRegistryVersion);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("versions");
  const [refreshing, setRefreshing] = useState(false);
  const [viewing, setViewing] = useState<RegistryVersionView | null>(null);
  const [editingMeta, setEditingMeta] = useState<RegistryVersionView | null>(null);
  const [settings, setSettings] = useState(false);
  const [compare, setCompare] = useState<{ left: string; right: string } | null>(null);

  const load = useCallback(async () => {
    if (!tokenRef.current) return;
    setRefreshing(true);
    try {
      const res = await getFn({ data: { access_token: tokenRef.current, schema_id: schemaId } });
      if (res.ok) {
        setData(res);
        setError(null);
      } else setError(res.error);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, [getFn, tokenRef, schemaId]);

  useEffect(() => {
    if (signedIn) void load();
  }, [signedIn, load]);

  const own = data?.registry.access === "own";
  // What this page offers: a connected registry's schema is read here, and
  // changed here only as far as its owner allows; deletes stay in that registry.
  const caps = data?.capabilities;
  const connected = caps?.kind === "connected";
  const available = useMemo(
    () => (data?.versions ?? []).filter((v) => v.status === "available" && !v.deleted),
    [data],
  );

  const compareWithPrevious = (v: RegistryVersionView) => {
    const older = available.find(
      (x) => (x.version ?? 0) < (v.version ?? Infinity) && x.id !== v.id,
    );
    const left = v.status === "failed" ? (available[0]?.id ?? v.id) : (older?.id ?? v.id);
    setCompare({ left, right: v.id });
    setTab("compare");
  };

  const removeVersion = async (v: RegistryVersionView) => {
    if (!tokenRef.current) return;
    const ok = await confirmAsk({
      title:
        v.status === "failed" ? "Delete this refused attempt?" : `Delete version ${v.version}?`,
      body:
        v.status === "failed"
          ? "The attempt and its reason go; a producer that tries the same definition again is refused again."
          : `Version ${v.version} goes for good, and messages written with id ${v.global_id} can no longer be read through this registry.${v.version === data?.schema.checkpoint ? " The checkpoint moves to the next version." : ""}`,
      actionLabel: "Delete",
    });
    if (!ok) return;
    const res = await deleteVersionFn({
      data: { access_token: tokenRef.current, version_id: v.id },
    });
    if (!res.ok) return void toast.error(res.error);
    toast.success(v.status === "failed" ? "Deleted the attempt" : `Deleted version ${v.version}`);
    void load();
  };

  const removeSchema = async () => {
    if (!data || !tokenRef.current) return;
    const typed = await promptAsk({
      title: `Delete ${data.schema.name}?`,
      body: `${
        data.schema.versions === 1
          ? "Its only version goes for good, and messages written with it"
          : `All ${data.schema.versions} versions go for good, and messages written with them`
      } can no longer be read through this registry. Type the schema's name to delete it.`,
      actionLabel: "Delete schema",
      input: { placeholder: data.schema.name, required: true },
    });
    if (typed === null) return;
    if (typed.trim() !== data.schema.name)
      return void toast.error("The name did not match; nothing was deleted");
    const res = await deleteSchemaFn({
      data: { access_token: tokenRef.current, schema_id: schemaId },
    });
    if (!res.ok) return void toast.error(res.error);
    toast.success(`Deleted ${data.schema.name}`);
    void navigate({ to: "/schema-registry/$registryId", params: { registryId: data.registry.id } });
  };

  const allColumns: ListColumn<RegistryVersionView>[] = [
    {
      id: "version",
      header: "Version",
      width: "22%",
      // The id under the number, not in a column of its own: the table stays
      // readable in a narrow window, beside the sidebar.
      cell: (v) =>
        v.status === "failed" ? (
          <span className="inline-flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-400">
            <XCircle className="h-3.5 w-3.5 shrink-0" /> Refused
          </span>
        ) : (
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium tabular-nums">
              <span className="whitespace-nowrap">Version {v.version}</span>
              {v.version === data?.schema.checkpoint ? <Chip>checkpoint</Chip> : null}
            </div>
            <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
              id {v.global_id}
            </p>
          </div>
        ),
    },
    {
      id: "what",
      header: "What changed",
      width: "40%",
      cell: (v) =>
        v.status === "failed" ? (
          <div className="min-w-0 space-y-0.5">
            <p className="line-clamp-2 text-xs" title={v.reason ?? undefined}>
              {v.reason?.split("\n")[0]}
            </p>
            <p className="text-[11px] text-muted-foreground">
              tried {v.attempts} time{v.attempts === 1 ? "" : "s"}
              {v.reason && v.reason.split("\n").length > 1
                ? ` · ${v.reason.split("\n").length} reasons`
                : ""}
            </p>
          </div>
        ) : (
          <div className="min-w-0 space-y-0.5">
            <p className="line-clamp-2 text-xs">
              {v.version === 1 ? "The first version" : (v.changes ?? "—")}
              {v.deleted ? (
                <span className="ml-1.5 text-muted-foreground">(soft-deleted)</span>
              ) : null}
            </p>
            {v.metadata.length ? (
              <div className="flex flex-wrap gap-1">
                {v.metadata.map(([k, val]) => (
                  <Chip key={k}>
                    {k}: {val}
                  </Chip>
                ))}
              </div>
            ) : null}
          </div>
        ),
    },
    {
      id: "when",
      header: "Registered",
      hideBelow: "lg",
      cell: (v) => (
        <span className="text-xs text-muted-foreground" title={v.created_at}>
          {ago(v.status === "failed" ? v.last_attempt_at : v.created_at)}
          {v.created_by ? ` by ${v.created_by}` : ""}
          {v.created_via === "api" ? " · through the API" : ""}
        </span>
      ),
    },
  ];
  // A connected registry does not say when or by whom a version came.
  const columns = allColumns.filter((c) => !(connected && c.id === "when"));

  return (
    <div className="w-full space-y-5 p-4 sm:p-6">
      {data ? (
        <Link
          to="/schema-registry/$registryId"
          params={{ registryId: data.registry.id }}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> {data.registry.name}
        </Link>
      ) : (
        <Link
          to="/schema-registry"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Schema Registry
        </Link>
      )}
      {error ? (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <CircleAlert className="mt-0.5 h-4 w-4 text-destructive" />
          <div>
            <p className="font-medium">The schema could not be loaded</p>
            <p className="text-muted-foreground">{error}</p>
          </div>
        </div>
      ) : null}
      {data ? (
        <>
          <PageHeader
            title={data.schema.name}
            description={data.schema.description || undefined}
            meta={
              <span className="flex flex-wrap gap-1.5">
                <Chip>
                  {FORMAT_LABELS[data.schema.format as SchemaFormat] ?? data.schema.format}
                </Chip>
                {connected ? <Chip>In a connected registry</Chip> : null}
              </span>
            }
            actions={
              <>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => void load()}
                  disabled={refreshing}
                  aria-label="Refresh"
                  title="Refresh"
                >
                  <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
                </Button>
                {caps?.settings ? (
                  <Button variant="ghost" size="sm" onClick={() => setSettings(true)}>
                    <Settings2 className="mr-1.5 h-4 w-4" /> Settings
                  </Button>
                ) : null}
                {caps?.deletes ? (
                  <Button variant="ghost" size="sm" onClick={() => void removeSchema()}>
                    <Trash2 className="mr-1.5 h-4 w-4" /> Delete
                  </Button>
                ) : null}
              </>
            }
          />

          <dl
            className={cn(
              "grid grid-cols-2 gap-3 md:grid-cols-3",
              caps?.checkpoint ? "xl:grid-cols-5" : "xl:grid-cols-4",
            )}
          >
            {[
              [
                "Latest",
                data.schema.latest_version ? `Version ${data.schema.latest_version}` : "None",
              ],
              ["Id", data.schema.latest_id ? String(data.schema.latest_id) : "—"],
              ["Compatibility", modeLabel(data.schema.compatibility, data.schema.read_only)],
              ...(caps?.checkpoint ? [["Checkpoint", `Version ${data.schema.checkpoint}`]] : []),
              [
                "Read by",
                `${data.used_by.length} pipeline node${data.used_by.length === 1 ? "" : "s"}`,
              ],
            ].map(([k, v]) => (
              <div key={k} className="min-w-0 rounded-lg border bg-card px-3 py-2">
                <dt className="truncate text-[11px] uppercase tracking-wide text-muted-foreground">
                  {k}
                </dt>
                <dd className="text-sm font-medium tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>

          <Tabs value={tab} onValueChange={(t) => setTab(t as Tab)}>
            <TabsList>
              <TabsTrigger value="versions">Versions</TabsTrigger>
              <TabsTrigger value="compare">Compare</TabsTrigger>
              {own ? <TabsTrigger value="new">New version</TabsTrigger> : null}
              <TabsTrigger value="used">Read by</TabsTrigger>
            </TabsList>

            <TabsContent value="versions" className="pt-3">
              <ListTable
                label="Versions"
                rows={data.versions}
                columns={columns}
                rowKey={(v) => v.id}
                empty={<p className="text-center text-sm text-muted-foreground">No versions.</p>}
                footer={`${data.schema.versions} version${data.schema.versions === 1 ? "" : "s"}${data.schema.failed ? ` · ${data.schema.failed} refused attempt${data.schema.failed === 1 ? "" : "s"}, kept with why` : ""}${data.versions_read ? ` · the newest ${data.versions_read} shown` : ""}`}
                actionsWidth={caps?.metadata || caps?.deletes ? "13rem" : "8rem"}
                actions={(v) => (
                  <div className="flex justify-end gap-0.5">
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`View ${versionName(v)}`}
                      title="View"
                      onClick={() => setViewing(v)}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Compare ${versionName(v)} with the one before`}
                      title="Compare with the one before"
                      onClick={() => compareWithPrevious(v)}
                    >
                      <GitCompareArrows className="h-4 w-4" />
                    </Button>
                    {caps?.metadata && v.status === "available" ? (
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Metadata of ${versionName(v)}`}
                        title="Metadata"
                        onClick={() => setEditingMeta(v)}
                      >
                        <Tags className="h-4 w-4" />
                      </Button>
                    ) : null}
                    {caps?.deletes ? (
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Delete ${versionName(v)}`}
                        title="Delete"
                        onClick={() => void removeVersion(v)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    ) : null}
                  </div>
                )}
              />
            </TabsContent>

            <TabsContent value="compare" className="pt-3">
              <ComparePanel
                tokenRef={tokenRef}
                schemaId={schemaId}
                versions={data.versions}
                pick={compare}
                onPick={setCompare}
              />
            </TabsContent>

            {own ? (
              <TabsContent value="new" className="pt-3">
                <NewVersionPanel
                  tokenRef={tokenRef}
                  data={data}
                  onRegistered={() => {
                    setTab("versions");
                    void load();
                  }}
                  onRefused={() => void load()}
                />
              </TabsContent>
            ) : null}

            <TabsContent value="used" className="pt-3">
              {data.used_by.length ? (
                <ul className="divide-y rounded-lg border">
                  {data.used_by.map((u, i) => (
                    <li
                      key={i}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                    >
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <Waypoints className="h-4 w-4 text-muted-foreground" />
                        <Link
                          to="/etl"
                          search={{ open: u.pipeline_id, tab: undefined }}
                          className="truncate font-medium hover:underline"
                        >
                          {u.pipeline}
                        </Link>
                        <span className="text-xs text-muted-foreground">
                          {u.node} · topic {u.topic}, its {u.part}s
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-lg border p-4 text-sm text-muted-foreground">
                  None of your pipelines reads this schema from this registry yet. A Kafka source
                  set to Schema registry, with this registry chosen, reads{" "}
                  <code>{data.schema.name}</code> for the topic it names.
                </p>
              )}
            </TabsContent>
          </Tabs>
        </>
      ) : !error ? (
        <div className="h-40 animate-pulse rounded-xl bg-muted/40" />
      ) : null}

      {data ? (
        <>
          <ViewDialog
            tokenRef={tokenRef}
            schemaId={schemaId}
            version={viewing}
            onClose={() => setViewing(null)}
          />
          <MetadataDialog
            tokenRef={tokenRef}
            version={editingMeta}
            onClose={() => setEditingMeta(null)}
            onSaved={() => void load()}
          />
          <SettingsDialog
            open={settings}
            onClose={() => setSettings(false)}
            tokenRef={tokenRef}
            data={data}
            onSaved={() => void load()}
          />
        </>
      ) : null}
    </div>
  );
}

function useDefinitions(
  tokenRef: { current: string | undefined },
  schemaId: string,
  ids: string[],
) {
  const fn = useServerFn(getRegistryDefinitions);
  const [defs, setDefs] = useState<Record<string, string>>({});
  const key = ids.filter(Boolean).sort().join(",");
  useEffect(() => {
    const want = key ? key.split(",") : [];
    if (!want.length || !tokenRef.current) return;
    let live = true;
    void fn({
      data: { access_token: tokenRef.current, schema_id: schemaId, version_ids: want },
    }).then((res) => {
      if (!live) return;
      if (res.ok) setDefs(Object.fromEntries(res.definitions));
      else toast.error(res.error);
    });
    return () => {
      live = false;
    };
  }, [fn, tokenRef, schemaId, key]);
  return defs;
}

function ComparePanel({
  tokenRef,
  schemaId,
  versions,
  pick,
  onPick,
}: {
  tokenRef: { current: string | undefined };
  schemaId: string;
  versions: RegistryVersionView[];
  pick: { left: string; right: string } | null;
  onPick: (p: { left: string; right: string }) => void;
}) {
  const choices = versions.filter((v) => !v.deleted || v.status === "available");
  const live = choices.filter((v) => v.status === "available");
  const left = pick?.left ?? live[1]?.id ?? live[0]?.id ?? "";
  const right = pick?.right ?? live[0]?.id ?? "";
  const defs = useDefinitions(tokenRef, schemaId, [left, right]);
  const label = (id: string) => {
    const v = versions.find((x) => x.id === id);
    return v ? versionName(v) : "";
  };
  if (live.length < 1)
    return <p className="text-sm text-muted-foreground">Nothing to compare yet.</p>;
  const picker = (value: string, side: "left" | "right") => (
    <Select
      value={value}
      onValueChange={(id) =>
        onPick({ left: side === "left" ? id : left, right: side === "right" ? id : right })
      }
    >
      <SelectTrigger aria-label={side === "left" ? "Compare from" : "Compare to"} className="w-64">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {choices.map((v) => (
          <SelectItem key={v.id} value={v.id}>
            {versionName(v)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {picker(left, "left")}
        <span className="text-muted-foreground">to</span>
        {picker(right, "right")}
      </div>
      {defs[left] !== undefined && defs[right] !== undefined ? (
        <SideBySide
          before={defs[left]!}
          after={defs[right]!}
          beforeLabel={label(left)}
          afterLabel={label(right)}
        />
      ) : (
        <div className="h-40 animate-pulse rounded-md bg-muted/40" />
      )}
    </div>
  );
}

function NewVersionPanel({
  tokenRef,
  data,
  onRegistered,
  onRefused,
}: {
  tokenRef: { current: string | undefined };
  data: Loaded;
  onRegistered: () => void;
  /** A registration refused and kept as an attempt: reload, staying on this tab. */
  onRefused: () => void;
}) {
  const checkFn = useServerFn(checkRegistryVersion);
  const registerFn = useServerFn(registerRegistryVersion);
  const [definition, setDefinition] = useState(data.latest_definition ?? "");
  const [refs, setRefs] = useState<RefDraft[]>(
    data.latest_references.map((r) => ({
      name: r.name,
      subject: r.subject,
      version: String(r.version),
    })),
  );
  const [metadata, setMetadata] = useState<[string, string][]>([]);
  const [result, setResult] = useState<VersionCheck | null>(null);
  // Whether the result is a registration's (kept, or kept as refused) or a check's.
  const [registered, setRegistered] = useState(false);
  const [checkedText, setCheckedText] = useState<string | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const run = async (register: boolean) => {
    if (!tokenRef.current) return;
    const r = referencesOut(refs);
    if (!r.ok) return setProblem(r.error);
    setBusy(true);
    setProblem(null);
    try {
      const res = register
        ? await registerFn({
            data: {
              access_token: tokenRef.current,
              schema_id: data.schema.id,
              definition,
              references: r.refs,
              metadata: metadataOut(metadata),
            },
          })
        : await checkFn({
            data: {
              access_token: tokenRef.current,
              schema_id: data.schema.id,
              definition,
              references: r.refs,
            },
          });
      if (!res.ok) return setProblem(res.error);
      setResult(res.result);
      setRegistered(register);
      setCheckedText(definition);
      if (register && res.result.outcome === "created") {
        toast.success(`Kept as version ${res.result.version} (id ${res.result.id})`);
        onRegistered();
      } else if (register && res.result.outcome === "incompatible") {
        // Kept as a refused attempt: the Versions tab shows it now, not on reload.
        if (data.capabilities.keeps_refused) onRefused();
      } else if (register && res.result.outcome === "existing") {
        toast.info(`That is version ${res.result.version} already; nothing new was kept`);
      }
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const stale = result !== null && checkedText !== definition;
  const readOnly = data.schema.read_only;
  const caps = data.capabilities;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="space-y-4">
        {readOnly ? (
          <p className="flex items-start gap-2 rounded-md border bg-muted/40 p-2 text-sm">
            <Info className="mt-0.5 h-4 w-4" />
            This schema takes no new versions (compatibility: Disabled). Change that in Settings to
            register one.
          </p>
        ) : null}
        <DefinitionField
          id="nv-def"
          label="The new version"
          value={definition}
          onChange={setDefinition}
          rows={20}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => void run(false)}
            disabled={busy || !definition.trim()}
          >
            <CheckCircle2 className="mr-1.5 h-4 w-4" /> Check compatibility
          </Button>
          <Button
            variant="outline"
            onClick={() => setShowDiff((s) => !s)}
            disabled={!data.latest_definition}
          >
            <GitCompareArrows className="mr-1.5 h-4 w-4" />{" "}
            {showDiff ? "Hide comparison" : `Compare with version ${data.schema.latest_version}`}
          </Button>
          {caps.register ? (
            <Button
              onClick={() => void run(true)}
              disabled={busy || !definition.trim() || readOnly}
            >
              Register version
            </Button>
          ) : null}
        </div>
        {!caps.register && caps.kind === "connected" ? (
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            This connection only reads: the check asks the registry and keeps nothing. Turn on
            “Allow changes from here” in the registry&apos;s Edit to register versions from here.
          </p>
        ) : null}
        {showDiff && data.latest_definition ? (
          <SideBySide
            before={data.latest_definition}
            // Laid out as the stored versions are, so a one-line paste compares line by line.
            after={prettyDefinition(data.schema.format as SchemaFormat, definition)}
            beforeLabel={`Version ${data.schema.latest_version}`}
            afterLabel="The new version"
          />
        ) : null}
        <ReferencesField
          value={refs}
          onChange={setRefs}
          format={data.schema.format as SchemaFormat}
        />
        {caps.metadata ? <MetadataField value={metadata} onChange={setMetadata} /> : null}
      </div>
      <aside className="space-y-3">
        <div className="rounded-lg border bg-card p-3 text-sm">
          <p className="font-medium">
            {modeLabel(data.schema.compatibility, data.schema.read_only)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {caps.kind === "connected"
              ? data.schema.compatibility === "NONE"
                ? "The registry does not check it: any definition is kept."
                : "The registry checks it under this mode, against the versions the mode names."
              : data.schema.compatibility.endsWith("_TRANSITIVE")
                ? `Checked against every version from version ${data.schema.checkpoint} (the checkpoint) on.`
                : data.schema.compatibility === "NONE"
                  ? "Not checked: any definition is kept."
                  : `Checked against the newest version, ${data.schema.latest_version}.`}
          </p>
        </div>
        {problem ? (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/5 p-2 text-sm text-destructive"
          >
            {problem}
          </p>
        ) : null}
        {result ? (
          <CheckResult
            result={result}
            stale={stale}
            registered={registered}
            keepsRefused={caps.keeps_refused}
          />
        ) : null}
      </aside>
    </div>
  );
}

function CheckResult({
  result,
  stale,
  registered,
  keepsRefused,
}: {
  result: VersionCheck;
  stale: boolean;
  registered: boolean;
  /** Kept here: a refused version is kept with its reasons. A connected registry keeps nothing. */
  keepsRefused: boolean;
}) {
  const good = result.outcome === "compatible" || result.outcome === "created";
  const same = result.outcome === "existing";
  const title =
    result.outcome === "created"
      ? `Kept as version ${result.version}`
      : result.outcome === "compatible"
        ? "Compatible: it can be registered"
        : same
          ? `Already version ${result.version} (id ${result.id})`
          : result.outcome === "read_only"
            ? "This schema takes no new versions"
            : result.outcome === "invalid"
              ? "Not a valid definition"
              : result.outcome === "wrong_format"
                ? "Not this schema's format"
                : "Not compatible";
  return (
    <div
      role="status"
      className={cn(
        "space-y-2 rounded-lg border p-3 text-sm",
        good
          ? "border-emerald-500/40 bg-emerald-500/5"
          : same
            ? "bg-muted/40"
            : "border-amber-500/50 bg-amber-500/5",
      )}
    >
      <p className="flex items-center gap-1.5 font-medium">
        {good ? (
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
        ) : same ? (
          <Info className="h-4 w-4" />
        ) : (
          <XCircle className="h-4 w-4 text-amber-600" />
        )}
        {title}
      </p>
      {stale ? (
        <p className="text-xs text-muted-foreground">The definition changed since this check.</p>
      ) : null}
      {result.changes ? <p className="text-xs">Fields: {result.changes}</p> : null}
      {result.messages.length ? (
        <ul className="list-disc space-y-1 pl-4 text-xs">
          {result.messages.map((m, i) => (
            <li key={i}>{m}</li>
          ))}
        </ul>
      ) : null}
      {result.outcome === "incompatible" ? (
        <p className="text-xs text-muted-foreground">
          {!keepsRefused
            ? registered
              ? "The registry refused it; nothing was kept."
              : "Registering it would be refused by the registry."
            : registered
              ? "Refused, and kept as a refused attempt on the Versions tab with these reasons."
              : "Registering it would be refused, and the attempt kept on the Versions tab with these reasons."}
        </p>
      ) : null}
    </div>
  );
}

function ViewDialog({
  tokenRef,
  schemaId,
  version,
  onClose,
}: {
  tokenRef: { current: string | undefined };
  schemaId: string;
  version: RegistryVersionView | null;
  onClose: () => void;
}) {
  const defs = useDefinitions(tokenRef, schemaId, version ? [version.id] : []);
  const text = version ? defs[version.id] : undefined;
  return (
    <Dialog open={!!version} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{version ? versionName(version) : ""}</DialogTitle>
          <DialogDescription>
            {version?.status === "failed"
              ? "Refused, so it has no number or id. Its reasons are below."
              : `Id ${version?.global_id}: the number a message's header carries.`}
          </DialogDescription>
        </DialogHeader>
        {version?.status === "failed" && version.reason ? (
          <ul className="list-disc space-y-1 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 pl-6 text-xs">
            {version.reason.split("\n").map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        ) : null}
        {version?.fields ? (
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">Fields</p>
            <div className="flex flex-wrap gap-1">
              {version.fields.map(([n, t]) => (
                <Chip key={n} mono>
                  {n}: {t}
                </Chip>
              ))}
            </div>
          </div>
        ) : null}
        {version?.references.length ? (
          <p className="text-xs text-muted-foreground">
            References:{" "}
            {version.references
              .map((r) => `${r.name} → ${r.subject} version ${r.version}`)
              .join(", ")}
          </p>
        ) : null}
        <pre className="max-h-[50vh] overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-[11px] leading-5">
          {text ?? "Loading…"}
        </pre>
      </DialogContent>
    </Dialog>
  );
}

function MetadataDialog({
  tokenRef,
  version,
  onClose,
  onSaved,
}: {
  tokenRef: { current: string | undefined };
  version: RegistryVersionView | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const saveFn = useServerFn(setRegistryVersionMetadata);
  const [pairs, setPairs] = useState<[string, string][]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (version) setPairs(version.metadata.length ? version.metadata : [["", ""]]);
  }, [version]);
  const save = async () => {
    if (!version || !tokenRef.current) return;
    setBusy(true);
    try {
      const res = await saveFn({
        data: {
          access_token: tokenRef.current,
          version_id: version.id,
          metadata: metadataOut(pairs),
        },
      });
      if (!res.ok) return void toast.error(res.error);
      toast.success("Metadata saved");
      onClose();
      onSaved();
    } catch (e) {
      reportFailure("save the metadata", e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!version} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Metadata of {version ? versionName(version) : ""}</DialogTitle>
          <DialogDescription>
            Notes on this version for people and tools; they do not change the schema.
          </DialogDescription>
        </DialogHeader>
        <MetadataField value={pairs} onChange={setPairs} />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={busy}>
            <Pencil className="mr-1.5 h-4 w-4" /> Save metadata
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SettingsDialog({
  open,
  onClose,
  tokenRef,
  data,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  tokenRef: { current: string | undefined };
  data: Loaded;
  onSaved: () => void;
}) {
  const saveFn = useServerFn(updateRegistrySchema);
  const [mode, setMode] = useState<ModeChoice>(
    modeChoiceOf(data.schema.compatibility, data.schema.read_only),
  );
  const [checkpoint, setCheckpoint] = useState(String(data.schema.checkpoint));
  const [description, setDescription] = useState(data.schema.description);
  const [busy, setBusy] = useState(false);
  const numbers = data.versions
    .filter((v) => v.status === "available" && !v.deleted)
    .map((v) => v.version!);

  useEffect(() => {
    if (!open) return;
    setMode(modeChoiceOf(data.schema.compatibility, data.schema.read_only));
    setCheckpoint(String(data.schema.checkpoint));
    setDescription(data.schema.description);
  }, [open, data]);

  const modeChanged =
    (mode === "DISABLED" ? data.schema.compatibility : mode) !== data.schema.compatibility;
  // A connected registry's schema: its compatibility alone is set from here, in that registry.
  const connected = data.capabilities.kind === "connected";

  const save = async () => {
    if (!tokenRef.current) return;
    setBusy(true);
    try {
      const res = await saveFn({
        data: connected
          ? {
              access_token: tokenRef.current,
              schema_id: data.schema.id,
              ...(mode !== "DISABLED" ? { compatibility: mode } : {}),
            }
          : {
              access_token: tokenRef.current,
              schema_id: data.schema.id,
              ...(mode === "DISABLED"
                ? { read_only: true }
                : { read_only: false, compatibility: mode }),
              ...(Number(checkpoint) !== data.schema.checkpoint
                ? { checkpoint: Number(checkpoint) }
                : {}),
              description: description.trim(),
            },
      });
      if (!res.ok) return void toast.error(res.error);
      toast.success(
        connected ? "Saved in the registry" : `Saved. Checkpoint: version ${res.checkpoint}`,
      );
      onClose();
      onSaved();
    } catch (e) {
      reportFailure("save the schema's settings", e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Schema settings</DialogTitle>
          <DialogDescription>
            {connected
              ? "Set in the connected registry, for versions registered there from now on."
              : "A new mode applies to versions registered from now on; the ones kept are not checked again."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <CompatibilityField
            id="ss-mode"
            value={mode}
            onChange={setMode}
            allowDisabled={!connected}
            connected={connected}
          />
          {connected ? null : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="ss-cp">Checkpoint</Label>
                <Select value={checkpoint} onValueChange={setCheckpoint}>
                  <SelectTrigger id="ss-cp">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {numbers.map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        Version {n}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  The &ldquo;all versions&rdquo; modes compare with every version from this one on.
                  {modeChanged && Number(checkpoint) === data.schema.checkpoint
                    ? ` A new mode moves it to the newest version, ${data.schema.latest_version}, unless you pick one here.`
                    : ""}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ss-desc">Description</Label>
                <Input
                  id="ss-desc"
                  value={description}
                  maxLength={2000}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={busy}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
