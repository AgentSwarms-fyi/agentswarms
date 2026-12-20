// Data engineering -> Schema Registry: the registries.
//
// A registry holds schemas (a registry API's "subjects"); each schema has
// versions, and a new version is kept only when it is compatible with the
// ones before it under the schema's mode. Producers and consumers reach a
// registry through its API (the Confluent protocol) with a gateway key, and
// pipelines read it to decode their topics. A registry is kept here, or
// connected: one the team already runs elsewhere, read (and, when its owner
// allows, changed) through its own API. This page lists the caller's
// registries and the ones shared with them; one registry is
// schema-registry_.$registryId.
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  BookMarked,
  CircleAlert,
  GitCompareArrows,
  Plug,
  Plus,
  RefreshCw,
  ShieldCheck,
  Workflow,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import {
  ListTable,
  ListToolbar,
  NameCell,
  Chip,
  type ListColumn,
} from "@/components/list/ListPage";
import { PageHeader } from "@/components/PageHeader";
import { StarButton } from "@/components/StarButton";
import {
  CompatibilityField,
  ConnectionFields,
  connectionProblem,
  EMPTY_CONNECTION,
  modeLabel,
  type ConnectionDraft,
  type ModeChoice,
} from "@/components/schemaRegistry/parts";
import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { usePageIntent } from "@/hooks/use-page-intent";
import { useTokenRef } from "@/hooks/use-token-ref";
import { ago } from "@/lib/listFormat";
import { readPageIntent } from "@/lib/pageIntent";
import { cn } from "@/lib/utils";
import {
  createSchemaRegistry,
  listSchemaRegistries,
  type RegistrySummary,
} from "@/utils/schemaRegistry.functions";

export const Route = createFileRoute("/_authenticated/schema-registry")({
  head: () => ({ meta: [{ title: "Schema Registry — AgentSwarms" }] }),
  component: SchemaRegistryPage,
  // `?new=1` opens the new-registry dialog, as the "New" menu links here.
  validateSearch: (s: Record<string, unknown>) => readPageIntent(s),
});

