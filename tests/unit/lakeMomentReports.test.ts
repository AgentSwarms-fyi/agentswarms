// R579: a report and a governed metric read the lake at the moment the rest
// of their run reads, and the editor's Refresh re-runs a metric widget's
// query rather than the SQL it was once compiled to.
import fs from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PDFDocument } from "pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";

const CONNECTIONS: Record<string, { provider: string }> = {
  "lake-1": { provider: "lakehouse" },
  "lake-2": { provider: "lakehouse" },
  "pg-1": { provider: "postgres" },
};
const queries: { connection: string; sql: string; asOf?: string; via?: string }[] = [];
let reportRow: Record<string, unknown> = {};
let modelRow: Record<string, unknown> = {};

vi.mock("@/utils/audit.server", () => ({ auditEvent: () => {} }));
vi.mock("@/integrations/supabase/client.server", () => {
  const chain = (table: string): Record<string, unknown> => {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq", "or", "order", "in"]) c[m] = () => c;
    c.maybeSingle = async () =>
      table === "bi_reports"
        ? { data: reportRow, error: null }
        : { data: { id: "lake-1" }, error: null };
    c.limit = async () => ({ data: [modelRow], error: null });
    return c;
  };
  return {
    supabaseAdmin: { rpc: async () => ({ data: [], error: null }), from: chain },
  };
});
vi.mock("@/utils/biReports.functions", () => ({
  toReport: (row: Record<string, unknown>) => ({
    ...row,
    page: { size: "A4", orientation: "portrait", margin: 36 },
    header: {},
    footer: {},
  }),
}));
vi.mock("@/lib/biReportPdf", () => ({
  buildReportPdfBytes: async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    return doc.save();
  },
}));
vi.mock("@/lib/biReportImages", () => ({ resolveReportImages: async () => ({}) }));
vi.mock("@/utils/bi/reportCharts.server", () => ({ renderVisualMarkup: () => "" }));
vi.mock("@/utils/warehouse/connections.server", () => {
  const load = async (_sb: unknown, ref: { connectionId: string }) => ({
    id: ref.connectionId,
    name: ref.connectionId,
    provider: CONNECTIONS[ref.connectionId].provider,
    config: { ...CONNECTIONS[ref.connectionId], id: ref.connectionId },
  });
  return { loadWarehouseConnectionForUser: load, loadWarehouseConnection: load };
});
vi.mock("@/utils/warehouse/drivers.server", async (orig) => ({
  ...(await orig<typeof import("@/utils/warehouse/drivers.server")>()),
  executeWarehouseQuery: async (
    config: { id: string },
    sql: string,
    _max: number,
    opts: { asOfSnapshot?: string; log?: { via?: string } },
  ) => {
    queries.push({ connection: config.id, sql, asOf: opts.asOfSnapshot, via: opts.log?.via });
    return { columns: [{ name: "n" }], rows: [{ n: 1 }], row_count: 1, truncated: false };
  },
}));

const { runReport } = await import("@/utils/bi/reportSchedule.server");
const { runSemanticQuery } = await import("@/utils/semantic/query.server");
const { lakeMoment, signLakePin } = await import("@/utils/lakehouse/lakeMoment.server");
const { metricWidgetQuery } = await import("@/lib/biDashboards");
const { ReportRunBar } = await import("@/components/bi/ReportDesignerParts");

const block = (id: string, connection: string) => ({
  id,
  kind: "table",
  widget: {
    id,
    kind: "chart",
    title: id,
    sql: `SELECT n FROM sales.${id}`,
    source: { kind: "warehouse", connection_id: connection },
    chart: { type: "table" },
  },
});

const report = (...blocks: unknown[]) => {
  reportRow = { id: "r1", user_id: "owner", name: "Readings", blocks };
};

const run = (lake?: ReturnType<typeof lakeMoment>) =>
  runReport({
    userId: "owner",
    reportId: "r1",
    stored: {},
    timezone: "UTC",
    now: new Date("2026-12-02T09:00:00Z"),
    ...(lake ? { lake } : {}),
  });

