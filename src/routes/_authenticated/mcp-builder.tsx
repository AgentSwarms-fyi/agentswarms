// MCP Builder — the list of servers you have authored.
//
// The counterpart to /mcp: that page connects to somebody else's MCP server,
// this one is where you write your own. A server here is Python (FastMCP) that
// runs on the same sandboxed kernel the Developer workspace uses, reachable
// over Streamable HTTP once deployed.
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";

import { useEffect, useState } from "react";

import { useServerFn } from "@tanstack/react-start";

import { Flame, Globe, Loader2, Plug, Plus, Trash2, Wrench } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/PageHeader";
import { StartRow } from "@/components/list/StartRow";
import { McpTemplateArt } from "@/components/mcp/TemplateArt";

import {
  ListTable,
  ListToolbar,
  NameCell,
  StatusText,
  type ListColumn,
} from "@/components/list/ListPage";

import { ago, matches } from "@/lib/listFormat";

import { Button } from "@/components/ui/button";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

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

import { StarButton } from "@/components/StarButton";

import { FavouritesFilter } from "@/components/FavouritesFilter";

import { useFavouritesFilter } from "@/hooks/use-favourites-filter";

import { usePageIntent } from "@/hooks/use-page-intent";

import { MCP_TEMPLATES } from "@/lib/mcpTemplates";

import { readPageIntent } from "@/lib/pageIntent";

import { cn } from "@/lib/utils";

import { useSingleFlight } from "@/lib/singleFlight";

import {
  mcpAppCreate,
  mcpAppDelete,
  mcpAppList,
  type McpAppSummary,
} from "@/utils/mcpApps.functions";

export const Route = createFileRoute("/_authenticated/mcp-builder")({
  component: McpBuilderPage,
  head: () => ({ meta: [{ title: "MCP Builder — AgentSwarms" }] }),
  // `?new=1` starts a new server — how the "New" menu links here
  // (src/lib/pageIntent.ts). A server is opened on its own page, not from here.
  validateSearch: (s: Record<string, unknown>) => readPageIntent(s),
});