function SchemaRegistryPage() {
  const { session } = useAuth();
  const { tokenRef, signedIn } = useTokenRef(session?.access_token);
  const navigate = useNavigate();
  const search = Route.useSearch();
  const listFn = useServerFn(listSchemaRegistries);
  const [items, setItems] = useState<RegistrySummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!tokenRef.current) return;
    setRefreshing(true);
    try {
      const res = await listFn({ data: { access_token: tokenRef.current } });
      if (res.ok) {
        setItems(res.registries);
        setError(null);
      } else setError(res.error);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, [listFn, tokenRef]);

  useEffect(() => {
    if (signedIn) void load();
  }, [signedIn, load]);

  usePageIntent(search, {
    ready: items !== null,
    noun: "registry",
    onNew: () => setCreating(true),
  });

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (items ?? []).filter(
      (r) => !q || r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q),
    );
  }, [items, query]);

  const columns: ListColumn<RegistrySummary>[] = [
    {
      id: "name",
      header: "Registry",
      width: "40%",
      cell: (r) => (
        <NameCell
          icon={
            r.kind === "connected" ? (
              <Plug className="h-4 w-4" />
            ) : (
              <BookMarked className="h-4 w-4" />
            )
          }
          name={r.name}
          description={
            r.kind === "connected"
              ? [r.host ? `Connected to ${r.host}` : "Connected", r.description]
                  .filter(Boolean)
                  .join(" · ")
              : r.description || null
          }
          badge={
            r.access === "read" ? (
              <Chip>Shared{r.owner ? ` by ${r.owner}` : ""}</Chip>
            ) : r.kind === "connected" && r.reach_error ? (
              <span title={r.reach_error}>
                <Chip>Not reached</Chip>
              </span>
            ) : undefined
          }
          link={(children) => (
            <Link
              to="/schema-registry/$registryId"
              params={{ registryId: r.id }}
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
      id: "mode",
      header: "New schemas start",
      hideBelow: "lg",
      cell: (r) => (
        <span className="text-sm">
          {r.kind === "connected" ? "As the registry says" : modeLabel(r.default_compatibility)}
        </span>
      ),
    },
    {
      id: "schemas",
      header: "Schemas",
      align: "right",
      cell: (r) => <span className="tabular-nums">{r.schemas ?? "—"}</span>,
      sort: (a, b) => (a.schemas ?? -1) - (b.schemas ?? -1),
    },
    {
      id: "versions",
      header: "Versions",
      align: "right",
      hideBelow: "sm",
      // A connected registry's versions are counted on its page, not here.
      cell: (r) => <span className="tabular-nums">{r.versions ?? "—"}</span>,
      sort: (a, b) => (a.versions ?? -1) - (b.versions ?? -1),
    },
    {
      id: "updated",
      header: "Changed",
      hideBelow: "lg",
      cell: (r) =>
        r.kind === "connected" ? (
          <span
            className="whitespace-nowrap text-xs text-muted-foreground"
            title={r.reach_error ?? r.reached_at ?? undefined}
          >
            {r.reached_at ? `Read ${ago(r.reached_at)}` : "Not read yet"}
          </span>
        ) : (
          <span className="whitespace-nowrap text-xs text-muted-foreground" title={r.updated_at}>
            {ago(r.updated_at)}
          </span>
        ),
      sort: (a, b) => a.updated_at.localeCompare(b.updated_at),
    },
  ];

  return (
    <div className="w-full space-y-5 p-4 sm:p-6">
      <PageHeader
        title="Schema Registry"
        description="Keep the shape of your streams' messages in one place, check every change before producers use it, and decode topics in pipelines by schema id."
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
            <Button onClick={() => setCreating(true)}>
              <Plus className="mr-1.5 h-4 w-4" /> New registry
            </Button>
          </>
        }
      />

      {error ? (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <CircleAlert className="mt-0.5 h-4 w-4 text-destructive" />
          <div>
            <p className="font-medium">The registries could not be loaded</p>
            <p className="text-muted-foreground">{error}</p>
          </div>
        </div>
      ) : items && items.length === 0 ? (
        <Onboarding onCreate={() => setCreating(true)} />
      ) : (
        <>
          <ListToolbar
            search={query}
            onSearch={setQuery}
            placeholder="Search by name or description"
          />
          <ListTable
            label="Schema registries"
            rows={shown}
            columns={columns}
            rowKey={(r) => r.id}
            actions={(r) => <StarButton kind="schema_registry" id={r.id} name={r.name} />}
            loading={items === null}
            empty={null}
            noMatch={
              query.trim() ? (
                <p className="text-center text-sm text-muted-foreground">
                  Nothing matches “{query}”.
                </p>
              ) : undefined
            }
            footer={
              items
                ? `${shown.length} of ${items.length} registr${items.length === 1 ? "y" : "ies"} · ${items.reduce((n, r) => n + (r.schemas ?? 0), 0)} schemas`
                : null
            }
          />
        </>
      )}

      <NewRegistryDialog
        open={creating}
        onClose={() => setCreating(false)}
        tokenRef={tokenRef}
        onCreated={(id) =>
          void navigate({ to: "/schema-registry/$registryId", params: { registryId: id } })
        }
      />
    </div>
  );
}

function Onboarding({ onCreate }: { onCreate: () => void }) {
  const pillars = [
    {
      icon: ShieldCheck,
      title: "Every change checked before it is used",
      body: "A new version is kept only if it is compatible with the ones before it: readers on the new version can read old data, old readers can read new data, or both.",
    },
    {
      icon: GitCompareArrows,
      title: "Versions you can compare",
      body: "Each schema keeps its versions, the ones refused and why, side by side with what changed, and metadata on each.",
    },
    {
      icon: Workflow,
      title: "Producers, consumers and pipelines read the same thing",
      body: "Kafka serializers register and look up schemas through the registry API with a gateway key; pipelines decode a topic's Avro, Protobuf or JSON Schema messages by their schema id.",
    },
    {
      icon: Plug,
      title: "Or connect the registry you already run",
      body: "Point at its address: its schemas and versions show here beside the ones kept here, compared and checked the same way, and pipelines read it without its secrets.",
    },
  ];
  return (
    <div className="space-y-4 rounded-xl border bg-card p-6">
      <div className="max-w-2xl space-y-1">
        <h2 className="text-base font-semibold">Start with a registry</h2>
        <p className="text-sm text-muted-foreground">
          A registry holds the schemas of one team, product or environment. Make one, add a schema
          with its first version, and point producers at its address; or connect a registry you
          already run.
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {pillars.map((p) => (
          <div key={p.title} className="space-y-1.5 rounded-lg border p-4">
            <p.icon className="h-4 w-4 text-primary" />
            <p className="text-sm font-medium">{p.title}</p>
            <p className="text-xs text-muted-foreground">{p.body}</p>
          </div>
        ))}
      </div>
      <Button onClick={onCreate}>
        <Plus className="mr-1.5 h-4 w-4" /> New registry
      </Button>
    </div>
  );
}

function NewRegistryDialog({
  open,
  onClose,
  tokenRef,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  tokenRef: { current: string | undefined };
  onCreated: (id: string) => void;
}) {
  const createFn = useServerFn(createSchemaRegistry);
  const [kind, setKind] = useState<"builtin" | "connected">("builtin");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState<ModeChoice>("BACKWARD");
  const [connection, setConnection] = useState<ConnectionDraft>(EMPTY_CONNECTION);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setKind("builtin");
      setName("");
      setDescription("");
      setMode("BACKWARD");
      setConnection(EMPTY_CONNECTION);
    }
  }, [open]);

  const missing = kind === "connected" ? connectionProblem(connection) : null;

  const submit = async () => {
    if (!tokenRef.current) return;
    setBusy(true);
    try {
      const res = await createFn({
        data: {
          access_token: tokenRef.current,
          name: name.trim(),
          description: description.trim(),
          default_compatibility: mode === "DISABLED" ? "BACKWARD" : mode,
          ...(kind === "connected" ? { connection } : {}),
        },
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        kind === "connected" ? `Connected ${name.trim()}` : `Registry ${name.trim()} created`,
      );
      onClose();
      onCreated(res.id);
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
          <DialogTitle>New registry</DialogTitle>
          <DialogDescription>
            A home for schemas, or a registry you already run, shown here beside the others.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div
            role="radiogroup"
            aria-label="Kind of registry"
            className="grid gap-2 sm:grid-cols-2"
          >
            {(
              [
                [
                  "builtin",
                  "Keep schemas here",
                  "Its address is on its page, for producers and consumers.",
                ],
                ["connected", "Connect a registry", "One you already run: its schemas stay there."],
              ] as const
            ).map(([k, title, hint]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                aria-label={title}
                onClick={() => setKind(k)}
                className={cn(
                  "rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  kind === k ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                )}
              >
                <span className="block text-sm font-medium">{title}</span>
                <span className="block text-xs text-muted-foreground">{hint}</span>
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sr-name">Name</Label>
            <Input
              id="sr-name"
              value={name}
              maxLength={80}
              placeholder="orders-prod"
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sr-desc">Description (optional)</Label>
            <Textarea
              id="sr-desc"
              rows={2}
              value={description}
              maxLength={2000}
              placeholder="Schemas of the order and payment topics"
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          {kind === "builtin" ? (
            <CompatibilityField
              id="sr-mode"
              label="New schemas start with"
              value={mode}
              onChange={setMode}
              allowDisabled={false}
            />
          ) : (
            <ConnectionFields
              id="sr-conn"
              value={connection}
              onChange={setConnection}
              tokenRef={tokenRef}
            />
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={busy || !name.trim() || !!missing}>
            {kind === "connected" ? (busy ? "Connecting…" : "Connect registry") : "Create registry"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
