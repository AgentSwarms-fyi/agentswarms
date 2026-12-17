// /notebooks — the Developer workspace: user-authored Python notebooks that run
// on sandboxed SERVER kernels (the in-browser Pyodide runtime was removed — it
// could never import real LangChain/LlamaIndex), plus read-only framework
// samples you can run and fork. Each new notebook starts from a template with
// notes on calling models through the user's connected providers.
import { PageHeader } from "@/components/PageHeader";

import {
  Chip,
  ListTable,
  ListTabs,
  ListToolbar,
  NameCell,
  type ListColumn,
} from "@/components/list/ListPage";

import { ago, matches } from "@/lib/listFormat";

import { EmptyState } from "@/components/ui/empty-state";

import { confirmAsk } from "@/components/ui/confirm-dialog";

import { createFileRoute, Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";

import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";

import { Button } from "@/components/ui/button";

import { Download, FlaskConical, Plus, Sparkles, Trash2, NotebookPen } from "lucide-react";
import { NotebookImportDialog } from "@/components/notebooks/NotebookImportDialog";

import { cn } from "@/lib/utils";

import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";

import type { Json } from "@/integrations/supabase/types";

import { useAuth } from "@/hooks/use-auth";

import { usePageIntent } from "@/hooks/use-page-intent";

import { readPageIntent } from "@/lib/pageIntent";

import { newPythonNotebookCells } from "@/lib/pythonNotebookTemplate";

import { SAMPLE_NOTEBOOKS } from "@/lib/sampleNotebooks";

import { RunningKernels } from "@/components/notebooks/RunningKernels";

import { FavouritesFilter } from "@/components/FavouritesFilter";

import { useFavouritesFilter } from "@/hooks/use-favourites-filter";

import { StarButton } from "@/components/StarButton";

import { listClaim, type ListClaim } from "@/lib/listClaim";

import { reportFailure } from "@/lib/silentFailureNet";

import { moveToTrash } from "@/hooks/use-trash";

import { RESTORE_HINT } from "@/lib/trash";

export const Route = createFileRoute("/_authenticated/notebooks")({
  head: () => ({
    meta: [
      { title: "Developer workspace — AgentSwarms" },
      {
        name: "description",
        content:
          "Production Python notebooks on sandboxed server kernels — build agentic systems with real LangChain, LangGraph and LlamaIndex, governed by your IAM rules.",
      },
    ],
  }),
  component: NotebooksLayout,
  // `?new=1` creates a notebook — how the "New" menu links here
  // (src/lib/pageIntent.ts). Each notebook has its own page, so nothing is
  // opened from this one.
  validateSearch: (s: Record<string, unknown>) => readPageIntent(s),
});

type PyNotebookSummary = { id: string; title: string; updated_at: string };

/** Load + mutate the current user's Python notebooks (RLS-scoped). */
function usePyNotebooks(pathname: string) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [pyNotebooks, setPyNotebooks] = useState<PyNotebookSummary[]>([]);
  // An empty list means nothing until the fetch has returned; before that,
  // "No notebooks yet" is a claim about the network, not about the account.
  const [loaded, setLoaded] = useState(false);
  /**
   * Why the list could not be read.
   *
   * MEASURED: with a 403 on this one query the sidebar badge read 0 and the
   * page said "No notebooks yet — create one to start experimenting." for an
   * account holding three notebooks, with no error anywhere on screen. The
   * error was discarded because only `data` was destructured, and `data` is
   * null on failure — so a refused read and an empty account produced byte
   * for byte the same page.
   */
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!user) return;
    supabase
      .from("user_python_notebooks")
      .select("id, title, updated_at")
      .order("updated_at", { ascending: false })
      .then(({ data, error: readError }) => {
        if (readError) {
          // Keep any list already on screen: it was true of some moment, and
          // an empty one would not be true of any.
          setError(readError.message);
        } else {
          setPyNotebooks(data ?? []);
          setError(null);
        }
        setLoaded(true);
      });
    // Re-fetch on navigation so renames/creations from the editor show up.
  }, [user, pathname]);

  const createNotebook = async () => {
    if (!user || creating) return;
    setCreating(true);
    try {
      const { data, error } = await supabase
        .from("user_python_notebooks")
        .insert({
          user_id: user.id,
          title: "My Python notebook",
          cells: newPythonNotebookCells() as unknown as Json,
        })
        .select("id")
        .single();
      if (error || !data) return toast.error(error?.message ?? "Failed to create notebook");
      void navigate({ to: "/notebooks/py/$pyNotebookId", params: { pyNotebookId: data.id } });
    } catch (e) {
      reportFailure("create the notebook", e);
    } finally {
      setCreating(false);
    }
  };

  const deleteNotebook = async (id: string) => {
    const nb = pyNotebooks.find((n) => n.id === id);
    if (
      !(await confirmAsk({
        title: nb ? `Move “${nb.title}” to the trash?` : "Move this notebook to the trash?",
        body: RESTORE_HINT,
        actionLabel: "Move to trash",
      }))
    )
      return;
    const r = await moveToTrash({
      kind: "notebook",
      id,
      name: nb?.title ?? "",
      // Back in the list after an Undo, where it stood (newest first).
      onRestored: () =>
        nb &&
        setPyNotebooks((prev) =>
          prev.some((n) => n.id === id)
            ? prev
            : [...prev, nb].sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
        ),
    });
    if (!r.ok) return;
    setPyNotebooks((prev) => prev.filter((n) => n.id !== id));
  };

  return {
    pyNotebooks,
    loaded,
    error,
    createNotebook,
    deleteNotebook,
    creating,
    signedIn: !!user,
  };
}