beforeEach(() => {
  queries.length = 0;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("a report run on the server", () => {
  it("reads every lake-backed block at one snapshot, read once", async () => {
    report(block("total", "lake-1"), block("orders", "pg-1"), block("rows", "lake-2"));
    let reads = 0;
    const out = await run(lakeMoment(async () => String(41 + ++reads)));
    expect(out.failures).toEqual([]);
    expect(queries.map((q) => [q.connection, q.asOf, q.via])).toEqual([
      ["lake-1", "42", "report"],
      // Another database keeps no snapshots and reads as it is.
      ["pg-1", undefined, "report"],
      ["lake-2", "42", "report"],
    ]);
    expect(reads).toBe(1);
  });

  it("does not ask the lake when no block reads it", async () => {
    report(block("orders", "pg-1"), { id: "h", kind: "heading", text: "Orders" });
    const read = vi.fn(async () => "42");
    await run(lakeMoment(read));
    expect(read).not.toHaveBeenCalled();
    expect(queries.map((q) => q.asOf)).toEqual([undefined]);
  });

  it("reads as it is when the lake cannot say which snapshot is current", async () => {
    report(block("total", "lake-1"), block("rows", "lake-2"));
    await run(lakeMoment(async () => null));
    expect(queries.map((q) => q.asOf)).toEqual([undefined, undefined]);
  });

  it("gives each run a moment of its own when none is handed to it", () => {
    const src = fs.readFileSync("src/utils/bi/reportSchedule.server.ts", "utf8");
    expect(src).toContain("const lake = opts.lake ?? lakeMoment();");
    expect(src).toContain(
      "const widget = await runBlockWidget(b.widget, sql, opts.userId, local, rowCap, lake);",
    );
    expect(src).toContain(
      'const asOf = conn.config.provider === "lakehouse" ? await lake.snapshot() : null;',
    );
  });
});

describe("a governed metric", () => {
  const model = (connection: string) => {
    modelRow = {
      id: "11111111-1111-4111-8111-111111111111",
      user_id: "owner",
      name: "readings",
      source_kind: "warehouse",
      connection_id: connection,
      source_table: "live_test.readings",
      dimensions: [{ name: "site", sql: "site", type: "categorical" }],
      metrics: [{ name: "readings", agg: "count", sql: "*" }],
      joins: [],
      parameters: [],
      hierarchies: [],
    };
  };
  // The requester's client, reading the model row.
  const requester = {
    from: () => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "or"]) c[m] = () => c;
      c.limit = async () => ({ data: [modelRow], error: null });
      return c;
    },
  };
  const ask = (lake?: ReturnType<typeof lakeMoment>) =>
    runSemanticQuery({
      sb: requester as never,
      userId: "owner",
      query: { model: "readings", metrics: ["readings"], dimensions: ["site"] },
      maxRows: 100,
      ...(lake ? { lake } : {}),
    });

  it("over the lakehouse reads the moment it is handed", async () => {
    model("lake-1");
    const read = vi.fn(async () => "42");
    const res = await ask(lakeMoment(read));
    expect(res.rows).toEqual([{ n: 1 }]);
    expect(queries.map((q) => [q.connection, q.asOf, q.via])).toEqual([["lake-1", "42", "metric"]]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("over another database never asks the lake", async () => {
    model("pg-1");
    const read = vi.fn(async () => "42");
    await ask(lakeMoment(read));
    expect(read).not.toHaveBeenCalled();
    expect(queries.map((q) => q.asOf)).toEqual([undefined]);
  });

  it("reads the lake as it is when handed no moment", async () => {
    model("lake-1");
    await ask();
    expect(queries.map((q) => q.asOf)).toEqual([undefined]);
  });

  it("reads the dashboard refresh's moment on the server", () => {
    const refresh = fs.readFileSync("src/utils/bi/refresh.server.ts", "utf8");
    const semantic = refresh.slice(refresh.indexOf("const r = await runSemanticQuery({"));
    expect(semantic.slice(0, 1800)).toMatch(
      /maxRows: WIDGET_ROW_CAP,[\s\S]*?\n\s*lake,\n\s*log: \{ source \},\n\s*\}\);/,
    );
  });
});

