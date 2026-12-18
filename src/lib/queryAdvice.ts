// Tips for a logged query: what in its SQL, or in the plan its engine gave,
// is known to make a query read or work more than it needs to.
//
// Rules, not a model: they cost nothing, run as the page draws, and each says
// what it saw and what to do instead. The suggested rewrite (a model's) is the
// Faster version tab's other half; these tips are also handed to it.
//
// Each rule errs towards silence. A tip on every query is a tip nobody reads,
// so the ones that are only worth it on a big read wait for a figure that
// says the read was big.

import { isMysqlFamily, isPostgresFamily, type PlanFigures } from "@/lib/queryPlan";

export type AdviceSeverity = "high" | "medium" | "low";

export type Advice = {
  id: string;
  severity: AdviceSeverity;
  title: string;
  detail: string;
};

export type AdviceInput = {
  sql: string;
  engine: string;
  rowCount?: number | null;
  /** How long the logged run took, start to finish. */
  durationMs?: number | null;
  bytesScanned?: number | null;
  plan?: string | null;
  figures?: PlanFigures | null;
};

const GiB = 1024 ** 3;

/** Engines that store by column, where naming fewer columns reads less. */
const COLUMNAR = new Set([
  "lakehouse",
  "browser",
  "local",
  "objectstore",
  "spark",
  "bigquery",
  "snowflake",
  "redshift",
  "athena",
  "trino",
  "databricks",
  "clickhouse",
]);
/** Engines that charge for what a query reads. */
const PRICED_BY_READ = new Set(["athena", "bigquery"]);

/** Functions that change a value's text, not its time: no range stands in for them. */
const TEXT_FUNCTIONS = new Set(["lower", "upper", "trim", "substr", "substring", "coalesce"]);

/** The function each engine has for an estimated distinct count. */
const APPROX_DISTINCT: Record<string, string> = {
  bigquery: "APPROX_COUNT_DISTINCT",
  snowflake: "APPROX_COUNT_DISTINCT",
  databricks: "approx_count_distinct",
  spark: "approx_count_distinct",
  lakehouse: "approx_count_distinct",
  browser: "approx_count_distinct",
  local: "approx_count_distinct",
  trino: "approx_distinct",
  athena: "approx_distinct",
  clickhouse: "uniq",
  redshift: "APPROXIMATE COUNT(DISTINCT …)",
};

/** The SQL without comments. */
export function withoutComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
}

/**
 * The SQL's shape: no comments, every string literal emptied (so a word in a
 * literal is not read as a keyword), lower case, one space between words.
 */
export function sqlSkeleton(sql: string): string {
  return withoutComments(sql)
    .replace(/'(?:[^']|'')*'/g, "''")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Window specs out: an ORDER BY inside OVER (…) is not the result's order. */
function withoutWindows(s: string): string {
  let out = s;
  // Innermost parentheses first, a few levels deep, is enough for OVER clauses.
  for (let i = 0; i < 4; i++) out = out.replace(/\bover\s*\([^()]*\)/g, "over ()");
  return out;
}

