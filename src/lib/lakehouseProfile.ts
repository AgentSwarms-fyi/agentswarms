/**
 * The figures the Lakehouse's Explain shows above a query's plan, read from
 * DuckDB's JSON profile of the same statement (R605).
 *
 * FOUND RUNNING THE LAKEHOUSE TUTORIAL: the header read "16 rows scanned" for a
 * four-row table and "1,401,600" for a 350,400-row one. DuckDB's
 * `rows_scanned` for a multi-file scan (every DuckLake table, every
 * `read_parquet` behind a lake mount) is the table's whole row count once per
 * engine thread, whatever the filter pruned: measured on a DuckLake table of
 * eight files, a filter that opened one file still reported 480,000 × the
 * thread count. That is the figure the docs told people to watch for pruning.
 *
 * What the scan does report truthfully is how many data files it opened
 * ("Total Files Read", 1 of 8 in that measurement) and how many rows it passed
 * on after the filters pushed into it (its cardinality). Those are the figures
 * shown now, with the time taken from the plan text itself so the header and
 * the plan underneath it agree.
 */

/** One node of DuckDB's JSON profile tree (only the fields read here). */
export type ProfileNode = {
  operator_name?: unknown;
  operator_cardinality?: unknown;
  extra_info?: unknown;
  children?: unknown;
};

/** What Explain answers: the plan text and the figures read from the profile. */
export type LakehouseProfile = {
  plan: string;
  /** Data files the scans opened (never DuckDB's rows_scanned, R605). */
  files_read: number | null;
  /** Rows the scans passed on after their pushed-down filters. */
  scan_rows: number | null;
  /** The plan's own Total Time, so the header agrees with the plan under it. */
  latency_ms: number | null;
  result_rows: number | null;
};

export type ProfileFigures = {
  /** Data files the table scans opened; null when no scan reports files. */
  files_read: number | null;
  /** Rows the table scans passed on, after the filters pushed into them. */
  scan_rows: number | null;
  /** Rows the statement returned. */
  result_rows: number | null;
};

function children(node: ProfileNode): ProfileNode[] {
  return Array.isArray(node.children) ? (node.children as ProfileNode[]) : [];
}

function count(v: unknown): number | null {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
}

/** The operators that read data: the leaves of the plan tree. */
function leaves(node: ProfileNode, out: ProfileNode[] = []): ProfileNode[] {
  const kids = children(node);
  if (kids.length === 0) out.push(node);
  for (const k of kids) leaves(k, out);
  return out;
}

/**
 * The top operator of the statement itself: below the profile's root and the
 * EXPLAIN_ANALYZE wrapper, whose own cardinality is always 0.
 */
function statementTop(root: ProfileNode): ProfileNode | null {
  let node: ProfileNode | undefined = children(root)[0];
  if (node && String(node.operator_name ?? "").trim() === "EXPLAIN_ANALYZE") {
    node = children(node)[0];
  }
  return node ?? null;
}

export function profileFigures(root: ProfileNode | null | undefined): ProfileFigures {
  if (!root || typeof root !== "object") {
    return { files_read: null, scan_rows: null, result_rows: null };
  }
  const top = statementTop(root);
  // A statement answered from the catalog alone (count(*) on a DuckLake
  // table) has no operators at all: nothing was scanned, nothing to show.
  if (!top) return { files_read: null, scan_rows: null, result_rows: null };

  let files: number | null = null;
  let rows: number | null = null;
  for (const leaf of leaves(top)) {
    const info =
      leaf.extra_info && typeof leaf.extra_info === "object"
        ? (leaf.extra_info as Record<string, unknown>)
        : {};
    const f = count(info["Total Files Read"]);
    if (f !== null) files = (files ?? 0) + f;
    const r = count(leaf.operator_cardinality);
    if (r !== null) rows = (rows ?? 0) + r;
  }
  return { files_read: files, scan_rows: rows, result_rows: count(top.operator_cardinality) };
}

/**
 * "Total Time: 0.959s" from DuckDB's text plan, in milliseconds. The header
 * shows this rather than the JSON run's latency: they are two executions, and
 * the second reads files the first already cached (0.959 s against 23 ms,
 * measured), so the header contradicted the plan right under it.
 */
export function planTotalMs(plan: string): number | null {
  // A line of the plan's box and nothing else: the plan also echoes the
  // statement, and a literal 'Total Time: 9s' in it must not be read.
  const m = /^[│\s]*Total Time:\s*([0-9]+(?:\.[0-9]+)?)s[│\s]*$/m.exec(plan);
  if (!m) return null;
  return Math.round(Number(m[1]) * 1000);
}
