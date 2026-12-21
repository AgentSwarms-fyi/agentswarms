// Gallery view for the /swarms page.
// Shows the user's saved swarms + curated templates as cards. Each card
// can be opened into the canvas.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { PageHeader, TitleCount } from "@/components/PageHeader";
import {
  Chip,
  ListTable,
  ListTabs,
  ListToolbar,
  NameCell,
  type ListColumn,
} from "@/components/list/ListPage";
import { BlankArt, GraphArt, StartRow } from "@/components/list/StartRow";
import { ago } from "@/lib/listFormat";
import { EmptyState } from "@/components/ui/empty-state";
import { RecentRunsPanel } from "@/components/swarms/RecentRunsPanel";
import { subscribe as subscribeRuns, getSnapshot as getRunsSnapshot } from "@/lib/swarmRunManager";
import { liveSwarmIds } from "@/lib/swarmDeployment";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Network, Plus, Trash2, Loader2, Play, LayoutTemplate, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { moveToTrash } from "@/hooks/use-trash";
import { RESTORE_HINT } from "@/lib/trash";
import { forgetLastSwarm } from "@/lib/swarmLanding";
import { SWARM_TEMPLATES } from "@/lib/swarmTemplates";
import { ExportSwarmDropdown } from "@/components/swarms/ExportSwarmDropdown";
import { StarButton } from "@/components/StarButton";
import { FavouritesFilter } from "@/components/FavouritesFilter";
import { useFavouritesFilter } from "@/hooks/use-favourites-filter";
import type { Node, Edge } from "@xyflow/react";
import type { SwarmNodeData } from "@/lib/swarmRuntime";

type SwarmRow = {
  id: string;
  name: string;
  description: string | null;
  nodes: unknown;
  edges: unknown;
  is_deployed: boolean;
  updated_at: string;
};

type GalleryTab = "library" | "templates" | "runs";
const countOf = (v: unknown) => (Array.isArray(v) ? v.length : 0);

/** The templates the Start row offers: the two most people begin from. */
const START_TEMPLATES = ["support-copilot", "revops-analyst"];