const hasLimit = (s: string) =>
  /\blimit\s+\d/.test(s) || /\bfetch\s+(first|next)\b/.test(s) || /\btop\s*\(?\s*\d/.test(s);

/** Whether some figure says the read was big. */
function bigRead(i: AdviceInput): boolean {
  const f = i.figures ?? {};
  return (
    (i.bytesScanned ?? 0) >= GiB ||
    (f.est_bytes ?? 0) >= GiB ||
    (f.files_read ?? 0) >= 20 ||
    (f.scan_rows ?? 0) >= 1_000_000 ||
    (f.est_rows ?? 0) >= 1_000_000 ||
    (i.rowCount ?? 0) >= 100_000
  );
}

const SEVERITY_ORDER: Record<AdviceSeverity, number> = { high: 0, medium: 1, low: 2 };

export function adviseQuery(input: AdviceInput): Advice[] {
  const s = sqlSkeleton(input.sql);
  const raw = withoutComments(input.sql);
  const engine = input.engine;
  const out: Advice[] = [];
  const priced = PRICED_BY_READ.has(engine);

  // ── Every column read ──────────────────────────────────────────────────
  // A look at a few rows (LIMIT 100, or LIMIT 0 to read the columns) reads
  // every column of only those rows: nothing worth a tip. Found on 8080: the
  // app's own previews were all flagged.
  const limit = /\blimit\s+(\d+)\b/.exec(s);
  const preview = limit !== null && Number(limit[1]) <= 1000;
  if (COLUMNAR.has(engine) && !preview) {
    const star = /\bselect\s+(?:distinct\s+)?(?:[\w"]+\.)?\*/g;
    let m: RegExpExecArray | null;
    let found = false;
    while ((m = star.exec(s))) {
      // EXISTS (SELECT * …) reads no column at all.
      if (/exists\s*\(\s*$/.test(s.slice(0, m.index))) continue;
      // SELECT * FROM (…) reads only what the subquery selects: the
      // dashboard's own wrapper around a widget's SQL is written so.
      if (/^\s+from\s*\(/.test(s.slice(m.index + m[0].length))) continue;
      found = true;
      break;
    }
    if (found) {
      out.push({
        id: "select-star",
        severity: priced ? "high" : "medium",
        title: "Reads every column",
        detail: priced
          ? "SELECT * makes the engine read, and bill, every column of the table. Name only the columns you use: the rest are not read or charged."
          : "SELECT * makes a column store read every column of the table. Name only the columns you use, and the rest are never read.",
      });
    }
  }

  // ── The whole table ────────────────────────────────────────────────────
  if (/\bfrom\b/.test(s) && !/\bwhere\b/.test(s) && !hasLimit(s) && bigRead(input)) {
    out.push({
      id: "no-filter",
      severity: priced ? "high" : "medium",
      title: "Reads the whole table",
      detail:
        "There is no WHERE, so every row is read. If you need some rows (a period, a region), filter on the column the table is partitioned or clustered by, and the engine skips the files that cannot match.",
    });
  }

  // ── A function around a filtered column ────────────────────────────────
  const where =
    /\bwhere\b(.*?)(?:\bgroup by\b|\border by\b|\bhaving\b|\bqualify\b|\blimit\b|\bunion\b|$)/.exec(
      s,
    );
  if (where) {
    const fn =
      /\b(date|year|month|day|lower|upper|trim|cast|date_trunc|to_char|to_date|substr|substring|extract|coalesce|strftime|date_format)\s*\(([^()]*)\)\s*(=|<>|!=|<=|>=|<|>|\bin\b|\bbetween\b|\blike\b)/.exec(
        where[1],
      );
    if (fn) {
      const expr = `${fn[1]}(${fn[2].trim()})`;
      out.push({
        id: "function-on-filter",
        severity: "medium",
        title: "A filter wraps its column in a function",
        detail: `The filter compares ${expr}, so the engine works it out for every row before it can compare, and cannot skip files, partitions or use an index. ${
          TEXT_FUNCTIONS.has(fn[1])
            ? "Where the values are stored one way, compare the column as stored; or keep a column already in the form you search by, and filter on that."
            : "Compare the column itself to a range instead, for example col >= '2026-01-01' AND col < '2027-01-01' in place of year(col) = 2026."
        }`,
      });
    }
  }

  // ── A date parsed out of text, row by row ──────────────────────────────
  // Found on 8080: metric queries filtering on
  // TRY_CAST(strptime("Order Date", '%m/%d/%Y') AS DATE), one of which ran
  // for over three minutes. No rewrite of the statement fixes that; storing
  // the column as a date does.
  if (
    where &&
    /\b(?:try_)?strptime\s*\(|\bparse_date\s*\(|\bto_date\s*\(\s*"?[\w ]+"?\s*,/.test(where[1])
  ) {
    out.push({
      id: "text-date-filter",
      severity: "medium",
      title: "A date is read out of text in a filter",
      detail:
        "The dates are stored as text, so every row's value is parsed before it can be compared, and nothing can be skipped. Store the column as a date (change its type in the dataset or in Data prep) and filter on it directly.",
    });
  }

  // ── Time spent loading, not querying ───────────────────────────────────
  // Found on 8080: a metric query logged at 4.2 s whose statement ran in
  // 12 ms when measured. The rest was its dataset being read into the engine.
  const ran = input.figures?.latency_ms;
  const took = input.durationMs;
  if (
    typeof ran === "number" &&
    typeof took === "number" &&
    took >= 1000 &&
    ran * 10 <= took &&
    (engine === "local" || engine === "objectstore")
  ) {
    out.push({
      id: "load-time",
      severity: "medium",
      title: "Most of its time went on loading the data",
      detail: `The statement itself ran in ${Math.max(1, Math.round(ran)).toLocaleString("en-US")} ms when measured; the query took ${(took / 1000).toFixed(1)} s. The rest was its datasets being read into the engine, so rewriting the SQL will not help much. Querying a smaller dataset (or one already filtered and summarised) will.`,
    });
  }

  // ── NOT IN over a subquery ─────────────────────────────────────────────
  if (/\bnot in\s*\(\s*select\b/.test(s)) {
    out.push({
      id: "not-in-subquery",
      severity: "medium",
      title: "NOT IN over a subquery",
      detail:
        "NOT IN (SELECT …) returns no rows at all once the subquery yields a NULL, and many engines run it slower than the alternative. NOT EXISTS (SELECT 1 FROM … WHERE …) says the same thing without either problem.",
    });
  }

  // ── Every row joined to every row ──────────────────────────────────────
  const plan = input.plan ?? "";
  const cartesian =
    /\bCROSS_PRODUCT\b|\bCartesianProduct\b|\bCrossJoin\b|\bCartesianJoin\b/.test(plan) ||
    (/\bfrom [\w."]+(?: (?:as )?\w+)?\s*,\s*[\w."]+/.test(s) && !/\bwhere\b/.test(s));
  if (cartesian && !/\bcross join\b/.test(s)) {
    out.push({
      id: "cross-join",
      severity: "high",
      title: "Joins every row to every row",
      detail:
        "The plan pairs each row of one table with each row of another, so the work grows with their product. Join on the columns that match the two (JOIN … ON a.id = b.a_id).",
    });
  }

  // ── Sorting everything ─────────────────────────────────────────────────
  if (
    /\border by\b/.test(withoutWindows(s)) &&
    !hasLimit(s) &&
    !/\bqualify\b/.test(s) &&
    (input.rowCount ?? 0) >= 10_000
  ) {
    out.push({
      id: "order-without-limit",
      severity: "low",
      title: "Sorts every row it returns",
      detail: `ORDER BY with no LIMIT sorts the whole result (${(input.rowCount ?? 0).toLocaleString("en-US")} rows). Add LIMIT if you want the first rows, or drop ORDER BY if the order does not matter.`,
    });
  }

  // ── UNION that de-duplicates ───────────────────────────────────────────
  if (/\bunion\b(?!\s+all\b)/.test(s)) {
    out.push({
      id: "union-distinct",
      severity: "low",
      title: "UNION removes duplicates",
      detail:
        "UNION compares every row of the combined result to drop duplicates. Use UNION ALL when the parts cannot overlap or duplicates are fine.",
    });
  }

  // ── A pattern that starts with % ───────────────────────────────────────
  if (/\blike\s+'%/i.test(raw) || /\bilike\s+'%/i.test(raw)) {
    out.push({
      id: "leading-wildcard",
      severity: "low",
      title: "A LIKE pattern starts with %",
      detail:
        "A pattern that starts with % has to be tried against every value, so nothing can be skipped. If you are matching the start of a value, drop the leading %.",
    });
  }

  // ── Exact distinct counts on a big read ────────────────────────────────
  if (/\bcount\s*\(\s*distinct\b/.test(s) && APPROX_DISTINCT[engine] && bigRead(input)) {
    out.push({
      id: "count-distinct",
      severity: "low",
      title: "An exact distinct count over a big read",
      detail: `COUNT(DISTINCT …) holds every value it has seen. If an estimate within about 2% is enough, ${APPROX_DISTINCT[engine]} answers with a small fixed amount of memory.`,
    });
  }

  // ── A long IN list ─────────────────────────────────────────────────────
  for (const list of s.matchAll(/\bin\s*\(((?:[^()]|\([^()]*\))*)\)/g)) {
    if (/^\s*select\b/.test(list[1])) continue;
    if (list[1].split(",").length > 500) {
      out.push({
        id: "long-in-list",
        severity: "low",
        title: "A very long IN list",
        detail:
          "Hundreds of values in IN (…) are compared one by one and make the statement slow to plan. Put the values in a table and join to it.",
      });
      break;
    }
  }

  // ── Plans that read a whole table to filter it ─────────────────────────
  if (isPostgresFamily(engine) && plan) {
    const seq = /Seq Scan on ([\w."]+)[^\n]*?rows=(\d+)[^\n]*\n\s*Filter:/.exec(plan);
    if (seq && Number(seq[2]) >= 100_000) {
      out.push({
        id: "seq-scan",
        severity: "medium",
        title: `Reads all of ${seq[1]} to filter it`,
        detail: `The plan scans every row of ${seq[1]} (about ${Number(seq[2]).toLocaleString("en-US")} by its estimate) and filters afterwards. An index on the filtered column lets it read only the rows that match.`,
      });
    }
  }
  if (isMysqlFamily(engine) && plan) {
    const header = plan.split("\n")[0] ?? "";
    const cols = header.trim().split(/\s{2,}/);
    const typeAt = cols.indexOf("type");
    const rowsAt = cols.indexOf("rows");
    const tableAt = cols.indexOf("table");
    if (typeAt !== -1 && rowsAt !== -1) {
      for (const line of plan.split("\n").slice(2)) {
        const v = line.trim().split(/\s{2,}/);
        if (v[typeAt] === "ALL" && Number(v[rowsAt]) >= 100_000) {
          const table = tableAt === -1 ? "a table" : v[tableAt];
          out.push({
            id: "full-scan",
            severity: "medium",
            title: `Reads all of ${table}`,
            detail: `The plan reads every row of ${table} (about ${Number(v[rowsAt]).toLocaleString("en-US")}). An index on the column it filters or joins on lets it read only the rows that match.`,
          });
          break;
        }
      }
    }
  }

  return out.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

/** Tips worth a mark on the row itself: the ones that cost real reading. */
export function notableAdvice(advice: Advice[]): Advice[] {
  return advice.filter((a) => a.severity !== "low");
}
