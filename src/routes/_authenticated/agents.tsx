import { PageHeader, TitleCount } from "@/components/PageHeader";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { getRealTemplate, TEMPLATE_ID_COLUMN, templateAgentName } from "@/lib/realTemplates";
import { reportFailure } from "@/lib/silentFailureNet";
import { userErrorMessage } from "@/lib/userError";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { usePageIntent } from "@/hooks/use-page-intent";
import { readPageIntent } from "@/lib/pageIntent";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
import { moveToTrash } from "@/hooks/use-trash";
import { RESTORE_HINT } from "@/lib/trash";
import { AlertTriangle, Bot, Plus, Upload } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { listState } from "@/lib/listState";
import { AgentForm, type Agent } from "@/components/agents/AgentForm";
import { useLangChainExportAnnouncement } from "@/hooks/use-langchain-export-announcement";
import { ExportAgentDialog } from "@/components/agents/ExportAgentDialog";
import { ShareAgentDialog } from "@/components/agents/ShareAgentDialog";
import { ImportAgentDialog } from "@/components/agents/ImportAgentDialog";
import { AgentVersionsDialog } from "@/components/agents/AgentVersionsDialog";
import { FavouritesFilter } from "@/components/FavouritesFilter";
import { AgentListTable, type AgentRow } from "@/components/agents/AgentListTable";
import { ListTabs, ListToolbar } from "@/components/list/ListPage";
import { useFavouritesFilter } from "@/hooks/use-favourites-filter";
import { useRecordOpened } from "@/hooks/use-object-marks";

export const Route = createFileRoute("/_authenticated/agents")({
  component: AgentsPage,
  head: () => ({ meta: [{ title: "Agent Builder — AgentSwarms" }] }),
  // `?new=1` starts a new agent and `?open=<id>` opens one — how search
  // results and the "New" menu link here (src/lib/pageIntent.ts).
  validateSearch: (s: Record<string, unknown>) => readPageIntent(s),
});

type AgentTab = "all" | "mine" | "shared";

