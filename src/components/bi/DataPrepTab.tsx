// "Data preparation" tab of the BI Workspace — a step-based, self-serve data
// pipeline:
//
//   1. Combine   — drag tables onto the canvas to build a join graph
//   2. Shape     — pick/rename/retype columns (Columns), then apply an ordered,
//                  reorderable list of transform Steps: calculated fields,
//                  filters, summarize, append/union, pivot, unpivot, split,
//                  remove duplicates, find & replace
//   3. Output    — watch the result + column profile update live, then
//                  materialise it as a reusable local dataset (+ saved flow),
//                  optionally refreshed on a schedule
//
// Every step compiles to one layered read-only SELECT (see lib/dataPrep.ts).
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AI_SQL_DETAIL_LABELS,
  AI_SQL_FUNCTION_LABELS,
  AI_SQL_FUNCTIONS,
  type AiSqlFunction,
} from "@/utils/aiSql/core";
import {
  ArrowDown,
  ArrowDownUp,
  ArrowLeftRight,
  ArrowUp,
  Calculator,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  Columns3,
  Combine,
  Copy,
  Database,
  Eye,
  EyeOff,
  Filter as FilterIcon,
  FolderOpen,
  GripVertical,
  LayoutGrid,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Redo2,
  Rows3,
  Scissors,
  Server,
  Sigma,
  Table2,
  Trash2,
  Undo2,
  Wand2,
  X,
  Sparkles,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { useTokenRef } from "@/hooks/use-token-ref";
import { fmtBiNumber } from "@/components/bi/biChartData";
import { wholeColumns, wholeText } from "@/lib/biColumnKinds";
import { ResultValue } from "@/components/data/ResultValue";
import {
  addTableToFlow,
  aggNeedsColumn,
  buildPrepSql,
  castRows,
  deletePrepFlow,
  effectiveOutputColumns,
  emptyPrepConfig,
  listPrepFlows,
  makeStep,
  parsePrepConfig,
  prepStepLabel,
  profilePrepColumns,
  setPrepRefreshSchedule,
  stepInputColumns,
  PREP_AGG_FNS,
  PREP_FILTER_OPS,
  PREP_FUNCTIONS,
  PREP_JOIN_TYPES,
  PREP_SAVE_ROW_CAP,
  PREP_STEP_KINDS,
  PREP_TYPE_META,
  incrementalEligibility,
  prepTables,
  prepHasRemoteSources,
  prepLakehouseBinding,
  removeTableFromFlow,
  savePrepFlow,
  syncColumns,
  validatePrepConfig,
  type PrepAggFn,
  type PrepColProfile,
  type PrepColumnType,
  type PrepFilter,
  type PrepFilterOp,
  type PrepFlowConfig,
  type PrepFlowRow,
  type PrepJoinType,
  type PrepMeasure,
  type PrepSchemaCol,
  type PrepStep,
  type PrepStepKind,
  type PrepTableInfo,
} from "@/lib/dataPrep";
import { BROWSER_SQL_DIALECT } from "@/lib/browserDuckdb";
import {
  listDatasets,
  deleteDataset,
  runQueryUnlimited,
  safeTableName,
  saveDataset,
  type DatasetMeta,
} from "@/lib/sqlEngine";
import { fetchWarehouseSchema, runWarehouseQuery } from "@/lib/warehouseClient";
import { listWarehouseConnections } from "@/utils/warehouse.functions";
import {
  datasetDependents,
  prepLakehouseTables,
  prepPreview,
  prepRunToLakehouse,
  prepRunAndSave,
  type DatasetDependents,
  type PrepRunOutcome,
} from "@/utils/dataPrep.functions";
import { DeleteDatasetDialog } from "@/components/bi/DeleteDatasetDialog";
import { clickable } from "@/lib/clickable";
import { lakeStateOf, saveAsHint } from "@/lib/prepSaveAs";
import {
  WAREHOUSE_LABELS,
  type WarehouseConnectionSummary,
  type WarehouseTable,
} from "@/utils/warehouse/types";

const DRAG_MIME = "text/x-prep-table";
const PREVIEW_SAMPLE = 1000; // rows pulled for the live preview + profiling
const PREVIEW_DISPLAY = 50; // rows rendered in the preview table

const STEP_ICON: Record<PrepStepKind, React.ComponentType<{ className?: string }>> = {
  calc: Calculator,
  filter: FilterIcon,
  aggregate: Sigma,
  append: ArrowDownUp,
  pivot: LayoutGrid,
  unpivot: ArrowLeftRight,
  split: Scissors,
  dedupe: Copy,
  replace: Repeat,
  ai: Sparkles,
};

const REFRESH_INTERVALS: { minutes: number; label: string }[] = [
  { minutes: 15, label: "Every 15 minutes" },
  { minutes: 60, label: "Hourly" },
  { minutes: 360, label: "Every 6 hours" },
  { minutes: 1440, label: "Daily" },
  { minutes: 10080, label: "Weekly" },
];

type PreviewState =
  | { kind: "empty" }
  | { kind: "invalid"; error: string }
  | { kind: "error"; error: string }
  | {
      kind: "ok";
      columns: string[];
      rows: Record<string, unknown>[];
      total: number;
      sampled: boolean;
      failures: Record<string, number>;
      profile: Record<string, PrepColProfile>;
    };

type SetCfg = React.Dispatch<React.SetStateAction<PrepFlowConfig>>;

export function DataPrepTab() {
  const { user, session } = useAuth();
  const token = session?.access_token ?? null;
  const { tokenRef } = useTokenRef(token);

  const [datasets, setDatasets] = useState<DatasetMeta[] | null>(null);
  const [datasetsError, setDatasetsError] = useState<string | null>(null);
  const [flows, setFlows] = useState<PrepFlowRow[]>([]);
  const [flowId, setFlowId] = useState<string | null>(null);
  const [flowName, setFlowName] = useState("");
  const [outputName, setOutputName] = useState("");
  const [cfg, setCfgRaw] = useState<PrepFlowConfig>(emptyPrepConfig());
  /**
   * Undo/redo over the flow config.
   *
   * A prep pipeline is edited by trial and error — deleting the wrong step or
   * mis-dragging a join is routine, and without history the only recovery was
   * rebuilding by hand. `past`/`future` hold snapshots; `setCfg` pushes onto
   * `past`, and `resetHistory` is used when LOADING a flow so an undo can
   * never jump between two different flows.
   */
  const [past, setPast] = useState<PrepFlowConfig[]>([]);
  const [future, setFuture] = useState<PrepFlowConfig[]>([]);
  const HISTORY_LIMIT = 50;

  const setCfg: SetCfg = useCallback((update) => {
    setCfgRaw((prev) => {
      const next =
        typeof update === "function"
          ? (update as (p: PrepFlowConfig) => PrepFlowConfig)(prev)
          : update;
      if (next === prev) return prev;
      setPast((p) => [...p, prev].slice(-HISTORY_LIMIT));
      setFuture([]);
      return next;
    });
  }, []);

  /** Load a config WITHOUT making it undoable (switching flows, reset). */
  const resetHistory = useCallback((next: PrepFlowConfig) => {
    setCfgRaw(next);
    setPast([]);
    setFuture([]);
  }, []);

  const undo = useCallback(() => {
    setPast((p) => {
      if (p.length === 0) return p;
      const prev = p[p.length - 1];
      setCfgRaw((cur) => {
        setFuture((f) => [cur, ...f].slice(0, HISTORY_LIMIT));
        return prev;
      });
      return p.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setCfgRaw((cur) => {
        setPast((p) => [...p, cur].slice(-HISTORY_LIMIT));
        return next;
      });
      return f.slice(1);
    });
  }, []);

  /**
   * Which step's output the preview shows. null = the final result. Clicking a
   * step inspects the data AS OF that step — the core debugging interaction in
   * a step-based prep tool, and the only way to tell WHICH step dropped
   * the rows you expected.
   */
  const [previewStep, setPreviewStep] = useState<number | null>(null);
  /** Where the last preview ran, and why it didn't fold (when it didn't). */
  const [foldState, setFoldState] = useState<{
    engine: "local" | "warehouse" | "lakehouse";
    reason?: string;
  } | null>(null);
  const [preview, setPreview] = useState<PreviewState>({ kind: "empty" });
  // A season of 2026 reads 2026 in the preview and an id 12345, not "2.0k" or "12.3k" (R567, R569).
  const previewWhole = useMemo(
    () => (preview.kind === "ok" ? wholeColumns(preview.rows, preview.columns) : new Set<string>()),
    [preview],
  );
  const [runBusy, setRunBusy] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [showSql, setShowSql] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [shapeTab, setShapeTab] = useState("columns");
  // Palette sections collapse. Local tables start CLOSED: a workspace with 22
  // datasets pushed "External tables" ~1,100px down the panel, so connected
  // warehouses were invisible without scrolling for them. Both headers now sit
  // on screen together and you open the one you want.
  const [localOpen, setLocalOpen] = useState(false);
  const [extOpen, setExtOpen] = useState(true);
  const [lakeOpen, setLakeOpen] = useState(true);
  // Lakehouse tables the user may read, and the schemas they may write into.
  const [lake, setLake] = useState<Awaited<ReturnType<typeof lakeTablesFn>> | null | "error">(null);
  // Why the lakehouse list could not be read, and a way to read it again (R204).
  const [lakeError, setLakeError] = useState<string | null>(null);
  const [lakeAttempt, setLakeAttempt] = useState(0);
  // Where "Run & save" writes: a local dataset, or a lakehouse table you own.
  const [outputKind, setOutputKind] = useState<"dataset" | "lakehouse">("dataset");
  const [outputSchema, setOutputSchema] = useState("");
  const [paletteQuery, setPaletteQuery] = useState("");
  const paletteQ = paletteQuery.trim().toLowerCase();
  const localDatasets = useMemo(
    () => (datasets ?? []).filter((d) => !paletteQ || d.name.toLowerCase().includes(paletteQ)),
    [datasets, paletteQ],
  );

  // External tables (connected databases/warehouses) shown in the palette
  // alongside local datasets. Schemas load lazily per connection; clicking a
  // table imports a snapshot as a local dataset and drops it on the canvas.
  const listWarehousesFn = useServerFn(listWarehouseConnections);
  const runPrepFn = useServerFn(prepRunAndSave);
  const lakeTablesFn = useServerFn(prepLakehouseTables);
  const runLakeFn = useServerFn(prepRunToLakehouse);
  useEffect(() => {
    if (!token) return;
    setLake(null);
    setLakeError(null);
    lakeTablesFn({ data: { accessToken: token } })
      .then((r) => {
        setLake(r);
        const first = r.schemas.find((sch) => sch.writable);
        if (first) setOutputSchema((prev) => prev || first.name);
      })
      .catch((e: unknown) => {
        setLakeError(e instanceof Error ? e.message : String(e));
        setLake("error");
      });
  }, [token, lakeTablesFn, lakeAttempt]);
  const lakeFilteredTables = useMemo(
    () =>
      lake && lake !== "error"
        ? lake.tables.filter(
            (t) => !paletteQ || `${t.schema}.${t.table}`.toLowerCase().includes(paletteQ),
          )
        : [],
    [lake, paletteQ],
  );
  const previewFn = useServerFn(prepPreview);
  const dependentsFn = useServerFn(datasetDependents);
  const [whConns, setWhConns] = useState<WarehouseConnectionSummary[] | null>(null);
  const [whSchemas, setWhSchemas] = useState<
    Record<string, WarehouseTable[] | "loading" | "error">
  >({});
  const [openConns, setOpenConns] = useState<Record<string, boolean>>({});
  const [importingKey, setImportingKey] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);

  /**
   * Tables the flow can address: local datasets PLUS any warehouse tables
   * linked live into this flow. Linked tables have no local rows, so their
   * columns come from the connection's fetched schema — that's what lets the
   * Columns editor, joins and steps treat them like any other table.
   */
  const tableInfos: PrepTableInfo[] = useMemo(() => {
    const infos: PrepTableInfo[] = (datasets ?? []).map((d) => ({
      name: d.name,
      columns: d.columns,
    }));
    const known = new Set(infos.map((i) => i.name));
    for (const [name, binding] of Object.entries(cfg.sources ?? {})) {
      if (known.has(name)) continue;
      if (binding.kind === "lakehouse") {
        const t =
          lake && lake !== "error"
            ? lake.tables.find((x) => x.schema === binding.schema && x.table === binding.table)
            : undefined;
        infos.push({
          name,
          columns: (t?.columns ?? []).map((c) => ({
            name: c.name,
            type: /int|num|dec|float|double|real|hugeint/i.test(c.type)
              ? ("number" as const)
              : /date|time/i.test(c.type)
                ? ("date" as const)
                : ("string" as const),
          })),
        });
        continue;
      }
      const tables = whSchemas[binding.connectionId];
      const t = Array.isArray(tables)
        ? tables.find((x) => `${x.schema}.${x.name}` === binding.ref)
        : undefined;
      infos.push({
        name,
        columns: (t?.columns ?? []).map((c) => ({
          name: c.name,
          type: /int|num|dec|float|double|real/i.test(c.type)
            ? ("number" as const)
            : /date|time/i.test(c.type)
              ? ("date" as const)
              : ("string" as const),
        })),
      });
    }
    return infos;
  }, [datasets, cfg.sources, whSchemas, lake]);
  const onCanvas = useMemo(() => new Set(prepTables(cfg)), [cfg]);
  const preparedNames = useMemo(
    () => new Set(flows.map((f) => f.output_table_name).filter((n): n is string => Boolean(n))),
    [flows],
  );
  const currentFlow = useMemo(() => flows.find((f) => f.id === flowId) ?? null, [flows, flowId]);

  const reloadDatasets = useCallback(async () => {
    try {
      // The list only; a step's query loads the datasets it names (R566).
      setDatasets(await listDatasets());
      setDatasetsError(null);
    } catch (e) {
      // A failed reload is not an empty account: the last good list stays.
      // A first load that fails says so, instead of the empty-state copy
      // (which reads as "upload something") or the skeleton (which reads as
      // "still loading").
      toast.error(`Could not load datasets: ${(e as Error).message}`);
      setDatasetsError((e as Error).message);
      setDatasets((d) => d ?? []);
    }
  }, []);

  useEffect(() => {
    void reloadDatasets();
    listPrepFlows()
      .then(setFlows)
      .catch(() => {});
  }, [reloadDatasets]);

  useEffect(() => {
    if (!token) return;
    listWarehousesFn({ data: { access_token: token } })
      .then((res) => setWhConns(res.ok ? res.connections.filter((c) => c.is_active) : []))
      .catch(() => setWhConns([]));
  }, [token, listWarehousesFn]);

  function loadConnSchema(connId: string) {
    if (!token) return;
    setWhSchemas((s) => ({ ...s, [connId]: "loading" }));
    fetchWarehouseSchema(token, connId)
      .then((tables) => setWhSchemas((s) => ({ ...s, [connId]: tables })))
      .catch((e) => {
        setWhSchemas((s) => ({ ...s, [connId]: "error" }));
        toast.error((e as Error).message);
      });
  }

  function toggleConn(connId: string) {
    const opening = !openConns[connId];
    setOpenConns((s) => ({ ...s, [connId]: opening }));
    if (opening && (!whSchemas[connId] || whSchemas[connId] === "error")) loadConnSchema(connId);
  }

  // Import an external table as a local snapshot (up to 1,000 rows), then put
  // it straight on the canvas so the click does what the user meant.
  async function importExternal(conn: WarehouseConnectionSummary, t: WarehouseTable) {
    if (!token || !user?.id || importingKey) return;
    const key = `${conn.id}||${t.schema}||${t.name}`;
    setImportingKey(key);
    try {
      const res = await runWarehouseQuery(
        token,
        conn.id,
        `SELECT * FROM ${t.schema}.${t.name} LIMIT 1000`,
      );
      if (res.rows.length === 0) throw new Error("The table returned no rows");
      const dataset = await saveDataset({
        userId: user.id,
        tableName: safeTableName(`${t.schema}_${t.name}`),
        sourceFilename: `warehouse:${conn.name}`,
        rows: res.rows,
        columns: res.columns.map((c) => ({
          name: c,
          type: typeof res.rows[0]?.[c] === "number" ? ("number" as const) : ("string" as const),
        })),
      });
      await reloadDatasets();
      addTable({ name: dataset.name, columns: dataset.columns });
      toast.success(
        `Imported ${dataset.row_count.toLocaleString()} rows as "${dataset.name}"` +
          (res.capped ? " (capped snapshot)" : ""),
      );
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setImportingKey(null);
    }
  }

  /**
   * Link a lakehouse table into the flow. Nothing is copied: the flow records
   * the table, every preview and run is one governed query through the
   * lakehouse statement guard, and the result can be saved back as a
   * lakehouse table — the ML wizard and agents then see it at once.
   */
  function linkLakehouse(t: {
    schema: string;
    table: string;
    columns: { name: string; type: string }[];
  }) {
    let name = safeTableName(t.table);
    if (onCanvas.has(name) || tableInfos.some((i) => i.name === name)) {
      name = safeTableName(`${t.schema}_${t.table}`);
    }
    if (onCanvas.has(name)) return toast.error(`"${name}" is already on the canvas`);
    const columns = t.columns.map((c) => ({
      name: c.name,
      type: /int|num|dec|float|double|real|hugeint/i.test(c.type)
        ? ("number" as const)
        : /date|time/i.test(c.type)
          ? ("date" as const)
          : ("string" as const),
    }));
    setCfg((prev) => {
      const withSource: PrepFlowConfig = {
        ...prev,
        sources: {
          ...(prev.sources ?? {}),
          [name]: { kind: "lakehouse", schema: t.schema, table: t.table },
        },
      };
      return addTableToFlow(withSource, { name, columns }, [...tableInfos, { name, columns }]);
    });
    toast.success(`Linked ${t.schema}.${t.table} — reads live from the lakehouse`);
  }

  /**
   * Link a warehouse table LIVE into the flow: no rows are copied, the flow
   * records where the table lives, and the pipeline can then be pushed down
   * into the warehouse instead of dragging the table across the network.
   */
  function linkExternal(conn: WarehouseConnectionSummary, t: WarehouseTable) {
    const name = safeTableName(t.name);
    if (onCanvas.has(name)) return toast.error(`"${name}" is already on the canvas`);
    const columns = t.columns.map((c) => ({
      name: c.name,
      type: /int|num|dec|float|double|real/i.test(c.type)
        ? ("number" as const)
        : /date|time/i.test(c.type)
          ? ("date" as const)
          : ("string" as const),
    }));
    setCfg((prev) => {
      const withSource: PrepFlowConfig = {
        ...prev,
        sources: {
          ...(prev.sources ?? {}),
          [name]: {
            kind: "warehouse",
            connectionId: conn.id,
            connectionName: conn.name,
            ref: `${t.schema}.${t.name}`,
          },
        },
      };
      return addTableToFlow(withSource, { name, columns }, [...tableInfos, { name, columns }]);
    });
    toast.success(`Linked ${t.schema}.${t.name} — reads live from ${conn.name}`);
  }

  // ── Live preview (debounced) ────────────────────────────────────────
  useEffect(() => {
    if (!cfg.base) {
      setPreview({ kind: "empty" });
      return;
    }
    const t = setTimeout(() => {
      // Previewing "as of step N" truncates the pipeline there; the final
      // preview (previewStep === null) runs every step.
      const effective: PrepFlowConfig =
        previewStep === null ? cfg : { ...cfg, steps: cfg.steps.slice(0, previewStep + 1) };
      const valid = validatePrepConfig(effective);
      if (!valid.ok) {
        setPreview({ kind: "invalid", error: valid.error });
        return;
      }
      // Linked warehouse tables have no local rows, so the preview runs on the
      // server through the SAME folded query the real run uses — what you see
      // is what gets materialised.
      if (prepHasRemoteSources(effective) && token) {
        void (async () => {
          try {
            const res = (await previewFn({
              data: {
                accessToken: token,
                config: effective as unknown as Record<string, unknown>,
                limit: PREVIEW_SAMPLE,
              },
            })) as
              | {
                  ok: true;
                  columns: string[];
                  rows: Record<string, unknown>[];
                  engine: "local" | "warehouse" | "lakehouse";
                  foldSkipReason?: string;
                }
              | { ok: false; error: string };
            if (!res.ok) {
              setPreview({ kind: "error", error: res.error });
              return;
            }
            setFoldState({ engine: res.engine, reason: res.foldSkipReason });
            setPreview({
              kind: "ok",
              columns: res.columns,
              rows: res.rows,
              total: res.rows.length,
              sampled: res.rows.length >= PREVIEW_SAMPLE,
              failures: {},
              profile: profilePrepColumns(res.rows, effectiveOutputColumns(effective)),
            });
          } catch (e) {
            setPreview({ kind: "error", error: (e as Error).message });
          }
        })();
        return;
      }
      setFoldState(null);
      // Wrapped in an async IIFE, exactly as the warehouse branch above is:
      // the local engine is DuckDB-Wasm now and its queries are awaited.
      void (async () => {
        try {
          const res = await runQueryUnlimited(
            buildPrepSql(effective, { dialect: BROWSER_SQL_DIALECT }),
            PREVIEW_SAMPLE,
          );
          const cast = castRows(res.rows, effective);
          setPreview({
            kind: "ok",
            columns: cast.columns.map((c) => c.name),
            rows: cast.rows,
            total: res.total,
            sampled: res.capped,
            failures: cast.failures,
            profile: profilePrepColumns(cast.rows, effectiveOutputColumns(effective)),
          });
        } catch (e) {
          setPreview({ kind: "error", error: (e as Error).message });
        }
      })();
    }, 450);
    return () => clearTimeout(t);
  }, [cfg, previewStep, token, previewFn]);

  // A step index can go stale when steps are removed/reordered.
  useEffect(() => {
    if (previewStep !== null && previewStep >= cfg.steps.length) setPreviewStep(null);
  }, [cfg.steps.length, previewStep]);

  // Undo/redo shortcuts — the editor is a canvas, so these are expected.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
      const el = e.target as HTMLElement | null;
      // Never steal undo from a field the user is typing in.
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || el?.isContentEditable) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  // ── Flow actions ────────────────────────────────────────────────────
  function resetFlow() {
    setFlowId(null);
    setFlowName("");
    setOutputName("");
    resetHistory(emptyPrepConfig());
    setPreviewStep(null);
    setShapeTab("columns");
  }

  function loadFlow(f: PrepFlowRow) {
    const parsed = parsePrepConfig(f.config);
    const available = new Set(tableInfos.map((t) => t.name));
    let next = parsed;
    if (parsed.base && !available.has(parsed.base)) {
      toast.error(`The base table "${parsed.base}" no longer exists — starting fresh.`);
      next = emptyPrepConfig();
    } else {
      const missing = parsed.joins.filter((j) => !available.has(j.table)).map((j) => j.table);
      if (missing.length > 0) {
        toast.warning(`Dropped missing table(s): ${missing.join(", ")}`);
        next = missing.reduce((acc, m) => removeTableFromFlow(acc, m), parsed);
      }
      next = syncColumns(next, tableInfos);
    }
    setFlowId(f.id);
    setFlowName(f.name);
    setOutputName(f.output_table_name ?? "");
    // Loading a different flow starts a fresh history — undo must never jump
    // between two unrelated pipelines.
    resetHistory(next);
    setPreviewStep(null);
  }

  /** Fork the open flow into a new, unsaved one — the usual "try a variant" move. */
  function duplicateFlow() {
    if (!cfg.base) return toast.error("Nothing to duplicate yet");
    const base = flowName.trim() || "flow";
    const existing = new Set(flows.map((f) => f.name));
    let name = `${base} copy`;
    for (let i = 2; existing.has(name); i++) name = `${base} copy ${i}`;
    setFlowId(null);
    setFlowName(name);
    setOutputName("");
    resetHistory(cfg);
    setPreviewStep(null);
    toast.success(`Duplicated as "${name}" — Run & save to materialise it.`);
  }

  async function handleDeleteFlow() {
    if (!flowId) return;
    if (
      !(await confirmAsk({ title: `Delete flow "${flowName}"? The saved output dataset is kept.` }))
    )
      return;
    try {
      await deletePrepFlow(flowId);
      setFlows((prev) => prev.filter((f) => f.id !== flowId));
      resetFlow();
      toast.success("Flow deleted");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function handleRunAndSave() {
    if (!user?.id || !token) return;
    const valid = validatePrepConfig(cfg);
    if (!valid.ok) return toast.error(valid.error);
    if (!flowName.trim()) return toast.error("Name the flow first");
    const out = safeTableName(outputName.trim() || flowName.trim());
    setRunBusy(true);
    if (outputKind === "lakehouse") {
      try {
        if (!outputSchema) throw new Error("Choose a lakehouse schema you own");
        if (!prepLakehouseBinding(cfg)) {
          throw new Error(
            "Saving to the lakehouse needs every source to be a linked lakehouse table",
          );
        }
        const cfgOut: PrepFlowConfig = {
          ...cfg,
          output: { kind: "lakehouse", schema: outputSchema, table: out },
        };
        const id = await savePrepFlow({
          id: flowId,
          userId: user.id,
          name: flowName.trim(),
          cfg: cfgOut,
        });
        const result = await runLakeFn({
          data: {
            accessToken: token,
            flowName: flowName.trim(),
            config: cfgOut as unknown as Record<string, unknown>,
            schema: outputSchema,
            table: out,
          },
        });
        if (!result.ok) throw new Error(result.error);
        await savePrepFlow({
          id,
          userId: user.id,
          name: flowName.trim(),
          cfg: cfgOut,
          outputTableId: null,
          outputTableName: result.tableName,
          markRun: true,
        });
        setFlowId(id);
        setCfg(cfgOut);
        setOutputName(out);
        setFlows(await listPrepFlows());
        toast.success(
          `Wrote ${result.tableName}${result.rowCount !== null ? ` (${result.rowCount.toLocaleString()} rows)` : ""} to the lakehouse`,
        );
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        setRunBusy(false);
      }
      return;
    }
    try {
      const id = await savePrepFlow({ id: flowId, userId: user.id, name: flowName.trim(), cfg });
      // Executes on the SERVER against the full stored data (the browser
      // engine only ever held a preview-sized slice), on the same code path
      // the scheduled refresh uses.
      const result = (await runPrepFn({
        data: {
          accessToken: token,
          flowId: id,
          flowName: flowName.trim(),
          outputName: out,
          config: cfg as unknown as Record<string, unknown>,
        },
      })) as PrepRunOutcome | { ok: false; error: string };
      if (!result.ok) throw new Error(result.error);

      await savePrepFlow({
        id,
        userId: user.id,
        name: flowName.trim(),
        cfg,
        outputTableId: result.tableId,
        outputTableName: result.tableName,
        markRun: true,
      });
      setFlowId(id);
      setOutputName(result.tableName);
      setFlows(await listPrepFlows());
      await reloadDatasets();
      toast.success(
        `Saved "${result.tableName}" with ${result.rowCount.toLocaleString()} rows` +
          (result.engine === "warehouse" ? " — computed in the warehouse" : ""),
      );
      // Folding is a performance property, so a refusal is informational, not
      // an error — but it must be VISIBLE, or a flow silently drags a whole
      // table across the network and nobody knows why it got slow.
      if (result.foldSkipReason) {
        toast.info(`Ran locally instead of in the warehouse: ${result.foldSkipReason}`, {
          duration: 10000,
        });
      }
      // Truncation is reported LOUDLY — a silently sampled output is the
      // failure mode this whole path exists to remove.
      if (result.outputCapped) {
        toast.warning(
          `The flow produced ${result.producedRows.toLocaleString()} rows; only the first ` +
            `${result.rowCount.toLocaleString()} were saved. Aggregate or filter earlier, or raise PREP_OUTPUT_ROWS_CAP.`,
          { duration: 12000 },
        );
      }
      if (result.truncatedSources.length > 0) {
        toast.warning(
          `Source table(s) read only partially: ${result.truncatedSources.join(", ")}. ` +
            `Results are based on a truncated input.`,
          { duration: 12000 },
        );
      }
      const failed = Object.entries(result.failures).filter(([, n]) => n > 0);
      if (failed.length > 0) {
        toast.warning(
          `Some values could not be converted and were set to null: ${failed
            .map(([c, n]) => `${c} (${n})`)
            .join(", ")}`,
        );
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRunBusy(false);
    }
  }

  /**
   * Impact list for the delete dialog (server-resolved under the user's JWT).
   * Stable across session refreshes (R125): the dialog reloads it whenever it
   * changes, which cleared the dataset name being typed to confirm.
   */
  const loadDependents = useCallback(
    async (tableId: string): Promise<DatasetDependents> => {
      const token = tokenRef.current;
      if (!token) throw new Error("Not signed in");
      return (await dependentsFn({
        data: { accessToken: token, tableId },
      })) as DatasetDependents;
    },
    // tokenRef is the same object for the component's life: listing it reloads nothing.
    [tokenRef, dependentsFn],
  );

  async function confirmDeleteDataset(target: { id: string; name: string }) {
    await deleteDataset(target.id, target.name);
    // A deleted table must leave the canvas too, or the flow silently
    // references something that no longer exists.
    setCfg((prev) =>
      prepTables(prev).includes(target.name) ? removeTableFromFlow(prev, target.name) : prev,
    );
    await reloadDatasets();
    setFlows(await listPrepFlows());
    toast.success(`Deleted "${target.name}"`);
  }

  // ── Canvas dnd ──────────────────────────────────────────────────────
  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const name = e.dataTransfer.getData(DRAG_MIME);
    const info = tableInfos.find((t) => t.name === name);
    if (info) addTable(info);
  }

  function addTable(info: PrepTableInfo) {
    if (onCanvas.has(info.name)) return;
    setCfg((prev) => addTableToFlow(prev, info, tableInfos));
  }

  function updateJoin(index: number, patch: Partial<PrepJoinUpdate>) {
    setCfg((prev) => ({
      ...prev,
      joins: prev.joins.map((j, i) => (i === index ? { ...j, ...patch } : j)),
    }));
  }
  type PrepJoinUpdate = {
    type: PrepJoinType;
    leftTable: string;
    leftColumn: string;
    rightColumn: string;
  };

  function columnsOf(table: string): string[] {
    return tableInfos.find((t) => t.name === table)?.columns.map((c) => c.name) ?? [];
  }

  // ── Step actions ────────────────────────────────────────────────────
  function addStep(kind: PrepStepKind) {
    setCfg((p) => ({ ...p, steps: [...p.steps, makeStep(kind, effectiveOutputColumns(p))] }));
    setShapeTab("steps");
  }
  function updateStep(index: number, next: PrepStep) {
    setCfg((p) => ({ ...p, steps: p.steps.map((s, i) => (i === index ? next : s)) }));
  }
  function removeStep(index: number) {
    setCfg((p) => ({ ...p, steps: p.steps.filter((_, i) => i !== index) }));
  }
  function moveStep(index: number, dir: -1 | 1) {
    setCfg((p) => {
      const j = index + dir;
      if (j < 0 || j >= p.steps.length) return p;
      const steps = [...p.steps];
      [steps[index], steps[j]] = [steps[j], steps[index]];
      return { ...p, steps };
    });
  }
  // Distinct values of a column at a given step boundary (for the pivot step).
  const detectPivotValues = useCallback(
    async (index: number, column: string): Promise<string[]> => {
      try {
        const upto: PrepFlowConfig = { ...cfg, steps: cfg.steps.slice(0, index) };
        const res = await runQueryUnlimited(
          buildPrepSql(upto, { dialect: BROWSER_SQL_DIALECT }),
          PREP_SAVE_ROW_CAP,
        );
        const set = new Set<string>();
        for (const r of res.rows) {
          const v = r[column];
          if (v !== null && v !== undefined && v !== "") set.add(String(v));
        }
        return [...set].sort().slice(0, 50);
      } catch {
        return [];
      }
    },
    [cfg],
  );

  const sql =
    cfg.base && validatePrepConfig(cfg).ok
      ? buildPrepSql(cfg, { dialect: BROWSER_SQL_DIALECT })
      : null;
  const includedCount = cfg.columns.filter((c) => c.include).length;

  // ── Render ──────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col gap-4 lg:flex-row">
      {/* Palette */}
      <div className="w-full shrink-0 space-y-3 lg:w-64">
        <Card className="border-border/60">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-1.5">
                <Database className="h-4 w-4 text-primary" /> Source tables
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 w-6 p-0"
                title="Reload tables"
                onClick={() => {
                  void reloadDatasets();
                  setLakeAttempt((n) => n + 1);
                }}
              >
                <RefreshCw className="h-3 w-3" />
              </Button>
            </CardTitle>
            <CardDescription className="text-xs">
              Drag a table onto the canvas — or click to add it.
            </CardDescription>
          </CardHeader>
          <CardContent className="max-h-[560px] space-y-1.5 overflow-y-auto pt-0">
            {/* ── Local tables ─────────────────────────────────────── */}
            {/* Search spans both sections, and typing opens them — so a
                collapsed-by-default palette still finds a table in one move. */}
            <Input
              value={paletteQuery}
              onChange={(e) => {
                setPaletteQuery(e.target.value);
                if (e.target.value.trim()) {
                  setLocalOpen(true);
                  setExtOpen(true);
                }
              }}
              placeholder="Search tables…"
              aria-label="Search source tables"
              className="mb-1.5 h-8 text-xs"
            />

            <button
              type="button"
              onClick={() => setLocalOpen((v) => !v)}
              aria-expanded={localOpen}
              className="flex w-full items-center gap-1.5 rounded-md py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
            >
              {localOpen ? (
                <ChevronDown className="h-3 w-3 shrink-0" />
              ) : (
                <ChevronRight className="h-3 w-3 shrink-0" />
              )}
              Local tables
              {datasets !== null && (
                <span className="ml-auto rounded-full bg-muted px-1.5 font-medium normal-case tracking-normal tabular-nums">
                  {datasetsError && localDatasets.length === 0 ? "—" : localDatasets.length}
                </span>
              )}
            </button>
            {!localOpen ? null : datasets === null ? (
              <>
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </>
            ) : datasetsError && localDatasets.length === 0 ? (
              <p
                className="py-3 text-center text-xs text-amber-700 dark:text-amber-400"
                data-testid="prep-tables-error"
              >
                Tables could not be loaded: {datasetsError}{" "}
                <button type="button" className="underline" onClick={() => void reloadDatasets()}>
                  Retry
                </button>
              </p>
            ) : localDatasets.length === 0 ? (
              <p className="py-3 text-center text-xs text-muted-foreground">
                {paletteQ
                  ? "No local table matches that search."
                  : "No local tables yet — upload a CSV on the Workbench tab, or add one from an external source below."}
              </p>
            ) : (
              localDatasets.map((d) => {
                const used = onCanvas.has(d.name);
                const fromWarehouse = d.source_filename?.startsWith("warehouse:")
                  ? d.source_filename.slice("warehouse:".length)
                  : null;
                return (
                  <div
                    key={d.id}
                    draggable={!used}
                    onDragStart={(e) => e.dataTransfer.setData(DRAG_MIME, d.name)}
                    {...clickable(
                      () => void (!used && addTable({ name: d.name, columns: d.columns })),
                      used ? `${d.name} — already on the canvas` : `Add ${d.name} to the canvas`,
                    )}
                    className={`group flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs transition ${
                      used
                        ? "cursor-not-allowed border-border/40 opacity-40"
                        : "cursor-grab border-border/60 hover:border-primary/50 hover:bg-muted/50"
                    }`}
                    title={used ? "Already on the canvas" : "Drag onto the canvas"}
                  >
                    <GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono font-medium">{d.name}</p>
                      <p className="truncate text-[10px] text-muted-foreground">
                        {d.columns.length} cols
                        {d.row_count === null ? "" : ` · ${d.row_count.toLocaleString()} rows`}
                        {fromWarehouse ? ` · from ${fromWarehouse}` : ""}
                      </p>
                    </div>
                    {preparedNames.has(d.name) && (
                      <Badge variant="secondary" className="shrink-0 px-1 text-[9px]">
                        <Wand2 className="mr-0.5 h-2.5 w-2.5" /> prep
                      </Badge>
                    )}
                    {d.is_sample && (
                      <Badge variant="outline" className="shrink-0 px-1 text-[9px]">
                        sample
                      </Badge>
                    )}
                    {/* Sample datasets are shared and read-only, so they have
                        no delete. Everything else routes through the
                        impact-aware dialog — never a bare delete. */}
                    {!d.is_sample && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-5 w-5 shrink-0 text-muted-foreground opacity-0 transition group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100 hover:text-destructive"
                        title={`Delete dataset "${d.name}"`}
                        aria-label={`Delete dataset ${d.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteTarget({ id: d.id, name: d.name });
                        }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    )}
                  </div>
                );
              })
            )}

            {/* ── Lakehouse tables (linked in place, never copied) ── */}
            <button
              type="button"
              onClick={() => setLakeOpen((v) => !v)}
              aria-expanded={lakeOpen}
              className="mt-2 flex w-full items-center gap-1.5 rounded-md py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
            >
              {lakeOpen ? (
                <ChevronDown className="h-3 w-3 shrink-0" />
              ) : (
                <ChevronRight className="h-3 w-3 shrink-0" />
              )}
              Lakehouse tables
              {lake && lake !== "error" && lake.tables.length > 0 && (
                <span className="ml-auto rounded-full bg-muted px-1.5 font-medium normal-case tracking-normal tabular-nums">
                  {lake.tables.length}
                </span>
              )}
            </button>
            {!lakeOpen ? null : lake === null ? (
              <Skeleton className="h-9 w-full" />
            ) : lake === "error" ? (
              <div className="space-y-1 py-2 text-center text-[11px]">
                <p className="text-destructive">
                  Could not list lakehouse tables{lakeError ? `: ${lakeError}` : "."}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 text-[11px]"
                  onClick={() => setLakeAttempt((n) => n + 1)}
                >
                  Try again
                </Button>
              </div>
            ) : !lake.enabled ? (
              <p className="py-2 text-center text-[11px] text-muted-foreground">
                The lakehouse isn&apos;t configured on this deployment.
              </p>
            ) : lakeFilteredTables.length === 0 ? (
              <p className="py-2 text-center text-[11px] text-muted-foreground">
                No lakehouse tables you can read.
              </p>
            ) : (
              <div className="rounded-md border border-border/60 px-1.5 py-1">
                {lakeFilteredTables.slice(0, 300).map((t) => {
                  const linked = Object.values(cfg.sources ?? {}).some(
                    (b) => b.kind === "lakehouse" && b.schema === t.schema && b.table === t.table,
                  );
                  return (
                    <div
                      key={`${t.schema}.${t.table}`}
                      className="flex w-full items-center gap-1.5 rounded px-1 py-1 hover:bg-muted/50"
                    >
                      <Database className="h-2.5 w-2.5 shrink-0 text-muted-foreground" />
                      <span
                        className="min-w-0 flex-1 truncate font-mono text-[10px]"
                        title={`${t.schema}.${t.table} · ${t.columns.length} columns`}
                      >
                        {t.schema}.{t.table}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-5 shrink-0 px-1.5 text-[9px]"
                        disabled={linked}
                        onClick={() => linkLakehouse(t)}
                        title="Link — the flow reads this table in place through the lakehouse guard"
                      >
                        {linked ? "linked" : "Link"}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* ── External tables (connected databases & warehouses) ── */}
            <button
              type="button"
              onClick={() => setExtOpen((v) => !v)}
              aria-expanded={extOpen}
              className="mt-2 flex w-full items-center gap-1.5 rounded-md py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
            >
              {extOpen ? (
                <ChevronDown className="h-3 w-3 shrink-0" />
              ) : (
                <ChevronRight className="h-3 w-3 shrink-0" />
              )}
              External tables
              {whConns !== null && whConns.length > 0 && (
                <span className="ml-auto rounded-full bg-muted px-1.5 font-medium normal-case tracking-normal tabular-nums">
                  {whConns.length}
                </span>
              )}
            </button>
            {!extOpen ? null : whConns === null ? (
              <Skeleton className="h-9 w-full" />
            ) : whConns.length === 0 ? (
              <p className="py-2 text-center text-[11px] text-muted-foreground">
                No connected sources. Add one under Integrations → Data sources.
              </p>
            ) : (
              whConns.map((conn) => {
                const open = Boolean(openConns[conn.id]);
                const schema = whSchemas[conn.id];
                return (
                  <div key={conn.id} className="rounded-md border border-border/60">
                    <button
                      type="button"
                      onClick={() => toggleConn(conn.id)}
                      className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-xs hover:bg-muted/50"
                    >
                      {open ? (
                        <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                      )}
                      <Server className="h-3 w-3 shrink-0 text-sky-500" />
                      <span className="min-w-0 flex-1 truncate font-medium">{conn.name}</span>
                      <span className="shrink-0 text-[9px] text-muted-foreground">
                        {WAREHOUSE_LABELS[conn.provider]}
                      </span>
                    </button>
                    {open && (
                      <div className="border-t border-border/50 px-1.5 py-1">
                        {schema === "loading" || schema === undefined ? (
                          <p className="flex items-center gap-1 px-1 py-1.5 text-[10px] text-muted-foreground">
                            <Loader2 className="h-3 w-3 animate-spin" /> Loading tables…
                          </p>
                        ) : schema === "error" ? (
                          <button
                            aria-label={`Failed to load — retry ${conn.name}`}
                            type="button"
                            className="px-1 py-1.5 text-[10px] text-destructive underline-offset-2 hover:underline"
                            onClick={() => loadConnSchema(conn.id)}
                          >
                            Failed to load — retry
                          </button>
                        ) : schema.length === 0 ? (
                          <p className="px-1 py-1.5 text-[10px] text-muted-foreground">
                            No tables found.
                          </p>
                        ) : (
                          schema.slice(0, 200).map((t) => {
                            const key = `${conn.id}||${t.schema}||${t.name}`;
                            const busy = importingKey === key;
                            const linked = Boolean(cfg.sources?.[safeTableName(t.name)]);
                            return (
                              <div
                                key={key}
                                className="group/ext flex w-full items-center gap-1.5 rounded px-1 py-1 hover:bg-muted/50"
                              >
                                {busy ? (
                                  <Loader2 className="h-2.5 w-2.5 shrink-0 animate-spin text-primary" />
                                ) : (
                                  <Table2 className="h-2.5 w-2.5 shrink-0 text-muted-foreground" />
                                )}
                                <span
                                  className="min-w-0 flex-1 truncate font-mono text-[10px]"
                                  title={`${t.schema}.${t.name}`}
                                >
                                  {t.schema}.{t.name}
                                </span>
                                {/* LINK keeps the table where it is, so the
                                    pipeline can be pushed down to the
                                    warehouse. IMPORT copies a small snapshot —
                                    fine for a quick look, wrong for real
                                    volume. Link is the default action. */}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-5 shrink-0 px-1.5 text-[9px]"
                                  disabled={Boolean(importingKey) || linked}
                                  onClick={() => linkExternal(conn, t)}
                                  title="Link live — the flow reads this table in place and can push the whole pipeline into the warehouse"
                                >
                                  {linked ? "linked" : "Link"}
                                </Button>
                                <Button
                                  aria-label={`Snapshot ${t.name}`}
                                  size="sm"
                                  variant="ghost"
                                  className="h-5 shrink-0 px-1.5 text-[9px] text-muted-foreground opacity-0 transition group-hover/ext:opacity-100 group-has-[:focus-visible]/ext:opacity-100 [@media(hover:none)]:opacity-100"
                                  disabled={Boolean(importingKey)}
                                  onClick={() => void importExternal(conn, t)}
                                  title="Import a snapshot (up to 1,000 rows) as a local table"
                                >
                                  Snapshot
                                </Button>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
            {whConns && whConns.length > 0 && (
              <p className="pt-0.5 text-[10px] leading-relaxed text-muted-foreground">
                <strong>Link</strong> reads the table in place — when every source is linked to the
                same connection, the whole pipeline runs inside the warehouse.{" "}
                <strong>Snapshot</strong> copies up to 1,000 rows locally.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Main column */}
      <div className="min-w-0 flex-1 space-y-4">
        {/* Toolbar */}
        <Card className="border-border/60">
          <CardContent className="flex flex-wrap items-end gap-3 p-4">
            <div className="space-y-1">
              <Label className="text-xs">Flow name</Label>
              <Input
                aria-label="Flow name"
                value={flowName}
                onChange={(e) => setFlowName(e.target.value)}
                placeholder="orders_with_customers"
                className="h-8 w-52 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Save as</Label>
              <select
                aria-label="Save as"
                className="h-8 rounded-md border bg-background px-2 text-xs"
                value={outputKind}
                onChange={(e) => setOutputKind(e.target.value as "dataset" | "lakehouse")}
                disabled={!lake || lake === "error" || !lake.enabled}
                title={saveAsHint(lakeStateOf(lake), lakeError)}
              >
                <option value="dataset">local dataset</option>
                <option value="lakehouse">lakehouse table</option>
              </select>
            </div>
            {outputKind === "lakehouse" && lake && lake !== "error" ? (
              <div className="space-y-1">
                <Label className="text-xs">Schema</Label>
                <select
                  aria-label="Schema"
                  className="h-8 rounded-md border bg-background px-2 text-xs"
                  value={outputSchema}
                  onChange={(e) => setOutputSchema(e.target.value)}
                >
                  {lake.schemas
                    .filter((sch) => sch.writable)
                    .map((sch) => (
                      <option key={sch.name} value={sch.name}>
                        {sch.name}
                      </option>
                    ))}
                </select>
              </div>
            ) : null}
            <div className="space-y-1">
              <Label className="text-xs">Output table</Label>
              <Input
                aria-label="Output table"
                value={outputName}
                onChange={(e) => setOutputName(e.target.value)}
                placeholder={safeTableName(flowName || "prepared_data")}
                className="h-8 w-48 font-mono text-xs"
              />
            </div>
            <Button
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => void handleRunAndSave()}
              disabled={runBusy || !cfg.base}
            >
              {runBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              {outputKind === "lakehouse" ? "Run & save to lakehouse" : "Run & save dataset"}
            </Button>
            {flowId && currentFlow?.output_table_id && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setScheduleOpen(true)}
                title="Schedule automatic refresh"
              >
                <Clock className="h-3.5 w-3.5" />
                {currentFlow.refresh_enabled ? "Scheduled" : "Schedule"}
              </Button>
            )}
            <div className="ml-auto flex items-end gap-1.5">
              {flows.length > 0 && (
                <div className="space-y-1">
                  <Label className="text-xs">Saved flows</Label>
                  <Select
                    value={flowId ?? undefined}
                    onValueChange={(id) => {
                      const f = flows.find((x) => x.id === id);
                      if (f) loadFlow(f);
                    }}
                  >
                    <SelectTrigger aria-label="Saved flows" className="h-8 w-44 text-xs">
                      <SelectValue placeholder="Open a flow…" />
                    </SelectTrigger>
                    <SelectContent>
                      {flows.map((f) => (
                        <SelectItem key={f.id} value={f.id} className="text-xs">
                          <FolderOpen className="mr-1 inline h-3 w-3" /> {f.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <Button
                size="sm"
                variant="ghost"
                className="h-8 w-8 p-0"
                title="Undo (Ctrl+Z)"
                onClick={undo}
                disabled={past.length === 0}
              >
                <Undo2 className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-8 w-8 p-0"
                title="Redo (Ctrl+Shift+Z)"
                onClick={redo}
                disabled={future.length === 0}
              >
                <Redo2 className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1 text-xs"
                onClick={resetFlow}
                title="Start a new flow"
              >
                <Plus className="h-3.5 w-3.5" /> New
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1 text-xs"
                onClick={duplicateFlow}
                disabled={!cfg.base}
                title="Fork this flow into a new one"
              >
                <Copy className="h-3.5 w-3.5" /> Duplicate
              </Button>
              {flowId && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                  title="Delete this flow"
                  onClick={() => void handleDeleteFlow()}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Step 1 — Combine */}
        <Card
          className={`overflow-hidden border-border/60 transition ${dragOver ? "border-primary ring-2 ring-primary/20" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
        >
          <CardHeader className="pb-2">
            <StepHead
              n={1}
              icon={Combine}
              title="Combine"
              desc="The first table is the base. Drop more tables to join them — keys auto-detect from matching names and stay editable."
            />
          </CardHeader>
          <CardContent
            className="bg-muted/30 p-4"
            style={{
              backgroundImage: "radial-gradient(circle, var(--border) 1px, transparent 1px)",
              backgroundSize: "20px 20px",
            }}
          >
            {!cfg.base ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed border-border/70 py-12 text-center">
                <Table2 className="h-8 w-8 text-muted-foreground" />
                <p className="text-sm font-medium">Drag your first table here</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Local and external tables both work — clicking an external one imports it first.
                  The first table becomes the base; every next one becomes a join.
                </p>
                <div className="mt-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">
                      1
                    </span>
                    Add &amp; join tables
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">
                      2
                    </span>
                    Shape: columns, filters, transforms
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">
                      3
                    </span>
                    Run &amp; save as a new dataset
                  </span>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <TableNode
                  name={cfg.base}
                  info={tableInfos.find((t) => t.name === cfg.base)}
                  isBase
                  hasJoins={cfg.joins.length > 0}
                  removable
                  onRemove={() => setCfg((p) => removeTableFromFlow(p, cfg.base!))}
                />
                {cfg.joins.map((j, i) => (
                  <div key={j.table} className="flex flex-wrap items-center gap-3">
                    <div className="w-56 space-y-1.5 rounded-lg border border-primary/30 bg-primary/5 p-2">
                      <Select
                        value={j.type}
                        onValueChange={(v) => updateJoin(i, { type: v as PrepJoinType })}
                      >
                        <SelectTrigger
                          aria-label={`Join type for ${j.table}`}
                          className="h-7 text-[11px] font-medium"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {PREP_JOIN_TYPES.map((t) => (
                            <SelectItem key={t.value} value={t.value} className="text-xs">
                              {t.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <div className="grid grid-cols-2 gap-1">
                        <Select
                          value={j.leftTable || undefined}
                          onValueChange={(v) => updateJoin(i, { leftTable: v, leftColumn: "" })}
                        >
                          <SelectTrigger
                            aria-label={`Left table for ${j.table}`}
                            className="h-7 font-mono text-[10px]"
                          >
                            <SelectValue placeholder="table" />
                          </SelectTrigger>
                          <SelectContent>
                            {prepTables(cfg)
                              .slice(
                                0,
                                prepTables(cfg).indexOf(j.table) === -1
                                  ? undefined
                                  : prepTables(cfg).indexOf(j.table),
                              )
                              .map((t) => (
                                <SelectItem key={t} value={t} className="font-mono text-xs">
                                  {t}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                        <Select
                          value={j.leftColumn || undefined}
                          onValueChange={(v) => updateJoin(i, { leftColumn: v })}
                        >
                          <SelectTrigger
                            aria-label={`Left key for ${j.table}`}
                            className="h-7 font-mono text-[10px]"
                          >
                            <SelectValue placeholder="key" />
                          </SelectTrigger>
                          <SelectContent>
                            {columnsOf(j.leftTable).map((c) => (
                              <SelectItem key={c} value={c} className="font-mono text-xs">
                                {c}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] text-muted-foreground">=</span>
                        <Select
                          value={j.rightColumn || undefined}
                          onValueChange={(v) => updateJoin(i, { rightColumn: v })}
                        >
                          <SelectTrigger
                            aria-label={`${j.table} key`}
                            className="h-7 flex-1 font-mono text-[10px]"
                          >
                            <SelectValue placeholder={`${j.table} key`} />
                          </SelectTrigger>
                          <SelectContent>
                            {columnsOf(j.table).map((c) => (
                              <SelectItem key={c} value={c} className="font-mono text-xs">
                                {c}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <TableNode
                      name={j.table}
                      info={tableInfos.find((t) => t.name === j.table)}
                      removable
                      onRemove={() => setCfg((p) => removeTableFromFlow(p, j.table))}
                    />
                  </div>
                ))}
                <p className="w-full text-[10px] text-muted-foreground">
                  Drop another table to add a join.
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Step 2 — Shape */}
        {cfg.base && cfg.columns.length > 0 && (
          <Card className="border-border/60">
            <CardHeader className="pb-3">
              <StepHead
                n={2}
                icon={Columns3}
                title="Shape"
                desc="Choose columns and types, then apply an ordered pipeline of transforms."
              />
            </CardHeader>
            <CardContent className="pt-0">
              <Tabs value={shapeTab} onValueChange={setShapeTab}>
                <TabsList className="mb-3">
                  <TabsTrigger value="columns" className="gap-1.5 text-xs">
                    <Columns3 className="h-3.5 w-3.5" /> Columns
                    <Badge variant="secondary" className="ml-0.5 px-1 text-[9px]">
                      {includedCount}
                    </Badge>
                  </TabsTrigger>
                  <TabsTrigger value="steps" className="gap-1.5 text-xs">
                    <Wand2 className="h-3.5 w-3.5" /> Steps
                    {cfg.steps.length > 0 && (
                      <Badge variant="secondary" className="ml-0.5 px-1 text-[9px]">
                        {cfg.steps.length}
                      </Badge>
                    )}
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="columns">
                  <ColumnsEditor
                    cfg={cfg}
                    setCfg={setCfg}
                    profile={preview.kind === "ok" ? preview.profile : {}}
                  />
                </TabsContent>
                <TabsContent value="steps">
                  <StepsEditor
                    cfg={cfg}
                    datasets={datasets ?? []}
                    onAdd={addStep}
                    onUpdate={updateStep}
                    onRemove={removeStep}
                    onMove={moveStep}
                    detectPivotValues={detectPivotValues}
                    previewStep={previewStep}
                    onPreviewStep={setPreviewStep}
                  />
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        )}

        {/* Step 3 — Output */}
        {cfg.base && (
          <Card className="border-border/60">
            <CardHeader className="pb-2">
              <StepHead
                n={3}
                icon={ArrowDown}
                title="Output"
                desc="Preview and profile update live. Run &amp; save to materialise a reusable dataset."
                right={
                  preview.kind === "ok" ? (
                    <span className="whitespace-nowrap text-[10px] font-normal text-muted-foreground">
                      {preview.total.toLocaleString()} rows · {preview.columns.length} cols
                    </span>
                  ) : undefined
                }
              />
            </CardHeader>
            <CardContent className="space-y-2 pt-0">
              {/* Where the pipeline runs ("folding", or pushdown).
                  Making it visible is the point: an unfolded flow drags the
                  whole table across the network, and silence about that is
                  how a prep job quietly becomes slow. */}
              {foldState && (
                <div
                  className={`flex items-start gap-2 rounded border px-2 py-1.5 ${
                    foldState.engine !== "local"
                      ? "border-emerald-500/40 bg-emerald-500/5"
                      : "border-amber-400/40 bg-amber-400/10"
                  }`}
                >
                  <Server
                    className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                      foldState.engine !== "local" ? "text-emerald-600" : "text-amber-600"
                    }`}
                  />
                  <p
                    className={`text-[11px] leading-snug ${
                      foldState.engine !== "local"
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-amber-700 dark:text-amber-400"
                    }`}
                  >
                    {foldState.engine === "lakehouse" ? (
                      <>
                        <strong>Runs on the lakehouse</strong> — the whole recipe is one governed
                        query; only the preview travels, and a lakehouse output copies nothing.
                      </>
                    ) : foldState.engine === "warehouse" ? (
                      <>
                        <strong>Pushed down</strong> — the whole pipeline runs inside the warehouse;
                        only the result travels.
                      </>
                    ) : (
                      <>
                        <strong>Running locally</strong> — source data is copied here first.{" "}
                        {foldState.reason}
                      </>
                    )}
                  </p>
                </div>
              )}
              {/* A step-scoped preview must never be mistaken for the output
                  that "Run & save" would materialise. */}
              {previewStep !== null && (
                <div className="flex items-center gap-2 rounded border border-primary/40 bg-primary/5 px-2 py-1.5">
                  <Eye className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <p className="min-w-0 flex-1 text-[11px] text-primary">
                    Previewing the data <strong>as of step {previewStep + 1}</strong>
                    {cfg.steps[previewStep] ? ` (${prepStepLabel(cfg.steps[previewStep])})` : ""} —
                    not the final result.
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 shrink-0 px-2 text-[10px]"
                    onClick={() => setPreviewStep(null)}
                  >
                    Show final
                  </Button>
                </div>
              )}
              {(preview.kind === "invalid" || preview.kind === "error") && (
                <p
                  className={`rounded border px-2 py-1.5 text-[11px] ${
                    preview.kind === "error"
                      ? "border-destructive/40 bg-destructive/10 text-destructive"
                      : "border-amber-400/40 bg-amber-400/10 text-amber-700 dark:text-amber-300"
                  }`}
                >
                  {preview.error}
                </p>
              )}
              {preview.kind === "ok" && (
                <>
                  {Object.keys(preview.failures).length > 0 && (
                    <p className="rounded border border-amber-400/40 bg-amber-400/10 px-2 py-1 text-[10px] text-amber-700 dark:text-amber-300">
                      Some previewed values can't be converted and show as null:{" "}
                      {Object.entries(preview.failures)
                        .map(([c, n]) => `${c} (${n})`)
                        .join(", ")}
                    </p>
                  )}
                  <div className="max-h-80 overflow-auto rounded-md border border-border/50">
                    <table className="w-full text-left">
                      <thead>
                        <tr>
                          {preview.columns.map((c) => (
                            <th
                              key={c}
                              className="sticky top-0 bg-muted px-2 py-1.5 text-[9px] font-medium uppercase tracking-wider text-muted-foreground"
                            >
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.slice(0, PREVIEW_DISPLAY).map((row, i) => (
                          <tr
                            key={i}
                            className="border-t border-border/40 transition-colors hover:bg-muted/40"
                          >
                            {preview.columns.map((c) => (
                              <td
                                key={c}
                                className={`whitespace-nowrap px-2 py-1 text-[11px] ${
                                  typeof row[c] === "number" ? "text-right tabular-nums" : ""
                                }`}
                              >
                                <ResultValue
                                  value={row[c]}
                                  formatNumber={previewWhole.has(c) ? wholeText : fmtBiNumber}
                                  nullLabel="—"
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    Showing first {Math.min(PREVIEW_DISPLAY, preview.rows.length)} of{" "}
                    {preview.total.toLocaleString()} rows.
                    {preview.sampled &&
                      ` Profile based on a ${preview.rows.length.toLocaleString()}-row sample.`}
                  </p>
                </>
              )}
              {sql && (
                <Collapsible open={showSql} onOpenChange={setShowSql}>
                  <CollapsibleTrigger className="flex w-full items-center gap-1.5 rounded border border-border/50 bg-muted/40 px-2 py-1 text-[10px] text-muted-foreground">
                    <Code2 className="h-2.5 w-2.5" /> View generated SQL
                    <ChevronDown
                      className={`ml-auto h-2.5 w-2.5 transition-transform ${showSql ? "rotate-180" : ""}`}
                    />
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <pre className="mt-1 whitespace-pre-wrap break-all rounded border border-border/50 bg-muted/30 p-2 font-mono text-[10px]">
                      {sql}
                    </pre>
                  </CollapsibleContent>
                </Collapsible>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      <ScheduleDialog
        open={scheduleOpen}
        onOpenChange={setScheduleOpen}
        flow={currentFlow}
        onSaved={() =>
          listPrepFlows()
            .then(setFlows)
            .catch(() => {})
        }
      />

      <DeleteDatasetDialog
        target={deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        loadDependents={loadDependents}
        onConfirm={confirmDeleteDataset}
      />
    </div>
  );
}

// ── Step header ─────────────────────────────────────────────────────────

function StepHead({
  n,
  icon: Icon,
  title,
  desc,
  right,
}: {
  n: number;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  desc?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
        {n}
      </div>
      <div className="min-w-0 flex-1">
        <CardTitle className="flex items-center gap-1.5 text-sm">
          <Icon className="h-4 w-4 text-primary" /> {title}
        </CardTitle>
        {desc && <CardDescription className="mt-0.5 text-xs">{desc}</CardDescription>}
      </div>
      {right}
    </div>
  );
}

// ── Columns editor (source projection + profiling) ────────────────────────

function ColumnsEditor({
  cfg,
  setCfg,
  profile,
}: {
  cfg: PrepFlowConfig;
  setCfg: SetCfg;
  profile: Record<string, PrepColProfile>;
}) {
  function setAll(include: boolean) {
    setCfg((p) => ({ ...p, columns: p.columns.map((c) => ({ ...c, include })) }));
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          Rename columns and set their type — values that can't convert become null.
        </p>
        <span className="flex gap-1">
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[10px]"
            onClick={() => setAll(true)}
          >
            All
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[10px]"
            onClick={() => setAll(false)}
          >
            None
          </Button>
        </span>
      </div>
      <div className="max-h-96 overflow-y-auto rounded-md border border-border/50">
        <table className="w-full text-left">
          <thead>
            <tr className="text-[9px] uppercase tracking-wider text-muted-foreground">
              <th className="sticky top-0 w-8 bg-muted px-2 py-1.5" />
              <th className="sticky top-0 bg-muted px-2 py-1.5">Source</th>
              <th className="sticky top-0 bg-muted px-2 py-1.5">Output name</th>
              <th className="sticky top-0 bg-muted px-2 py-1.5">Type</th>
              <th className="sticky top-0 bg-muted px-2 py-1.5">Profile</th>
            </tr>
          </thead>
          <tbody>
            {cfg.columns.map((c) => (
              <tr key={c.key} className="border-t border-border/40">
                <td className="px-2 py-1">
                  <Checkbox
                    aria-label={`Include ${c.table}.${c.column}`}
                    checked={c.include}
                    onCheckedChange={(v) =>
                      setCfg((p) => ({
                        ...p,
                        columns: p.columns.map((x) =>
                          x.key === c.key ? { ...x, include: Boolean(v) } : x,
                        ),
                      }))
                    }
                  />
                </td>
                <td className="px-2 py-1 font-mono text-[10px] text-muted-foreground">
                  {c.table}.{c.column}
                </td>
                <td className="px-2 py-1">
                  <Input
                    aria-label={`Output name for ${c.table}.${c.column}`}
                    value={c.outputName}
                    disabled={!c.include}
                    onChange={(e) =>
                      setCfg((p) => ({
                        ...p,
                        columns: p.columns.map((x) =>
                          x.key === c.key ? { ...x, outputName: e.target.value } : x,
                        ),
                      }))
                    }
                    className="h-7 w-40 font-mono text-[11px]"
                  />
                </td>
                <td className="px-2 py-1">
                  <TypeSelect
                    name={`Type for ${c.table}.${c.column}`}
                    value={c.type}
                    disabled={!c.include}
                    onChange={(v) =>
                      setCfg((p) => ({
                        ...p,
                        columns: p.columns.map((x) => (x.key === c.key ? { ...x, type: v } : x)),
                      }))
                    }
                  />
                </td>
                <td className="px-2 py-1">
                  {c.include ? <ProfileChips p={profile[c.outputName]} /> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TypeSelect({
  value,
  disabled,
  onChange,
  className,
  name = "Column type",
}: {
  value: PrepColumnType;
  disabled?: boolean;
  onChange: (v: PrepColumnType) => void;
  className?: string;
  /** What a screen reader calls it: the row's column, where it repeats per row. */
  name?: string;
}) {
  return (
    <Select value={value} disabled={disabled} onValueChange={(v) => onChange(v as PrepColumnType)}>
      <SelectTrigger aria-label={name} className={className ?? "h-7 w-32 text-[11px]"}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(
          Object.entries(PREP_TYPE_META) as [
            PrepColumnType,
            (typeof PREP_TYPE_META)[PrepColumnType],
          ][]
        ).map(([v, meta]) => (
          <SelectItem key={v} value={v} className="text-xs">
            {meta.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ProfileChips({ p }: { p?: PrepColProfile }) {
  if (!p || p.total === 0) return <span className="text-[10px] text-muted-foreground/50">—</span>;
  const nullPct = Math.round((p.nulls / p.total) * 100);
  return (
    <div className="flex flex-wrap gap-1">
      <span
        className={`rounded px-1 py-0.5 text-[9px] ${
          nullPct > 0
            ? "bg-amber-400/15 text-amber-700 dark:text-amber-300"
            : "bg-muted text-muted-foreground"
        }`}
        title={`${p.nulls} of ${p.total} rows are empty`}
      >
        {nullPct}% null
      </span>
      <span
        className="rounded bg-muted px-1 py-0.5 text-[9px] text-muted-foreground"
        title="Distinct values in sample"
      >
        {p.distinct.toLocaleString()} distinct
      </span>
      {p.numeric && p.min !== undefined && p.max !== undefined && (
        <span
          className="rounded bg-muted px-1 py-0.5 text-[9px] tabular-nums text-muted-foreground"
          // The average year is not a fact about anything (R567).
          title={p.avg !== undefined && !p.year ? `avg ${fmtBiNumber(p.avg)}` : undefined}
        >
          {p.year
            ? `${wholeText(p.min)} – ${wholeText(p.max)}`
            : `${fmtBiNumber(p.min)} – ${fmtBiNumber(p.max)}`}
        </span>
      )}
    </div>
  );
}

// ── Steps pipeline ────────────────────────────────────────────────────────

function StepsEditor({
  cfg,
  datasets,
  onAdd,
  onUpdate,
  onRemove,
  onMove,
  detectPivotValues,
  previewStep,
  onPreviewStep,
}: {
  cfg: PrepFlowConfig;
  datasets: DatasetMeta[];
  onAdd: (kind: PrepStepKind) => void;
  onUpdate: (index: number, next: PrepStep) => void;
  onRemove: (index: number) => void;
  onMove: (index: number, dir: -1 | 1) => void;
  detectPivotValues: (index: number, column: string) => Promise<string[]>;
  previewStep: number | null;
  onPreviewStep: (index: number | null) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          Transforms run top to bottom. Reorder with the arrows — each step works on the result of
          the one above. Click the eye on a step to preview the data as of that point.
        </p>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs">
              <Plus className="h-3.5 w-3.5" /> Add step
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {PREP_STEP_KINDS.map((k) => {
              const Icon = STEP_ICON[k.kind];
              return (
                <DropdownMenuItem key={k.kind} onClick={() => onAdd(k.kind)} className="gap-2">
                  <Icon className="h-3.5 w-3.5 text-primary" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium">{k.label}</p>
                    <p className="text-[10px] text-muted-foreground">{k.hint}</p>
                  </div>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {cfg.steps.length === 0 ? (
        <div className="rounded-md border border-dashed border-border/60 py-10 text-center">
          <Wand2 className="mx-auto mb-1 h-6 w-6 text-muted-foreground" />
          <p className="text-xs text-muted-foreground">
            No transform steps yet. Add a calculated field, filter, summary, pivot and more.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {cfg.steps.map((step, i) => (
            <StepCard
              key={step.id}
              step={step}
              index={i}
              total={cfg.steps.length}
              inputCols={stepInputColumns(cfg, i)}
              datasets={datasets}
              onUpdate={(next) => onUpdate(i, next)}
              onRemove={() => onRemove(i)}
              onMove={(dir) => onMove(i, dir)}
              detectPivotValues={detectPivotValues}
              previewing={previewStep === i}
              onTogglePreview={() => onPreviewStep(previewStep === i ? null : i)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function StepCard({
  step,
  index,
  total,
  inputCols,
  datasets,
  onUpdate,
  onRemove,
  onMove,
  detectPivotValues,
  previewing,
  onTogglePreview,
}: {
  step: PrepStep;
  index: number;
  total: number;
  inputCols: PrepSchemaCol[];
  datasets: DatasetMeta[];
  onUpdate: (next: PrepStep) => void;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
  detectPivotValues: (index: number, column: string) => Promise<string[]>;
  previewing: boolean;
  onTogglePreview: () => void;
}) {
  const Icon = STEP_ICON[step.kind];
  const names = inputCols.map((c) => c.name);
  return (
    <div
      className={`rounded-md border transition ${
        previewing ? "border-primary ring-1 ring-primary/30" : "border-border/60"
      }`}
    >
      <div className="flex items-center gap-2 border-b border-border/40 bg-muted/30 px-2.5 py-1.5">
        <span className="flex h-5 w-5 items-center justify-center rounded bg-primary/10 text-[10px] font-semibold text-primary">
          {index + 1}
        </span>
        <Icon className="h-3.5 w-3.5 text-primary" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{prepStepLabel(step)}</span>
        <Button
          size="sm"
          variant="ghost"
          className={`h-6 w-6 p-0 ${previewing ? "text-primary" : ""}`}
          title={previewing ? "Show the final result" : "Preview the data as of this step"}
          onClick={onTogglePreview}
        >
          {previewing ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 w-6 p-0"
          disabled={index === 0}
          title="Move up"
          onClick={() => onMove(-1)}
        >
          <ArrowUp className="h-3.5 w-3.5" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 w-6 p-0"
          disabled={index === total - 1}
          title="Move down"
          onClick={() => onMove(1)}
        >
          <ArrowDown className="h-3.5 w-3.5" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
          title="Remove step"
          onClick={onRemove}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
      <div className="p-2.5">
        {step.kind === "calc" && <CalcStepEditor step={step} columns={names} onUpdate={onUpdate} />}
        {step.kind === "ai" && <AiStepEditor step={step} columns={names} onUpdate={onUpdate} />}
        {step.kind === "filter" && (
          <FilterStepEditor step={step} columns={names} onUpdate={onUpdate} />
        )}
        {step.kind === "aggregate" && (
          <AggregateStepEditor step={step} columns={names} onUpdate={onUpdate} />
        )}
        {step.kind === "append" && (
          <AppendStepEditor
            step={step}
            inputCols={inputCols}
            datasets={datasets}
            onUpdate={onUpdate}
          />
        )}
        {step.kind === "pivot" && (
          <PivotStepEditor
            step={step}
            columns={inputCols}
            onUpdate={onUpdate}
            detect={(col) => detectPivotValues(index, col)}
          />
        )}
        {step.kind === "unpivot" && (
          <UnpivotStepEditor step={step} columns={names} onUpdate={onUpdate} />
        )}
        {step.kind === "split" && (
          <SplitStepEditor step={step} columns={names} onUpdate={onUpdate} />
        )}
        {step.kind === "dedupe" && (
          <DedupeStepEditor step={step} columns={names} onUpdate={onUpdate} />
        )}
        {step.kind === "replace" && (
          <ReplaceStepEditor step={step} columns={names} onUpdate={onUpdate} />
        )}
      </div>
    </div>
  );
}

// ── Individual step editors ───────────────────────────────────────────────

function ColumnPicker({
  value,
  columns,
  placeholder = "column",
  onChange,
  className,
  name,
}: {
  value: string;
  columns: string[];
  placeholder?: string;
  onChange: (v: string) => void;
  className?: string;
  /** What a screen reader calls it: what the column is picked for. */
  name?: string;
}) {
  return (
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger
        aria-label={name ?? placeholder.charAt(0).toUpperCase() + placeholder.slice(1)}
        className={className ?? "h-7 w-44 font-mono text-[11px]"}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {columns.map((c) => (
          <SelectItem key={c} value={c} className="font-mono text-xs">
            {c}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ChipToggle({
  columns,
  selected,
  onToggle,
}: {
  columns: string[];
  selected: string[];
  onToggle: (col: string, on: boolean) => void;
}) {
  if (columns.length === 0)
    return <p className="text-[11px] text-muted-foreground">No columns available.</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {columns.map((c) => {
        const on = selected.includes(c);
        return (
          <button
            aria-pressed={on}
            key={c}
            type="button"
            onClick={() => onToggle(c, !on)}
            className={`rounded border px-2 py-0.5 font-mono text-[10px] transition ${
              on
                ? "border-primary/50 bg-primary/10 text-primary"
                : "border-border/60 bg-background hover:border-primary/40"
            }`}
          >
            {c}
          </button>
        );
      })}
    </div>
  );
}

function CalcStepEditor({
  step,
  columns,
  onUpdate,
}: {
  step: Extract<PrepStep, { kind: "calc" }>;
  columns: string[];
  onUpdate: (next: PrepStep) => void;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  function insert(text: string, caretInParens = false) {
    const el = ref.current;
    if (!el) return;
    const start = el.selectionStart ?? step.expr.length;
    const end = el.selectionEnd ?? step.expr.length;
    const next = step.expr.slice(0, start) + text + step.expr.slice(end);
    onUpdate({ ...step, expr: next });
    const paren = text.indexOf("(");
    const caret = caretInParens && paren >= 0 ? start + paren + 1 : start + text.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Field name"
          value={step.name}
          onChange={(e) => onUpdate({ ...step, name: e.target.value })}
          placeholder="field_name"
          className="h-7 w-44 font-mono text-[11px]"
        />
        <TypeSelect
          name="Field type"
          value={step.type}
          onChange={(v) => onUpdate({ ...step, type: v })}
        />
      </div>
      <Textarea
        aria-label="Formula"
        ref={ref}
        value={step.expr}
        onChange={(e) => onUpdate({ ...step, expr: e.target.value })}
        placeholder="e.g. ROUND(`amount` / `qty`, 2)"
        className="min-h-[56px] font-mono text-[11px]"
        spellCheck={false}
      />
      <div className="rounded-md border border-border/50 bg-muted/30 p-2">
        {columns.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1">
            {columns.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => insert("`" + c + "`")}
                className="rounded border border-border/60 bg-background px-1.5 py-0.5 font-mono text-[10px] hover:border-primary/50 hover:bg-primary/5"
              >
                {c}
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-1">
          {PREP_FUNCTIONS.flatMap((g) => g.fns).map((fn) => (
            <button
              key={fn.label}
              type="button"
              title={fn.hint}
              onClick={() => insert(fn.snippet, true)}
              className="rounded border border-border/60 bg-background px-1.5 py-0.5 font-mono text-[10px] hover:border-primary/50 hover:bg-primary/5"
            >
              {fn.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function AiStepEditor({
  step,
  columns,
  onUpdate,
}: {
  step: Extract<PrepStep, { kind: "ai" }>;
  columns: string[];
  onUpdate: (next: PrepStep) => void;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const detailLabel = AI_SQL_DETAIL_LABELS[step.fn];
  const selectClass =
    "h-7 rounded-md border border-input bg-background px-2 text-[11px] focus:outline-none focus:ring-1 focus:ring-ring";
  function insertPlaceholder(col: string) {
    const el = ref.current;
    const token = `{${col}}`;
    if (!el) return onUpdate({ ...step, detail: step.detail + token });
    const start = el.selectionStart ?? step.detail.length;
    const end = el.selectionEnd ?? step.detail.length;
    onUpdate({ ...step, detail: step.detail.slice(0, start) + token + step.detail.slice(end) });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="New column name"
          value={step.name}
          onChange={(e) => onUpdate({ ...step, name: e.target.value })}
          placeholder="column_name"
          title="The new column"
          className="h-7 w-44 font-mono text-[11px]"
        />
        <select
          aria-label="What the model does"
          className={selectClass}
          value={step.fn}
          title="What the model does"
          onChange={(e) => onUpdate({ ...step, fn: e.target.value as AiSqlFunction })}
        >
          {AI_SQL_FUNCTIONS.map((fn) => (
            <option key={fn} value={fn}>
              {AI_SQL_FUNCTION_LABELS[fn]}
            </option>
          ))}
        </select>
        {step.fn !== "ai_complete" && (
          <select
            aria-label="Column the model reads"
            className={selectClass}
            value={step.column}
            title="The column the model reads"
            onChange={(e) => onUpdate({ ...step, column: e.target.value })}
          >
            {!columns.includes(step.column) && <option value="">Pick a column…</option>}
            {columns.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}
      </div>
      {step.fn === "ai_complete" ? (
        <div className="space-y-1">
          <Textarea
            aria-label={detailLabel}
            ref={ref}
            value={step.detail}
            onChange={(e) => onUpdate({ ...step, detail: e.target.value })}
            placeholder="Write a one-line tagline for the {plan} plan sold in {region}"
            className="min-h-[56px] text-[11px]"
            spellCheck={false}
          />
          {columns.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {columns.map((c) => (
                <button
                  key={c}
                  type="button"
                  title={`Insert {${c}}`}
                  onClick={() => insertPlaceholder(c)}
                  className="rounded border border-border/60 bg-background px-1.5 py-0.5 font-mono text-[10px] hover:border-primary/50 hover:bg-primary/5"
                >
                  {`{${c}}`}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : step.fn === "ai_summarize" ? (
        <div className="flex items-center gap-2">
          <Label className="text-[11px]">{detailLabel}</Label>
          <Input
            aria-label={detailLabel}
            type="number"
            min={1}
            value={step.maxWords ?? ""}
            onChange={(e) =>
              onUpdate({ ...step, maxWords: e.target.value === "" ? null : Number(e.target.value) })
            }
            placeholder="40"
            className="h-7 w-24 text-[11px]"
          />
        </div>
      ) : step.fn === "ai_sentiment" ? null : (
        <div className="flex items-center gap-2">
          <Label className="shrink-0 text-[11px]">{detailLabel}</Label>
          <Input
            aria-label={detailLabel}
            value={step.detail}
            onChange={(e) => onUpdate({ ...step, detail: e.target.value })}
            placeholder={
              step.fn === "ai_classify"
                ? "americas, emea, apac"
                : step.fn === "ai_extract"
                  ? "first_name, last_name"
                  : step.fn === "ai_translate"
                    ? "French"
                    : "looks like a company, not a person"
            }
            className="h-7 text-[11px]"
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Model (optional)"
          value={step.model}
          onChange={(e) => onUpdate({ ...step, model: e.target.value })}
          placeholder="model (optional): provider/model"
          title="Leave empty for the instance default (Admin → Developer runtime → AI in SQL)"
          className="h-7 w-72 font-mono text-[11px]"
        />
        <p className="text-[10px] text-muted-foreground">
          One model call per distinct input; answers are cached. Runs on the lakehouse or the DuckDB
          local engine; a warehouse flow runs this step locally.
        </p>
      </div>
    </div>
  );
}

function FilterStepEditor({
  step,
  columns,
  onUpdate,
}: {
  step: Extract<PrepStep, { kind: "filter" }>;
  columns: string[];
  onUpdate: (next: PrepStep) => void;
}) {
  function update(id: string, patch: Partial<PrepFilter>) {
    onUpdate({
      ...step,
      conditions: step.conditions.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        {step.conditions.length > 1 ? (
          <Select
            value={step.combine}
            onValueChange={(v) => onUpdate({ ...step, combine: v as "AND" | "OR" })}
          >
            <SelectTrigger aria-label="Combine conditions" className="h-7 w-32 text-[11px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="AND" className="text-xs">
                Match all (AND)
              </SelectItem>
              <SelectItem value="OR" className="text-xs">
                Match any (OR)
              </SelectItem>
            </SelectContent>
          </Select>
        ) : (
          <span className="text-[11px] text-muted-foreground">Keep rows where</span>
        )}
        <Button
          size="sm"
          variant="outline"
          className="h-6 gap-1 text-[10px]"
          onClick={() =>
            onUpdate({
              ...step,
              conditions: [
                ...step.conditions,
                { id: crypto.randomUUID(), column: columns[0] ?? "", op: "=", value: "" },
              ],
            })
          }
        >
          <Plus className="h-3 w-3" /> Condition
        </Button>
      </div>
      {step.conditions.map((f, i) => {
        const op = PREP_FILTER_OPS.find((o) => o.value === f.op);
        return (
          <div key={f.id} className="flex flex-wrap items-center gap-1.5">
            <ColumnPicker
              name={`Column for condition ${i + 1}`}
              value={f.column}
              columns={columns}
              onChange={(v) => update(f.id, { column: v })}
            />
            <Select value={f.op} onValueChange={(v) => update(f.id, { op: v as PrepFilterOp })}>
              <SelectTrigger
                aria-label={`Operator for ${f.column}`}
                className="h-7 w-36 text-[11px]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PREP_FILTER_OPS.map((o) => (
                  <SelectItem key={o.value} value={o.value} className="text-xs">
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {op?.needsValue && (
              <Input
                aria-label={`Value for ${f.column}`}
                value={f.value}
                onChange={(e) => update(f.id, { value: e.target.value })}
                placeholder="value"
                className="h-7 w-36 text-[11px]"
              />
            )}
            <Button
              size="sm"
              variant="ghost"
              className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
              aria-label={`Remove condition ${i + 1}`}
              title="Remove"
              onClick={() =>
                onUpdate({ ...step, conditions: step.conditions.filter((c) => c.id !== f.id) })
              }
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        );
      })}
    </div>
  );
}

function defaultMeasureName(fn: PrepAggFn, col: string): string {
  return fn === "count" ? "row_count" : `${fn}_${col}`;
}

function AggregateStepEditor({
  step,
  columns,
  onUpdate,
}: {
  step: Extract<PrepStep, { kind: "aggregate" }>;
  columns: string[];
  onUpdate: (next: PrepStep) => void;
}) {
  function updateMeasure(id: string, patch: Partial<PrepMeasure>) {
    onUpdate({
      ...step,
      measures: step.measures.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    });
  }
  return (
    <div className="space-y-2.5">
      <div>
        <p className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          Group by
        </p>
        <ChipToggle
          columns={columns}
          selected={step.groupBy}
          onToggle={(col, on) =>
            onUpdate({
              ...step,
              groupBy: on ? [...step.groupBy, col] : step.groupBy.filter((g) => g !== col),
            })
          }
        />
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Measures
          </p>
          <Button
            size="sm"
            variant="outline"
            className="h-6 gap-1 text-[10px]"
            onClick={() => {
              const col = columns[0] ?? "";
              onUpdate({
                ...step,
                measures: [
                  ...step.measures,
                  {
                    id: crypto.randomUUID(),
                    fn: "sum",
                    column: col,
                    name: defaultMeasureName("sum", col),
                  },
                ],
              });
            }}
          >
            <Plus className="h-3 w-3" /> Measure
          </Button>
        </div>
        {step.measures.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">
            No measures — add Sum, Average, Count, Min or Max.
          </p>
        ) : (
          <div className="space-y-1.5">
            {step.measures.map((m, i) => (
              <div key={m.id} className="flex flex-wrap items-center gap-1.5">
                <Select
                  value={m.fn}
                  onValueChange={(v) => {
                    const fn = v as PrepAggFn;
                    const auto = defaultMeasureName(m.fn, m.column);
                    updateMeasure(m.id, {
                      fn,
                      name: m.name === auto ? defaultMeasureName(fn, m.column) : m.name,
                    });
                  }}
                >
                  <SelectTrigger
                    aria-label={`Calculation for ${m.name || `measure ${i + 1}`}`}
                    className="h-7 w-36 text-[11px]"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PREP_AGG_FNS.map((a) => (
                      <SelectItem key={a.value} value={a.value} className="text-xs">
                        {a.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {aggNeedsColumn(m.fn) ? (
                  <ColumnPicker
                    name={`Column for ${m.name || `measure ${i + 1}`}`}
                    value={m.column}
                    columns={columns}
                    onChange={(v) => {
                      const auto = defaultMeasureName(m.fn, m.column);
                      updateMeasure(m.id, {
                        column: v,
                        name: m.name === auto ? defaultMeasureName(m.fn, v) : m.name,
                      });
                    }}
                  />
                ) : (
                  <span className="w-44 text-[11px] text-muted-foreground">all rows</span>
                )}
                <span className="text-[10px] text-muted-foreground">as</span>
                <Input
                  aria-label={`Name of measure ${i + 1}`}
                  value={m.name}
                  onChange={(e) => updateMeasure(m.id, { name: e.target.value })}
                  placeholder="measure_name"
                  className="h-7 w-40 font-mono text-[11px]"
                />
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                  aria-label={`Remove the measure ${m.name}`}
                  title="Remove"
                  onClick={() =>
                    onUpdate({ ...step, measures: step.measures.filter((x) => x.id !== m.id) })
                  }
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function AppendStepEditor({
  step,
  inputCols,
  datasets,
  onUpdate,
}: {
  step: Extract<PrepStep, { kind: "append" }>;
  inputCols: PrepSchemaCol[];
  datasets: DatasetMeta[];
  onUpdate: (next: PrepStep) => void;
}) {
  const chosen = datasets.find((d) => d.name === step.table);
  const chosenCols = new Set(chosen?.columns.map((c) => c.name) ?? []);
  const matched = inputCols.filter((c) => chosenCols.has(c.name)).length;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={step.table || undefined}
          onValueChange={(v) => {
            const d = datasets.find((x) => x.name === v);
            onUpdate({ ...step, table: v, columns: d?.columns.map((c) => c.name) ?? [] });
          }}
        >
          <SelectTrigger aria-label="Dataset to append" className="h-7 w-56 font-mono text-[11px]">
            <SelectValue placeholder="dataset to append" />
          </SelectTrigger>
          <SelectContent>
            {datasets.map((d) => (
              <SelectItem key={d.id} value={d.name} className="font-mono text-xs">
                {d.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={step.mode}
          onValueChange={(v) => onUpdate({ ...step, mode: v as "all" | "distinct" })}
        >
          <SelectTrigger aria-label="Rows to keep" className="h-7 w-40 text-[11px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-xs">
              Keep all rows
            </SelectItem>
            <SelectItem value="distinct" className="text-xs">
              Unique rows only
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      <p className="text-[10px] text-muted-foreground">
        Rows are matched by column name; {matched} of {inputCols.length} columns align
        {chosen ? "" : " once you pick a dataset"}. Unmatched columns become empty.
      </p>
    </div>
  );
}

function PivotStepEditor({
  step,
  columns,
  onUpdate,
  detect,
}: {
  step: Extract<PrepStep, { kind: "pivot" }>;
  columns: PrepSchemaCol[];
  onUpdate: (next: PrepStep) => void;
  detect: (column: string) => Promise<string[]>;
}) {
  const names = columns.map((c) => c.name);
  return (
    <div className="space-y-2.5">
      <div>
        <p className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          Keep as rows (group by)
        </p>
        <ChipToggle
          columns={names}
          selected={step.group}
          onToggle={(col, on) =>
            onUpdate({
              ...step,
              group: on ? [...step.group, col] : step.group.filter((g) => g !== col),
            })
          }
        />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] text-muted-foreground">Columns from</span>
        <ColumnPicker
          value={step.pivotColumn}
          columns={names}
          placeholder="pivot column"
          // Two updates rather than one: set the column immediately so the
          // picker reflects the choice, then fill in the detected values when
          // the engine returns. Awaiting before the first update would leave
          // the control looking unresponsive while DuckDB scans.
          onChange={(v) => {
            onUpdate({ ...step, pivotColumn: v, values: [] });
            void detect(v).then((values) => onUpdate({ ...step, pivotColumn: v, values }));
          }}
        />
        <span className="text-[10px] text-muted-foreground">values,</span>
        <Select value={step.agg} onValueChange={(v) => onUpdate({ ...step, agg: v as PrepAggFn })}>
          <SelectTrigger aria-label="Pivot calculation" className="h-7 w-32 text-[11px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PREP_AGG_FNS.map((a) => (
              <SelectItem key={a.value} value={a.value} className="text-xs">
                {a.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {aggNeedsColumn(step.agg) && (
          <>
            <span className="text-[10px] text-muted-foreground">of</span>
            <ColumnPicker
              value={step.valueColumn}
              columns={names}
              placeholder="value column"
              onChange={(v) => onUpdate({ ...step, valueColumn: v })}
            />
          </>
        )}
      </div>
      <div>
        <div className="mb-1 flex items-center gap-2">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Pivot values ({step.values.length})
          </p>
          <Button
            size="sm"
            variant="ghost"
            className="h-5 px-1.5 text-[10px]"
            disabled={!step.pivotColumn}
            onClick={() =>
              void detect(step.pivotColumn).then((values) => onUpdate({ ...step, values }))
            }
          >
            <RefreshCw className="mr-1 h-2.5 w-2.5" /> Detect
          </Button>
        </div>
        {step.values.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">
            Pick a pivot column and detect its values (up to 50).
          </p>
        ) : (
          <div className="flex flex-wrap gap-1">
            {step.values.map((v) => (
              <span
                key={v}
                className="flex items-center gap-1 rounded border border-border/60 bg-background px-1.5 py-0.5 font-mono text-[10px]"
              >
                {v}
                <button
                  type="button"
                  className="text-muted-foreground hover:text-destructive"
                  aria-label={`Remove the pivot value ${v}`}
                  title="Remove"
                  onClick={() => onUpdate({ ...step, values: step.values.filter((x) => x !== v) })}
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function UnpivotStepEditor({
  step,
  columns,
  onUpdate,
}: {
  step: Extract<PrepStep, { kind: "unpivot" }>;
  columns: string[];
  onUpdate: (next: PrepStep) => void;
}) {
  return (
    <div className="space-y-2.5">
      <div>
        <p className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          Columns to unpivot (become rows)
        </p>
        <ChipToggle
          columns={columns.filter((c) => !step.keep.includes(c))}
          selected={step.value}
          onToggle={(col, on) =>
            onUpdate({
              ...step,
              value: on ? [...step.value, col] : step.value.filter((v) => v !== col),
            })
          }
        />
      </div>
      <div>
        <p className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          Keep as-is
        </p>
        <ChipToggle
          columns={columns.filter((c) => !step.value.includes(c))}
          selected={step.keep}
          onToggle={(col, on) =>
            onUpdate({
              ...step,
              keep: on ? [...step.keep, col] : step.keep.filter((k) => k !== col),
            })
          }
        />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] text-muted-foreground">Name column</span>
        <Input
          aria-label="Name column"
          value={step.nameField}
          onChange={(e) => onUpdate({ ...step, nameField: e.target.value })}
          className="h-7 w-32 font-mono text-[11px]"
        />
        <span className="text-[10px] text-muted-foreground">Value column</span>
        <Input
          aria-label="Value column"
          value={step.valueField}
          onChange={(e) => onUpdate({ ...step, valueField: e.target.value })}
          className="h-7 w-32 font-mono text-[11px]"
        />
      </div>
    </div>
  );
}

function SplitStepEditor({
  step,
  columns,
  onUpdate,
}: {
  step: Extract<PrepStep, { kind: "split" }>;
  columns: string[];
  onUpdate: (next: PrepStep) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] text-muted-foreground">Split</span>
        <ColumnPicker
          name="Column to split"
          value={step.column}
          columns={columns}
          onChange={(v) => onUpdate({ ...step, column: v })}
        />
        <span className="text-[10px] text-muted-foreground">on</span>
        <Input
          aria-label="Delimiter"
          value={step.delimiter}
          onChange={(e) => onUpdate({ ...step, delimiter: e.target.value })}
          placeholder="delimiter"
          className="h-7 w-20 font-mono text-[11px]"
        />
        <label className="flex items-center gap-1 text-[10px] text-muted-foreground">
          <Checkbox
            checked={step.keepOriginal}
            onCheckedChange={(v) => onUpdate({ ...step, keepOriginal: Boolean(v) })}
          />
          keep original
        </label>
      </div>
      <div>
        <div className="mb-1 flex items-center gap-2">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Into columns
          </p>
          <Button
            size="sm"
            variant="ghost"
            className="h-5 px-1.5 text-[10px]"
            onClick={() =>
              onUpdate({ ...step, into: [...step.into, `part_${step.into.length + 1}`] })
            }
          >
            <Plus className="mr-0.5 h-2.5 w-2.5" /> Add
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {step.into.map((name, i) => (
            <div key={i} className="flex items-center gap-1">
              <Input
                aria-label={`Output column ${i + 1}`}
                value={name}
                onChange={(e) =>
                  onUpdate({
                    ...step,
                    into: step.into.map((n, j) => (j === i ? e.target.value : n)),
                  })
                }
                className="h-7 w-28 font-mono text-[11px]"
              />
              {step.into.length > 1 && (
                <button
                  type="button"
                  className="text-muted-foreground hover:text-destructive"
                  aria-label={`Remove the output column ${name}`}
                  title="Remove"
                  onClick={() => onUpdate({ ...step, into: step.into.filter((_, j) => j !== i) })}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function DedupeStepEditor({
  step,
  columns,
  onUpdate,
}: {
  step: Extract<PrepStep, { kind: "dedupe" }>;
  columns: string[];
  onUpdate: (next: PrepStep) => void;
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-[11px] text-muted-foreground">
        {step.columns.length === 0
          ? "Removing fully-duplicate rows. Pick columns to dedupe on a subset (keeps the first match)."
          : "Keeping the first row for each unique combination of:"}
      </p>
      <ChipToggle
        columns={columns}
        selected={step.columns}
        onToggle={(col, on) =>
          onUpdate({
            ...step,
            columns: on ? [...step.columns, col] : step.columns.filter((c) => c !== col),
          })
        }
      />
    </div>
  );
}

function ReplaceStepEditor({
  step,
  columns,
  onUpdate,
}: {
  step: Extract<PrepStep, { kind: "replace" }>;
  columns: string[];
  onUpdate: (next: PrepStep) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[10px] text-muted-foreground">In</span>
      <ColumnPicker
        name="Column to search"
        value={step.column}
        columns={columns}
        onChange={(v) => onUpdate({ ...step, column: v })}
      />
      <Select
        value={step.mode}
        onValueChange={(v) => onUpdate({ ...step, mode: v as "substring" | "exact" })}
      >
        <SelectTrigger aria-label="What to replace" className="h-7 w-36 text-[11px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="substring" className="text-xs">
            replace text
          </SelectItem>
          <SelectItem value="exact" className="text-xs">
            replace whole value
          </SelectItem>
        </SelectContent>
      </Select>
      <Input
        aria-label="Find"
        value={step.find}
        onChange={(e) => onUpdate({ ...step, find: e.target.value })}
        placeholder="find"
        className="h-7 w-28 text-[11px]"
      />
      <span className="text-[10px] text-muted-foreground">→</span>
      <Input
        aria-label="Replace with"
        value={step.replaceWith}
        onChange={(e) => onUpdate({ ...step, replaceWith: e.target.value })}
        placeholder="replace with"
        className="h-7 w-28 text-[11px]"
      />
    </div>
  );
}

// ── Table node (canvas) ────────────────────────────────────────────────────

function TableNode({
  name,
  info,
  isBase = false,
  hasJoins = false,
  removable,
  onRemove,
}: {
  name: string;
  info?: PrepTableInfo;
  isBase?: boolean;
  /** Base only: whether joins hang off this table (changes the remove hint). */
  hasJoins?: boolean;
  removable: boolean;
  onRemove: () => void;
}) {
  return (
    <div
      className={`w-48 rounded-lg border bg-card p-2.5 shadow-sm ${
        isBase
          ? "border-primary/40 border-t-2 border-t-primary"
          : "border-border border-t-2 border-t-sky-500/70"
      }`}
    >
      <div className="flex items-center gap-1.5">
        <Table2 className={`h-3.5 w-3.5 shrink-0 ${isBase ? "text-primary" : "text-sky-500"}`} />
        <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium" title={name}>
          {name}
        </span>
        <button
          type="button"
          className={`shrink-0 rounded p-0.5 ${
            removable
              ? "text-muted-foreground hover:text-destructive"
              : "cursor-not-allowed text-muted-foreground/30"
          }`}
          title={
            !removable
              ? "Cannot remove"
              : isBase && hasJoins
                ? "Remove — the next table becomes the base"
                : "Remove from canvas"
          }
          onClick={() => removable && onRemove()}
        >
          <X className="h-3 w-3" />
        </button>
      </div>
      <p className="mt-1 text-[10px] text-muted-foreground">
        {isBase ? "Base table · " : ""}
        {info ? `${info.columns.length} columns` : "missing"}
      </p>
    </div>
  );
}

// ── Schedule dialog ─────────────────────────────────────────────────────────

function ScheduleDialog({
  open,
  onOpenChange,
  flow,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  flow: PrepFlowRow | null;
  onSaved: () => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const [intervalMin, setIntervalMin] = useState(1440);
  const [incColumn, setIncColumn] = useState("");
  const [busy, setBusy] = useState(false);

  // The saved flow's own config drives which watermark columns are offered
  // and whether incremental is sound for its pipeline.
  const savedCfg = useMemo(() => (flow ? parsePrepConfig(flow.config) : null), [flow]);
  const dateColumns = useMemo(
    () =>
      (savedCfg?.columns ?? [])
        .filter((c) => c.include && c.type === "date")
        .map((c) => c.outputName),
    [savedCfg],
  );
  const incVerdict = useMemo(
    () =>
      savedCfg && incColumn
        ? incrementalEligibility({ ...savedCfg, incremental: { column: incColumn } })
        : null,
    [savedCfg, incColumn],
  );

  useEffect(() => {
    if (open && flow) {
      setEnabled(Boolean(flow.refresh_enabled));
      setIntervalMin(flow.refresh_interval_minutes ?? 1440);
      setIncColumn(parsePrepConfig(flow.config).incremental?.column ?? "");
    }
  }, [open, flow]);

  async function save() {
    if (!flow || !savedCfg) return;
    setBusy(true);
    try {
      // The watermark lives in the flow CONFIG (it changes what the pipeline
      // does), while cadence lives in the schedule columns.
      const nextCfg: PrepFlowConfig = { ...savedCfg };
      if (incColumn) nextCfg.incremental = { column: incColumn };
      else delete nextCfg.incremental;
      await savePrepFlow({
        id: flow.id,
        userId: flow.user_id,
        name: flow.name,
        cfg: nextCfg,
      });
      await setPrepRefreshSchedule({
        id: flow.id,
        enabled,
        intervalMinutes: enabled ? intervalMin : null,
      });
      toast.success(enabled ? "Scheduled refresh on" : "Scheduled refresh off");
      onSaved();
      onOpenChange(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Scheduled refresh</DialogTitle>
          <DialogDescription>
            Re-run this flow automatically on the server and overwrite its output dataset with fresh
            results.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-md border border-border/60 bg-muted/30 px-3 py-2">
            <div>
              <p className="text-sm font-medium">Automatic refresh</p>
              <p className="text-[11px] text-muted-foreground">
                Uses your stored datasets — no browser needed.
              </p>
            </div>
            <Switch aria-label="Automatic refresh" checked={enabled} onCheckedChange={setEnabled} />
          </div>
          {enabled && (
            <div className="space-y-1.5">
              <Label className="text-xs">Frequency</Label>
              <Select value={String(intervalMin)} onValueChange={(v) => setIntervalMin(Number(v))}>
                <SelectTrigger aria-label="Frequency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REFRESH_INTERVALS.map((r) => (
                    <SelectItem key={r.minutes} value={String(r.minutes)}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {enabled && (
            <div className="space-y-1.5">
              <Label className="text-xs">Incremental refresh</Label>
              <Select
                value={incColumn || "__full__"}
                onValueChange={(v) => setIncColumn(v === "__full__" ? "" : v)}
              >
                <SelectTrigger aria-label="Incremental refresh">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__full__">Rebuild everything each time</SelectItem>
                  {dateColumns.map((c) => (
                    <SelectItem key={c} value={c}>
                      Only new rows by {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {/* Say plainly what incremental can and cannot do — a user who
                  picks it expecting late-arriving edits to be picked up would
                  otherwise be quietly wrong. */}
              {incVerdict && !incVerdict.ok && incColumn ? (
                <p className="rounded border border-amber-400/40 bg-amber-400/10 px-2 py-1 text-[10px] text-amber-700 dark:text-amber-300">
                  Can&apos;t refresh incrementally: {incVerdict.reason} Refreshes will rebuild the
                  whole dataset.
                </p>
              ) : incColumn ? (
                <p className="text-[10px] leading-relaxed text-muted-foreground">
                  Each refresh reprocesses rows from the newest <code>{incColumn}</code> onward and
                  replaces exactly that range — much faster on large sources. Rows edited{" "}
                  <em>before</em> that point aren&apos;t revisited; use Run &amp; save for a full
                  rebuild.
                </p>
              ) : (
                <p className="text-[10px] text-muted-foreground">
                  {dateColumns.length === 0
                    ? "Add a Date output column to enable incremental refresh."
                    : "Safe default — every refresh recomputes the whole output."}
                </p>
              )}
            </div>
          )}
          {flow?.last_refresh_at && (
            <p className="text-[11px] text-muted-foreground">
              Last refreshed {new Date(flow.last_refresh_at).toLocaleString()}
              {flow.last_refresh_error ? ` — last error: ${flow.last_refresh_error}` : ""}.
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
