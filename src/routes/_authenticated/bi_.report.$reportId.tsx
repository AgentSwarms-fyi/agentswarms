// The paginated report designer.
//
// Three columns: the blocks in order, the pages as they will print, and the
// page setup. The middle one is the point — it paginates with the same
// function the PDF renderer uses, so a break you see is a break you get.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, useBlocker } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowDown,
  ArrowUp,
  Barcode,
  CalendarClock,
  Download,
  FileText,
  Image as ImageIcon,
  ListTree,
  LayoutDashboard,
  Loader2,
  Minus,
  Plus,
  Save,
  Sparkles,
  Table2,
  Trash2,
  Type,
} from "lucide-react";

import { StarButton } from "@/components/StarButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { Textarea } from "@/components/ui/textarea";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { AddFromDashboardDialog } from "@/components/bi/AddFromDashboardDialog";
import { GenerateReportDialog } from "@/components/bi/GenerateReportDialog";
import { ReportScheduleDialog } from "@/components/bi/ReportScheduleDialog";
import { ReportPagePreview } from "@/components/bi/ReportPagePreview";
import { notDrawnTitles } from "@/lib/biReportSchedule";
import type { BiDataContext } from "@/components/bi/biDataContext";
import { useAuth } from "@/hooks/use-auth";
import { useRecordOpened } from "@/hooks/use-object-marks";
import { useTokenRef } from "@/hooks/use-token-ref";
import {
  loadSavedMetrics,
  loadSemantics,
  type SavedMetric,
  type SemanticEntry,
} from "@/lib/biAgent";
import {
  listDatasets,
  runQueryUnlimited,
  type DatasetMeta,
  type QueryResult,
} from "@/lib/sqlEngine";
import { widgetRowCap, type BiWidget, type BiWidgetSource } from "@/lib/biDashboards";
import { reconcileChartFields } from "@/lib/biChartFields";
import {
  isValidParamValue,
  substituteParams,
  type BiParamConfig,
  type BiParamValues,
} from "@/lib/biParams";
import {
  BarcodeBlockEditor,
  FieldsBlockEditor,
  ImageBlockEditor,
  ReportParamsEditor,
  ReportQueryEditor,
  ReportRunBar,
} from "@/components/bi/ReportDesignerParts";
import { blockNeedsRun, newQueryWidget, paramTokens, valuesRead } from "@/lib/biReportDesign";
import { fetchWarehouseSchema, runWarehouseQuery, type LakePin } from "@/lib/warehouseClient";
import { listWarehouseConnections } from "@/utils/warehouse.functions";
import type { WarehouseConnectionSummary, WarehouseTable } from "@/utils/warehouse/types";
import {
  BLOCK_LABEL,
  PAGE_SIZES,
  REPORT_TOKENS,
  blockName,
  fillParamTokens,
  newBlockId,
  reportParams,
  validateReport,
  type BiReport,
  type ReportBand,
  type ReportBlock,
} from "@/lib/biReports";
import { TemplateInsertMenu, type TemplateToken } from "@/components/templates/TemplateInsert";
import { useInsertAtCaret } from "@/hooks/use-insert-at-caret";
import { biReportGet, biReportSave } from "@/utils/biReports.functions";
import { reportFailure } from "@/lib/silentFailureNet";

export const Route = createFileRoute("/_authenticated/bi_/report/$reportId")({
  component: ReportDesigner,
  head: () => ({ meta: [{ title: "Report — AgentSwarms" }] }),
});