function AgentsPage() {
  const { user, session } = useAuth();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const [agents, setAgents] = useState<AgentRow[]>([]);
  // "No agents yet" and "not fetched yet" are different facts and this page
  // had no way to tell them apart, so the first paint always showed the empty
  // state — a "Create your first agent" call to action, on an account with
  // seven agents. The obvious response to that screen is to make another one.
  const [loaded, setLoaded] = useState(false);
  /** Why the last load failed. An error is never "No agents yet". */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<AgentTab>("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Agent | null>(null);
  const [exportFor, setExportFor] = useState<Agent | null>(null);
  const [shareFor, setShareFor] = useState<Agent | null>(null);
  // Deleting an agent cascades to its conversations, memory and embed keys, so
  // it goes through an explicit confirmation rather than a one-click menu item.
  const [versionsFor, setVersionsFor] = useState<Agent | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Agent | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    loadAgents();
  }, []);
  useLangChainExportAnnouncement();
  useRecordOpened("agent", dialogOpen ? (editing?.id ?? null) : null);
  const favourites = useFavouritesFilter(
    "agent",
    agents.map((a) => a.id),
  );

  /**
   * An agent template from the gallery (R530). It makes rows (the agent, a
   * knowledge base, an example approval), so it asks first, and a template
   * already used opens the agent made from it instead of making another.
   */
  const startFromTemplate = async (templateId: string) => {
    const t = getRealTemplate(templateId);
    if (!t || !user?.id) return;
    const { data: mine, error } = await supabase
      .from("agents")
      .select("id, name")
      .eq("user_id", user.id)
      .eq(TEMPLATE_ID_COLUMN as "id", t.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return reportFailure("look for an agent made from this template", error);
    if (mine) {
      const open = await confirmAsk({
        title: `You already have “${mine.name}”`,
        body: "It was made from this template before. Open it to chat with, as you left it.",
        actionLabel: "Open it",
      });
      if (open) void navigate({ to: "/playground", search: { agentId: mine.id } as never });
      return;
    }
    const docs = t.seedDocuments.length;
    const ok = await confirmAsk({
      title: `Make “${templateAgentName(t)}”?`,
      body: [
        docs
          ? `This makes the agent in your workspace, with a knowledge base of its ${docs} document${docs === 1 ? "" : "s"}.`
          : "This makes the agent in your workspace.",
        t.approvalSeed
          ? "One example request also waits in your approvals inbox, to approve or refuse; deciding it changes nothing outside the app."
          : "",
        `It answers with ${t.modelId}, which you can change afterwards.`,
      ]
        .filter(Boolean)
        .join(" "),
      actionLabel: "Make the agent",
    });
    if (!ok) return;
    const toastId = `agent-template-${t.id}`;
    toast.loading(`Making “${templateAgentName(t)}”…`, { id: toastId });
    try {
      const res = await fetch("/api/templates/provision", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session?.access_token ?? ""}`,
        },
        body: JSON.stringify({ templateId: t.id }),
      });
      const body = (await res.json().catch(() => ({}))) as { agentId?: string; error?: string };
      if (!res.ok || !body.agentId) throw new Error(body.error || `HTTP ${res.status}`);
      toast.success(`Made “${templateAgentName(t)}”`, { id: toastId });
      void navigate({ to: "/playground", search: { agentId: body.agentId } as never });
    } catch (e) {
      reportFailure("make the agent", e, { id: toastId });
    }
  };

  // A link here can ask for a new agent or for one agent to be opened.
  usePageIntent(search, {
    // A list that failed to load is not a list the agent is missing from: the
    // request waits, and is answered once a retry succeeds.
    ready: loaded && !loadError,
    noun: "agent",
    onNew: (from) => {
      if (from) {
        if (!getRealTemplate(from)) return false;
        void startFromTemplate(from);
        return;
      }
      setEditing(null);
      setDialogOpen(true);
    },
    onOpen: (id) => {
      const agent = agents.find((a) => a.id === id);
      if (!agent) return false;
      setEditing(agent);
      setDialogOpen(true);
    },
  });

  async function loadAgents() {
    const { data, error } = await supabase
      .from("agents")
      .select("*")
      .order("created_at", { ascending: false });
    // FOUND FROM THE UI. This dropped `error`, so a read that failed left the
    // list empty and the page said "No agents yet" with a "New Agent" call to
    // action — over the agents it could not read.
    // The database's own text went under "Could not load your agents" as it
    // was. It goes to the console; the page says what happened in words.
    if (error) console.warn("The agents could not be loaded", error);
    setLoadError(error ? userErrorMessage(error, "Try again in a moment.") : null);
    if (data) setAgents(data as AgentRow[]);
    setLoaded(true);
  }

  async function deleteAgent(agent: Agent) {
    setDeleting(true);
    try {
      // Surface failures instead of reporting a false success: a refusal comes
      // back as a result, not a throw, and moveToTrash says it itself.
      const r = await moveToTrash({
        kind: "agent",
        id: agent.id,
        name: agent.name,
        onRestored: () => void loadAgents(),
      });
      if (!r.ok) return;
      setConfirmDelete(null);
      await loadAgents();
    } finally {
      setDeleting(false);
    }
  }

  // What the search box and the Favourites chip leave to draw.
  const needle = query.trim().toLowerCase();
  const mine = (a: AgentRow) => !a.user_id || a.user_id === user?.id;
  const ownCount = agents.filter(mine).length;
  const shownAgents = agents.filter(
    (a) =>
      favourites.keep(a.id) &&
      (tab === "all" || (tab === "mine") === mine(a)) &&
      (!needle ||
        a.name.toLowerCase().includes(needle) ||
        (a.description ?? "").toLowerCase().includes(needle) ||
        a.llm_model.toLowerCase().includes(needle) ||
        a.llm_provider.toLowerCase().includes(needle)),
  );

  return (
    <div className="flex">
      <div className="min-w-0 flex-1 space-y-6 p-6">
        <PageHeader
          title="Agent Builder"
          description="Create and manage the agents you chat with and use in swarms."
          meta={
            agents.length > 0 ? (
              <TitleCount>
                {agents.length} {agents.length === 1 ? "agent" : "agents"}
              </TitleCount>
            ) : null
          }
          actions={
            <>
              <ImportAgentDialog
                userId={user?.id || ""}
                onImported={loadAgents}
                trigger={
                  <Button variant="outline">
                    <Upload className="h-4 w-4 mr-2" /> Import agent
                  </Button>
                }
              />
              <Dialog
                open={dialogOpen}
                onOpenChange={(o) => {
                  setDialogOpen(o);
                  if (!o) setEditing(null);
                }}
              >
                <DialogTrigger asChild>
                  <Button>
                    <Plus className="h-4 w-4 mr-2" /> New agent
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>{editing ? "Edit agent" : "Create agent"}</DialogTitle>
                  </DialogHeader>
                  <AgentForm
                    // One form per agent: it loads that agent's memory settings on mount (R323).
                    key={editing?.id ?? "new"}
                    agent={editing}
                    userId={user?.id || ""}
                    onSaved={() => {
                      setDialogOpen(false);
                      setEditing(null);
                      loadAgents();
                    }}
                  />
                </DialogContent>
              </Dialog>
            </>
          }
        />

        {agents.length > 0 && (
          <div className="space-y-3">
            <ListTabs
              label="Which agents"
              value={tab}
              onChange={(t) => setTab(t as AgentTab)}
              tabs={[
                { id: "all", label: "All agents", count: agents.length },
                { id: "mine", label: "Owned by me", count: ownCount },
                { id: "shared", label: "Shared with me", count: agents.length - ownCount },
              ]}
            />
            <ListToolbar
              search={query}
              onSearch={setQuery}
              placeholder="Search agents by name, description, or model"
              filters={<FavouritesFilter filter={favourites} />}
            />
          </div>
        )}

        {listState({ loaded, error: loadError, count: agents.length }) === "error" ? (
          <EmptyState
            icon={AlertTriangle}
            title="Could not load your agents"
            description={loadError ?? ""}
            action={
              <Button variant="outline" onClick={() => void loadAgents()}>
                Try again
              </Button>
            }
          />
        ) : null}
        {loaded && !loadError && agents.length === 0 ? (
          <EmptyState
            icon={Bot}
            title="No agents yet"
            description="Create your first agent to get started — pick a model, write a system prompt, and add tools as you go."
            action={
              <Button
                onClick={() => {
                  setEditing(null);
                  setDialogOpen(true);
                }}
              >
                <Plus className="h-4 w-4 mr-2" /> New agent
              </Button>
            }
          />
        ) : null}
        {!loadError && (!loaded || agents.length > 0) ? (
          <AgentListTable
            agents={shownAgents}
            userId={user?.id}
            loading={!loaded}
            empty={null}
            // A search that matches nothing says so; it is not a page still loading.
            noMatch={
              <p className="text-center text-sm text-muted-foreground">
                {/* With no search, the tab itself is what is empty (seen on
                    8080: an empty "Shared with me" read No agents match “”). */}
                {!query.trim()
                  ? favourites.on
                    ? "None of your favourites is on this tab."
                    : tab === "shared"
                      ? "Nobody has shared an agent with you yet."
                      : "You don't own any agents yet."
                  : favourites.on
                    ? `None of your favourites matches “${query.trim()}”.`
                    : `No agents match “${query.trim()}”.`}
              </p>
            }
            footer={`${shownAgents.length} of ${agents.length} ${agents.length === 1 ? "agent" : "agents"}`}
            onOpen={(a) => {
              setEditing(a);
              setDialogOpen(true);
            }}
            onExport={setExportFor}
            onShare={setShareFor}
            onVersions={setVersionsFor}
            onDelete={setConfirmDelete}
          />
        ) : null}
        {exportFor && (
          <ExportAgentDialog
            agent={exportFor}
            open
            onOpenChange={(o) => {
              if (!o) setExportFor(null);
            }}
          />
        )}
        {shareFor && (
          <ShareAgentDialog
            agent={shareFor}
            open
            onOpenChange={(o) => {
              if (!o) setShareFor(null);
            }}
          />
        )}

        {versionsFor && user && (
          <AgentVersionsDialog
            agentId={versionsFor.id}
            agentName={versionsFor.name}
            userId={user.id}
            open
            onOpenChange={(o) => {
              if (!o) setVersionsFor(null);
            }}
            onRestored={() => void loadAgents()}
          />
        )}

        <AlertDialog
          open={!!confirmDelete}
          onOpenChange={(o) => !o && !deleting && setConfirmDelete(null)}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Move “{confirmDelete?.name}” to the trash?</AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-2">
                  <p>Sites embedding this agent and API calls that reference it stop working.</p>
                  <p>{RESTORE_HINT}</p>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                disabled={deleting}
                onClick={(e) => {
                  e.preventDefault(); // keep the dialog open while the delete runs
                  if (confirmDelete) void deleteAgent(confirmDelete);
                }}
              >
                {deleting ? "Moving…" : "Move to trash"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}
