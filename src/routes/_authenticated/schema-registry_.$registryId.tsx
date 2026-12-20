// Data engineering -> Schema Registry -> one registry: its schemas, how
// producers and consumers reach it, and (for its owner) adding schemas,
// sharing, settings and deleting. A connected registry (one the team runs
// elsewhere) shows its subjects the same way, with its connection's state;
// its owner edits the connection and disconnects it here. One schema's
// versions are on schema-registry_.schemas.$schemaId.
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowLeft,
  CircleAlert,
  FileCode2,
  KeyRound,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import {
  Chip,
  ListTable,
  ListToolbar,
  NameCell,
  type ListColumn,
} from "@/components/list/ListPage";
import { PageHeader } from "@/components/PageHeader";
import {
  CompatibilityField,
  ConnectionFields,
  connectionProblem,
  CopyButton,
  DefinitionField,
  EXAMPLE_DEFINITIONS,
  FormatField,
  MetadataField,
  metadataOut,
  modeLabel,
  ReferencesField,
  referencesOut,
  type ConnectionDraft,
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
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { useTokenRef } from "@/hooks/use-token-ref";
import { ago } from "@/lib/listFormat";
import { reportFailure } from "@/lib/silentFailureNet";
import { cn } from "@/lib/utils";
import { FORMAT_LABELS, type SchemaFormat } from "@/utils/schemaRegistry/compat";
import {
  createRegistrySchema,
  deleteSchemaRegistry,
  getSchemaRegistry,
  getSchemaRegistryShares,
  shareSchemaRegistry,
  unshareSchemaRegistry,
  updateSchemaRegistry,
  type RegistrySchemaSummary,
  type RegistryShare,
} from "@/utils/schemaRegistry.functions";

export const Route = createFileRoute("/_authenticated/schema-registry_/$registryId")({
  head: () => ({ meta: [{ title: "Schema Registry — AgentSwarms" }] }),
  component: RegistryPage,
});

type Loaded = Extract<Awaited<ReturnType<typeof getSchemaRegistry>>, { ok: true }>;

function RegistryPage() {
  const { registryId } = Route.useParams();
  const { session } = useAuth();
  const { tokenRef, signedIn } = useTokenRef(session?.access_token);
  const navigate = useNavigate();
  const getFn = useServerFn(getSchemaRegistry);
  const deleteFn = useServerFn(deleteSchemaRegistry);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<null | "schema" | "edit" | "share">(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    async (fresh = false) => {
      if (!tokenRef.current) return;
      setRefreshing(true);
      try {
        const res = await getFn({
          data: { access_token: tokenRef.current, id: registryId, fresh },
        });
        if (res.ok) {
          setData(res);
          setError(null);
        } else setError(res.error);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setRefreshing(false);
      }
    },
    [getFn, tokenRef, registryId],
  );

  useEffect(() => {
    if (signedIn) void load();
  }, [signedIn, load]);

  const own = data?.registry.access === "own";
  const connection = data?.registry.connection ?? null;
  const isConnected = data?.registry.kind === "connected";
  // A connected registry takes new schemas from here only when its owner allows it.
  const canAdd = own && (!isConnected || !!connection?.allow_writes);
  const baseUrl =
    typeof window === "undefined"
      ? ""
      : `${window.location.origin}/api/schema-registry/${registryId}`;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.schemas ?? []).filter(
      (s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
    );
  }, [data, query]);

  const remove = async () => {
    if (!data || !tokenRef.current) return;
    if (isConnected) {
      const ok = await confirmAsk({
        title: `Disconnect ${data.registry.name}?`,
        body: "Its schemas stay in the registry, untouched. This page, the people it is shared with and the pipelines that read it through this connection lose it.",
        actionLabel: "Disconnect",
      });
      if (!ok) return;
      const res = await deleteFn({ data: { access_token: tokenRef.current, id: registryId } });
      if (!res.ok) return void toast.error(res.error);
      toast.success(`Disconnected ${data.registry.name}`);
      void navigate({ to: "/schema-registry" });
      return;
    }
    const typed = await promptAsk({
      title: `Delete ${data.registry.name}?`,
      body: `Its ${data.schemas.length} schema${data.schemas.length === 1 ? "" : "s"} and every version go for good, and producers using its address stop finding them. Type the registry's name to delete it.`,
      actionLabel: "Delete registry",
      input: { placeholder: data.registry.name, required: true },
    });
    if (typed === null) return;
    if (typed.trim() !== data.registry.name) {
      toast.error("The name did not match; nothing was deleted");
      return;
    }
    const res = await deleteFn({ data: { access_token: tokenRef.current, id: registryId } });
    if (!res.ok) return void toast.error(res.error);
    toast.success(`Deleted ${data.registry.name}`);
    void navigate({ to: "/schema-registry" });
  };

  const allColumns: ListColumn<RegistrySchemaSummary>[] = [
    {
      id: "name",
      header: "Schema",
      width: "34%",
      cell: (s) => (
        <NameCell
          icon={<FileCode2 className="h-4 w-4" />}
          name={s.name}
          description={s.description || null}
          link={(children) => (
            <Link
              to="/schema-registry/schemas/$schemaId"
              params={{ schemaId: s.id }}
              className="hover:underline"
            >
              {children}
            </Link>
          )}
        />
      ),
      sort: (a, b) => a.name.localeCompare(b.name),
    },
    {
      id: "format",
      header: "Format",
      hideBelow: "md",
      cell: (s) =>
        s.format ? <Chip>{FORMAT_LABELS[s.format as SchemaFormat] ?? s.format}</Chip> : "—",
    },
    {
      id: "mode",
      header: "Compatibility",
      hideBelow: "lg",
      cell: (s) => <span className="text-sm">{modeLabel(s.compatibility, s.read_only)}</span>,
    },
    {
      id: "latest",
      header: "Latest",
      cell: (s) => (
        <div className="text-sm tabular-nums">
          <span className="whitespace-nowrap">
            {s.latest_version
              ? `Version ${s.latest_version}`
              : isConnected && !s.format
                ? "—"
                : "No versions"}
          </span>
          {s.latest_id ? (
            <span className="block font-mono text-[11px] text-muted-foreground">
              id {s.latest_id}
            </span>
          ) : null}
        </div>
      ),
      sort: (a, b) => (a.latest_version ?? 0) - (b.latest_version ?? 0),
    },
    {
      id: "versions",
      header: "Versions",
      align: "right",
      hideBelow: "md",
      cell: (s) => (
        <span className="whitespace-nowrap tabular-nums">
          {isConnected && !s.format ? "—" : s.versions}
          {s.failed ? (
            <span
              className="ml-1 text-xs text-amber-600 dark:text-amber-400"
              title="Refused versions, kept with why"
            >
              +{s.failed} refused
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: "updated",
      header: "Changed",
      hideBelow: "lg",
      cell: (s) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground" title={s.updated_at}>
          {ago(s.updated_at)}
        </span>
      ),
      sort: (a, b) => a.updated_at.localeCompare(b.updated_at),
    },
  ];
  // A connected registry does not say when a schema last changed.
  const columns = allColumns.filter((c) => !(isConnected && c.id === "updated"));

  return (
    <div className="w-full space-y-5 p-4 sm:p-6">
      <Link
        to="/schema-registry"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" /> Schema Registry
      </Link>
      {error ? (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <CircleAlert className="mt-0.5 h-4 w-4 text-destructive" />
          <div>
            <p className="font-medium">The registry could not be loaded</p>
            <p className="text-muted-foreground">{error}</p>
          </div>
        </div>
      ) : null}
      {data ? (
        <>
          <PageHeader
            title={data.registry.name}
            description={data.registry.description || undefined}
            meta={
              isConnected || !own ? (
                <span className="flex flex-wrap gap-1.5">
                  {isConnected ? (
                    <Chip>
                      <Plug className="mr-1 inline h-3 w-3" />
                      Connected
                    </Chip>
                  ) : null}
                  {!own ? <Chip>Shared with you to read</Chip> : null}
                </span>
              ) : undefined
            }
            actions={
              <>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => void load(true)}
                  disabled={refreshing}
                  aria-label="Refresh"
                  title="Refresh"
                >
                  <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
                </Button>
                {own ? (
                  <>
                    <Button variant="ghost" size="sm" onClick={() => setDialog("edit")}>
                      <Pencil className="mr-1.5 h-4 w-4" /> Edit
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setDialog("share")}>
                      <Share2 className="mr-1.5 h-4 w-4" /> Share
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void remove()}>
                      {isConnected ? (
                        <>
                          <Plug className="mr-1.5 h-4 w-4" /> Disconnect
                        </>
                      ) : (
                        <>
                          <Trash2 className="mr-1.5 h-4 w-4" /> Delete
                        </>
                      )}
                    </Button>
                    {canAdd ? (
                      <Button onClick={() => setDialog("schema")}>
                        <Plus className="mr-1.5 h-4 w-4" /> New schema
                      </Button>
                    ) : null}
                  </>
                ) : null}
              </>
            }
          />

          {isConnected ? (
            <ConnectedCard
              baseUrl={baseUrl}
              connection={connection}
              reachError={data.reach_error}
              own={own}
              onEdit={() => setDialog("edit")}
            />
          ) : (
            <Connect baseUrl={baseUrl} own={own} />
          )}

          <ListToolbar search={query} onSearch={setQuery} placeholder="Search schemas" />
          <ListTable
            label="Schemas"
            rows={shown}
            columns={columns}
            rowKey={(s) => s.id}
            empty={
              <p className="text-center text-sm text-muted-foreground">
                {isConnected
                  ? data.reach_error
                    ? "Its schemas show once the registry can be read."
                    : "The registry has no schemas yet."
                  : own
                    ? "No schemas yet. Add one with its first version, or let a producer register one through the address above."
                    : "No schemas yet."}
              </p>
            }
            noMatch={
              query.trim() ? (
                <p className="text-center text-sm text-muted-foreground">
                  Nothing matches “{query}”.
                </p>
              ) : undefined
            }
            footer={
              isConnected
                ? `${shown.length} of ${data.schemas.length} schema${data.schemas.length === 1 ? "" : "s"}${
                    data.detailed && data.schemas.length > data.detailed
                      ? ` · versions read for the first ${data.detailed}`
                      : ""
                  }${connection?.compatibility ? ` · the registry's compatibility: ${modeLabel(connection.compatibility)}` : ""}`
                : `${shown.length} of ${data.schemas.length} schema${data.schemas.length === 1 ? "" : "s"} · new schemas start ${modeLabel(data.registry.default_compatibility)}`
            }
          />
        </>
      ) : !error ? (
        <div className="h-40 animate-pulse rounded-xl bg-muted/40" />
      ) : null}

      {data ? (
        <>
          <NewSchemaDialog
            open={dialog === "schema"}
            onClose={() => setDialog(null)}
            tokenRef={tokenRef}
            registryId={registryId}
            defaultMode={
              (connection?.compatibility ?? data.registry.default_compatibility) as ModeChoice
            }
            connected={isConnected}
            onCreated={(id) =>
              void navigate({ to: "/schema-registry/schemas/$schemaId", params: { schemaId: id } })
            }
          />
          <EditRegistryDialog
            open={dialog === "edit"}
            onClose={() => setDialog(null)}
            tokenRef={tokenRef}
            registry={data.registry}
            onSaved={() => void load(true)}
          />
          <ShareDialog
            open={dialog === "share"}
            onClose={() => setDialog(null)}
            tokenRef={tokenRef}
            registryId={registryId}
          />
        </>
      ) : null}
    </div>
  );
}

