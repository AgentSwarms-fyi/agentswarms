// Editor + runner for user-authored Python notebooks. Cells execute on a real
// server kernel (container): full CPython, pip install, and the actual agentic
// frameworks. The kernel starts lazily on the first run and shares one
// interpreter across cells; model/KB calls go through the injected
// `agentswarms` helper and stay governed by IAM rules and budgets.
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { python } from "@codemirror/lang-python";
import { vscodeDark, vscodeLight } from "@uiw/codemirror-theme-vscode";
import { EditorView } from "@codemirror/view";
import { editorName } from "@/lib/editorName";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronsRight,
  Code2,
  GitBranch,
  KeyRound,
  Loader2,
  Pencil,
  Play,
  Plus,
  Server,
  Sparkles,
  Trash2,
  Type,
} from "lucide-react";
import { toast } from "sonner";

import { StarButton } from "@/components/StarButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { MarkdownMessage } from "@/components/playground/MarkdownMessage";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/use-auth";
import { useRecordOpened } from "@/hooks/use-object-marks";
import { useTokenRef } from "@/hooks/use-token-ref";
import { useTheme } from "@/hooks/use-theme";
import { cn } from "@/lib/utils";
import {
  ServerRuntime,
  failedRun,
  type CellRunResult,
  type ServerStatus,
} from "@/lib/serverRuntime";
import type { CellOutputItem } from "@/lib/notebookOutput";
import { CellOutputView } from "@/components/notebooks/CellOutput";
import { LibrariesCell, MissingLibraryHint } from "@/components/notebooks/LibrariesCell";
import {
  DEFAULT_LIBRARIES,
  librariesCode,
  libraryByKey,
  missingLibraryFor,
  parseLibrariesCode,
  undefinedName,
} from "@/lib/notebookLibraries";
import { SqlCell, type SqlConnectionChoice } from "@/components/notebooks/SqlCell";
import { nextSqlName, sqlNameProblem } from "@/lib/notebookSqlCell";
import { librariesCell } from "@/lib/pythonNotebookTemplate";
import { RuntimeRequired } from "@/components/notebooks/RuntimeRequired";
import { Toolbar, ToolbarButton, ToolbarSeparator, ToolbarText } from "@/components/ui/toolbar";
import { PublishNotebookDialog } from "@/components/notebooks/PublishNotebookDialog";
import { NotebookGitDialog } from "@/components/notebooks/NotebookGitDialog";
import type { PyCell } from "@/lib/pythonNotebookTemplate";
import { mayAutosave } from "@/lib/listClaim";
import { useSharedFlight } from "@/lib/singleFlight";
import { cellRunKey } from "@/lib/cellRunKey";
import { useSaveBeforeLeave } from "@/hooks/use-save-before-leave";
import { makeSaveQueue, readGuardedSave } from "@/lib/guardedSave";
import { cellCode, isParametersCell, notebookCode, picksStreamlit } from "@/lib/notebookEntrypoint";
import { streamlitCellCode } from "@/lib/notebookStreamlit";
import { NotebookAssistant, type AssistantSeed } from "@/components/notebooks/NotebookAssistant";
import {
  FRAMES_PROBE,
  fixPrompt,
  parseFramesProbe,
  type CellForPrompt,
  type ProposedCell,
} from "@/lib/notebookAssistant";
import { NAME_MAX_LENGTH } from "@/lib/visibleName";

export const Route = createFileRoute("/_authenticated/notebooks/py/$pyNotebookId")({
  component: PyNotebookPage,
  head: () => ({ meta: [{ title: "Notebook — AgentSwarms" }] }),
});

const editorTheme = EditorView.theme({
  "&": { backgroundColor: "transparent", fontSize: "13px" },
  ".cm-gutters": {
    backgroundColor: "transparent",
    border: "none",
    color: "hsl(var(--muted-foreground))",
  },
  ".cm-activeLineGutter": { backgroundColor: "transparent" },
  ".cm-activeLine": { backgroundColor: "transparent" },
  ".cm-content": {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    padding: "10px 0",
  },
  ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" },
  "&.cm-focused": { outline: "none" },
});

type CellOutput = CellRunResult | "running";

function parseCells(raw: Json): PyCell[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (c): c is PyCell =>
      !!c &&
      typeof c === "object" &&
      !Array.isArray(c) &&
      typeof (c as { id?: unknown }).id === "string" &&
      ((c as { type?: unknown }).type === "markdown" ||
        (c as { type?: unknown }).type === "code" ||
        (c as { type?: unknown }).type === "libraries" ||
        (c as { type?: unknown }).type === "sql") &&
      typeof (c as { source?: unknown }).source === "string",
  );
}

