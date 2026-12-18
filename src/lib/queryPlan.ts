// A logged query's plan: how each engine is asked for one, and what its
// answer says in figures (Query history, plan and suggestions).
//
// Pure and client-safe: the page uses it to say what Explain will do before
// anyone presses it, and the server uses it to build the EXPLAIN statement
// and read the figures out of the engine's answer.
import { engineLabel } from "@/lib/queryLog";

/**
 * What a plan says in numbers. Every field is optional: each engine reports a
 * different few, and a figure nobody reported is left out, never shown as 0.
 */
export type PlanFigures = {
  /** Data files the table scans opened (a measured DuckDB run). */
  files_read?: number | null;
  /** Rows the scans passed on after the filters pushed into them. */
  scan_rows?: number | null;
  /** Rows the statement returned when it was measured. */
  result_rows?: number | null;
  /** The planner's estimate of the rows it would read, before running. */
  est_rows?: number | null;
  /** The engine's estimate of the bytes it would read, before running. */
  est_bytes?: number | null;
  /** Partitions (micro-partitions) the plan keeps, of those the tables hold. */
  partitions_total?: number | null;
  partitions_read?: number | null;
  /** How long the measured run took. */
  latency_ms?: number | null;
};

/** A plan as stored with the query and shown on the Plan tab. */
export type QueryPlan = {
  plan: string;
  figures: PlanFigures;
  /** What was run to get it, in words: "EXPLAIN ANALYZE on the Lakehouse". */
  how: string;
  /** When it was read (ISO). */
  at: string;
};

/** The longest plan kept. A plan past this is cut, and says so. */
export const PLAN_MAX_CHARS = 100_000;

/** The plan text, cut to what is kept. */
export function keepPlan(text: string): string {
  if (text.length <= PLAN_MAX_CHARS) return text;
  return `${text.slice(0, PLAN_MAX_CHARS)}\n… (the rest of the plan is not kept)`;
}

// ── Which engines give a plan, and how ───────────────────────────────────────

const POSTGRES_FAMILY = [
  "postgres",
  "cockroachdb",
  "timescaledb",
  "alloydb",
  "greenplum",
  "yugabytedb",
] as const;
const MYSQL_FAMILY = [
  "mysql",
  "mariadb",
  "singlestore",
  "starrocks",
  "doris",
  "planetscale",
] as const;
/** Warehouses asked with a plain EXPLAIN, which plans without running. */
const EXPLAIN_PROVIDERS = new Set<string>([
  ...POSTGRES_FAMILY,
  ...MYSQL_FAMILY,
  "redshift",
  "snowflake",
  "databricks",
  "trino",
  "athena",
  "clickhouse",
  "azure_synapse",
]);

export const isPostgresFamily = (p: string) => (POSTGRES_FAMILY as readonly string[]).includes(p);
export const isMysqlFamily = (p: string) => (MYSQL_FAMILY as readonly string[]).includes(p);

/**
 * The statement that asks `provider` for the plan of `sql`, or null where the
 * engine has no single statement for it. `sql` has passed the read-only check
 * already; EXPLAIN in front of a read plans it without running it.
 */
export function explainStatementFor(provider: string, sql: string): string | null {
  if (!EXPLAIN_PROVIDERS.has(provider)) return null;
  return `EXPLAIN ${sql}`;
}

/**
 * Whether a statement reads rather than writes, by its first word. Measuring
 * a plan runs the statement, so only a read may be measured.
 */
