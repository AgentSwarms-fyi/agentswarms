// MCP server connections, extracted from /mcp so Settings → API Keys can
// host the exact same add/probe/disconnect/remove controls inline instead
// of linking out. Self-fetching, no props — same convention as every other
// credential panel in this app.
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useRefreshOnView } from "@/hooks/use-live-rows";
import { useNow } from "@/hooks/use-data-poll";
import { usePageIntent } from "@/hooks/use-page-intent";
import { listClaim } from "@/lib/listClaim";
import { countLabels } from "@/lib/countClaim";
import { FavouritesFilter } from "@/components/FavouritesFilter";
import { useFavouritesFilter } from "@/hooks/use-favourites-filter";
import { StarButton } from "@/components/StarButton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
} from "@/components/ui/dialog";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Plus,
  Database,
  FolderTree,
  GitBranch,
  Globe,
  Boxes,
  Trash2,
  RefreshCw,
  Wifi,
  WifiOff,
  ChevronRight,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { probeMcpServer } from "@/lib/mcp/probe.functions";
import { saveMcpServer } from "@/lib/mcp/servers.functions";
import { SecretSelect } from "@/components/secrets/SecretSelect";
import type { PageIntent } from "@/lib/pageIntent";
import { cn } from "@/lib/utils";
import type { McpTool } from "@/utils/mcpApps/sse";

type McpServerType = "database" | "filesystem" | "git" | "api" | "custom";
type McpAuthType = "none" | "token" | "oauth";

/** A parameter as a tool's input schema describes it; every part is optional. */
type SchemaParam = {
  type?: string | string[];
  enum?: unknown[];
  anyOf?: unknown[];
  description?: string;
};
type McpServer = {
  id: string;
  name: string;
  type: McpServerType;
  endpoint: string;
  description: string | null;
  status: string;
  tools_count: number;
  tools: McpTool[] | null;
  auth_type: McpAuthType;
  last_ping: string | null;
};

const TYPE_ICON: Record<McpServerType, LucideIcon> = {
  database: Database,
  filesystem: FolderTree,
  git: GitBranch,
  api: Globe,
  custom: Boxes,
};

/** Which button a probe came from, so only that one says it is working. */
type ProbeAction = "connect" | "refresh";

/** `now` moves (useNow), so "0s ago" does not stay "0s ago" (R667). */
function timeAgo(iso: string | null, now: number) {
  if (!iso) return "never";
  const diff = Math.max(0, now - new Date(iso).getTime());
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return `${h}h ago`;
}

/** No link asked for anything: what the panel has when it is inside Settings. */
const NO_INTENT: PageIntent = {};