function PyNotebookPage() {
  const { pyNotebookId } = Route.useParams();
  const navigate = useNavigate();
  const { session } = useAuth();
  // The kernel outlives renders, so it reads the token when it calls (R271).
  const { tokenRef } = useTokenRef(session?.access_token);
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const [title, setTitle] = useState("");
  const [cells, setCells] = useState<PyCell[] | null>(null);
  const [notFound, setNotFound] = useState(false);
  // The notebook this page has read: null until one has loaded.
  const [loadedId, setLoadedId] = useState<string | null>(null);
  useRecordOpened("notebook", loadedId);
  /** Set when the notebook could not be READ, as opposed to not existing. */
  const [loadError, setLoadError] = useState<string | null>(null);
  // The notebook as loaded or last saved, and its title then, so the page can
  // tell what a save still owes (R279, sweep 8).
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const [savedTitle, setSavedTitle] = useState("");
  const [saving, setSaving] = useState(0);
  const form = cells === null ? null : JSON.stringify({ title, cells });
  const unsaved = form !== null && savedAs !== null && form !== savedAs;
  const reloadingRef = useRef(false);
  // The version (`updated_at`) this page read or last wrote. A save lands only
  // on it, so another tab's newer save is not written over (R283, sweep 9);
  // once one has been, this page stops saving and says so.
  const versionRef = useRef<string | null>(null);
  const [stale, setStale] = useState(false);
  const saveQueueRef = useRef(makeSaveQueue());
  const [publishOpen, setPublishOpen] = useState(false);
  const [gitOpen, setGitOpen] = useState(false);
  const [outputs, setOutputs] = useState<Record<string, CellOutput>>({});
  // What a running cell has shown so far: a long cell's printed lines, or a
  // chart drawn before its last line, appear as they come.
  const [live, setLive] = useState<Record<string, CellOutputItem[]>>({});
  // A Streamlit cell running again for a widget the reader changed: its last
  // drawing stays, its widgets wait.
  const [widgetBusy, setWidgetBusy] = useState<Record<string, boolean>>({});
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantSeed, setAssistantSeed] = useState<AssistantSeed | null>(null);
  const [editingMd, setEditingMd] = useState<Record<string, boolean>>({});
  const [runningAll, setRunningAll] = useState(false);
  const loadedRef = useRef(false);

  // The server kernel is the only runtime. It starts lazily on first run.
  const [runtimeEnabled, setRuntimeEnabled] = useState<boolean | null>(null);
  const [serverStatus, setServerStatus] = useState<ServerStatus>("idle");
  /** Where a starting kernel is: "Starting a sandbox", "Loading the kernel (12 s)". */
  const [startPhase, setStartPhase] = useState<string | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const serverRef = useRef<ServerRuntime | null>(null);
  // The cells as they are now, for the kernel's start, which outlives renders.
  const cellsRef = useRef<PyCell[] | null>(null);
  cellsRef.current = cells;
  // The kernel the Libraries cell last ran in: Run all does not import twice.
  const preludeRanRef = useRef<ServerRuntime | null>(null);

  // The owner's connections, for a SQL cell's "Runs on". Shared ones are not
  // listed here, but a cell naming one still runs (the kernel resolves names).
  const [connections, setConnections] = useState<SqlConnectionChoice[]>([]);
  useEffect(() => {
    supabase
      .from("data_warehouse_connections")
      .select("id, name, provider")
      .eq("is_active", true)
      .order("name")
      .then(({ data }) => setConnections((data ?? []) as SqlConnectionChoice[]));
  }, []);

  useEffect(() => {
    supabase
      .from("notebook_runtime_settings")
      .select("server_runtime_enabled")
      .maybeSingle()
      .then(({ data }) => setRuntimeEnabled(!!data?.server_runtime_enabled));
  }, []);

  // Tear the kernel down when leaving the notebook.
  useEffect(() => {
    return () => {
      void serverRef.current?.stop();
      serverRef.current = null;
    };
  }, [pyNotebookId]);

  /** Start the kernel on demand; reused for every subsequent cell. A run
   *  that arrives while it starts joins the start (R213), rather than being
   *  handed a runtime that has not connected yet. On failure, the reason. */
  const ensureKernel = useSharedFlight(
    () => "kernel",
    async (): Promise<ServerRuntime | string> => {
      if (serverRef.current) return serverRef.current;
      const rt = new ServerRuntime(() => tokenRef.current || null, pyNotebookId);
      rt.onStatus = (s, msg) => {
        setServerStatus(s);
        setStartPhase(s === "starting" ? (msg ?? null) : null);
        if (s === "error" && msg) setRuntimeError(msg);
      };
      serverRef.current = rt;
      setRuntimeError(null);
      try {
        await rt.start();
        // The Libraries cell first, before the cell that started the kernel:
        // what it imports is there for every cell after it.
        const libs = cellsRef.current?.find((c) => c.type === "libraries");
        if (libs?.source.trim()) {
          setOutputs((o) => ({ ...o, [libs.id]: "running" }));
          // Setup, not the person's code: the gateway gives it a longer limit
          // than a cell's (a cold disk took 93 s to import them, found on 8080).
          const res = await rt.run(
            libs.source,
            (items) => setLive((l) => ({ ...l, [libs.id]: items })),
            { setup: true },
          );
          setOutputs((o) => ({ ...o, [libs.id]: res }));
          setLive((l) => {
            const { [libs.id]: _done, ...rest } = l;
            return rest;
          });
        }
        preludeRanRef.current = rt;
        return rt;
      } catch (e) {
        serverRef.current = null;
        const reason = e instanceof Error ? e.message : "Failed to start the kernel";
        setRuntimeError(reason);
        return reason;
      }
    },
  );

  const stopKernel = useCallback(async () => {
    const rt = serverRef.current;
    serverRef.current = null;
    setServerStatus("idle");
    // A stop that fails reports "error" through onStatus, with the reason.
    await rt?.stop();
  }, []);

  // ── Load ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    loadedRef.current = false;
    setCells(null);
    setNotFound(false);
    setLoadError(null);
    setOutputs({});
    supabase
      .from("user_python_notebooks")
      .select("id, title, cells, updated_at")
      .eq("id", pyNotebookId)
      .maybeSingle()
      .then(({ data, error }) => {
        // A read that FAILED is not a row that is ABSENT. The not-found copy
        // goes further and offers a cause — "it may belong to another
        // account" — which a network or RLS failure gives no grounds for, and
        // which reads to the owner of a notebook they can see in the sidebar
        // as though it had been taken from them.
        if (error) {
          setLoadError(error.message);
          return;
        }
        if (!data) {
          setNotFound(true);
          return;
        }
        const loadedCells = parseCells(data.cells);
        versionRef.current = data.updated_at;
        setStale(false);
        setTitle(data.title);
        setCells(loadedCells);
        setSavedAs(JSON.stringify({ title: data.title, cells: loadedCells }));
        setSavedTitle(data.title);
        setLoadedId(data.id);
        // Let the autosave effect skip the initial hydration.
        setTimeout(() => {
          loadedRef.current = true;
        }, 0);
      });
  }, [pyNotebookId]);

  // ── Autosave (debounced) ──────────────────────────────────────────────────
  // Saves what the editor holds now and records it as saved. An edit made while
  // the save is in flight stays unsaved, and is saved by its own timer.
  // Saves run one at a time, each on the version the last one returned.
  const saveNow = useCallback(
    (): Promise<string | null> =>
      saveQueueRef.current(async () => {
        if (form === null || cells === null || versionRef.current === null) return null;
        setSaving((n) => n + 1);
        const res = await supabase
          .from("user_python_notebooks")
          .update({ title: title.trim() || "Untitled notebook", cells: cells as unknown as Json })
          .eq("id", pyNotebookId)
          .eq("updated_at", versionRef.current)
          .select("updated_at");
        setSaving((n) => n - 1);
        const saved = readGuardedSave(res, "this notebook");
        if (!saved.ok) {
          if (saved.stale) setStale(true);
          return saved.error;
        }
        versionRef.current = saved.version;
        setSavedAs(form);
        setSavedTitle(title.trim() || "Untitled notebook");
        return null;
      }),
    [form, title, cells, pyNotebookId],
  );

  useEffect(() => {
    // Guards against saving an un-loaded editor over a real notebook — see
    // mayAutosave, which is where that rule is stated and tested.
    if (!mayAutosave({ hydrated: loadedRef.current, cells }) || !unsaved || stale) return;
    const t = setTimeout(() => {
      void saveNow().then((error) => {
        if (error) toast.error(`Save failed: ${error}`);
      });
    }, 1200);
    return () => clearTimeout(t);
  }, [cells, unsaved, stale, saveNow]);

  // FOUND IN R279: the timer above is cleared when the page unmounts, so a link
  // taken inside the 1.2 s, or after a failed save, dropped the edit.
  useSaveBeforeLeave({ unsaved, saveNow, name: savedTitle, reloading: reloadingRef });

  // ── Cell operations ───────────────────────────────────────────────────────
  const updateCell = useCallback((id: string, source: string) => {
    setCells((prev) => prev?.map((c) => (c.id === id ? { ...c, source } : c)) ?? prev);
  }, []);

  const patchCell = useCallback(
    (id: string, patch: { source?: string; name?: string; dataSource?: string }) => {
      setCells((prev) => prev?.map((c) => (c.id === id ? { ...c, ...patch } : c)) ?? prev);
    },
    [],
  );

  const addCell = (type: PyCell["type"], afterId?: string) => {
    const fresh: PyCell =
      type === "sql"
        ? {
            id: crypto.randomUUID(),
            type,
            source: "",
            name: nextSqlName((cells ?? []).flatMap((c) => (c.name ? [c.name] : []))),
            dataSource: "lakehouse",
          }
        : {
            id: crypto.randomUUID(),
            type,
            source: type === "code" ? "" : "## Notes\n",
          };
    setCells((prev) => {
      if (!prev) return prev;
      if (!afterId) return [...prev, fresh];
      const idx = prev.findIndex((c) => c.id === afterId);
      return [...prev.slice(0, idx + 1), fresh, ...prev.slice(idx + 1)];
    });
    if (type === "markdown") setEditingMd((s) => ({ ...s, [fresh.id]: true }));
  };

  const addLibraries = () =>
    setCells((prev) =>
      prev && !prev.some((c) => c.type === "libraries") ? [librariesCell(), ...prev] : prev,
    );

  /** Run lines in the kernel and show what they did under a cell (a library turned on). */
  const runInCell = async (cellId: string, code: string) => {
    const rt = serverRef.current;
    if (!rt) return;
    setOutputs((o) => ({ ...o, [cellId]: "running" }));
    const res = await rt.run(code);
    setOutputs((o) => ({ ...o, [cellId]: res }));
  };

  /** The libraries the notebook picks now (its Libraries cell's chips). */
  const pickedLibraries = (): string[] => {
    const libs = cells?.find((c) => c.type === "libraries");
    return libs ? parseLibrariesCode(libs.source).libraries : [];
  };

  /** Pick a library from a failed cell's hint, and import it now if the kernel runs. */
  const turnOnLibrary = (key: string) => {
    const lib = libraryByKey(key);
    if (!lib || !cells) return;
    const existing = cells.find((c) => c.type === "libraries");
    let target = existing;
    if (existing) {
      const { libraries, packages } = parseLibrariesCode(existing.source);
      if (!libraries.includes(key)) {
        updateCell(existing.id, librariesCode([...libraries, key], packages));
      }
    } else {
      target = librariesCell([...DEFAULT_LIBRARIES, key]);
      const fresh = target;
      setCells((prev) => (prev ? [fresh, ...prev] : prev));
    }
    if (target && serverRef.current && serverStatus === "ready") {
      void runInCell(target.id, lib.imports.join("\n"));
    }
  };

  const missingHint = (output: CellRunResult) => {
    const lib = missingLibraryFor(output.error, pickedLibraries());
    const name = undefinedName(output.error);
    return lib && name ? (
      <MissingLibraryHint name={name} label={lib.label} onTurnOn={() => turnOnLibrary(lib.key)} />
    ) : null;
  };

  /** Run a Streamlit cell's script again with the widget the reader changed. */
  const rerunStreamlit = async (cell: PyCell, widgets: Record<string, unknown>) => {
    const rt = serverRef.current;
    if (!rt || widgetBusy[cell.id]) return;
    setWidgetBusy((b) => ({ ...b, [cell.id]: true }));
    try {
      const res = await rt.run(streamlitCellCode(cell, widgets));
      setOutputs((o) => ({ ...o, [cell.id]: res }));
    } finally {
      setWidgetBusy((b) => ({ ...b, [cell.id]: false }));
    }
  };

  // ── Assistant ─────────────────────────────────────────────────────────────
  /** The cells as the assistant reads them, each with its last error. */
  const cellsForAssistant = (): CellForPrompt[] =>
    (cellsRef.current ?? []).map((c) => {
      const out = outputs[c.id];
      return {
        type: c.type,
        source: c.source,
        name: c.name,
        dataSource: c.dataSource,
        error: out && out !== "running" ? out.error : null,
      };
    });

  /** The kernel's frames, read quietly; null when no kernel runs. */
  const kernelFrames = async () => {
    const rt = serverRef.current;
    if (!rt || serverStatus !== "ready") return null;
    const res = await rt.run(FRAMES_PROBE);
    return parseFramesProbe(res.stdout);
  };

  const toPyCell = (p: ProposedCell): PyCell =>
    p.type === "sql"
      ? {
          id: crypto.randomUUID(),
          type: "sql",
          source: p.source,
          name: p.name,
          dataSource: p.dataSource,
        }
      : { id: crypto.randomUUID(), type: p.type, source: p.source };

  /** Cells the assistant proposed, after `afterId` (else at the end); run them if asked. */
  const insertProposed = async (
    proposed: ProposedCell[],
    opts: { run: boolean; afterId: string | null },
  ) => {
    const fresh = proposed.map(toPyCell);
    setCells((prev) => {
      if (!prev) return prev;
      const idx = opts.afterId ? prev.findIndex((c) => c.id === opts.afterId) : -1;
      return idx < 0
        ? [...prev, ...fresh]
        : [...prev.slice(0, idx + 1), ...fresh, ...prev.slice(idx + 1)];
    });
    if (opts.run) {
      for (const c of fresh) {
        if (c.type === "markdown") continue;
        const res = await runCell(c);
        if (res.error) break;
      }
    }
  };

  /** A failed cell, replaced by the assistant's fix; run it if asked. */
  const replaceWithProposal = (targetId: string, p: ProposedCell, opts: { run: boolean }) => {
    const target = cells?.find((c) => c.id === targetId);
    if (!target) return;
    const next: PyCell =
      p.type === "sql"
        ? { ...target, type: "sql", source: p.source, name: p.name, dataSource: p.dataSource }
        : { ...target, type: p.type, source: p.source };
    setCells((prev) => prev?.map((c) => (c.id === targetId ? next : c)) ?? prev);
    if (opts.run && next.type !== "markdown") void runCell(next);
  };

  const fixWithAssistant = (cell: PyCell, idx: number) => {
    const out = outputs[cell.id];
    setAssistantSeed({
      prompt: fixPrompt(
        {
          type: cell.type,
          source: cell.source,
          name: cell.name,
          dataSource: cell.dataSource,
          error: out && out !== "running" ? out.error : null,
        },
        idx,
      ),
      targetId: cell.id,
      nonce: Date.now(),
    });
    setAssistantOpen(true);
  };

  const fixButton = (cell: PyCell, idx: number, output: CellRunResult) =>
    output.error ? (
      <div className="flex justify-end border-t border-border/60 px-3 py-1.5">
        <Button
          size="sm"
          variant="ghost"
          className="h-7 gap-1 text-xs"
          onClick={() => fixWithAssistant(cell, idx)}
        >
          <Sparkles className="h-3 w-3" /> Fix with AI
        </Button>
      </div>
    ) : null;

  const deleteCell = (id: string) =>
    setCells((prev) => (prev && prev.length > 1 ? prev.filter((c) => c.id !== id) : prev));

  const moveCell = (id: string, dir: -1 | 1) =>
    setCells((prev) => {
      if (!prev) return prev;
      const idx = prev.findIndex((c) => c.id === id);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= prev.length) return prev;
      // The Libraries cell is first, always: its imports come before everything.
      if (prev[idx].type === "libraries" || prev[target].type === "libraries") return prev;
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });

  // ── Execution ─────────────────────────────────────────────────────────────
  // One run per cell (R213): the button was disabled while a cell ran, but
  // Shift+Enter ran it again. A second run of a cell already running joins
  // that run. The error is the start's own reason, not this render's
  // runtimeError, which is still null while the start is in flight.
  const runCell = useSharedFlight(
    (cell: PyCell) => cell.id,
    async (cell: PyCell): Promise<CellRunResult> => {
      setOutputs((o) => ({ ...o, [cell.id]: "running" }));
      setLive((l) => ({ ...l, [cell.id]: [] }));
      const nameProblem = cell.type === "sql" ? sqlNameProblem(cell.name ?? "") : null;
      if (nameProblem) {
        const res = failedRun(nameProblem);
        setOutputs((o) => ({ ...o, [cell.id]: res }));
        return res;
      }
      const rt = await ensureKernel();
      const res =
        typeof rt === "string"
          ? failedRun(rt)
          : await rt.run(cellCode(cell, { streamlit: picksStreamlit(cellsRef.current) }), (items) =>
              setLive((l) => ({ ...l, [cell.id]: items })),
            );
      setOutputs((o) => ({ ...o, [cell.id]: res }));
      setLive((l) => {
        const { [cell.id]: _done, ...rest } = l;
        return rest;
      });
      return res;
    },
  );

  const runAll = async () => {
    if (!cells) return;
    setRunningAll(true);
    try {
      const rt = await ensureKernel();
      for (const c of cells) {
        if (c.type === "markdown") continue;
        if (c.type === "libraries" && typeof rt !== "string" && preludeRanRef.current === rt)
          continue;
        const res = await runCell(c);
        if (res.error) break; // stop the cascade on first failure, like Jupyter
      }
    } finally {
      setRunningAll(false);
    }
  };

  const deleteNotebook = async () => {
    if (!(await confirmAsk({ title: "Delete this notebook? This cannot be undone." }))) return;
    const { error } = await supabase.from("user_python_notebooks").delete().eq("id", pyNotebookId);
    if (error) return toast.error(error.message);
    toast.success("Notebook deleted");
    void navigate({ to: "/notebooks" });
  };

  if (loadError) {
    return (
      <div className="mx-auto max-w-md p-10 text-center">
        <p className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not open this notebook — {loadError} It has not been deleted; nothing was saved over
          it. Reload to try again.
        </p>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="p-10 text-center text-sm text-muted-foreground">
        Notebook not found (it may belong to another account).
      </div>
    );
  }

  if (runtimeEnabled === false) {
    return (
      <div className="p-6 lg:p-10">
        <RuntimeRequired />
      </div>
    );
  }

  if (cells === null) {
    return (
      <div className="space-y-4 p-6">
        <Skeleton className="h-9 w-80" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  return (
    <div
      // With the assistant open, the cells keep clear of its panel on a wide
      // screen instead of running under it (found on 8080: it hid Fix with AI).
      className={cn("w-full p-4 lg:p-6", assistantOpen && "lg:pr-[28rem]")}
    >
      {stale && (
        <div
          className="mb-4 flex flex-wrap items-center gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm"
          data-testid="notebook-stale"
        >
          <span className="min-w-0 flex-1">
            This notebook was changed in another tab or session, so edits here are no longer saved
            over it. Reload to see that version; edits made here since the last save are dropped.
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              reloadingRef.current = true;
              window.location.reload();
            }}
          >
            Reload
          </Button>
        </div>
      )}
      {/* Header: the title line, then one toolbar (2026-12-17). The actions
          were a row of separate outlined buttons; as one bar they read as the
          notebook's instrument, with the kernel's state at its end. */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          // The table holds at most this many (20261218000000_notebook_title_max_length).
          maxLength={NAME_MAX_LENGTH}
          // At least wide enough to read: the row wraps rather than squeezing
          // the title to "My P" (found on 8080).
          className="h-10 min-w-[14rem] max-w-xl flex-1 rounded-md border-transparent bg-transparent px-2 text-xl font-semibold shadow-none md:text-xl hover:bg-muted/60 focus:bg-background focus-visible:border-border"
          aria-label="Notebook title"
        />
        {loadedId && <StarButton kind="notebook" id={loadedId} name={title} />}
        <span className="text-xs text-muted-foreground">
          {saving > 0 ? (
            "Saving…"
          ) : unsaved ? (
            <span data-testid="notebook-unsaved">Unsaved changes</span>
          ) : (
            <span className="inline-flex items-center gap-1">
              <Check className="h-3 w-3 text-emerald-500" /> Saved
            </span>
          )}
        </span>
      </div>
      <Toolbar label="Notebook" className="mb-4 rounded-xl border border-border bg-card shadow-sm">
        <ToolbarButton onClick={runAll} disabled={runningAll}>
          {runningAll ? <Loader2 className="animate-spin" /> : <ChevronsRight />}
          Run all
        </ToolbarButton>
        <ToolbarButton
          active={assistantOpen}
          aria-pressed={assistantOpen}
          // "Assistant" is the app-wide one in the top bar; this one is the notebook's.
          title="Notebook assistant: knows your data and this notebook, and writes cells"
          onClick={() => setAssistantOpen((o) => !o)}
        >
          <Sparkles className="text-primary" /> Ask AI
        </ToolbarButton>
        <ToolbarSeparator />
        {/* Narrow, these two keep only their icons; the names stay as labels. */}
        <ToolbarButton
          onClick={() => setGitOpen(true)}
          aria-label="Version"
          title="Version control: commit this notebook to your repository"
        >
          <GitBranch />
          <ToolbarText>Version</ToolbarText>
        </ToolbarButton>
        <ToolbarButton
          onClick={() => setPublishOpen(true)}
          aria-label="Publish"
          title="Publish as an API"
        >
          <KeyRound />
          <ToolbarText>Publish</ToolbarText>
        </ToolbarButton>
        <ToolbarSeparator />
        <ToolbarButton
          className="px-2 text-muted-foreground hover:text-destructive"
          aria-label={title ? `Delete ${title}` : "Delete this notebook"}
          title="Delete"
          onClick={deleteNotebook}
        >
          <Trash2 />
        </ToolbarButton>
        {/* The kernel: what runs the cells, and where it is. */}
        <div className="ml-auto flex items-center gap-2 px-2 text-xs text-muted-foreground">
          <span className="hidden items-center gap-1 @min-[40rem]:inline-flex">
            <Server className="h-3.5 w-3.5" /> Python · server kernel
          </span>
          {serverStatus !== "idle" && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2 py-0.5">
              {serverStatus === "ready" ? (
                <>
                  <span className="h-2 w-2 rounded-full bg-emerald-500" /> Kernel ready
                  <button
                    type="button"
                    className="ml-1 text-muted-foreground hover:text-destructive"
                    onClick={() => void stopKernel()}
                    title="Stop the kernel"
                  >
                    Stop
                  </button>
                </>
              ) : serverStatus === "starting" ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" /> {startPhase ?? "Starting kernel"}…
                </>
              ) : (
                <>
                  <span className="h-2 w-2 rounded-full bg-muted-foreground" /> Kernel{" "}
                  {serverStatus}
                </>
              )}
            </span>
          )}
        </div>
      </Toolbar>
      <p className="mb-5 text-xs text-muted-foreground">
        Cells run on a sandboxed server kernel: full CPython with the libraries you pick in the
        Libraries cell, and <code>pip install</code> for anything else. The kernel starts on your
        first run and keeps state between cells; model and knowledge-base calls stay governed by
        your IAM rules, budgets, and Traces.
      </p>

      {runtimeError ? (
        <div className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs">
          <strong>Kernel error:</strong> {runtimeError}
        </div>
      ) : null}

      {!cells.some((c) => c.type === "libraries") ? (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border px-4 py-2.5 text-xs text-muted-foreground">
          <span>No libraries picked for this notebook.</span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1.5 text-xs"
            onClick={addLibraries}
          >
            <Plus className="h-3 w-3" /> Pick libraries
          </Button>
          <span>They are imported when the kernel starts.</span>
        </div>
      ) : null}

      {/* Cells */}
      <div className="space-y-4">
        {cells.map((cell, idx) => {
          const output = outputs[cell.id];
          return (
            <div key={cell.id} className="group rounded-lg border border-border bg-card/50">
              {/* Cell toolbar */}
              <div className="flex items-center gap-1 border-b border-border/60 px-2 py-1">
                <Badge variant="secondary" className="text-[10px] uppercase">
                  {cell.type === "code"
                    ? "Python"
                    : cell.type === "libraries"
                      ? "Libraries"
                      : cell.type === "sql"
                        ? "SQL"
                        : "Markdown"}
                </Badge>
                <span className="text-[10px] text-muted-foreground">#{idx + 1}</span>
                {isParametersCell(cell) ? (
                  <Badge
                    variant="outline"
                    className="text-[10px]"
                    title="A workflow step's parameters, or a published call's inputs, replace these values when the notebook runs as a batch"
                  >
                    Parameters
                  </Badge>
                ) : null}
                <div className="ml-auto flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100">
                  {cell.type === "markdown" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 w-6 p-0"
                      title={editingMd[cell.id] ? "Preview" : "Edit"}
                      aria-label={`${editingMd[cell.id] ? "Preview" : "Edit"} cell ${idx + 1}`}
                      onClick={() => setEditingMd((s) => ({ ...s, [cell.id]: !s[cell.id] }))}
                    >
                      <Pencil className="h-3 w-3" />
                    </Button>
                  )}
                  {cell.type !== "libraries" && (
                    <>
                      <Button
                        aria-label={`Move cell ${idx + 1} up`}
                        size="sm"
                        variant="ghost"
                        className="h-6 w-6 p-0"
                        title="Move up"
                        onClick={() => moveCell(cell.id, -1)}
                      >
                        <ArrowUp className="h-3 w-3" />
                      </Button>
                      <Button
                        aria-label={`Move cell ${idx + 1} down`}
                        size="sm"
                        variant="ghost"
                        className="h-6 w-6 p-0"
                        title="Move down"
                        onClick={() => moveCell(cell.id, 1)}
                      >
                        <ArrowDown className="h-3 w-3" />
                      </Button>
                    </>
                  )}
                  <Button
                    aria-label={`Delete cell ${idx + 1}`}
                    size="sm"
                    variant="ghost"
                    className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                    title="Delete cell"
                    onClick={() => deleteCell(cell.id)}
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              </div>

              {/* Cell body */}
              {cell.type === "libraries" ? (
                <>
                  <LibrariesCell
                    source={cell.source}
                    onChange={(source) => updateCell(cell.id, source)}
                    onImport={(code) => void runInCell(cell.id, code)}
                    kernelRunning={serverStatus === "ready"}
                    running={output === "running"}
                  />
                  {output && output !== "running" ? (
                    output.outputs.length ? (
                      <CellOutputView items={output.outputs} durationMs={output.durationMs} />
                    ) : (
                      // Imports print nothing; a minute of silence at a first
                      // start read as nothing having happened (found on 8080).
                      <p className="border-t border-border/60 px-4 py-2 text-[11px] text-muted-foreground">
                        Imported in {(output.durationMs / 1000).toFixed(1)} s.
                      </p>
                    )
                  ) : null}
                </>
              ) : cell.type === "sql" ? (
                <>
                  <SqlCell
                    index={idx}
                    source={cell.source}
                    name={cell.name ?? ""}
                    dataSource={cell.dataSource ?? "lakehouse"}
                    connections={connections}
                    running={output === "running"}
                    isDark={isDark}
                    extensions={[cellRunKey(() => void runCell(cell)), editorTheme]}
                    onChange={(patch) => patchCell(cell.id, patch)}
                    onRun={() => void runCell(cell)}
                  />
                  {output === "running" ? (
                    live[cell.id]?.length ? (
                      <CellOutputView items={live[cell.id]} />
                    ) : serverStatus === "starting" ? (
                      <p
                        className="flex items-center gap-1.5 border-t border-border/60 px-4 py-2.5 text-xs text-muted-foreground"
                        role="status"
                      >
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                        {startPhase ?? "Starting the kernel"}… A first start can take a minute, or
                        two on a busy server.
                      </p>
                    ) : null
                  ) : output ? (
                    <>
                      <CellOutputView items={output.outputs} durationMs={output.durationMs} />
                      {missingHint(output)}
                      {fixButton(cell, idx, output)}
                    </>
                  ) : null}
                </>
              ) : cell.type === "markdown" ? (
                editingMd[cell.id] ? (
                  <Textarea
                    aria-label={`Markdown cell ${idx + 1}`}
                    value={cell.source}
                    onChange={(e) => updateCell(cell.id, e.target.value)}
                    onBlur={() => setEditingMd((s) => ({ ...s, [cell.id]: false }))}
                    rows={Math.min(18, Math.max(4, cell.source.split("\n").length + 1))}
                    className="rounded-none border-0 font-mono text-xs focus-visible:ring-0"
                    autoFocus
                  />
                ) : (
                  <div
                    className="prose prose-sm dark:prose-invert max-w-none cursor-text px-4 py-3"
                    onDoubleClick={() => setEditingMd((s) => ({ ...s, [cell.id]: true }))}
                    title="Double-click to edit"
                  >
                    <MarkdownMessage content={cell.source} />
                  </div>
                )
              ) : (
                <>
                  <div className="flex items-start gap-1 px-2 py-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="mt-1 h-7 w-7 shrink-0 p-0 text-primary"
                      title="Run cell (Shift+Enter)"
                      aria-label={`Run cell ${idx + 1}`}
                      disabled={output === "running"}
                      onClick={() => void runCell(cell)}
                    >
                      {output === "running" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Play className="h-4 w-4" />
                      )}
                    </Button>
                    <div className="min-w-0 flex-1">
                      <CodeMirror
                        value={cell.source}
                        onChange={(v) => updateCell(cell.id, v)}
                        extensions={[
                          cellRunKey(() => void runCell(cell)),
                          python(),
                          editorTheme,
                          EditorView.lineWrapping,
                          editorName(`Cell ${idx + 1} code`),
                        ]}
                        theme={isDark ? vscodeDark : vscodeLight}
                        basicSetup={{ lineNumbers: true, foldGutter: false }}
                      />
                    </div>
                  </div>
                  {output === "running" ? (
                    live[cell.id]?.length ? (
                      <CellOutputView items={live[cell.id]} />
                    ) : serverStatus === "starting" ? (
                      // The first run waits for the kernel; say for what.
                      <p
                        className="flex items-center gap-1.5 border-t border-border/60 px-4 py-2.5 text-xs text-muted-foreground"
                        role="status"
                      >
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                        {startPhase ?? "Starting the kernel"}… A first start can take a minute, or
                        two on a busy server.
                      </p>
                    ) : null
                  ) : output ? (
                    <>
                      <CellOutputView
                        items={output.outputs}
                        durationMs={output.durationMs}
                        streamlit={{
                          onWidget: (id, value) => void rerunStreamlit(cell, { [id]: value }),
                          busy: !!widgetBusy[cell.id] || serverStatus !== "ready",
                        }}
                      />
                      {missingHint(output)}
                      {fixButton(cell, idx, output)}
                    </>
                  ) : null}
                </>
              )}

              {/* Add-below strip */}
              <div className="flex justify-center gap-2 border-t border-border/40 py-1 opacity-0 transition group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100">
                <button
                  aria-label={`Add Code below cell ${idx + 1}`}
                  type="button"
                  className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                  onClick={() => addCell("code", cell.id)}
                >
                  <Plus className="h-3 w-3" /> Code
                </button>
                <button
                  aria-label={`Add SQL below cell ${idx + 1}`}
                  type="button"
                  className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                  onClick={() => addCell("sql", cell.id)}
                >
                  <Plus className="h-3 w-3" /> SQL
                </button>
                <button
                  aria-label={`Add Markdown below cell ${idx + 1}`}
                  type="button"
                  className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                  onClick={() => addCell("markdown", cell.id)}
                >
                  <Type className="h-3 w-3" /> Markdown
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex justify-center gap-3">
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => addCell("code")}>
          <Plus className="h-3.5 w-3.5" /> Code cell
        </Button>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => addCell("sql")}>
          <Plus className="h-3.5 w-3.5" /> SQL cell
        </Button>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => addCell("markdown")}>
          <Type className="h-3.5 w-3.5" /> Markdown cell
        </Button>
      </div>

      <NotebookAssistant
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        token={() => tokenRef.current || null}
        cells={cellsForAssistant}
        takenNames={(targetId) =>
          (cells ?? []).flatMap((c) =>
            c.type === "sql" && c.id !== targetId && c.name ? [c.name] : [],
          )
        }
        getFrames={kernelFrames}
        onInsert={(proposed, opts) => void insertProposed(proposed, opts)}
        onReplace={replaceWithProposal}
        seed={assistantSeed}
      />
      <PublishNotebookDialog
        open={publishOpen}
        onOpenChange={setPublishOpen}
        notebookId={pyNotebookId}
        token={session?.access_token ?? ""}
        code={cells ? notebookCode(cells) : undefined}
      />
      <NotebookGitDialog
        open={gitOpen}
        onOpenChange={setGitOpen}
        notebookId={pyNotebookId}
        token={session?.access_token ?? ""}
        // A restore rewrites the stored cells; the editor is holding the old
        // ones, and autosave would push them straight back over the restore.
        onRestored={() => {
          reloadingRef.current = true;
          window.location.reload();
        }}
      />
    </div>
  );
}
