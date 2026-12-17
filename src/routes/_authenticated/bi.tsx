// BI Workspace — the list of BI projects (editable dashboards/reports).
import { FavouritesFilter } from "@/components/FavouritesFilter";

import { useFavouritesFilter } from "@/hooks/use-favourites-filter";

import { PageHeader } from "@/components/PageHeader";

import { confirmAsk } from "@/components/ui/confirm-dialog";

// Own projects open in the editor; projects shared via IAM group grants open
// read-only. Published projects expose a public read-only link.
import { createFileRoute } from "@tanstack/react-router";

import { useCallback, useEffect, useState } from "react";

import { toast } from "sonner";

import {
  BarChart3,
  Building2,
  FileText,
  Folder,
  FolderPlus,
  GitBranch,
  LayoutDashboard,
  Loader2,
  Plus,
  Settings2,
  UserRound,
  Wand2,
  X,
  LayoutGrid,
  List,
} from "lucide-react";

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

import { Skeleton } from "@/components/ui/skeleton";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { Textarea } from "@/components/ui/textarea";

import { DataPrepTab } from "@/components/bi/DataPrepTab";

import { ReportsTab } from "@/components/bi/ReportsTab";

import { BiProjectList, type BiProjectView } from "@/components/bi/BiProjectList";
import { BiStart } from "@/components/bi/BiStart";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { ListToolbar } from "@/components/list/ListPage";

import { EmptyState } from "@/components/ui/empty-state";

import { matches } from "@/lib/listFormat";

import { cn } from "@/lib/utils";

import { BiMoveDialog } from "@/components/bi/BiMoveDialog";

import { BiPromoteDialog } from "@/components/bi/BiPromoteDialog";

import { BiWorkspaceManager } from "@/components/bi/BiWorkspaceManager";

import { BiGitSyncDialog } from "@/components/bi/BiGitSyncDialog";

import { useAuth } from "@/hooks/use-auth";

import { useIsSuperadmin } from "@/hooks/use-iam";

import { usePageIntent } from "@/hooks/use-page-intent";

import { readPageIntent, type PageIntent } from "@/lib/pageIntent";

import {
  createDashboard,
  listDashboards,
  publicDashboardUrl,
  type BiDashboardRow,
} from "@/lib/biDashboards";
import {
  createFolder,
  deleteFolder,
  listFolders,
  listWorkspaces,
  type BiFolder,
  type BiWorkspace,
} from "@/lib/biWorkspaces";

import { useSingleFlight } from "@/lib/singleFlight";

import { moveToTrash } from "@/hooks/use-trash";

import { RESTORE_HINT } from "@/lib/trash";

const BI_TABS = ["projects", "reports", "prep"] as const;
type BiTab = (typeof BI_TABS)[number];
const isBiTab = (v: unknown): v is BiTab => (BI_TABS as readonly unknown[]).includes(v);

export const Route = createFileRoute("/_authenticated/bi")({
  head: () => ({
    meta: [
      { title: "BI Workspace — AgentSwarms" },
      {
        name: "description",
        content: "Build, publish and share BI dashboards from your connected data.",
      },
    ],
  }),
  component: BiWorkspacePage,
  // `?new=1` starts a new project, `?tab=reports` lands on that tab, and the
  // two together start a new report — how the "New" menu links here
  // (src/lib/pageIntent.ts). Projects and reports have their own pages, so
  // nothing is opened from this one.
  validateSearch: (s: Record<string, unknown>) => {
    const out: PageIntent & { tab?: BiTab } = readPageIntent(s);
    if (isBiTab(s.tab)) out.tab = s.tab;
    return out;
  },
});

/** Where the projects' grid-or-list choice is kept. */
const PROJECT_VIEW_KEY = "agentswarms.bi.projectView";
/** And their order. */
const PROJECT_SORT_KEY = "agentswarms.bi.projectSort";

type Whose = "all" | "mine" | "shared";
type ProjectSort = "edited" | "name" | "views" | "viewed";
const PROJECT_SORTS: {
  value: ProjectSort;
  label: string;
  compare: (a: BiDashboardRow, b: BiDashboardRow) => number;
}[] = [
  {
    value: "edited",
    label: "Recently edited",
    compare: (a, b) => b.updated_at.localeCompare(a.updated_at),
  },
  {
    value: "viewed",
    label: "Recently viewed",
    compare: (a, b) => (b.last_viewed_at ?? "").localeCompare(a.last_viewed_at ?? ""),
  },
  {
    value: "views",
    label: "Most viewed",
    compare: (a, b) => (b.view_count ?? 0) - (a.view_count ?? 0),
  },
  { value: "name", label: "Name", compare: (a, b) => a.name.localeCompare(b.name) },
];