/** How a producer, consumer or tool reaches this registry. */
function Connect({ baseUrl, own }: { baseUrl: string; own: boolean }) {
  const properties = `schema.registry.url=${baseUrl}
basic.auth.credentials.source=USER_INFO
basic.auth.user.info=key:<a gateway key with the schemas scope>`;
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-sm font-medium">Connect producers and consumers</h2>
          <p className="max-w-3xl text-xs text-muted-foreground">
            This address speaks the Confluent schema registry protocol, so Kafka serializers,
            connectors and tools use it as they are. They sign in with a gateway key: the
            <strong> schemas</strong> scope reads and looks schemas up
            {own ? (
              <>
                , <strong>schemas_write</strong> also registers new versions, which are checked like
                the ones added here
              </>
            ) : null}
            . Send the key as the password of basic auth, or as a Bearer token.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link to="/integrations" search={{ tab: "gateway" }}>
            <KeyRound className="mr-1.5 h-4 w-4" /> Make a key
          </Link>
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-2 py-1.5 font-mono text-xs">
          {baseUrl}
        </code>
        <CopyButton text={baseUrl} label="Copy address" />
      </div>
      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          Client settings
        </summary>
        <div className="mt-2 space-y-2">
          <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2 font-mono text-[11px] leading-5">
            {properties}
          </pre>
          <CopyButton text={properties} label="Copy settings" />
        </div>
      </details>
    </section>
  );
}