export function isReadStatement(sql: string): boolean {
  const s = sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .replace(/^[\s(]+/, "")
    .toLowerCase();
  return /^(select|with|from|values|table|show|describe|desc|summarize)\b/.test(s);
}

/** How the Plan tab gets a plan for one logged query. */
export type PlanRoute =
  /** The server asks the engine. `measures`: it runs the statement to measure it. */
  | { kind: "server"; measures: boolean; how: string }
  /** The page asks the engine in the browser that ran it. */
  | { kind: "browser"; measures: true; how: string }
  | { kind: "none"; why: string };

export function planRoute(row: {
  engine: string;
  connection_id: string | null;
  sql: string;
}): PlanRoute {
  const read = isReadStatement(row.sql);
  const writeWhy =
    "This statement changes data. Measuring a plan runs the statement, so only reads are measured.";
  switch (row.engine) {
    case "lakehouse":
      return read
        ? {
            kind: "server",
            measures: true,
            how: "Runs the statement once more on the Lakehouse with EXPLAIN ANALYZE, to measure what it reads. Nothing is added to your history.",
          }
        : { kind: "none", why: writeWhy };
    case "local":
      return read
        ? {
            kind: "server",
            measures: true,
            how: "Runs the statement once more on the server's engine with EXPLAIN ANALYZE, over the same datasets.",
          }
        : { kind: "none", why: writeWhy };
    case "browser":
      return read
        ? {
            kind: "browser",
            measures: true,
            how: "Runs the statement once more in your browser with EXPLAIN ANALYZE, over the same datasets. Nothing leaves your browser but the plan.",
          }
        : { kind: "none", why: writeWhy };
    case "spark":
      return {
        kind: "none",
        why: "Spark runs each statement as a job of its own, so its plan is not read here. The Faster version tab still applies.",
      };
    case "objectstore":
      return {
        kind: "none",
        why: "An object-store query copies the files it names into memory before it runs, so its plan would only show those copies. The Faster version tab still applies.",
      };
    default:
      break;
  }
  if (!row.connection_id) {
    return {
      kind: "none",
      why: "The connection this ran on was not recorded with it, so its plan cannot be asked for.",
    };
  }
  if (row.engine === "bigquery") {
    return {
      kind: "server",
      measures: false,
      how: "Reads the plan BigQuery kept for this run, and a dry run of what the statement would read. Neither runs the query or costs anything.",
    };
  }
  if (EXPLAIN_PROVIDERS.has(row.engine)) {
    return {
      kind: "server",
      measures: false,
      how: `Asks ${engineLabel(row.engine)} for its plan with EXPLAIN. The query itself is not run.`,
    };
  }
  return {
    kind: "none",
    why: `${engineLabel(row.engine)} does not give a statement's plan in answer to a single query, so it is not read here. The Faster version tab still applies.`,
  };
}

// ── Reading an engine's answer ───────────────────────────────────────────────

const cell = (v: unknown): string =>
  v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);

/**
 * An EXPLAIN result as text. One column (most engines) is its lines; several
 * (MySQL, Snowflake) are laid out as a table with aligned columns.
 */
export function planText(columns: string[], rows: unknown[][]): string {
  if (columns.length <= 1) return rows.map((r) => cell(r[0])).join("\n");
  // No cell is left blank (NULL, or "-" for an empty value), so the columns
  // can be told apart again by the runs of spaces between them.
  const shown = (v: unknown) =>
    v === null || v === undefined ? "NULL" : cell(v).replace(/\s+/g, " ").trim() || "-";
  const text = rows.map((r) => columns.map((_, i) => shown(r[i])));
  const width = columns.map((c, i) =>
    Math.min(48, Math.max(c.length, ...text.map((r) => r[i].length))),
  );
  const line = (vals: string[]) =>
    vals
      .map((v, i) => (v.length > width[i] ? `${v.slice(0, width[i] - 1)}…` : v.padEnd(width[i])))
      .join("  ")
      .trimEnd();
  return [line(columns), line(width.map((w) => "-".repeat(w))), ...text.map(line)].join("\n");
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
};

/** The figures an EXPLAIN answer carries, where the engine puts any in it. */
export function figuresFromExplain(
  provider: string,
  columns: string[],
  rows: unknown[][],
): PlanFigures {
  const lower = columns.map((c) => c.toLowerCase());
  if (isPostgresFamily(provider) || provider === "redshift") {
    const text = planText(columns, rows);
    // The top node's estimate: "(cost=0.00..431.00 rows=10000 width=244)".
    const pg = /\brows=(\d+)/.exec(text);
    // CockroachDB: "estimated row count: 1,000".
    const crdb = /estimated row count:\s*([\d,]+)/i.exec(text);
    const est = pg ? Number(pg[1]) : crdb ? Number(crdb[1].replace(/,/g, "")) : null;
    return est === null ? {} : { est_rows: est };
  }
  if (isMysqlFamily(provider)) {
    const at = lower.indexOf("rows");
    if (at === -1) return {};
    let total = 0;
    let any = false;
    for (const r of rows) {
      const n = num(r[at]);
      if (n !== null) {
        total += n;
        any = true;
      }
    }
    return any ? { est_rows: total } : {};
  }
  if (provider === "snowflake") {
    const op = lower.indexOf("operation");
    const global = rows.find((r) => op !== -1 && cell(r[op]).toLowerCase() === "globalstats");
    if (!global) return {};
    const pick = (name: string) => {
      const i = lower.indexOf(name.toLowerCase());
      return i === -1 ? null : num(global[i]);
    };
    const out: PlanFigures = {};
    const total = pick("partitionsTotal");
    const assigned = pick("partitionsAssigned");
    const bytes = pick("bytesAssigned");
    if (total !== null) out.partitions_total = total;
    if (assigned !== null) out.partitions_read = assigned;
    if (bytes !== null) out.est_bytes = bytes;
    return out;
  }
  return {};
}