function BiWorkspacePage() {
  const { user } = useAuth();
  const isAdmin = useIsSuperadmin();
  const navigate = Route.useNavigate();
  const search = Route.useSearch();
  const [tab, setTab] = useState<BiTab>("projects");
  const [projectQuery, setProjectQuery] = useState("");
  // Grid or list, remembered on this browser.
  // Read after mount, so the first render matches the server's.
  const [projectView, setProjectView] = useState<BiProjectView>("grid");
  useEffect(() => {
    try {
      if (window.localStorage.getItem(PROJECT_VIEW_KEY) === "list") setProjectView("list");
    } catch {
      // No storage: the grid it is.
    }
  }, []);
  const [whose, setWhose] = useState<Whose>("all");
  const [projectSort, setProjectSort] = useState<ProjectSort>("edited");
  useEffect(() => {
    try {
      const v = window.localStorage.getItem(PROJECT_SORT_KEY);
      if (PROJECT_SORTS.some((o) => o.value === v)) setProjectSort(v as ProjectSort);
    } catch {
      // No storage: most recently edited first.
    }
  }, []);
  const chooseProjectSort = (v: ProjectSort) => {
    setProjectSort(v);
    try {
      window.localStorage.setItem(PROJECT_SORT_KEY, v);
    } catch {
      // A browser that refuses storage still sorts; it just forgets.
    }
  };
  const chooseProjectView = (v: BiProjectView) => {
    setProjectView(v);
    try {
      window.localStorage.setItem(PROJECT_VIEW_KEY, v);
    } catch {
      // A browser that refuses storage still switches; it just forgets.
    }
  };
  const [dashboards, setDashboards] = useState<BiDashboardRow[] | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  // A link asked for a new report. The dialog belongs to the Reports tab, so
  // the request is held here until that tab has acted on it.
  const [newReport, setNewReport] = useState(false);
  const newReportStarted = useCallback(() => setNewReport(false), []);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Workspaces & folders (organizational + read-sharing layer).
  const [workspaces, setWorkspaces] = useState<BiWorkspace[]>([]);
  const [folders, setFolders] = useState<BiFolder[]>([]);
  // Current scope: null = Personal (non-workspace dashboards), else a workspace id.
  const [scopeWs, setScopeWs] = useState<string | null>(null);
  // Selected folder within the scope (null = everything in scope).
  const [folderSel, setFolderSel] = useState<string | null>(null);
  const [moveTarget, setMoveTarget] = useState<BiDashboardRow | null>(null);
  const [promoteTarget, setPromoteTarget] = useState<BiDashboardRow | null>(null);
  const [wsManagerOpen, setWsManagerOpen] = useState(false);
  const [gitSyncOpen, setGitSyncOpen] = useState(false);
  const [addingFolder, setAddingFolder] = useState(false);
  const [folderName, setFolderName] = useState("");

  const reload = useCallback(() => {
    listDashboards()
      .then(setDashboards)
      .catch((e) => {
        toast.error((e as Error).message);
        setDashboards([]);
      });
  }, []);

  const reloadOrg = useCallback(() => {
    void listWorkspaces()
      .then(setWorkspaces)
      .catch(() => setWorkspaces([]));
    void listFolders()
      .then(setFolders)
      .catch(() => setFolders([]));
  }, []);

  useEffect(() => {
    reload();
    reloadOrg();
  }, [reload, reloadOrg]);

  // A link here can ask for something new. What that is depends on the tab it
  // names: a report on Reports, a project otherwise. Data preparation starts
  // nothing from a link, so there the tab is only selected.
  usePageIntent(search, {
    ready: dashboards !== null,
    noun: "BI project",
    onNew: () => {
      if (search.tab === "reports") setNewReport(true);
      else if (search.tab !== "prep") setCreateOpen(true);
    },
  });

  // A link can also name the tab to land on. It is taken out of the address
  // once acted on, like the rest of the request, so that choosing another tab
  // and reloading does not jump back to this one.
  const askedTab = search.tab;
  useEffect(() => {
    if (!askedTab) return;
    setTab(askedTab);
    void navigate({ search: (prev) => ({ ...prev, tab: undefined }), replace: true });
  }, [askedTab, navigate]);

  // R214: Enter in the name field skipped the button's in-flight guard.
  const submitCreate = useSingleFlight(async () => {
    if (!user?.id) return;
    if (!name.trim()) return toast.error("Give the project a name");
    setBusy(true);
    try {
      const row = await createDashboard({ userId: user.id, name: name.trim(), description });
      toast.success("BI project created");
      setCreateOpen(false);
      setName("");
      setDescription("");
      void navigate({ to: "/bi/$dashboardId", params: { dashboardId: row.id } });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  });

  const remove = async (d: BiDashboardRow) => {
    if (
      !(await confirmAsk({
        title: `Move “${d.name}” to the trash?`,
        body: RESTORE_HINT,
        actionLabel: "Move to trash",
      }))
    )
      return;
    const r = await moveToTrash({ kind: "dashboard", id: d.id, name: d.name, onRestored: reload });
    if (r.ok) reload();
  };

  const copyLink = (d: BiDashboardRow) => {
    if (!d.public_slug) return;
    void navigator.clipboard.writeText(publicDashboardUrl(d.public_slug));
    setCopiedId(d.id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const selectScope = (ws: string | null) => {
    setScopeWs(ws);
    setFolderSel(null);
    setAddingFolder(false);
  };

  // R214: neither Add nor Enter had a guard, and the name clears only after
  // the insert, so a double press made two folders.
  const addFolder = useSingleFlight(async () => {
    if (!user?.id || !folderName.trim()) return;
    try {
      await createFolder({ userId: user.id, name: folderName, workspaceId: scopeWs });
      setFolderName("");
      setAddingFolder(false);
      reloadOrg();
    } catch (e) {
      toast.error((e as Error).message);
    }
  });

  async function removeFolder(f: BiFolder) {
    if (
      !(await confirmAsk({
        title: `Delete folder "${f.name}"? Dashboards inside stay — just ungrouped.`,
      }))
    )
      return;
    try {
      await deleteFolder(f.id);
      if (folderSel === f.id) setFolderSel(null);
      reloadOrg();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  // Folders belonging to the current scope (personal folders I own, or the
  // selected workspace's folders).
  const scopeFolders = folders.filter((f) =>
    scopeWs === null
      ? f.workspace_id === null && f.user_id === user?.id
      : f.workspace_id === scopeWs,
  );

  // Dashboards shown for the current scope + folder selection.
  const visibleDashboards = (dashboards ?? []).filter((d) => {
    const inScope = scopeWs === null ? !d.workspace_id : d.workspace_id === scopeWs;
    if (!inScope) return false;
    if (folderSel === null) return true;
    return d.folder_id === folderSel;
  });
  const favourites = useFavouritesFilter(
    "dashboard",
    visibleDashboards.map((d) => d.id),
  );
  const sharedCount = visibleDashboards.filter((d) => d.user_id !== user?.id).length;
  const shownDashboards = visibleDashboards
    .filter(
      (d) =>
        favourites.keep(d.id) &&
        matches(projectQuery, d.name, d.description) &&
        (whose === "all" || (whose === "mine") === (d.user_id === user?.id)),
    )
    .sort(PROJECT_SORTS.find((o) => o.value === projectSort)?.compare ?? (() => 0));

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-8 p-4 sm:p-6 lg:p-8">
      <PageHeader
        title="BI Workspace"
        description="Build dashboards and reports from your datasets and warehouses, then publish them with a link or share them with groups."
        actions={
          <>
            {isAdmin && (
              <Button variant="outline" className="gap-1.5" onClick={() => setGitSyncOpen(true)}>
                <GitBranch className="h-4 w-4" /> Git sync
              </Button>
            )}
            <Button className="gap-1.5" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> New BI project
            </Button>
          </>
        }
      />

      <BiStart
        onDashboard={() => setCreateOpen(true)}
        onReport={() => {
          setTab("reports");
          setNewReport(true);
        }}
        onPrep={() => setTab("prep")}
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as BiTab)}>
        <TabsList className="h-auto w-full justify-start gap-6 rounded-none border-b border-border bg-transparent p-0">
          <TabsTrigger
            value="projects"
            className="gap-1.5 rounded-none border-0 border-b-2 border-transparent bg-transparent px-1 pb-2.5 text-sm font-medium text-muted-foreground shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
          >
            <LayoutDashboard className="h-3.5 w-3.5" /> Projects
          </TabsTrigger>
          <TabsTrigger
            value="reports"
            className="gap-1.5 rounded-none border-0 border-b-2 border-transparent bg-transparent px-1 pb-2.5 text-sm font-medium text-muted-foreground shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
          >
            <FileText className="h-3.5 w-3.5" /> Reports
          </TabsTrigger>
          <TabsTrigger
            value="prep"
            className="gap-1.5 rounded-none border-0 border-b-2 border-transparent bg-transparent px-1 pb-2.5 text-sm font-medium text-muted-foreground shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
          >
            <Wand2 className="h-3.5 w-3.5" /> Data preparation
          </TabsTrigger>
        </TabsList>

        <TabsContent value="reports" className="mt-4">
          {tab === "reports" && <ReportsTab startNew={newReport} onStartedNew={newReportStarted} />}
        </TabsContent>

        <TabsContent value="prep" className="mt-4">
          {tab === "prep" && <DataPrepTab />}
        </TabsContent>

        <TabsContent value="projects" className="mt-4">
          <div className="flex flex-col gap-5 lg:flex-row">
            {/* Sidebar: scope (Personal / workspaces) + folder tree */}
            <aside className="shrink-0 space-y-3 lg:w-56">
              <div className="space-y-0.5">
                <button
                  aria-pressed={scopeWs === null}
                  type="button"
                  onClick={() => selectScope(null)}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm ${
                    scopeWs === null ? "bg-accent font-medium" : "hover:bg-muted/60"
                  }`}
                >
                  <UserRound className="h-4 w-4 text-muted-foreground" /> Personal
                </button>
                {workspaces.map((w) => (
                  <button
                    aria-pressed={scopeWs === w.id}
                    key={w.id}
                    type="button"
                    onClick={() => selectScope(w.id)}
                    className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm ${
                      scopeWs === w.id ? "bg-accent font-medium" : "hover:bg-muted/60"
                    }`}
                    title={w.description ?? undefined}
                  >
                    <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 truncate">{w.name}</span>
                  </button>
                ))}
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setWsManagerOpen(true)}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  >
                    <Settings2 className="h-3.5 w-3.5" /> Manage workspaces
                  </button>
                )}
              </div>

              {/* Folders within the current scope */}
              <div className="space-y-0.5 border-t border-border/50 pt-3">
                <div className="flex items-center justify-between px-2 pb-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Folders
                  </span>
                  <button
                    type="button"
                    title="New folder"
                    onClick={() => setAddingFolder((v) => !v)}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                  </button>
                </div>
                <button
                  aria-pressed={folderSel === null}
                  type="button"
                  onClick={() => setFolderSel(null)}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm ${
                    folderSel === null ? "bg-accent font-medium" : "hover:bg-muted/60"
                  }`}
                >
                  <LayoutDashboard className="h-4 w-4 text-muted-foreground" /> All
                </button>
                {scopeFolders.map((f) => (
                  <div
                    key={f.id}
                    className={`group/f flex items-center gap-1 rounded-md px-2 py-1.5 text-sm ${
                      folderSel === f.id ? "bg-accent font-medium" : "hover:bg-muted/60"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setFolderSel(f.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 truncate">{f.name}</span>
                    </button>
                    {f.user_id === user?.id && (
                      <button
                        type="button"
                        title="Delete folder"
                        aria-label={`Delete folder ${f.name}`}
                        onClick={() => void removeFolder(f)}
                        className="opacity-0 transition group-hover/f:opacity-100 group-has-[:focus-visible]/f:opacity-100 [@media(hover:none)]:opacity-100 hover:text-destructive"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                {addingFolder && (
                  <div className="flex items-center gap-1 px-1 pt-1">
                    <Input
                      aria-label="Folder name"
                      autoFocus
                      value={folderName}
                      onChange={(e) => setFolderName(e.target.value)}
                      placeholder="Folder name"
                      className="h-7 text-xs"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void addFolder();
                        if (e.key === "Escape") setAddingFolder(false);
                      }}
                    />
                    <Button size="sm" className="h-7 px-2" onClick={() => void addFolder()}>
                      Add
                    </Button>
                  </div>
                )}
              </div>
            </aside>

            {/* Main: the dashboard grid for the current scope + folder */}
            <div className="min-w-0 flex-1">
              {dashboards !== null && visibleDashboards.length === 0 ? (
                <EmptyState
                  icon={BarChart3}
                  title={
                    (dashboards?.length ?? 0) === 0 ? "No BI projects yet" : "Nothing here yet"
                  }
                  description={
                    (dashboards?.length ?? 0) === 0
                      ? "Create a project to compose charts from your Data Catalog datasets or connected warehouses, or generate visuals with AI."
                      : "No dashboards in this location. Create one, or move an existing dashboard here."
                  }
                  action={
                    <Button className="gap-1.5" onClick={() => setCreateOpen(true)}>
                      <Plus className="h-4 w-4" /> New BI project
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-3">
                  <ListToolbar
                    search={projectQuery}
                    onSearch={setProjectQuery}
                    placeholder="Search projects by name or description"
                    count={
                      dashboards === null
                        ? null
                        : shownDashboards.length === visibleDashboards.length
                          ? `${visibleDashboards.length} project${visibleDashboards.length === 1 ? "" : "s"}`
                          : `${shownDashboards.length} of ${visibleDashboards.length} projects`
                    }
                    filters={
                      <>
                        <FavouritesFilter filter={favourites} />
                        {sharedCount > 0 && (
                          <ToggleGroup
                            type="single"
                            value={whose}
                            onValueChange={(v) => v && setWhose(v as Whose)}
                            className="rounded-lg border border-border bg-card p-0.5 shadow-sm"
                            aria-label="Whose projects"
                          >
                            <ToggleGroupItem value="all" className="h-8 px-2.5 text-xs">
                              All
                            </ToggleGroupItem>
                            <ToggleGroupItem value="mine" className="h-8 px-2.5 text-xs">
                              Mine
                            </ToggleGroupItem>
                            <ToggleGroupItem value="shared" className="h-8 px-2.5 text-xs">
                              Shared with me ({sharedCount})
                            </ToggleGroupItem>
                          </ToggleGroup>
                        )}
                        <Select
                          value={projectSort}
                          onValueChange={(v) => chooseProjectSort(v as ProjectSort)}
                        >
                          <SelectTrigger
                            className="h-10 w-[170px] bg-card shadow-sm"
                            aria-label="Sort projects"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent align="end">
                            {PROJECT_SORTS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>
                                {o.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </>
                    }
                    end={
                      <ToggleGroup
                        type="single"
                        value={projectView}
                        onValueChange={(v) => v && chooseProjectView(v as BiProjectView)}
                        className="rounded-lg border border-border bg-card p-0.5 shadow-sm"
                        aria-label="Show projects as"
                      >
                        <ToggleGroupItem value="grid" aria-label="Grid" className="h-8 w-8 p-0">
                          <LayoutGrid className="h-4 w-4" />
                        </ToggleGroupItem>
                        <ToggleGroupItem value="list" aria-label="List" className="h-8 w-8 p-0">
                          <List className="h-4 w-4" />
                        </ToggleGroupItem>
                      </ToggleGroup>
                    }
                  />
                  {dashboards === null ? (
                    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                      {[0, 1, 2, 3].map((i) => (
                        <div
                          key={i}
                          className="overflow-hidden rounded-xl border border-border bg-card"
                        >
                          <Skeleton className="aspect-[16/9] rounded-none" />
                          <div className="space-y-2 p-4">
                            <Skeleton className="h-4 w-2/3" />
                            <Skeleton className="h-3 w-1/2" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : shownDashboards.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                      No projects match your search.
                    </p>
                  ) : (
                    <BiProjectList
                      rows={shownDashboards}
                      view={projectView}
                      userId={user?.id}
                      canPromote={workspaces.length > 0}
                      copiedId={copiedId}
                      onCopyLink={copyLink}
                      onPromote={setPromoteTarget}
                      onMove={setMoveTarget}
                      onDelete={(d) => void remove(d)}
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New BI project</DialogTitle>
            <DialogDescription>
              A project is an editable dashboard. Add charts from your data or generate them with
              AI, then publish when it&apos;s ready.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Name</Label>
              <Input
                aria-label="Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Q3 Revenue Overview"
                onKeyDown={(e) => e.key === "Enter" && void submitCreate()}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Description (optional)</Label>
              <Textarea
                aria-label="Description (optional)"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                placeholder="What this dashboard tracks and who it's for"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void submitCreate()} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create project"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <BiMoveDialog
        dashboard={moveTarget}
        workspaces={workspaces}
        folders={folders}
        onClose={() => setMoveTarget(null)}
        onMoved={reload}
      />

      <BiPromoteDialog
        dashboard={promoteTarget}
        workspaces={workspaces}
        userId={user?.id}
        onClose={() => setPromoteTarget(null)}
        onDone={reload}
      />

      {isAdmin && (
        <BiWorkspaceManager
          open={wsManagerOpen}
          onClose={() => setWsManagerOpen(false)}
          workspaces={workspaces}
          onChanged={reloadOrg}
        />
      )}

      {isAdmin && <BiGitSyncDialog open={gitSyncOpen} onClose={() => setGitSyncOpen(false)} />}
    </div>
  );
}