describe("a metric run from the editor", () => {
  const fns = fs.readFileSync("src/utils/semantic.functions.ts", "utf8");
  const handler = fns.slice(fns.indexOf("export const semanticRunQuery ="));

  it("takes the refresh's pin and hands one back", () => {
    expect(handler).toContain(
      'const moment = await lakePinFor(data.lakePin, "lakehouse", userId);',
    );
    expect(handler).toContain("pin = moment.pin;");
    expect(handler).toMatch(
      /const res = await runSemanticQuery\(\{\s*sb,\s*userId,\s*query: data\.query,\s*maxRows: 1000,\s*lake,/,
    );
    expect(handler.slice(0, 2500)).toContain("...(pin ? { lake_pin: pin } : {}),");
  });

  it("refuses a pin signed for someone else, as the warehouse route does", async () => {
    vi.stubEnv("INTERNAL_RUN_SECRET", "pin-test-" + "s".repeat(24));
    try {
      const { lakePinFor } = await import("@/utils/lakehouse/lakeMoment.server");
      const theirs = signLakePin("42", "someone-else");
      expect(theirs).toBeTruthy();
      await expect(lakePinFor(theirs, "lakehouse", "owner", async () => "43")).rejects.toThrow(
        "This refresh's moment of the lake could not be read back.",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("re-runs a metric widget's query, every part of it", () => {
    const q = metricWidgetQuery(
      {
        kind: "semantic",
        model: "readings",
        metrics: ["readings"],
        dimensions: ["site", "day"],
        filters: [{ field: "site", op: "=", value: "north" }] as never,
        grains: { day: "month" },
        compare: "previous_period" as never,
        params: { threshold: 3 },
        orderBy: [{ field: "day", dir: "asc" }],
      },
      500,
    );
    expect(q).toEqual({
      model: "readings",
      metrics: ["readings"],
      dimensions: ["site", "day"],
      filters: [{ field: "site", op: "=", value: "north" }],
      grains: { day: "month" },
      compare: "previous_period",
      params: { threshold: 3 },
      orderBy: [{ field: "day", dir: "asc" }],
      limit: 500,
    });
  });

  it("is what the editor's Refresh all runs for a metric widget", () => {
    const route = fs.readFileSync("src/routes/_authenticated/bi_.$dashboardId.tsx", "utf8");
    const refresh = route.slice(route.indexOf("async function refreshAll("));
    expect(refresh).toContain('(w.sql || w.source?.kind === "semantic") &&');
    expect(refresh).toMatch(/w\.source\?\.kind === "semantic"\s*\? await runMetric\(/);
    expect(refresh).toContain(
      "? await runMetric(metricWidgetQuery(w.source, widgetRowCap()), lake, w.id)",
    );
    expect(refresh).toContain("...(metric ? { sql: metric.sql } : {}),");
    // The runner says whether it cut the rows; the widget keeps saying so.
    expect(refresh).toContain("capped: metric.truncated ?? false");
    // The pin goes out with a metric query and the one handed back is kept.
    const runMetric = route.slice(route.indexOf("const runMetric = useCallback("));
    expect(runMetric.slice(0, 1200)).toContain('...(lake ? { lakePin: lake.pin ?? "new" } : {}),');
    expect(runMetric.slice(0, 1200)).toContain(
      'if (lake && typeof res.lake_pin === "string") lake.pin = res.lake_pin;',
    );
  });
});

describe("the report designer's Run report", () => {
  const route = fs.readFileSync("src/routes/_authenticated/bi_.report.$reportId.tsx", "utf8");

  it("reads one moment for every block", () => {
    const runAll = route.slice(route.indexOf("const runAll = useCallback("));
    const made = runAll.indexOf("const lake: LakePin = { pin: null };");
    expect(made).toBeGreaterThan(0);
    expect(runAll.indexOf("for (const b of report.blocks) {")).toBeGreaterThan(made);
    expect(runAll).toContain("await runWidget(b.widget, effectiveValues, lake);");
    expect(route).toContain(
      'const res = await runSql(widget.source ?? { kind: "local" }, sql, lake);',
    );
    expect(route).toContain("return runWarehouseQuery(token, source.connection_id, sql, lake);");
  });

  it("runs a single block as the lake is", () => {
    const runBlock = route.slice(route.indexOf("const runBlock = useCallback("));
    expect(runBlock.slice(0, 600)).toContain(
      "const widget = await runWidget(block.widget, effectiveValues);",
    );
  });
});

describe("Run report", () => {
  const bar = (params: unknown[], queries: number) =>
    renderToStaticMarkup(
      createElement(ReportRunBar, {
        params: params as never,
        values: {},
        onValue: () => {},
        onRun: () => {},
        running: false,
        stale: false,
        ranOnce: false,
        queries,
      }),
    );

  it("is offered for a report with queries and no parameters", () => {
    const html = bar([], 2);
    expect(html).toContain('data-testid="report-run-bar"');
    expect(html).toContain("Run report");
  });

  it("is not offered when nothing would run", () => {
    expect(bar([], 0)).toBe("");
  });

  it("counts the blocks that have a query", () => {
    const route = fs.readFileSync("src/routes/_authenticated/bi_.report.$reportId.tsx", "utf8");
    expect(route).toContain(
      'queries={report.blocks.filter((b) => "widget" in b && b.widget.sql?.trim()).length}',
    );
  });
});