function NotebooksLayout() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const hasNotebookSelected =
    pathname.startsWith("/notebooks/py/") || pathname.startsWith("/notebooks/sample/");
  const { pyNotebooks, loaded, error, createNotebook, deleteNotebook, creating, signedIn } =
    usePyNotebooks(pathname);
  const search = Route.useSearch();
  // One verdict, read by the badge, the sidebar note and the catalog — so they
  // cannot drift into disagreeing about whether the account has notebooks.
  const claim = listClaim({ loaded, error, count: pyNotebooks.length });

  // A link here can ask for a new notebook: the same thing the button does.
  // The request is held back until the signed-in user is known, because
  // creating needs them and they arrive a moment after the first paint — acted
  // on sooner, the request would be dropped without a word.
  usePageIntent(signedIn ? search : {}, {
    ready: loaded,
    noun: "notebook",
    onNew: () => void createNotebook(),
  });

  return (
    <div className="flex h-canvas w-full min-w-0">
      {/* Beside an open notebook only: on the list page the table is the list,
          and the panel would show the same notebooks twice (2026-12-17). */}
      <aside
        className={cn(
          "w-72 min-w-[16rem] max-w-[20rem] shrink-0 border-r border-border bg-card/30 flex flex-col",
          !hasNotebookSelected && "hidden",
        )}
      >
        <div className="px-3 py-3 border-b border-border">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-semibold tracking-tight">Developer workspace</h2>
            </div>
            {/* Not pyNotebooks.length: on a failed read that is 0, which is
                the one number this cannot stand behind. */}
            <Badge
              variant={claim.message === "error" ? "outline" : "secondary"}
              className={cn(
                "text-[10px]",
                claim.message === "error" && "border-destructive/40 text-destructive",
              )}
              title={claim.message === "error" ? "Your notebooks could not be read" : undefined}
            >
              {claim.countLabel}
            </Badge>
          </div>
        </div>
        <div className="p-2">
          <Button
            size="sm"
            className="w-full gap-1.5"
            onClick={() => void createNotebook()}
            disabled={creating}
          >
            <Plus className="h-3.5 w-3.5" /> New notebook
          </Button>
        </div>
        <nav className="flex-1 overflow-y-auto px-2 pb-2">
          <div className="px-1 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Samples · read-only
          </div>
          <ul className="mb-2 space-y-0.5">
            {SAMPLE_NOTEBOOKS.map((s) => {
              const active = pathname === `/notebooks/sample/${s.slug}`;
              return (
                <li key={s.slug}>
                  <Link
                    to="/notebooks/sample/$sampleSlug"
                    params={{ sampleSlug: s.slug }}
                    className={cn(
                      "flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] leading-snug transition-colors",
                      active
                        ? "bg-primary/10 text-foreground font-medium"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <Sparkles className="h-3 w-3 shrink-0 text-primary" />
                    <span className="line-clamp-1">{s.title}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="px-1 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            My notebooks
          </div>
          <ul className="space-y-0.5">
            {pyNotebooks.map((nb) => {
              const active = pathname === `/notebooks/py/${nb.id}`;
              return (
                <li key={nb.id}>
                  <Link
                    to="/notebooks/py/$pyNotebookId"
                    params={{ pyNotebookId: nb.id }}
                    className={cn(
                      "block rounded-md px-2 py-1.5 text-[13px] leading-snug transition-colors",
                      active
                        ? "bg-primary/10 text-foreground font-medium"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <span className="line-clamp-1">{nb.title}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {claim.message === "empty" && (
            <p className="px-2 py-3 text-xs text-muted-foreground">
              No notebooks yet — create one to start experimenting.
            </p>
          )}
          {claim.message === "error" && (
            // Never "no notebooks": the read failed, so this list is not
            // evidence either way, and inviting a fresh start would be acting
            // on a conclusion the page cannot support.
            <p className="mx-2 my-3 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
              Could not load your notebooks — {error} Any you have are still there; this list is not
              showing them.
            </p>
          )}
        </nav>
      </aside>
      <main data-notebooks-main className="flex-1 min-w-0 overflow-y-auto">
        {hasNotebookSelected ? (
          <Outlet />
        ) : (
          <PythonLabCatalog
            pyNotebooks={pyNotebooks}
            claim={claim}
            error={error}
            onCreate={() => void createNotebook()}
            onDelete={(id) => void deleteNotebook(id)}
            creating={creating}
          />
        )}
      </main>
    </div>
  );
}

function PythonLabCatalog({
  pyNotebooks,
  claim,
  error,
  onCreate,
  onDelete,
  creating,
}: {
  pyNotebooks: PyNotebookSummary[];
  claim: ListClaim;
  error: string | null;
  onCreate: () => void;
  onDelete: (id: string) => void;
  creating: boolean;
}) {
  const [runtimeEnabled, setRuntimeEnabled] = useState(false);
  const [importing, setImporting] = useState(false);
  const { session } = useAuth();
  useEffect(() => {
    supabase
      .from("notebook_runtime_settings")
      .select("server_runtime_enabled")
      .maybeSingle()
      .then(({ data }) => setRuntimeEnabled(!!data?.server_runtime_enabled));
  }, []);
  const favourites = useFavouritesFilter(
    "notebook",
    pyNotebooks.map((nb) => nb.id),
  );
  const [tab, setTab] = useState<"mine" | "samples">("mine");
  const [query, setQuery] = useState("");
  const shownNotebooks = pyNotebooks.filter(
    (nb) => favourites.keep(nb.id) && matches(query, nb.title),
  );
  const notebookColumns: ListColumn<PyNotebookSummary>[] = [
    {
      id: "title",
      header: "Name",
      width: "62%",
      sort: (a, b) => a.title.localeCompare(b.title),
      cell: (nb) => (
        <NameCell
          icon={<NotebookPen />}
          name={nb.title}
          link={(children) => (
            <Link
              to="/notebooks/py/$pyNotebookId"
              params={{ pyNotebookId: nb.id }}
              className="min-w-0 truncate"
            >
              {children}
            </Link>
          )}
        />
      ),
    },
    {
      id: "language",
      header: "Language",
      width: "16%",
      hideBelow: "sm",
      cell: () => <Chip>Python</Chip>,
    },
    {
      id: "updated",
      header: "Updated",
      width: "7.5rem",
      hideBelow: "sm",
      sort: (a, b) => a.updated_at.localeCompare(b.updated_at),
      cell: (nb) => <span className="text-muted-foreground">{ago(nb.updated_at)}</span>,
    },
  ];
  const sampleColumns: ListColumn<(typeof SAMPLE_NOTEBOOKS)[number]>[] = [
    {
      id: "title",
      header: "Sample",
      width: "70%",
      cell: (x) => (
        <NameCell
          icon={<Sparkles />}
          name={x.title}
          description={x.tag}
          link={(children) => (
            <Link
              to="/notebooks/sample/$sampleSlug"
              params={{ sampleSlug: x.slug }}
              className="min-w-0 truncate"
            >
              {children}
            </Link>
          )}
        />
      ),
    },
    {
      id: "framework",
      header: "Framework",
      width: "30%",
      hideBelow: "sm",
      cell: (x) => <Chip>{x.framework}</Chip>,
    },
  ];

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="w-full space-y-5">
        <PageHeader
          title="Developer workspace"
          description="Python notebooks that run on sandboxed server kernels. Start from a sample below or create your own."
          actions={
            <>
              <Button
                variant="outline"
                className="shrink-0 gap-1.5"
                onClick={() => setImporting(true)}
              >
                <Download className="h-4 w-4" /> Import from repo
              </Button>
              <Button className="shrink-0 gap-1.5" onClick={onCreate} disabled={creating}>
                <Plus className="h-4 w-4" /> New Python notebook
              </Button>
            </>
          }
        />
        <NotebookImportDialog
          open={importing}
          onOpenChange={setImporting}
          token={session?.access_token ?? ""}
        />

        {/* What the three tiles said, in one line (2026-12-17). */}
        <p className="-mt-2 text-xs text-muted-foreground">
          Each session is a sandboxed CPython kernel: <code>pip install</code> anything, call your
          connected models with <code>agentswarms.chat()</code>. Kernels are non-root, read-only and
          network-restricted, with per-user limits and idle reaping.
        </p>

        <ListTabs
          label="Your notebooks or the samples"
          value={tab}
          onChange={(t) => setTab(t as "mine" | "samples")}
          tabs={[
            { id: "mine", label: "My notebooks", count: claim.countLabel },
            { id: "samples", label: "Samples", count: SAMPLE_NOTEBOOKS.length },
          ]}
        />

        {tab === "samples" ? (
          <>
            <p className="text-xs text-muted-foreground">
              Shipped with the platform: read-only and runnable. Fork one to edit it.
            </p>
            <ListTable
              label="Sample notebooks"
              rows={SAMPLE_NOTEBOOKS}
              columns={sampleColumns}
              rowKey={(x) => x.slug}
              empty={null}
            />
          </>
        ) : (
          <>
            <RunningKernels enabled={runtimeEnabled} />
            {claim.message === "error" ? (
              // "Create your first" would be a claim that this is your first,
              // and a refused read is no basis for it.
              <p
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
              >
                Could not load your notebooks — {error} Any you have are still there; reload to try
                again.
              </p>
            ) : pyNotebooks.length === 0 && claim.message === "empty" ? (
              <EmptyState
                icon={NotebookPen}
                title="Create your first Python notebook"
                description="Pre-loaded with model-usage notes and runnable sample cells. Or start from one of the samples."
                action={
                  <div className="flex gap-2">
                    <Button className="gap-1.5" onClick={onCreate} disabled={creating}>
                      <Plus className="h-4 w-4" /> New Python notebook
                    </Button>
                    <Button variant="outline" onClick={() => setTab("samples")}>
                      Browse samples
                    </Button>
                  </div>
                }
              />
            ) : (
              <>
                <ListToolbar
                  search={query}
                  onSearch={setQuery}
                  placeholder="Search notebooks"
                  filters={<FavouritesFilter filter={favourites} />}
                />
                <ListTable
                  label="My notebooks"
                  rows={shownNotebooks}
                  columns={notebookColumns}
                  rowKey={(nb) => nb.id}
                  empty={null}
                  noMatch={
                    <p className="text-center text-sm text-muted-foreground">
                      No notebooks match your search.
                    </p>
                  }
                  footer={`${shownNotebooks.length} of ${claim.countLabel} notebooks`}
                  actions={(nb) => (
                    <>
                      <StarButton kind="notebook" id={nb.id} name={nb.title} />
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        title="Delete notebook"
                        aria-label={`Delete notebook ${nb.title}`}
                        onClick={() => onDelete(nb.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  )}
                />
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