export function McpServersPanel({
  showBuilderLink = true,
  intent = NO_INTENT,
}: {
  showBuilderLink?: boolean;
  /**
   * What a link into the page asked for: open one server, or add a new one.
   * The /mcp page passes it. Settings does not, because its address is about
   * another page.
   */
  intent?: PageIntent;
}) {
  const { user } = useAuth();
  const now = useNow(15_000);
  const [servers, setServers] = useState<McpServer[]>([]);
  const [loading, setLoading] = useState(true);
  // Why the list could not be read, or null. Both badges below are counts
  // computed from `servers`, so without this a failed read publishes "0
  // connected" and "0 tools available" as though they were measurements.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  const load = async () => {
    // Explicit column list — never select auth_token / auth_token_enc into the
    // browser; the bearer token stays server-side.
    const { data, error } = await supabase
      .from("mcp_servers")
      .select(
        "id, name, type, endpoint, description, status, tools_count, tools, auth_type, last_ping",
      )
      .order("created_at", { ascending: false });
    if (error) {
      toast.error("Failed to load MCP servers");
      setLoadError(error.message);
    } else {
      setLoadError(null);
      setServers((data ?? []) as McpServer[]);
    }
    setLoading(false);
  };

  useEffect(() => {
    if (!user) return;
    load();
  }, [user]);
  // Until R468 this listened on a Realtime channel for mcp_servers, which has
  // not been in the realtime publication since 20260504100311 (its rows held
  // auth_token), so no event ever came. The rows change from this panel or a
  // probe it starts; coming back to the tab is the only other time to look.
  useRefreshOnView(() => void load(), !!user);

  // The server a link asked for. A server has no dialog of its own to open,
  // so its card is scrolled to and ringed for a moment instead.
  const [revealId, setRevealId] = useState<string | null>(null);
  const revealRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!revealId) return;
    revealRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    const t = window.setTimeout(() => setRevealId(null), 2500);
    return () => window.clearTimeout(t);
  }, [revealId]);

  const favourites = useFavouritesFilter(
    "mcp_server",
    servers.map((s) => s.id),
  );
  const shownServers = servers.filter((s) => favourites.keep(s.id));

  // A link here can ask for a new connection or for one server to be shown.
  usePageIntent(intent, {
    ready: !loading && !loadError,
    noun: "MCP server",
    onNew: () => setAddOpen(true),
    onOpen: (id) => {
      if (!servers.some((s) => s.id === id)) return false;
      // A server the filter is hiding cannot be shown: the filter goes off.
      if (!favourites.keep(id)) favourites.toggle();
      setRevealId(id);
    },
  });

  // R667: the probe each card is waiting on, and which button started it. A
  // probe waits up to 105 s for a server that has to start, and the card
  // looked idle all that time: no spinner, buttons still live, so a second
  // click started a second probe.
  const [probing, setProbing] = useState<ReadonlyMap<string, ProbeAction>>(new Map());
  // R670 FOUND (8080, 800px): a cold Refresh waited 112 s, then said why it
  // failed in a toast that was gone four seconds later; the card was left
  // with a bare "● Error". The last failed try's reason now stays on the card
  // until the next try (the table keeps no error text, so a reload loses it).
  const [lastFailure, setLastFailure] = useState<ReadonlyMap<string, string>>(new Map());
  const noteFailure = (id: string, message: string | null) =>
    setLastFailure((f) => {
      const next = new Map(f);
      if (message) next.set(id, message);
      else next.delete(id);
      return next;
    });

  const probeServer = async (id: string, opts?: { silent?: boolean; action?: ProbeAction }) => {
    setProbing((p) => new Map(p).set(id, opts?.action ?? "refresh"));
    try {
      const result = await probeMcpServer({ data: { id } });
      noteFailure(id, result.ok ? null : (result.message ?? "The check failed without a reason."));
      if (!opts?.silent) {
        if (result.ok) {
          toast.success(
            result.toolsCount > 0
              ? `Discovered ${result.toolsCount} tool${result.toolsCount === 1 ? "" : "s"}`
              : (result.message ?? "Connected"),
          );
        } else {
          toast.error(`Probe failed: ${result.message ?? "unknown error"}`);
        }
      }
    } catch (e) {
      noteFailure(
        id,
        `The check could not run${e instanceof Error && e.message ? `: ${e.message}` : "."}`,
      );
      if (!opts?.silent) toast.error("Failed to probe MCP server");
    } finally {
      setProbing((p) => {
        const next = new Map(p);
        next.delete(id);
        return next;
      });
    }
    await load();
  };

  const toggleStatus = async (server: McpServer) => {
    if (server.status !== "connected") {
      // Re-connect → probe.
      await probeServer(server.id, { action: "connect" });
      return;
    }
    const { error } = await supabase
      .from("mcp_servers")
      .update({ status: "disconnected", last_ping: new Date().toISOString() })
      .eq("id", server.id);
    if (error) toast.error("Failed to toggle");
    else toast.success("Server disconnected");
    await load();
  };

  const removeServer = async (id: string) => {
    const server = servers.find((s) => s.id === id);
    if (
      !(await confirmAsk({
        title: `Remove "${server?.name ?? "this server"}"?`,
        body: "Agents using its tools lose them on their next turn. The server itself is untouched — this removes the connection to it.",
        actionLabel: "Remove server",
      }))
    )
      return;
    const { error } = await supabase.from("mcp_servers").delete().eq("id", id);
    if (error) toast.error("Failed to remove");
    else toast.success("MCP server removed");
    await load();
  };

  const addServer = async (server: {
    name: string;
    type: McpServerType;
    endpoint: string;
    description: string;
    auth_type: McpAuthType;
    auth_token: string;
  }) => {
    if (!user) return;
    // Save via a server function so the bearer token is encrypted at rest and
    // never stored in the clear.
    const res = await saveMcpServer({
      data: {
        name: server.name,
        type: server.type,
        endpoint: server.endpoint,
        description: server.description,
        auth_type: server.auth_type === "token" ? "token" : "none",
        auth_token: server.auth_token,
      },
    });
    if (!res.ok) {
      toast.error(`Failed to add server: ${res.error}`);
    } else {
      setAddOpen(false);
      toast.success(`Added MCP server: ${server.name}`);
      await load();
      // Best-effort probe so tools_count reflects what the server actually exposes.
      await probeServer(res.id, { silent: false, action: "connect" });
    }
  };

  const connectedCount = servers.filter((s) => s.status === "connected").length;
  const totalTools = servers.reduce(
    (acc, s) => acc + (s.status === "connected" ? s.tools_count : 0),
    0,
  );
  // A count is a claim only a completed read may make. Both badges are derived
  // from the same rows, so they stand or fall together.
  const claim = listClaim({ loaded: !loading, error: loadError, count: servers.length });
  // Both badges come from the same rows, so they are true together or unknown
  // together — countLabels is what makes that structural rather than a habit.
  const { connected: connectedLabel, tools: toolsLabel } = countLabels(
    { loaded: !loading, error: loadError },
    { connected: connectedCount, tools: totalTools },
  );

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex gap-2">
          <Badge variant="outline" className="text-emerald-400 border-emerald-500/30">
            <Wifi className="h-3 w-3 mr-1" /> {connectedLabel} connected
          </Badge>
          <Badge variant="outline" className="text-muted-foreground">
            {toolsLabel} tools available
          </Badge>
          {showBuilderLink && (
            <Link
              to="/mcp-builder"
              className="text-xs text-primary hover:underline self-center ml-1"
            >
              Build your own →
            </Link>
          )}
        </div>
        <div className="flex items-center gap-2">
          <FavouritesFilter filter={favourites} />
          <Dialog open={addOpen} onOpenChange={setAddOpen}>
            <DialogTrigger asChild>
              <Button size="sm">
                <Plus className="h-4 w-4 mr-1.5" /> Add MCP server
              </Button>
            </DialogTrigger>
            <AddServerDialog onAdd={addServer} />
          </Dialog>
        </div>
      </div>

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[220px]" />
          ))}
        </div>
      ) : claim.message === "error" ? (
        <div role="alert" className="rounded-md border border-warning/40 bg-warning/5 p-6 text-sm">
          <p className="text-warning">Your MCP servers could not be loaded — {loadError}.</p>
          <p className="mt-1 text-muted-foreground">
            Any servers you have registered are still registered, and the counts above are unknown
            rather than zero.
          </p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      ) : claim.message === "empty" ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          No MCP servers yet. Add one above, or build your own in MCP Builder.
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shownServers.map((server) => {
            const Icon = TYPE_ICON[server.type] ?? Boxes;
            const isConnected = server.status === "connected";
            const isError = server.status === "error";
            const busy = probing.get(server.id);
            const failure = busy || isConnected ? undefined : lastFailure.get(server.id);
            return (
              <Card
                key={server.id}
                ref={server.id === revealId ? revealRef : undefined}
                className={cn(
                  "border-border/50 hover:border-border transition-colors group",
                  server.id === revealId && "ring-2 ring-primary",
                )}
              >
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                        <Icon className="h-4 w-4 text-primary" />
                      </div>
                      <div className="min-w-0">
                        <CardTitle className="text-sm truncate">{server.name}</CardTitle>
                        <p className="text-[11px] text-muted-foreground capitalize">
                          {server.type} · {server.auth_type}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <StarButton kind="mcp_server" id={server.id} name={server.name} />
                      <span className="relative flex h-2 w-2">
                        {isConnected && (
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                        )}
                        <span
                          className={`relative inline-flex rounded-full h-2 w-2 ${
                            isConnected
                              ? "bg-emerald-500"
                              : isError
                                ? "bg-red-500"
                                : "bg-muted-foreground/40"
                          }`}
                        />
                      </span>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-xs text-muted-foreground line-clamp-2 min-h-[32px]">
                    {server.description}
                  </p>

                  <div className="rounded-md bg-muted/40 px-2 py-1.5">
                    <p
                      className="text-[10px] text-muted-foreground font-mono truncate"
                      title={server.endpoint}
                    >
                      {server.endpoint}
                    </p>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>
                      {isConnected ? (
                        <span className="text-emerald-400">● Active</span>
                      ) : isError ? (
                        <span className="text-red-400">● Error</span>
                      ) : (
                        <span>○ Disconnected</span>
                      )}
                    </span>
                    <span>
                      {server.tools_count} tools · {timeAgo(server.last_ping, now)}
                    </span>
                  </div>

                  {failure && (
                    <p className="text-[11px] text-red-400 break-words">Last try: {failure}</p>
                  )}

                  {Array.isArray(server.tools) && server.tools.length > 0 && (
                    <div className="rounded-md border border-border/50 bg-background/40 p-2 space-y-1 max-h-64 overflow-y-auto">
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                        Available tools
                      </p>
                      <div className="space-y-1">
                        {server.tools.map((t) => (
                          <ToolRow key={t.name} tool={t} />
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex gap-1.5 pt-1">
                    {/* R667: both stay off while a probe runs; the one that
                        started it says what it is doing. */}
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1 h-7 text-xs"
                      disabled={Boolean(busy)}
                      aria-busy={busy === "connect"}
                      onClick={() => toggleStatus(server)}
                    >
                      {isConnected ? (
                        <WifiOff className="h-3 w-3 mr-1" />
                      ) : (
                        <RefreshCw
                          className={cn("h-3 w-3 mr-1", busy === "connect" && "animate-spin")}
                        />
                      )}
                      {isConnected ? "Disconnect" : busy === "connect" ? "Connecting…" : "Connect"}
                    </Button>
                    <Button
                      aria-label={
                        busy === "refresh" ? `Refreshing ${server.name}` : `Refresh ${server.name}`
                      }
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs"
                      disabled={Boolean(busy)}
                      aria-busy={busy === "refresh"}
                      onClick={() => probeServer(server.id, { action: "refresh" })}
                      title="Refresh tool definitions from the MCP server"
                    >
                      <RefreshCw
                        className={cn("h-3 w-3 mr-1", busy === "refresh" && "animate-spin")}
                      />
                      {busy === "refresh" ? "Refreshing…" : "Refresh"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity"
                      aria-label={`Remove ${server.name}`}
                      title="Remove"
                      onClick={() => removeServer(server.id)}
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                  {busy && (
                    <p role="status" className="text-[11px] leading-snug text-muted-foreground">
                      Waiting for the server. One that has to start first can take a minute or two.
                    </p>
                  )}
                </CardContent>
              </Card>
            );
          })}

          <button
            onClick={() => setAddOpen(true)}
            className="rounded-lg border-2 border-dashed border-border hover:border-primary/40 hover:bg-muted/20 transition-all flex flex-col items-center justify-center gap-2 min-h-[200px] text-muted-foreground hover:text-primary"
          >
            <Plus className="h-8 w-8" />
            <span className="text-sm font-medium">Add MCP server</span>
          </button>
        </div>
      )}
    </div>
  );
}

function AddServerDialog({
  onAdd,
}: {
  onAdd: (s: {
    name: string;
    type: McpServerType;
    endpoint: string;
    description: string;
    auth_type: McpAuthType;
    auth_token: string;
  }) => void;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<McpServerType>("database");
  const [endpoint, setEndpoint] = useState("");
  const [description, setDescription] = useState("");
  const [authType, setAuthType] = useState<McpAuthType>("none");
  const [token, setToken] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !endpoint) return;
    onAdd({ name, type, endpoint, description, auth_type: authType, auth_token: token });
    setName("");
    setEndpoint("");
    setDescription("");
    setToken("");
    setAuthType("none");
    setType("database");
  };

  return (
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Add MCP server</DialogTitle>
        <DialogDescription className="text-xs">
          Connect a Model Context Protocol server to give its tools to your agents.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="space-y-1.5">
          <Label className="text-xs">Server name *</Label>
          <Input
            aria-label="Server name *"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Production PostgreSQL"
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Server type</Label>
          <Select value={type} onValueChange={(v: McpServerType) => setType(v)}>
            <SelectTrigger aria-label="Server type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="database">Database</SelectItem>
              <SelectItem value="filesystem">Filesystem</SelectItem>
              <SelectItem value="git">Git / VCS</SelectItem>
              <SelectItem value="api">External API</SelectItem>
              <SelectItem value="custom">Custom</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">MCP endpoint URL *</Label>
          <Input
            aria-label="MCP endpoint URL *"
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder="https://mcp.example.com/mcp"
            className="font-mono text-xs"
            required
          />
          <p className="text-[10px] text-muted-foreground">
            Must be reachable from the server, and speak Streamable HTTP (an sse:// address is
            called as https://). Servers that only speak the older SSE transport, and stdio servers,
            which run locally, can&apos;t be called from here.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Description</Label>
          <Textarea
            aria-label="Description"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What tools does this server expose?"
          />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Auth type</Label>
          <Select value={authType} onValueChange={(v: McpAuthType) => setAuthType(v)}>
            <SelectTrigger aria-label="Auth type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">None</SelectItem>
              <SelectItem value="token">Bearer token</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {authType !== "none" && (
          <div className="space-y-1.5">
            <Label className="text-xs">Auth token</Label>
            {/* A secret, sent as `Authorization: Bearer …` to the endpoint
                above and nowhere else (R494). */}
            <SecretSelect
              aria-label="Auth token"
              value={token}
              onChange={setToken}
              destination={endpoint.trim().replace(/^sse:\/\//i, "https://") || undefined}
              suggestedName="MCP_TOKEN"
              purpose={name.trim() ? `For the ${name.trim()} MCP server.` : "For an MCP server."}
            />
          </div>
        )}
        <Button type="submit" className="w-full" disabled={authType === "token" && !token}>
          Connect server
        </Button>
      </form>
    </DialogContent>
  );
}

function ToolRow({ tool }: { tool: McpTool }) {
  const [open, setOpen] = useState(false);
  const schema = tool.inputSchema;
  const props = (schema?.properties ?? {}) as Record<string, SchemaParam | undefined>;
  const required = new Set<string>(
    Array.isArray(schema?.required)
      ? schema.required.filter((r): r is string => typeof r === "string")
      : [],
  );
  const paramEntries = Object.entries(props);
  const hasParams = paramEntries.length > 0;

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="rounded border border-border/40 bg-background/60"
    >
      <CollapsibleTrigger className="w-full flex items-center gap-1.5 px-1.5 py-1 text-left hover:bg-muted/40 rounded">
        <ChevronRight
          className={`h-3 w-3 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`}
        />
        <Badge variant="secondary" className="text-[10px] font-mono px-1.5 py-0 h-5 shrink-0">
          {tool.name}
        </Badge>
        {tool.description && (
          <span className="text-[10px] text-muted-foreground truncate">{tool.description}</span>
        )}
      </CollapsibleTrigger>
      <CollapsibleContent className="px-2 pb-2 pt-1">
        {!hasParams ? (
          <p className="text-[10px] text-muted-foreground italic px-1">No parameters</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[10px]">
              <thead>
                <tr className="text-muted-foreground border-b border-border/40">
                  <th className="text-left font-medium py-1 pr-2">Parameter</th>
                  <th className="text-left font-medium py-1 pr-2">Type</th>
                  <th className="text-left font-medium py-1 pr-2">Required</th>
                  <th className="text-left font-medium py-1">Description</th>
                </tr>
              </thead>
              <tbody>
                {paramEntries.map(([name, def]) => {
                  const d = def;
                  const type = d?.type
                    ? Array.isArray(d.type)
                      ? d.type.join(" | ")
                      : String(d.type)
                    : d?.enum
                      ? "enum"
                      : d?.anyOf
                        ? "anyOf"
                        : "any";
                  return (
                    <tr key={name} className="border-b border-border/20 last:border-0 align-top">
                      <td className="py-1 pr-2 font-mono">{name}</td>
                      <td className="py-1 pr-2 font-mono text-muted-foreground">{type}</td>
                      <td className="py-1 pr-2">
                        {required.has(name) ? (
                          <span className="text-amber-400">Yes</span>
                        ) : (
                          <span className="text-muted-foreground">No</span>
                        )}
                      </td>
                      <td className="py-1 text-muted-foreground">
                        {d?.description ||
                          (Array.isArray(d?.enum) ? `One of: ${d.enum.join(", ")}` : "—")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
