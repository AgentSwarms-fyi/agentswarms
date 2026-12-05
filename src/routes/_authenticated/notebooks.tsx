// /notebooks — the Developer workspace: user-authored Python notebooks that run
// on sandboxed SERVER kernels (the in-browser Pyodide runtime was removed — it
// could never import real LangChain/LlamaIndex), plus read-only framework
// samples you can run and fork. Each new notebook starts from a template with
// notes on calling models through the user's connected providers.
import { PageHeader } from "@/components/PageHeader";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { createFileRoute, Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ArrowRight, Download, FlaskConical, Plus, Sparkles, Trash2 } from "lucide-react";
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
      <aside className="w-72 min-w-[16rem] max-w-[20rem] shrink-0 border-r border-border bg-card/30 flex flex-col">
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
  const shownNotebooks = pyNotebooks.filter((nb) => favourites.keep(nb.id));

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8">
      <div className="mx-auto w-full max-w-5xl">
        <PageHeader
          className="mb-6"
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

        <div className="mb-8 grid gap-3 sm:grid-cols-3">
          <div className="rounded-md border border-border bg-card/50 p-4">
            <h3 className="text-sm font-semibold">Real CPython, real packages</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Each session gets a sandboxed container kernel: <code>pip install</code> anything,
              top-level <code>await</code> works, and cells share one interpreter.
            </p>
          </div>
          <div className="rounded-md border border-border bg-card/50 p-4">
            <h3 className="text-sm font-semibold">Your models, from Python</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              The built-in <code>agentswarms.chat()</code> helper calls any provider you've
              connected (or the instance default OpenRouter). Calls respect IAM model rules and show
              up in Traces.
            </p>
          </div>
          <div className="rounded-md border border-border bg-card/50 p-4">
            <h3 className="text-sm font-semibold">Hardened by default</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Kernels are non-root, read-only, capability-dropped and network-restricted, with
              per-user limits and idle reaping.
            </p>
          </div>
        </div>

        {/* Framework samples shipped with the repo — read-only, runnable, forkable. */}
        <div className="mb-10">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            <h2 className="text-base font-semibold tracking-tight">Learn by example</h2>
            <Badge variant="secondary" className="text-[10px]">
              Read-only · fork to edit
            </Badge>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {SAMPLE_NOTEBOOKS.map((s) => (
              <Link
                key={s.slug}
                to="/notebooks/sample/$sampleSlug"
                params={{ sampleSlug: s.slug }}
                className="group flex flex-col rounded-md border border-border bg-card/50 p-4 transition hover:border-primary/60 hover:bg-card"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <Badge variant="outline" className="text-[10px]">
                    {s.framework}
                  </Badge>
                  <Sparkles className="h-3.5 w-3.5 text-primary opacity-0 transition group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100" />
                </div>
                <h3 className="text-sm font-semibold leading-snug">{s.title}</h3>
                <p className="mt-1 flex-1 text-xs leading-relaxed text-muted-foreground">{s.tag}</p>
                <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary">
                  Open sample <ArrowRight className="h-3 w-3" />
                </span>
              </Link>
            ))}
          </div>
        </div>

        <RunningKernels enabled={runtimeEnabled} />

        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold tracking-tight">My notebooks</h2>
          {/* Negative margin: the chip is taller than the heading, and the row keeps its height. */}
          <FavouritesFilter filter={favourites} className="-my-1" />
        </div>
        {claim.message === "error" ? (
          // "Create your first" would be a claim that this is your first, and
          // a refused read is no basis for it.
          <p className="max-w-md rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
            Could not load your notebooks — {error} Any you have are still there; reload to try
            again.
          </p>
        ) : pyNotebooks.length === 0 ? (
          <button
            type="button"
            onClick={onCreate}
            disabled={creating}
            className="flex w-full max-w-md items-center gap-3 rounded-md border border-dashed border-border p-4 text-left transition hover:border-primary/60 hover:bg-card"
          >
            <Plus className="h-5 w-5 text-primary" />
            <span>
              <span className="block text-sm font-medium">Create your first Python notebook</span>
              <span className="block text-xs text-muted-foreground">
                Pre-loaded with model-usage notes and runnable sample cells.
              </span>
            </span>
          </button>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {shownNotebooks.map((nb) => (
              <div
                key={nb.id}
                className="group relative rounded-md border border-border bg-card/50 transition hover:border-primary/60 hover:bg-card"
              >
                <Link
                  to="/notebooks/py/$pyNotebookId"
                  params={{ pyNotebookId: nb.id }}
                  className="block p-4"
                >
                  <div className="mb-2 flex items-start justify-between gap-3">
                    <h4 className="min-w-0 text-base font-semibold leading-snug break-words">
                      {nb.title}
                    </h4>
                    <Badge variant="secondary" className="shrink-0 text-[10px]">
                      Python
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Updated {new Date(nb.updated_at).toLocaleDateString()}
                  </p>
                </Link>
                <button
                  type="button"
                  title="Delete notebook"
                  aria-label={`Delete notebook ${nb.title}`}
                  onClick={() => onDelete(nb.id)}
                  className="absolute bottom-3 right-3 rounded p-1 text-muted-foreground opacity-0 transition hover:text-destructive group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                <StarButton
                  kind="notebook"
                  id={nb.id}
                  name={nb.title}
                  className="absolute bottom-3 right-10 h-6 w-6"
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