function ReportDesigner() {
  const { reportId } = Route.useParams();
  const { session, user } = useAuth();
  const token = session?.access_token ?? "";
  const { tokenRef, signedIn } = useTokenRef(token);
  const getFn = useServerFn(biReportGet);
  const saveFn = useServerFn(biReportSave);

  const [report, setReport] = useState<BiReport | null>(null);
  // The report as it was loaded or last saved, and the name it is saved
  // under, so the page can tell what is unsaved (R278, sweep 8).
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const [savedName, setSavedName] = useState("");
  const unsaved = report !== null && savedAs !== null && JSON.stringify(report) !== savedAs;
  // The version (`updated_at`) this page read or last saved. Save lands only on
  // it (R284, sweep 9); refused, the page says so and offers Reload or
  // Overwrite with mine.
  const versionRef = useRef<string | null>(null);
  const [stale, setStale] = useState(false);
  const reloadingRef = useRef(false);
  const [warehouses, setWarehouses] = useState<WarehouseConnectionSummary[]>([]);
  const [whTables, setWhTables] = useState<Record<string, WarehouseTable[] | "loading" | "error">>(
    {},
  );
  const listWarehousesFn = useServerFn(listWarehouseConnections);
  const [loading, setLoading] = useState(true);
  // Why the report could not be loaded, as opposed to its not existing (R296),
  // and a count Try again bumps to load it again.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadNonce, setLoadNonce] = useState(0);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  // Only what the generator needs: it plans and answers against local
  // datasets, the same path the dashboard's "table" source takes.
  const [datasets, setDatasets] = useState<DatasetMeta[]>([]);
  const [datasetsError, setDatasetsError] = useState<string | null>(null);
  const [semantics, setSemantics] = useState<Map<string, SemanticEntry>>(new Map());
  const [metrics, setMetrics] = useState<SavedMetric[]>([]);

  // The report loads once per report, not when the session refreshes (R125):
  // keyed on the token, that put the saved copy back over unsaved blocks
  // and a new name every hour, and the next Save wrote the older copy.
  useEffect(() => {
    const token = tokenRef.current;
    if (!token) return;
    void (async () => {
      // FOUND IN R296. A call that failed outright (the network, a restart)
      // was never caught: the page stayed a skeleton for good. A read that
      // failed on the server said "Report not found". Both now say the report
      // could not be loaded, with Try again; only a missing report says so.
      let res: Awaited<ReturnType<typeof getFn>>;
      try {
        res = await getFn({ data: { accessToken: token, id: reportId } });
      } catch (e) {
        setLoadError(`This report could not be loaded: ${(e as Error).message}`);
        setLoading(false);
        return;
      }
      if (!res.ok) {
        if (!("missing" in res && res.missing)) setLoadError(res.error);
      } else {
        setLoadError(null);
        const loaded: BiReport = {
          id: res.report.id,
          name: res.report.name,
          description: res.report.description,
          page: res.report.page,
          header: res.report.header,
          footer: res.report.footer,
          blocks: (res.report.blocks ?? []) as unknown as ReportBlock[],
        };
        versionRef.current = res.report.updated_at || null;
        setReport(loaded);
        setSavedAs(JSON.stringify(loaded));
        setSavedName(loaded.name);
      }
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getFn, signedIn, reportId, loadNonce]);
  useRecordOpened("report", report?.id);

  useEffect(() => {
    if (!user?.id) return;
    void (async () => {
      try {
        // The list only. Generation's queries load the datasets they name (R566).
        const tables = await listDatasets();
        setDatasets(tables);
        setDatasetsError(null);
        const [sem, mets] = await Promise.all([
          loadSemantics(tables.map((d) => d.id)),
          loadSavedMetrics(),
        ]);
        setSemantics(sem);
        setMetrics(mets);
      } catch (e) {
        // The designer still works without them; generation is what needs
        // them, and its dialog said "upload data" over this bare catch.
        toast.error(`Could not load local datasets: ${(e as Error).message}`);
        setDatasetsError((e as Error).message);
      }
    })();
  }, [user?.id]);

  // A report's numbers live wherever the business keeps them, which for a
  // month-end pack is far more often a warehouse than a file somebody
  // uploaded. This route used to hand the generator an empty warehouse list
  // and a `runSql` that threw "A report generates from local datasets", so
  // the dialog's source picker had nothing to offer and the lakehouse was
  // unreachable from reports even though dashboards queried it happily.
  useEffect(() => {
    if (!token) return;
    listWarehousesFn({ data: { access_token: token } }).then((res) => {
      if (res.ok) setWarehouses(res.connections.filter((c) => c.is_active));
    });
  }, [token, listWarehousesFn]);

  // Lazily, and only for the connection actually picked — the same shape the
  // dashboard route uses, including re-fetching one left in "error" so a
  // fixed connection recovers without a reload.
  const ensureSchema = useCallback(
    (connId: string) => {
      setWhTables((cur) => {
        if (cur[connId] && cur[connId] !== "error") return cur;
        if (token) {
          fetchWarehouseSchema(token, connId)
            .then((tables) => setWhTables((c) => ({ ...c, [connId]: tables })))
            .catch((e) => {
              setWhTables((c) => ({ ...c, [connId]: "error" }));
              toast.error((e as Error).message);
            });
        }
        return { ...cur, [connId]: "loading" };
      });
    },
    [token],
  );

  const runSql = useCallback(
    async (source: BiWidgetSource, sql: string, lake?: LakePin): Promise<QueryResult> => {
      if (source.kind === "warehouse") {
        if (!token) throw new Error("Not signed in");
        return runWarehouseQuery(token, source.connection_id, sql, lake);
      }
      // widgetRowCap(), not the workbench's preview cap: a report block is a
      // widget, and its snapshot has to hold the same rows the dashboard's
      // would — a table somebody checks a row of cannot quietly stop at 50.
      const t0 = performance.now();
      const res = await runQueryUnlimited(sql, widgetRowCap());
      return {
        columns: res.columns,
        rows: res.rows,
        row_count: res.rows.length,
        total_matched: res.total,
        capped: res.capped,
        duration_ms: Math.round(performance.now() - t0),
      };
    },
    [token],
  );

  const ctx = useMemo<BiDataContext>(
    () => ({
      userId: user?.id ?? null,
      datasets,
      datasetsError,
      semantics,
      metrics,
      warehouses,
      whTables,
      ensureSchema,
      runSql,
    }),
    [
      user?.id,
      datasets,
      datasetsError,
      semantics,
      metrics,
      warehouses,
      whTables,
      ensureSchema,
      runSql,
    ],
  );

  const patch = useCallback((next: Partial<BiReport>) => {
    setReport((r) => (r ? { ...r, ...next } : r));
  }, []);

  const setBlocks = useCallback((fn: (b: ReportBlock[]) => ReportBlock[]) => {
    setReport((r) => (r ? { ...r, blocks: fn(r.blocks) } : r));
  }, []);

  // ── Parameters and running (R508) ────────────────────────────────────────
  const params = useMemo(() => (report ? reportParams(report.page) : []), [report]);
  const [values, setValues] = useState<BiParamValues>({});
  const effectiveValues = useMemo(() => {
    const out: BiParamValues = {};
    for (const p of params) {
      const v = values[p.name];
      out[p.name] = v !== undefined && isValidParamValue(p, v) ? v : p.default;
    }
    return out;
  }, [params, values]);
  // A block records the values its rows were fetched with. One that reads a
  // parameter and has not run with the chosen values shows numbers for other
  // values, so the run bar says so and export runs the report first.
  const needRun = (report?.blocks ?? []).filter((b) => blockNeedsRun(b, params, effectiveValues));
  const staleValues = needRun.length > 0;
  const staleChanged = needRun.some((b) => "ranWith" in b && b.ranWith);
  const [runningIds, setRunningIds] = useState<Set<string>>(new Set());

  /** One block's query, with the values filled; the block's new widget, or null. */
  const runWidget = useCallback(
    async (widget: BiWidget, vals: BiParamValues, lake?: LakePin): Promise<BiWidget> => {
      const sql = substituteParams(widget.sql ?? "", params, vals);
      const res = await runSql(widget.source ?? { kind: "local" }, sql, lake);
      const next: BiWidget = {
        ...widget,
        columns: res.columns,
        rows: res.rows,
        truncated: Boolean(res.capped),
        refreshed_at: new Date().toISOString(),
      };
      // A chart keeps drawing when the query's columns move under it.
      if (next.chart && next.chart.type !== "table") {
        const fields = reconcileChartFields({
          chart: next.chart,
          columns: res.columns,
          rows: res.rows,
        });
        if (fields.verdict !== "ok") next.chart = fields.chart;
      }
      return next;
    },
    [params, runSql],
  );

  const runBlock = useCallback(
    async (id: string) => {
      const block = report?.blocks.find((b) => b.id === id);
      if (!block || !("widget" in block) || !block.widget.sql?.trim()) return;
      setRunningIds((s) => new Set(s).add(id));
      try {
        const widget = await runWidget(block.widget, effectiveValues);
        const ranWith = valuesRead(widget.sql, params, effectiveValues);
        setBlocks((bl) =>
          bl.map((b) =>
            b.id === id && "widget" in b ? ({ ...b, widget, ranWith } as ReportBlock) : b,
          ),
        );
      } catch (e) {
        toast.error(`${block.widget.title || BLOCK_LABEL[block.kind]}: ${(e as Error).message}`);
      } finally {
        setRunningIds((s) => {
          const next = new Set(s);
          next.delete(id);
          return next;
        });
      }
    },
    [report, runWidget, effectiveValues, setBlocks, params],
  );

  /**
   * Every block that has a query, run with the chosen values. Returns the
   * blocks as they now are, so an export can print them without waiting for
   * the state to settle.
   */
  const runAll = useCallback(async (): Promise<ReportBlock[] | null> => {
    if (!report) return null;
    const ids = report.blocks.filter((b) => "widget" in b && b.widget.sql?.trim()).map((b) => b.id);
    setRunningIds(new Set(ids));
    const failed: string[] = [];
    const next: ReportBlock[] = [];
    // One moment of the lake for the whole report (R579): a total and the
    // rows behind it, on different pages, read the same snapshot.
    const lake: LakePin = { pin: null };
    for (const b of report.blocks) {
      if (!("widget" in b) || !b.widget.sql?.trim()) {
        next.push(b);
        continue;
      }
      try {
        const widget = await runWidget(b.widget, effectiveValues, lake);
        const ranWith = valuesRead(widget.sql, params, effectiveValues);
        next.push({ ...b, widget, ranWith } as ReportBlock);
      } catch (e) {
        failed.push(`${b.widget.title || BLOCK_LABEL[b.kind]}: ${(e as Error).message}`);
        next.push(b);
      }
    }
    setBlocks(() => next);
    setRunningIds(new Set());
    if (failed.length) toast.error(failed.join("\n"));
    return next;
  }, [report, runWidget, effectiveValues, setBlocks, params]);

  async function save(overwrite = false) {
    if (!report) return;
    const invalid = validateReport(report);
    if (invalid) return toast.error(invalid);
    // What this save sends: an edit made while it is in flight stays unsaved.
    const sent = JSON.stringify(report);
    setSaving(true);
    try {
      const res = await saveFn({
        data: {
          accessToken: token,
          id: report.id,
          name: report.name,
          description: report.description,
          page: report.page,
          header: report.header,
          footer: report.footer,
          blocks: report.blocks as unknown as Record<string, unknown>[],
          // Overwriting is said in so many words: a save with neither is
          // refused, as a page opened before R284 would send (R303).
          ...(overwrite
            ? { overwrite: true as const }
            : { expectedUpdatedAt: versionRef.current ?? undefined }),
        },
      });
      if (!res.ok) {
        if (res.stale) setStale(true);
        toast.error(res.error);
      } else {
        versionRef.current = res.updatedAt;
        setStale(false);
        setSavedAs(sent);
        setSavedName(report.name);
        toast.success("Saved");
      }
    } catch (e) {
      reportFailure("save the report", e);
    } finally {
      setSaving(false);
    }
  }

  async function exportPdf() {
    if (!report) return;
    setExporting(true);
    try {
      // A report whose values changed since its queries ran would print the
      // numbers for the old values under the new ones. Run it first, then let
      // the preview draw the new rows before its charts are copied.
      let blocks = report.blocks;
      if (staleValues) {
        const ran = await runAll();
        if (ran) blocks = ran;
        await new Promise((r) => setTimeout(r, 900));
      }
      const [{ buildReportPdfBytes }, html2canvas, { resolveReportImages }] = await Promise.all([
        import("@/lib/biReportPdf"),
        import("html2canvas-pro").then((m) => m.default),
        import("@/lib/biReportImages"),
      ]);
      // Charts are the only bitmap: rasterise each from the live preview so
      // what prints is what the designer showed.
      const charts = new Map<string, { dataUrl: string; wPx: number; hPx: number }>();
      for (const block of blocks) {
        if (block.kind !== "chart") continue;
        const el = document.querySelector<HTMLElement>(`[data-chart-block="${block.id}"]`);
        if (!el) continue;
        const canvas = await html2canvas(el, {
          scale: 3,
          backgroundColor: "#ffffff",
          logging: false,
          onclone: (doc) => doc.documentElement.classList.remove("dark"),
        });
        const rect = el.getBoundingClientRect();
        charts.set(block.id, {
          dataUrl: canvas.toDataURL("image/png"),
          wPx: rect.width,
          hPx: rect.height,
        });
      }
      const images = await resolveReportImages(blocks);
      const bytes = await buildReportPdfBytes({
        report: { ...report, blocks },
        charts,
        images,
        values: effectiveValues,
      });
      const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${report.name.replace(/[^\w.-]+/g, "_") || "report"}.pdf`;
      // In the document, then removed — a detached anchor's click is ignored
      // by some browsers, which is a download that silently never happens.
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Exported");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  // FOUND IN R278: the report kept no record of what was saved, so "← BI", a
  // link and a closed tab left unsaved blocks behind without a word.
  useBlocker({
    shouldBlockFn: async () =>
      !(await confirmAsk({
        title: `Discard the changes to "${savedName}"?`,
        body: "They are not saved. Leaving the report drops them.",
        actionLabel: "Discard changes",
      })),
    enableBeforeUnload: () => unsaved && !reloadingRef.current,
    disabled: !unsaved,
  });

  if (loading) return <Skeleton className="m-4 h-96" />;
  if (!report && loadError) {
    return (
      <div className="p-6">
        <div
          role="alert"
          className="rounded-lg border border-dashed border-warning/40 p-8 text-center text-sm"
        >
          <p className="text-warning">{loadError}</p>
          <p className="mt-1 text-muted-foreground">The report itself is unchanged.</p>
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => {
              setLoadError(null);
              setLoading(true);
              setLoadNonce((n) => n + 1);
            }}
          >
            Try again
          </Button>
        </div>
      </div>
    );
  }
  if (!report) return <p className="p-6 text-sm text-muted-foreground">Report not found.</p>;

  const add = (block: ReportBlock) => {
    setBlocks((b) => [...b, block]);
    setSelected(block.id);
  };

  // h-canvas, not h-full: the app shell is min-h-screen, so a percentage height
  // resolves to nothing and the three columns grow the window rather than
  // scrolling inside themselves. FOUND FROM THE UI — the page scrolled away.
  return (
    <div className="flex h-canvas w-full min-h-0 flex-col gap-3 overflow-hidden p-4">
      {stale && (
        <div
          className="flex flex-wrap items-center gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm"
          data-testid="report-stale"
        >
          <span className="min-w-0 flex-1">
            This report was changed in another tab or session, so Save did not write over it. Reload
            to see that version, dropping your edits here, or overwrite it with yours.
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
          <Button size="sm" variant="outline" disabled={saving} onClick={() => void save(true)}>
            Overwrite with mine
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild size="sm" variant="ghost">
          <Link to="/bi">
            <ArrowLeft className="mr-1 h-3.5 w-3.5" /> BI
          </Link>
        </Button>
        <Input
          className="h-8 w-64 font-medium"
          aria-label="Report name"
          value={report.name}
          onChange={(e) => patch({ name: e.target.value })}
        />
        <StarButton kind="report" id={report.id} name={report.name} />
        <Badge variant="outline" className="text-[10px]">
          {PAGE_SIZES[report.page.size].label} · {report.page.orientation}
        </Badge>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setGenerateOpen(true)}>
            <Sparkles className="mr-1 h-3.5 w-3.5" /> Generate with AI
          </Button>
          <Button size="sm" variant="outline" disabled={exporting} onClick={() => void exportPdf()}>
            {exporting ? (
              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="mr-1 h-3.5 w-3.5" />
            )}
            Export PDF
          </Button>
          <Button size="sm" variant="outline" onClick={() => setScheduleOpen(true)}>
            <CalendarClock className="mr-1 h-3.5 w-3.5" /> Schedule
          </Button>
          {unsaved && (
            <span
              className="text-xs text-amber-600 dark:text-amber-400"
              data-testid="report-unsaved"
            >
              Unsaved changes
            </span>
          )}
          <Button size="sm" disabled={saving} onClick={() => void save()}>
            {saving ? (
              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="mr-1 h-3.5 w-3.5" />
            )}
            Save
          </Button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[260px_1fr_240px]">
        {/* Blocks, in the order they print. */}
        <Card className="min-h-0 overflow-y-auto">
          <CardContent className="space-y-2 p-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Blocks
            </p>
            <div className="flex flex-wrap gap-1">
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                onClick={() =>
                  add({ id: newBlockId(), kind: "heading", text: "New heading", level: 2 })
                }
              >
                <Type className="mr-1 h-3 w-3" /> Heading
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                onClick={() => add({ id: newBlockId(), kind: "text", text: "Text…" })}
              >
                <FileText className="mr-1 h-3 w-3" /> Text
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                onClick={() => add({ id: newBlockId(), kind: "spacer", height: 24 })}
              >
                <Minus className="mr-1 h-3 w-3" /> Spacer
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                onClick={() => add({ id: newBlockId(), kind: "pagebreak" })}
              >
                <Plus className="mr-1 h-3 w-3" /> Page break
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                onClick={() =>
                  add({
                    id: newBlockId(),
                    kind: "fields",
                    widget: newQueryWidget("Details"),
                    perRow: 2,
                  })
                }
              >
                <ListTree className="mr-1 h-3 w-3" /> Fields
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                onClick={() =>
                  add({ id: newBlockId(), kind: "table", widget: newQueryWidget(""), zebra: true })
                }
              >
                <Table2 className="mr-1 h-3 w-3" /> Table
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                onClick={() =>
                  add({ id: newBlockId(), kind: "image", src: "", height: 48, align: "left" })
                }
              >
                <ImageIcon className="mr-1 h-3 w-3" /> Picture
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                onClick={() =>
                  add({
                    id: newBlockId(),
                    kind: "barcode",
                    format: "code128",
                    value: params[0] ? `{{${params[0].name}}}` : "",
                    height: 40,
                    showText: true,
                    align: "left",
                  })
                }
              >
                <Barcode className="mr-1 h-3 w-3" /> Barcode
              </Button>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-7 w-full text-[11px]"
              onClick={() => setImportOpen(true)}
            >
              <LayoutDashboard className="mr-1 h-3 w-3" /> Add from a dashboard
            </Button>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              A chart arrives from a dashboard you already built or from{" "}
              <strong>Generate with AI</strong>. Fields and tables can also run a query of their
              own, which may read the report&apos;s parameters.
            </p>

            <div className="space-y-1 border-t pt-2">
              {report.blocks.length === 0 ? (
                <p className="text-xs text-muted-foreground">No blocks yet.</p>
              ) : null}
              {report.blocks.map((b, i) => (
                <div
                  key={b.id}
                  className={`flex items-center gap-1 rounded-md border px-2 py-1 text-xs ${
                    selected === b.id ? "border-primary bg-primary/5" : ""
                  }`}
                >
                  <button
                    className="min-w-0 flex-1 truncate text-left"
                    onClick={() => setSelected(b.id)}
                  >
                    {b.kind === "table" ? <Table2 className="mr-1 inline h-3 w-3" /> : null}
                    {blockName(b)}
                  </button>
                  <button
                    title="Move up"
                    aria-label={`Move ${blockName(b)} up`}
                    disabled={i === 0}
                    className="disabled:opacity-30"
                    onClick={() =>
                      setBlocks((bl) => {
                        const next = [...bl];
                        [next[i - 1], next[i]] = [next[i], next[i - 1]];
                        return next;
                      })
                    }
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    title="Move down"
                    aria-label={`Move ${blockName(b)} down`}
                    disabled={i === report.blocks.length - 1}
                    className="disabled:opacity-30"
                    onClick={() =>
                      setBlocks((bl) => {
                        const next = [...bl];
                        [next[i + 1], next[i]] = [next[i], next[i + 1]];
                        return next;
                      })
                    }
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                  <button
                    title="Delete block"
                    aria-label={`Delete ${blockName(b)}`}
                    className="text-destructive"
                    onClick={() => setBlocks((bl) => bl.filter((x) => x.id !== b.id))}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>

            {selected ? (
              <BlockEditor
                blocks={report.blocks}
                id={selected}
                onChange={setBlocks}
                params={params}
                values={effectiveValues}
                warehouses={warehouses}
                running={runningIds.has(selected)}
                onRun={() => void runBlock(selected)}
              />
            ) : null}
          </CardContent>
        </Card>

        {/* The pages, as they will print. */}
        <div className="min-h-0 space-y-3 overflow-y-auto rounded-lg border bg-muted/40 p-4">
          <ReportRunBar
            params={params}
            values={effectiveValues}
            onValue={(name, v) => setValues((cur) => ({ ...cur, [name]: v }))}
            onRun={() => void runAll()}
            running={runningIds.size > 0}
            stale={staleValues}
            ranOnce={staleChanged}
            queries={report.blocks.filter((b) => "widget" in b && b.widget.sql?.trim()).length}
          />
          <ReportPagePreview
            report={report}
            values={effectiveValues}
            selectedBlockId={selected}
            onSelectBlock={setSelected}
          />
        </div>

        {/* Page setup and the running bands. */}
        <Card className="min-h-0 overflow-y-auto">
          <CardContent className="space-y-3 p-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Page
            </p>
            <div className="space-y-1">
              <Label className="text-[11px]">Size</Label>
              <Select
                value={report.page.size}
                onValueChange={(v) =>
                  patch({ page: { ...report.page, size: v as BiReport["page"]["size"] } })
                }
              >
                <SelectTrigger className="h-8 text-xs" aria-label="Size">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(PAGE_SIZES).map(([k, v]) => (
                    <SelectItem key={k} value={k}>
                      {v.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Orientation</Label>
              <Select
                value={report.page.orientation}
                onValueChange={(v) =>
                  patch({
                    page: { ...report.page, orientation: v as "portrait" | "landscape" },
                  })
                }
              >
                <SelectTrigger className="h-8 text-xs" aria-label="Orientation">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="portrait">Portrait</SelectItem>
                  <SelectItem value="landscape">Landscape</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Margin (pt)</Label>
              <Input
                className="h-8 text-xs"
                type="number"
                aria-label="Margin (pt)"
                value={report.page.margin}
                onChange={(e) =>
                  patch({ page: { ...report.page, margin: Number(e.target.value) || 0 } })
                }
              />
            </div>

            <BandEditor
              label="Header"
              band={report.header}
              params={params}
              onChange={(header) => patch({ header })}
            />
            <BandEditor
              label="Footer"
              band={report.footer}
              params={params}
              onChange={(footer) => patch({ footer })}
            />
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              <strong>Token</strong> puts a value filled in at export into the text, such as{" "}
              <code>{"Page {{page}} of {{pages}}"}</code>.
            </p>
            <ReportParamsEditor
              params={(report.page.params ?? []) as BiParamConfig[]}
              onChange={(next) => patch({ page: { ...report.page, params: next } })}
            />
          </CardContent>
        </Card>
      </div>

      <AddFromDashboardDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onAdd={(blocks) => {
          setBlocks((b) => [...b, ...blocks]);
          setSelected(blocks[blocks.length - 1]?.id ?? null);
        }}
      />

      <ReportScheduleDialog
        open={scheduleOpen}
        onOpenChange={setScheduleOpen}
        token={token}
        target={{ kind: "report", id: reportId, name: report.name }}
        params={params}
        notDrawn={notDrawnTitles(
          report.blocks.flatMap((b) => (b.kind === "chart" ? [b.widget] : [])),
        )}
        unsaved={unsaved}
      />
      <GenerateReportDialog
        open={generateOpen}
        onOpenChange={setGenerateOpen}
        ctx={ctx}
        onDone={async (blocks, title) => {
          const replace =
            report.blocks.length === 0 ||
            (await confirmAsk({
              title: "Replace the current blocks?",
              body: "The generated report replaces what is here. Cancel to keep both — the new blocks are appended instead.",
              actionLabel: "Replace",
            }));
          setReport((r) =>
            r
              ? {
                  ...r,
                  name: r.name && r.name !== "Untitled report" ? r.name : title,
                  blocks: replace ? blocks : [...r.blocks, ...blocks],
                }
              : r,
          );
          toast.success(`${blocks.length} block(s) added`);
        }}
      />
    </div>
  );
}

/** What a header or footer can say, from the export (R495). */
const BAND_TOKENS: TemplateToken[] = REPORT_TOKENS.map((t) => ({
  insert: `{{${t.token}}}`,
  label: t.token,
  detail: t.detail,
}));

const SLOT_LABEL = { left: "Left", center: "Center", right: "Right" } as const;

/** One slot of a band: text, with a token put at the cursor. */
function BandSlot({
  band,
  bandLabel,
  slot,
  params,
  onChange,
}: {
  band: ReportBand;
  bandLabel: string;
  slot: "left" | "center" | "right";
  params: BiParamConfig[];
  onChange: (b: ReportBand) => void;
}) {
  const value = band[slot] ?? "";
  const { ref, insert } = useInsertAtCaret<HTMLInputElement>(value, (v) =>
    onChange({ ...band, [slot]: v }),
  );
  const label = `${bandLabel} ${SLOT_LABEL[slot].toLowerCase()}`;
  return (
    <div className="flex items-center gap-1">
      <Input
        ref={ref}
        className="h-7 text-[11px]"
        placeholder={SLOT_LABEL[slot]}
        aria-label={label}
        value={value}
        onChange={(e) => onChange({ ...band, [slot]: e.target.value })}
      />
      <TemplateInsertMenu
        className="h-7 shrink-0"
        tokens={[
          ...BAND_TOKENS,
          ...paramTokens(params).map((t) => ({ ...t, group: "Parameters" })),
        ]}
        onPick={insert}
        label="Token"
        fieldLabel={label}
      />
    </div>
  );
}

function BandEditor({
  label,
  band,
  params,
  onChange,
}: {
  label: string;
  band: ReportBand;
  params: BiParamConfig[];
  onChange: (b: ReportBand) => void;
}) {
  return (
    <div className="space-y-1 border-t pt-2">
      <Label className="text-[11px]">{label}</Label>
      {(["left", "center", "right"] as const).map((slot) => (
        <BandSlot
          key={slot}
          band={band}
          bandLabel={label}
          slot={slot}
          params={params}
          onChange={onChange}
        />
      ))}
    </div>
  );
}

/** Edit whichever block is selected, in place. */
function BlockEditor({
  blocks,
  id,
  onChange,
  params,
  values,
  warehouses,
  running,
  onRun,
}: {
  blocks: ReportBlock[];
  id: string;
  onChange: (fn: (b: ReportBlock[]) => ReportBlock[]) => void;
  params: BiParamConfig[];
  values: BiParamValues;
  warehouses: WarehouseConnectionSummary[];
  running: boolean;
  onRun: () => void;
}) {
  const block = blocks.find((b) => b.id === id);
  if (!block) return null;
  const update = (next: Partial<ReportBlock>) =>
    onChange((bl) => bl.map((b) => (b.id === id ? ({ ...b, ...next } as ReportBlock) : b)));
  const replace = (next: ReportBlock) => onChange((bl) => bl.map((b) => (b.id === id ? next : b)));

  return (
    <div className="space-y-2 border-t pt-2">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {BLOCK_LABEL[block.kind]}
      </p>
      {block.kind === "heading" ? (
        <>
          <Input
            className="h-7 text-xs"
            aria-label="Heading text"
            value={block.text}
            onChange={(e) => update({ text: e.target.value } as Partial<ReportBlock>)}
          />
          <Select
            value={String(block.level ?? 2)}
            onValueChange={(v) => update({ level: Number(v) as 1 | 2 | 3 } as Partial<ReportBlock>)}
          >
            <SelectTrigger className="h-7 text-xs" aria-label="Heading level">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1">Title</SelectItem>
              <SelectItem value="2">Section</SelectItem>
              <SelectItem value="3">Sub-section</SelectItem>
            </SelectContent>
          </Select>
        </>
      ) : null}
      {block.kind === "text" ? (
        <TextWithParams
          value={block.text}
          params={params}
          onChange={(text) => update({ text } as Partial<ReportBlock>)}
        />
      ) : null}
      {block.kind === "spacer" ? (
        <div className="space-y-1">
          <Label className="text-[11px]">Height (pt)</Label>
          <Input
            className="h-7 text-xs"
            type="number"
            aria-label="Spacer height (pt)"
            value={block.height}
            onChange={(e) =>
              update({ height: Number(e.target.value) || 0 } as Partial<ReportBlock>)
            }
          />
        </div>
      ) : null}
      {block.kind === "chart" ? (
        <div className="space-y-1">
          <Label className="text-[11px]">Height (pt)</Label>
          <Input
            className="h-7 text-xs"
            type="number"
            aria-label="Chart height (pt)"
            value={block.height ?? 200}
            onChange={(e) =>
              update({ height: Number(e.target.value) || 200 } as Partial<ReportBlock>)
            }
          />
        </div>
      ) : null}
      {block.kind === "table" ? (
        <div className="space-y-1">
          <Label className="text-[11px]">Max rows (blank = every row)</Label>
          <Input
            className="h-7 text-xs"
            type="number"
            aria-label="Max rows (blank = every row)"
            value={block.maxRows ?? ""}
            onChange={(e) =>
              update({
                maxRows: e.target.value ? Number(e.target.value) : undefined,
              } as Partial<ReportBlock>)
            }
          />
          <p className="text-[11px] text-muted-foreground">
            {(block.widget.rows ?? []).length.toLocaleString()} row(s) available. The table
            continues across pages, with its header on each.
          </p>
        </div>
      ) : null}
      {block.kind === "fields" ? <FieldsBlockEditor block={block} onChange={replace} /> : null}
      {block.kind === "image" ? <ImageBlockEditor block={block} onChange={replace} /> : null}
      {block.kind === "barcode" ? (
        <BarcodeBlockEditor
          block={block}
          params={params}
          filledValue={fillParamTokens(block.value, params, values, { raw: true })}
          onChange={replace}
        />
      ) : null}
      {"widget" in block && (block.kind !== "chart" || block.widget.sql) ? (
        <ReportQueryEditor
          widget={block.widget}
          warehouses={warehouses}
          params={params}
          running={running}
          onChange={(widget) => replace({ ...block, widget } as ReportBlock)}
          onRun={onRun}
        />
      ) : null}
    </div>
  );
}

/** A text block's text, with a parameter put at the cursor. */
function TextWithParams({
  value,
  params,
  onChange,
}: {
  value: string;
  params: BiParamConfig[];
  onChange: (v: string) => void;
}) {
  const { ref, insert } = useInsertAtCaret<HTMLTextAreaElement>(value, onChange);
  return (
    <div className="space-y-1">
      <Textarea
        ref={ref}
        rows={4}
        className="text-xs"
        aria-label="Text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {params.length ? (
        <TemplateInsertMenu
          className="h-7"
          tokens={paramTokens(params)}
          onPick={insert}
          label="Parameter"
          fieldLabel="Text"
        />
      ) : null}
    </div>
  );
}