/** A BigQuery job's kept plan (statistics.query.queryPlan), as text. */
export type BigQueryStage = {
  name?: string;
  recordsRead?: string | number;
  recordsWritten?: string | number;
  shuffleOutputBytes?: string | number;
  steps?: { kind?: string; substeps?: string[] }[];
};

export function bigqueryPlanText(stages: BigQueryStage[]): string {
  const lines: string[] = [];
  for (const s of stages) {
    const read = num(s.recordsRead);
    const wrote = num(s.recordsWritten);
    const figures = [
      read === null ? null : `${read.toLocaleString("en-US")} rows in`,
      wrote === null ? null : `${wrote.toLocaleString("en-US")} rows out`,
    ].filter(Boolean);
    lines.push(`${s.name ?? "Stage"}${figures.length ? `  (${figures.join(", ")})` : ""}`);
    for (const step of s.steps ?? []) {
      lines.push(`  ${step.kind ?? "STEP"}`);
      for (const sub of step.substeps ?? []) lines.push(`    ${sub}`);
    }
  }
  return lines.join("\n");
}

// ── Showing the figures ──────────────────────────────────────────────────────

export type FigureLine = { label: string; value: string; hint: string };

const count = (n: number) => n.toLocaleString("en-US");

/** Bytes for a plan figure: the same units the history's Read column uses. */
function bytesWords(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB", "PB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

function msWords(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const m = Math.floor(ms / 60_000);
  return `${m} min ${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")} s`;
}

/** The figures a plan reported, in the order and words the Plan tab shows them. */
export function planFigureLines(f: PlanFigures): FigureLine[] {
  const out: FigureLine[] = [];
  const has = (v: number | null | undefined): v is number =>
    typeof v === "number" && Number.isFinite(v);
  if (has(f.files_read)) {
    out.push({
      label: "Files read",
      value: count(f.files_read),
      hint: "Data files the table scans opened. A filter on the column a table is partitioned or clustered by opens fewer.",
    });
  }
  if (has(f.partitions_read)) {
    out.push({
      label: "Partitions read",
      value: has(f.partitions_total)
        ? `${count(f.partitions_read)} of ${count(f.partitions_total)}`
        : count(f.partitions_read),
      hint: "Partitions the plan keeps after its filters, of those the tables hold.",
    });
  }
  if (has(f.scan_rows)) {
    out.push({
      label: "Rows read",
      value: count(f.scan_rows),
      hint: "Rows the table scans passed on, after the filters pushed into them.",
    });
  }
  if (has(f.est_bytes)) {
    out.push({
      label: "Would read",
      value: bytesWords(f.est_bytes),
      hint: "The engine's own estimate of the data it reads, before running.",
    });
  }
  if (has(f.est_rows)) {
    out.push({
      label: "Rows (estimate)",
      value: count(f.est_rows),
      hint: "The planner's estimate, before running. It can be far off when the table's statistics are stale.",
    });
  }
  if (has(f.result_rows)) {
    out.push({
      label: "Rows returned",
      value: count(f.result_rows),
      hint: "When it was measured.",
    });
  }
  if (has(f.latency_ms)) {
    out.push({
      label: "Time measured",
      value: msWords(f.latency_ms),
      hint: "How long the measured run took.",
    });
  }
  return out;
}

/**
 * The figures two plans both report, before and after. Time is left out: one
 * run of each is too noisy to compare (measured on 8080: 17 ms against 383 ms
 * for a rewrite that read a twelfth of the rows, the first run warm).
 */
export function figureChange(
  before: PlanFigures | null | undefined,
  after: PlanFigures | null | undefined,
): { label: string; before: string; after: string; better: boolean | null }[] {
  if (!before || !after) return [];
  const pairs: [keyof PlanFigures, string, (n: number) => string][] = [
    ["files_read", "Files read", count],
    ["partitions_read", "Partitions read", count],
    ["scan_rows", "Rows read", count],
    ["est_bytes", "Would read", bytesWords],
    ["est_rows", "Rows (estimate)", count],
  ];
  const out: { label: string; before: string; after: string; better: boolean | null }[] = [];
  for (const [key, label, show] of pairs) {
    const a = before[key];
    const b = after[key];
    if (typeof a !== "number" || typeof b !== "number") continue;
    out.push({ label, before: show(a), after: show(b), better: b === a ? null : b < a });
  }
  return out;
}