export function SwarmGallery() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [mySwarms, setMySwarms] = useState<SwarmRow[]>([]);
  /** Swarms with at least one un-revoked API key — the real "is it live" fact. */
  const [liveKeySwarmIds, setLiveKeySwarmIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<GalleryTab>("library");

  // Live count of in-flight runs, for the Recent runs tab badge.
  const liveRuns = useSyncExternalStore(subscribeRuns, getRunsSnapshot, getRunsSnapshot);
  const activeRunCount = liveRuns.filter(
    (r) => r.status === "running" || r.status === "waiting",
  ).length;

  useEffect(() => {
    if (!user) return;
    void load();
  }, [user]);

  async function load() {
    setLoading(true);
    // The "deployed" badge is derived from LIVE API KEYS, not from the
    // swarms.is_deployed column.
    //
    // MEASURED: is_deployed appears in the migrations only as a column with
    // DEFAULT false, is written by nothing in the application, and is read in
    // exactly one place — the badge below. So it could never become true, and a
    // swarm genuinely serving traffic showed no badge at all. The gallery, the
    // one screen listing every swarm, could not tell you which ones were live.
    //
    // A key row that is not revoked IS the deployment: /api/swarm.run
    // authorises on the key and never consults is_deployed. Deriving the badge
    // from the same fact the runtime uses makes it true in both directions —
    // it appears when traffic can arrive, and disappears when the last key is
    // revoked.
    const [{ data: swarms }, { data: keys }] = await Promise.all([
      supabase
        .from("swarms")
        .select("id, name, description, nodes, edges, is_deployed, updated_at")
        .order("updated_at", { ascending: false }),
      supabase.from("swarm_api_keys").select("swarm_id, revoked_at"),
    ]);
    setMySwarms((swarms ?? []) as SwarmRow[]);
    setLiveKeySwarmIds(liveSwarmIds(keys));
    setLoading(false);
  }

  async function handleNewSwarm() {
    if (!user) return;
    setCreating(true);
    const { data: created, error } = await supabase
      .from("swarms")
      .insert({
        user_id: user.id,
        name: `Swarm ${mySwarms.length + 1}`,
        nodes: [],
        edges: [],
      })
      .select()
      .single();
    setCreating(false);
    if (error || !created) {
      toast.error("Failed to create swarm");
      return;
    }
    toast.success("New swarm created");
    navigate({ to: "/swarms", search: { swarm: created.id, view: "canvas", template: undefined } });
  }

  async function handleDelete(id: string, name: string) {
    const r = await moveToTrash({ kind: "swarm", id, name, onRestored: () => void load() });
    if (!r.ok) return;
    // In the trash: "Last opened" must not open it again.
    forgetLastSwarm(id);
    setMySwarms((prev) => prev.filter((s) => s.id !== id));
  }

  function openSwarm(id: string) {
    navigate({ to: "/swarms", search: { swarm: id, view: "canvas", template: undefined } });
  }

  function openTemplate(templateId: string) {
    navigate({ to: "/swarms", search: { template: templateId, view: "canvas", swarm: undefined } });
  }

  const favourites = useFavouritesFilter(
    "swarm",
    mySwarms.map((s) => s.id),
  );
  const q = search.trim().toLowerCase();
  const filteredMine = useMemo(
    () =>
      mySwarms.filter(
        (s) =>
          !q || s.name.toLowerCase().includes(q) || (s.description ?? "").toLowerCase().includes(q),
      ),
    [mySwarms, q],
  ).filter((s) => favourites.keep(s.id));
  const filteredTemplates = useMemo(
    () =>
      SWARM_TEMPLATES.filter(
        (t) =>
          !q ||
          t.title.toLowerCase().includes(q) ||
          t.tagline.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q),
      ),
    [q],
  );

  const mineColumns: ListColumn<SwarmRow>[] = [
    {
      id: "name",
      header: "Name",
      width: "46%",
      sort: (a, b) => a.name.localeCompare(b.name),
      cell: (sw) => (
        <NameCell
          icon={<Network />}
          name={sw.name}
          description={sw.description}
          badge={
            liveKeySwarmIds.has(sw.id) ? (
              <span title="An API key for this swarm is active, so it can be run from outside the app.">
                <Chip>Deployed</Chip>
              </span>
            ) : null
          }
          link={(children) => (
            <button
              type="button"
              className="min-w-0 truncate text-left"
              aria-label={`Open ${sw.name}`}
              onClick={() => openSwarm(sw.id)}
            >
              {children}
            </button>
          )}
        />
      ),
    },
    {
      id: "steps",
      header: "Steps",
      width: "12%",
      align: "right",
      hideBelow: "sm",
      sort: (a, b) => countOf(a.nodes) - countOf(b.nodes),
      cell: (sw) => countOf(sw.nodes),
    },
    {
      id: "links",
      header: "Links",
      width: "12%",
      align: "right",
      hideBelow: "md",
      cell: (sw) => countOf(sw.edges),
    },
    {
      id: "updated",
      header: "Updated",
      width: "7.5rem",
      hideBelow: "md",
      sort: (a, b) => (a.updated_at ?? "").localeCompare(b.updated_at ?? ""),
      cell: (sw) => <span className="text-muted-foreground">{ago(sw.updated_at)}</span>,
    },
  ];
  const templateColumns: ListColumn<(typeof SWARM_TEMPLATES)[number]>[] = [
    {
      id: "name",
      header: "Template",
      width: "56%",
      sort: (a, b) => a.title.localeCompare(b.title),
      cell: (t) => (
        <NameCell
          icon={<LayoutTemplate />}
          name={t.title}
          description={t.tagline}
          link={(children) => (
            <button
              type="button"
              className="min-w-0 truncate text-left"
              aria-label={`Load template ${t.title}`}
              onClick={() => openTemplate(t.id)}
            >
              {children}
            </button>
          )}
        />
      ),
    },
    {
      id: "category",
      header: "Category",
      width: "20%",
      hideBelow: "sm",
      sort: (a, b) => a.category.localeCompare(b.category),
      cell: (t) => <Chip>{t.category}</Chip>,
    },
    {
      id: "steps",
      header: "Steps",
      width: "10%",
      align: "right",
      hideBelow: "md",
      cell: (t) => t.nodes.length,
    },
  ];

  return (
    <div className="min-w-0 space-y-5 p-6">
      <PageHeader
        title="Agent Swarms"
        description="Your multi-agent swarms and ready-made templates. Open one in the canvas to edit and run it."
        meta={
          !loading && mySwarms.length > 0 ? (
            <TitleCount>
              {mySwarms.length} {mySwarms.length === 1 ? "swarm" : "swarms"}
            </TitleCount>
          ) : null
        }
        actions={
          <Button onClick={handleNewSwarm} disabled={creating}>
            {creating ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <Plus className="h-4 w-4 mr-2" />
            )}
            New swarm
          </Button>
        }
      />

      <StartRow
        items={[
          {
            id: "blank",
            title: "Blank swarm",
            detail: "An empty canvas: add agents, tools and gates",
            art: <BlankArt />,
            onClick: () => void handleNewSwarm(),
          },
          ...START_TEMPLATES.flatMap((id, i) => {
            const t = SWARM_TEMPLATES.find((x) => x.id === id);
            return t
              ? [
                  {
                    id: t.id,
                    title: t.title,
                    detail: t.description,
                    art: <GraphArt variant={i} />,
                    onClick: () => openTemplate(t.id),
                  },
                ]
              : [];
          }),
        ]}
      />

      <ListTabs
        label="Swarms, templates or runs"
        value={tab}
        onChange={(t) => setTab(t as GalleryTab)}
        tabs={[
          { id: "library", label: "My swarms", count: loading ? undefined : mySwarms.length },
          { id: "templates", label: "Templates", count: SWARM_TEMPLATES.length },
          {
            id: "runs",
            label: activeRunCount > 0 ? `Recent runs · ${activeRunCount} running` : "Recent runs",
          },
        ]}
      />

      {tab === "runs" ? (
        <RecentRunsPanel />
      ) : (
        <div className="space-y-3">
          <ListToolbar
            search={search}
            onSearch={setSearch}
            placeholder={tab === "library" ? "Search your swarms" : "Search templates"}
            filters={tab === "library" ? <FavouritesFilter filter={favourites} /> : null}
          />
          {tab === "library" ? (
            !loading && mySwarms.length === 0 ? (
              <EmptyState
                icon={Network}
                title="No swarms yet"
                description="Start one from scratch, or open a template and save your own copy."
                action={
                  <div className="flex gap-2">
                    <Button onClick={handleNewSwarm} disabled={creating}>
                      <Plus className="h-4 w-4 mr-2" /> New swarm
                    </Button>
                    <Button variant="outline" onClick={() => setTab("templates")}>
                      Browse templates
                    </Button>
                  </div>
                }
              />
            ) : (
              <ListTable
                label="My swarms"
                rows={filteredMine}
                columns={mineColumns}
                rowKey={(sw) => sw.id}
                loading={loading}
                empty={null}
                noMatch={
                  <p className="text-center text-sm text-muted-foreground">
                    No swarms match your search.
                  </p>
                }
                footer={`${filteredMine.length} of ${mySwarms.length} ${mySwarms.length === 1 ? "swarm" : "swarms"}`}
                actions={(s) => (
                  <>
                    <ExportSwarmDropdown
                      name={s.name}
                      description={s.description ?? undefined}
                      nodes={s.nodes as Node<SwarmNodeData>[]}
                      edges={s.edges as Edge[]}
                    />
                    <StarButton kind="swarm" id={s.id} name={s.name} />
                    <AlertDialog>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            aria-label={`More for ${s.name}`}
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48">
                          <DropdownMenuItem onSelect={() => openSwarm(s.id)}>
                            <Play className="h-4 w-4 mr-2" /> Open in the canvas
                          </DropdownMenuItem>
                          <AlertDialogTrigger asChild>
                            <DropdownMenuItem className="text-destructive focus:text-destructive">
                              <Trash2 className="h-4 w-4 mr-2" /> Delete
                            </DropdownMenuItem>
                          </AlertDialogTrigger>
                        </DropdownMenuContent>
                      </DropdownMenu>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Move “{s.name}” to the trash?</AlertDialogTitle>
                          <AlertDialogDescription>{RESTORE_HINT}</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => handleDelete(s.id, s.name)}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                          >
                            Move to trash
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </>
                )}
              />
            )
          ) : (
            <ListTable
              label="Templates"
              rows={filteredTemplates}
              columns={templateColumns}
              rowKey={(t) => t.id}
              empty={null}
              noMatch={
                <p className="text-center text-sm text-muted-foreground">
                  No templates match your search.
                </p>
              }
              footer="Runnable example swarms. Open one to load it into the canvas, then save your own copy."
              actions={(t) => (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  aria-label={`Load ${t.title} into the canvas`}
                  onClick={() => openTemplate(t.id)}
                >
                  Load
                </Button>
              )}
            />
          )}
        </div>
      )}
    </div>
  );
}