/** A connected registry: where it is, whether it was reached, and the app's address for reading it. */
function ConnectedCard({
  baseUrl,
  connection,
  reachError,
  own,
  onEdit,
}: {
  baseUrl: string;
  connection: Loaded["registry"]["connection"];
  reachError: string | null;
  own: boolean;
  onEdit: () => void;
}) {
  const properties = `schema.registry.url=${baseUrl}
basic.auth.credentials.source=USER_INFO
basic.auth.user.info=key:<a gateway key with the schemas scope>`;
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <div className="space-y-1">
        <h2 className="text-sm font-medium">Connected registry</h2>
        <p className="max-w-3xl text-xs text-muted-foreground">
          Its schemas stay in the registry at the address below, where producers keep using it. This
          page reads it as {own ? "you" : "its owner"}
          {connection?.allow_writes
            ? ", and its owner may add schemas, register versions and change compatibility from here; the registry checks each one."
            : ", and only reads it."}{" "}
          Pipelines here pick it in a Kafka step&apos;s Registry field and read it through the app:
          their runs need neither its secrets nor an allow-list entry of their own.
        </p>
      </div>
      {connection ? (
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-2 py-1.5 font-mono text-xs">
            {connection.url}
          </code>
          <span className="text-xs text-muted-foreground">
            {connection.auth === "basic"
              ? "Username and password"
              : connection.auth === "bearer"
                ? "Token"
                : "No sign-in"}
            {connection.checked_at && !reachError ? ` · read ${ago(connection.checked_at)}` : ""}
          </span>
        </div>
      ) : null}
      {reachError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
        >
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <div className="min-w-0 space-y-1">
            <p className="font-medium">The registry could not be read just now</p>
            <p className="break-words text-muted-foreground">{reachError}</p>
            {own ? (
              <Button variant="outline" size="sm" onClick={onEdit}>
                <Pencil className="mr-1.5 h-4 w-4" /> Edit the connection
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          Read it through the app
        </summary>
        <div className="mt-2 space-y-2">
          <p className="max-w-3xl text-muted-foreground">
            Tools that only read and look schemas up can use the app&apos;s address with a gateway
            key (the <strong>schemas</strong> scope) instead of the registry&apos;s own sign-in.
            Registering, changing and deleting go to the registry&apos;s own address.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-2 py-1.5 font-mono text-xs">
              {baseUrl}
            </code>
            <CopyButton text={baseUrl} label="Copy address" />
            <Button asChild variant="outline" size="sm">
              <Link to="/integrations" search={{ tab: "gateway" }}>
                <KeyRound className="mr-1.5 h-4 w-4" /> Make a key
              </Link>
            </Button>
          </div>
          <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2 font-mono text-[11px] leading-5">
            {properties}
          </pre>
          <CopyButton text={properties} label="Copy settings" />
        </div>
      </details>
    </section>
  );
}

function NewSchemaDialog({
  open,
  onClose,
  tokenRef,
  registryId,
  defaultMode,
  connected,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  tokenRef: { current: string | undefined };
  registryId: string;
  defaultMode: ModeChoice;
  /** A connected registry: the first version is registered there; no description or metadata. */
  connected: boolean;
  onCreated: (id: string) => void;
}) {
  const createFn = useServerFn(createRegistrySchema);
  const [name, setName] = useState("");
  const [format, setFormat] = useState<SchemaFormat>("AVRO");
  const [mode, setMode] = useState<ModeChoice>(defaultMode);
  const [description, setDescription] = useState("");
  const [definition, setDefinition] = useState(EXAMPLE_DEFINITIONS.AVRO);
  const [touched, setTouched] = useState(false);
  const [refs, setRefs] = useState<RefDraft[]>([]);
  const [metadata, setMetadata] = useState<[string, string][]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName("");
    setFormat("AVRO");
    setMode(defaultMode);
    setDescription("");
    setDefinition(EXAMPLE_DEFINITIONS.AVRO);
    setTouched(false);
    setRefs([]);
    setMetadata([]);
    setProblem(null);
  }, [open, defaultMode]);

  const changeFormat = (f: SchemaFormat) => {
    setFormat(f);
    // An example the person has not edited follows the format.
    if (!touched) setDefinition(EXAMPLE_DEFINITIONS[f]);
  };

  const submit = async () => {
    if (!tokenRef.current) return;
    const r = referencesOut(refs);
    if (!r.ok) return setProblem(r.error);
    setBusy(true);
    setProblem(null);
    try {
      const res = await createFn({
        data: {
          access_token: tokenRef.current,
          registry_id: registryId,
          name: name.trim(),
          format,
          compatibility: mode === "DISABLED" ? "BACKWARD" : mode,
          read_only: mode === "DISABLED",
          description: description.trim(),
          definition,
          references: r.refs,
          metadata: metadataOut(metadata),
        },
      });
      if (!res.ok) return setProblem(res.error);
      toast.success(`${name.trim()} created with version 1`);
      onClose();
      onCreated(res.id);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>New schema</DialogTitle>
          <DialogDescription>
            A schema and its first version
            {connected ? ", registered in the connected registry" : ""}. Name it as its producers
            will: a Kafka topic&apos;s value schema is <code>&lt;topic&gt;-value</code>, its key
            schema <code>&lt;topic&gt;-key</code>.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5 md:col-span-2">
            <Label htmlFor="ns-name">Name</Label>
            <Input
              id="ns-name"
              value={name}
              maxLength={255}
              placeholder="shop-orders-value"
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <FormatField id="ns-format" value={format} onChange={changeFormat} />
          <CompatibilityField
            id="ns-mode"
            value={mode}
            onChange={setMode}
            allowDisabled={!connected}
            connected={connected}
          />
          {connected ? null : (
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="ns-desc">Description (optional)</Label>
              <Input
                id="ns-desc"
                value={description}
                maxLength={2000}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          )}
          <div className="md:col-span-2">
            <DefinitionField
              id="ns-def"
              label="First version"
              value={definition}
              onChange={(v) => {
                setDefinition(v);
                setTouched(true);
              }}
            />
          </div>
          <div className="md:col-span-2">
            <ReferencesField value={refs} onChange={setRefs} format={format} />
          </div>
          {connected ? null : (
            <div className="md:col-span-2">
              <MetadataField value={metadata} onChange={setMetadata} />
            </div>
          )}
        </div>
        {problem ? (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/5 p-2 text-sm text-destructive"
          >
            {problem}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={busy || !name.trim() || !definition.trim()}
          >
            Create schema and version
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditRegistryDialog({
  open,
  onClose,
  tokenRef,
  registry,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  tokenRef: { current: string | undefined };
  registry: Loaded["registry"];
  onSaved: () => void;
}) {
  const saveFn = useServerFn(updateSchemaRegistry);
  const isConnected = registry.kind === "connected";
  const draftOf = (r: Loaded["registry"]): ConnectionDraft => ({
    url: r.connection?.url ?? "",
    auth: (r.connection?.auth as ConnectionDraft["auth"]) ?? "none",
    username_secret: r.connection?.username_secret ?? "",
    password_secret: r.connection?.password_secret ?? "",
    token_secret: r.connection?.token_secret ?? "",
    allow_writes: r.connection?.allow_writes ?? false,
  });
  const [name, setName] = useState(registry.name);
  const [description, setDescription] = useState(registry.description);
  const [mode, setMode] = useState<ModeChoice>(registry.default_compatibility as ModeChoice);
  const [connection, setConnection] = useState<ConnectionDraft>(draftOf(registry));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(registry.name);
    setDescription(registry.description);
    setMode(registry.default_compatibility as ModeChoice);
    setConnection(draftOf(registry));
  }, [open, registry]);

  const missing = isConnected ? connectionProblem(connection) : null;

  const submit = async () => {
    if (!tokenRef.current) return;
    setBusy(true);
    try {
      const res = await saveFn({
        data: {
          access_token: tokenRef.current,
          id: registry.id,
          name: name.trim(),
          description: description.trim(),
          ...(isConnected
            ? { connection }
            : { default_compatibility: mode === "DISABLED" ? "BACKWARD" : mode }),
        },
      });
      if (!res.ok) return void toast.error(res.error);
      toast.success("Saved");
      onClose();
      onSaved();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isConnected ? "Edit connection" : "Edit registry"}</DialogTitle>
          <DialogDescription>
            {isConnected
              ? "A new address or sign-in is tried before it is kept."
              : "Its address stays the same when its name changes."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="er-name">Name</Label>
            <Input
              id="er-name"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="er-desc">Description</Label>
            <Textarea
              id="er-desc"
              rows={2}
              value={description}
              maxLength={2000}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          {isConnected ? (
            <ConnectionFields
              id="er-conn"
              value={connection}
              onChange={setConnection}
              tokenRef={tokenRef}
            />
          ) : (
            <CompatibilityField
              id="er-mode"
              label="New schemas start with"
              value={mode}
              onChange={setMode}
              allowDisabled={false}
            />
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={busy || !name.trim() || !!missing}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ShareDialog({
  open,
  onClose,
  tokenRef,
  registryId,
}: {
  open: boolean;
  onClose: () => void;
  tokenRef: { current: string | undefined };
  registryId: string;
}) {
  const listFn = useServerFn(getSchemaRegistryShares);
  const shareFn = useServerFn(shareSchemaRegistry);
  const unshareFn = useServerFn(unshareSchemaRegistry);
  const [shares, setShares] = useState<RegistryShare[] | null>(null);
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  const [email, setEmail] = useState("");
  const [group, setGroup] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!tokenRef.current) return;
    const res = await listFn({ data: { access_token: tokenRef.current, registry_id: registryId } });
    if (!res.ok) return void toast.error(res.error);
    setShares(res.shares);
    setGroups(res.groups);
  }, [listFn, tokenRef, registryId]);

  useEffect(() => {
    if (open) {
      setEmail("");
      setGroup("");
      void load();
    }
  }, [open, load]);

  const add = async (target: { email: string } | { group_id: string }) => {
    if (!tokenRef.current) return;
    setBusy(true);
    try {
      const res = await shareFn({
        data: { access_token: tokenRef.current, registry_id: registryId, target },
      });
      if (!res.ok) return void toast.error(res.error);
      setEmail("");
      setGroup("");
      await load();
    } catch (e) {
      reportFailure("share the registry", e);
    } finally {
      setBusy(false);
    }
  };

  const drop = async (s: RegistryShare) => {
    if (!tokenRef.current) return;
    const ok = await confirmAsk({
      title: `Stop sharing with ${s.label}?`,
      body: "They stop seeing this registry, and their keys stop reading it.",
      actionLabel: "Stop sharing",
    });
    if (!ok) return;
    const res = await unshareFn({
      data: {
        access_token: tokenRef.current,
        registry_id: registryId,
        principal_type: s.principal_type,
        principal_id: s.principal_id,
      },
    });
    if (!res.ok) return void toast.error(res.error);
    await load();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Share this registry</DialogTitle>
          <DialogDescription>
            People and groups it is shared with read its schemas here and through its address with
            their own keys. Only you add, change and delete. A connected registry is read through
            your connection: they never see its secrets.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex gap-2">
            <Input
              aria-label="Email"
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Button
              onClick={() => void add({ email: email.trim() })}
              disabled={busy || !email.trim()}
            >
              Share
            </Button>
          </div>
          {groups.length ? (
            <div className="flex gap-2">
              <Select value={group} onValueChange={setGroup}>
                <SelectTrigger aria-label="Group">
                  <SelectValue placeholder="A group" />
                </SelectTrigger>
                <SelectContent>
                  {groups.map((g) => (
                    <SelectItem key={g.id} value={g.id}>
                      {g.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                onClick={() => void add({ group_id: group })}
                disabled={busy || !group}
              >
                Share with group
              </Button>
            </div>
          ) : null}
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">Shared with</p>
            {shares === null ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : shares.length === 0 ? (
              <p className="text-sm text-muted-foreground">Only you.</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {shares.map((s) => (
                  <li
                    key={`${s.principal_type}:${s.principal_id}`}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                  >
                    <span className="min-w-0 truncate">
                      {s.label}
                      <span className="ml-2 text-xs text-muted-foreground">
                        {s.principal_type === "group" ? "group" : "person"}
                      </span>
                    </span>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Stop sharing with ${s.label}`}
                      onClick={() => void drop(s)}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
