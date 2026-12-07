// MCP Builder — the list of servers you have authored.
//
// The counterpart to /mcp: that page connects to somebody else's MCP server,
// this one is where you write your own. A server here is Python (FastMCP) that
// runs on the same sandboxed kernel the Developer workspace uses, reachable
// over Streamable HTTP once deployed.
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowUpRight,
  Copy,
  Flame,
  Globe,
  Loader2,
  Plug,
  Plus,
  Trash2,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/PageHeader";
import { Badge } from "@/components/ui/badge";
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
import { Skeleton } from "@/components/ui/skeleton";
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

const STATUS_STYLES: Record<string, string> = {
  ready: "bg-emerald-500",
  deploying: "bg-amber-500 animate-pulse",
  error: "bg-rose-500",
  stopped: "bg-muted-foreground/40",
  draft: "bg-muted-foreground/40",
};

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
  const shownApps = apps.filter((a) => favourites.keep(a.id));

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
    <div className="dot-matrix-bg min-h-full p-6 sm:p-8">
      <PageHeader
        title="MCP Builder"
        description="Write an MCP server in Python, run it in a sandbox, and call it from your agents or any MCP client."
        className="mb-6"
        actions={
          <>
            {/* First in the row, so the buttons stay where they are when it appears. */}
            <FavouritesFilter filter={favourites} />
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

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : apps.length === 0 ? (
        <EmptyState
          onPick={(id) => {
            setTemplate(id);
            setNewOpen(true);
          }}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shownApps.map((app) => (
            <div
              key={app.id}
              className="group flex flex-col rounded-xl border border-border bg-card p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
            >
              <div className="flex items-start justify-between gap-2">
                <Link
                  to="/mcp-builder/$appId"
                  params={{ appId: app.id }}
                  className="min-w-0 flex-1"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "h-2 w-2 shrink-0 rounded-full",
                        STATUS_STYLES[app.status] ?? "bg-muted-foreground/40",
                      )}
                      title={app.status}
                    />
                    <span className="truncate font-medium text-foreground">{app.name}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                    {app.description || "No description."}
                  </p>
                </Link>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7 shrink-0 text-muted-foreground opacity-0 transition group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100 hover:text-destructive"
                  onClick={() => setPendingDelete(app)}
                  aria-label={`Delete ${app.name}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
                <StarButton kind="mcp_app" id={app.id} name={app.name} />
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <Badge variant="secondary" className="text-[10px]">
                  {app.tools.length} {app.tools.length === 1 ? "tool" : "tools"}
                </Badge>
                {app.keep_warm && (
                  <Badge variant="outline" className="gap-1 text-[10px]">
                    <Flame className="h-3 w-3" />
                    Warm
                  </Badge>
                )}
                {app.is_public && (
                  <Badge variant="outline" className="gap-1 text-[10px]">
                    <Globe className="h-3 w-3" />
                    Public
                  </Badge>
                )}
                {app.registered_server_id && (
                  <Badge variant="outline" className="gap-1 text-[10px]">
                    <Plug className="h-3 w-3" />
                    Agents
                  </Badge>
                )}
              </div>

              {app.status === "error" && app.deploy_error && (
                <p className="mt-2 line-clamp-2 text-[11px] text-destructive">{app.deploy_error}</p>
              )}

              <div className="mt-auto flex items-center justify-between pt-3 text-[11px] text-muted-foreground">
                <span className="truncate font-mono">/{app.slug}</span>
                <Link
                  to="/mcp-builder/$appId"
                  params={{ appId: app.id }}
                  aria-label={`Open ${app.name}`}
                  className="inline-flex items-center gap-1 font-medium text-primary opacity-0 transition group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100"
                >
                  Open <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>
            </div>
          ))}
        </div>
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