function McpBuilderPage() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const listFn = useServerFn(mcpAppList);
  const createFn = useServerFn(mcpAppCreate);
  const deleteFn = useServerFn(mcpAppDelete);

  const [apps, setApps] = useState<McpAppSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [name, setName] = useState("");
  const [template, setTemplate] = useState(MCP_TEMPLATES[0].id);
  const [pendingDelete, setPendingDelete] = useState<McpAppSummary | null>(null);
  const favourites = useFavouritesFilter(
    "mcp_app",
    apps.map((a) => a.id),
  );
  const [query, setQuery] = useState("");
  const shownApps = apps.filter(
    (a) => favourites.keep(a.id) && matches(query, a.name, a.description, a.slug),
  );

  const mcpColumns: ListColumn<McpAppSummary>[] = [
    {
      id: "name",
      header: "Name",
      width: "38%",
      sort: (a, b) => a.name.localeCompare(b.name),
      cell: (app) => (
        <NameCell
          icon={<Wrench />}
          name={app.name}
          description={app.description || null}
          link={(children) => (
            <Link
              to="/mcp-builder/$appId"
              params={{ appId: app.id }}
              aria-label={`Open ${app.name}`}
              className="min-w-0 truncate"
            >
              {children}
            </Link>
          )}
        />
      ),
    },
    {
      id: "status",
      header: "Status",
      width: "13%",
      sort: (a, b) => a.status.localeCompare(b.status),
      cell: (app) => (
        <StatusText
          state={app.status}
          title={app.status === "error" ? (app.deploy_error ?? undefined) : undefined}
        />
      ),
    },
    {
      id: "tools",
      header: "Tools",
      width: "8%",
      align: "right",
      sort: (a, b) => a.tools.length - b.tools.length,
      cell: (app) => app.tools.length,
    },
    {
      id: "reach",
      header: "Reach",
      width: "15%",
      hideBelow: "md",
      cell: (app) => (
        <span className="flex items-center gap-2 text-muted-foreground">
          {app.registered_server_id ? (
            <span title="Your agents can call it" className="inline-flex items-center gap-1">
              <Plug className="h-3.5 w-3.5" aria-hidden />
              <span className="text-xs">Agents</span>
            </span>
          ) : null}
          {app.is_public ? (
            <span
              title="Any MCP client with a key can call it"
              className="inline-flex items-center gap-1"
            >
              <Globe className="h-3.5 w-3.5" aria-hidden />
              <span className="text-xs">Public</span>
            </span>
          ) : null}
          {app.keep_warm ? (
            <span title="Kept warm between calls" aria-label="Kept warm">
              <Flame className="h-3.5 w-3.5" aria-hidden />
            </span>
          ) : null}
          {!app.registered_server_id && !app.is_public ? <span>—</span> : null}
        </span>
      ),
    },
    {
      id: "path",
      header: "Path",
      width: "14%",
      hideBelow: "lg",
      cell: (app) => (
        <span className="block truncate font-mono text-xs text-muted-foreground">/{app.slug}</span>
      ),
    },
    {
      id: "updated",
      header: "Updated",
      width: "7.5rem",
      hideBelow: "sm",
      sort: (a, b) => a.updated_at.localeCompare(b.updated_at),
      cell: (app) => <span className="text-muted-foreground">{ago(app.updated_at)}</span>,
    },
  ];

  const load = async () => {
    const res = await listFn({});
    if (res.ok) setApps(res.apps);
    else toast.error(res.error);
    setLoading(false);
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A link here can ask for a new server, from one template (the template
  // gallery's links). Each server has a page of its own, so there is nothing on
  // this one to open.
  usePageIntent(search, {
    ready: !loading,
    noun: "MCP server",
    onNew: (from) => {
      if (from) {
        const t = MCP_TEMPLATES.find((x) => x.id === from);
        if (!t) return false;
        setTemplate(t.id);
        setName((cur) => cur || t.title);
      }
      setNewOpen(true);
    },
  });

  // R214: Enter in the name field skipped the button's in-flight guard, and a
  // call that threw left `creating` set, so the button stayed disabled.
  const create = useSingleFlight(async () => {
    if (!name.trim()) return;
    setCreating(true);
    try {
      const res = await createFn({ data: { name: name.trim(), template } });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setNewOpen(false);
      setName("");
      void navigate({ to: "/mcp-builder/$appId", params: { appId: res.id } });
    } catch (e) {
      toast.error(`Could not create the app: ${(e as Error).message}`);
    } finally {
      setCreating(false);
    }
  });

  const remove = async (app: McpAppSummary) => {
    const res = await deleteFn({ data: { id: app.id } });
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(`Deleted "${app.name}"`);
    setPendingDelete(null);
    void load();
  };

  return (
    <div className="min-h-full space-y-5 p-6">
      <PageHeader
        title="MCP Builder"
        description="Write an MCP server in Python, run it in a sandbox, and call it from your agents or any MCP client."
        actions={
          <>
            <Button asChild variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
              <Link to="/mcp">
                <Plug className="h-4 w-4" />
                Connected servers
              </Link>
            </Button>
            <Button onClick={() => setNewOpen(true)} className="gap-1.5">
              <Plus className="h-4 w-4" />
              New server
            </Button>
          </>
        }
      />

      {!loading && apps.length === 0 ? (
        <EmptyState
          onPick={(id) => {
            setTemplate(id);
            setNewOpen(true);
          }}
        />
      ) : (
        <>
          <StartRow
            items={MCP_TEMPLATES.map((t) => ({
              id: t.id,
              title: t.title,
              detail: t.tagline,
              art: <McpTemplateArt id={t.id} />,
              onClick: () => {
                setTemplate(t.id);
                setNewOpen(true);
              },
            }))}
          />
          <ListToolbar
            search={query}
            onSearch={setQuery}
            placeholder="Search servers by name, description, or path"
            filters={<FavouritesFilter filter={favourites} />}
          />
          <ListTable
            label="MCP servers"
            rows={shownApps}
            columns={mcpColumns}
            rowKey={(a) => a.id}
            loading={loading}
            empty={null}
            noMatch={
              <p className="text-center text-sm text-muted-foreground">
                No servers match your search.
              </p>
            }
            footer={`${shownApps.length} of ${apps.length} ${apps.length === 1 ? "server" : "servers"}`}
            actions={(app) => (
              <>
                <StarButton kind="mcp_app" id={app.id} name={app.name} />
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7 text-muted-foreground hover:text-destructive"
                  onClick={() => setPendingDelete(app)}
                  aria-label={`Delete ${app.name}`}
                  title="Delete"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </>
            )}
          />
        </>
      )}

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="max-w-lg [&>*]:min-w-0">
          <DialogHeader>
            <DialogTitle>New MCP server</DialogTitle>
            <DialogDescription>
              Start from a template — each one deploys as-is, so you can press Deploy first and edit
              afterwards.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="mcp-name">Name</Label>
              <Input
                id="mcp-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Billing tools"
                onKeyDown={(e) => {
                  if (e.key === "Enter") void create();
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Template</Label>
              <div className="grid gap-2">
                {MCP_TEMPLATES.map((t) => (
                  <button
                    aria-pressed={template === t.id}
                    key={t.id}
                    type="button"
                    onClick={() => setTemplate(t.id)}
                    className={cn(
                      "rounded-lg border p-3 text-left transition",
                      template === t.id
                        ? "border-primary bg-primary/5"
                        : "border-border hover:border-primary/40",
                    )}
                  >
                    <div className="text-sm font-medium text-foreground">{t.title}</div>
                    <div className="text-xs text-muted-foreground">{t.tagline}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setNewOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void create()} disabled={!name.trim() || creating}>
              {creating && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!pendingDelete} onOpenChange={(o) => !o && setPendingDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{pendingDelete?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              This stops the server, revokes every API key it issued, and removes it from your
              connected servers. Anything calling it — including your own agents — will start
              failing. The source and its version history are deleted too.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => pendingDelete && void remove(pendingDelete)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function EmptyState({ onPick }: { onPick: (templateId: string) => void }) {
  return (
    <div className="rounded-xl border border-border bg-card p-8 text-center shadow-sm">
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-primary/10 text-primary">
        <Wrench className="h-7 w-7" />
      </div>
      <h2 className="mt-4 text-lg font-semibold text-foreground">Build your first MCP server</h2>
      <p className="mx-auto mt-1 max-w-lg text-sm text-muted-foreground">
        Anything you can reach from Python can become a tool — an internal API, a database, your
        knowledge base. Pick a starting point:
      </p>
      <div className="mx-auto mt-5 grid max-w-3xl gap-3 sm:grid-cols-3">
        {MCP_TEMPLATES.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onPick(t.id)}
            className="rounded-xl border border-border p-4 text-left transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
          >
            <div className="text-sm font-medium text-foreground">{t.title}</div>
            <div className="mt-1 text-xs text-muted-foreground">{t.tagline}</div>
          </button>
        ))}
      </div>
    </div>
  );
}
