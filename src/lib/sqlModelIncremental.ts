// SQL models that keep their table between builds (SQL round 3, 2026-12-13):
// the pure part, the statements a build runs. No database here; the build
// runner (utils/sqlModels/run.server.ts) runs them, and the tests run them on
// DuckDB itself.
//
// INCREMENTAL ("Add new rows"). The first build creates the table from the
// whole SELECT. Later builds read only the rows that may be new:
//   - with an updated-at column, the rows whose value is past the newest one
//     already in the table, less a lookback window, so rows that arrive late
//     are still taken;
//   - with a unique key, those rows are MERGEd on it: a row already in the
//     table is replaced only by a newer version of itself (a late, older copy
//     never wins), and a new key is added. One row per key is kept from the
//     batch, the newest: MERGE inserts every copy of a new key it is given;
//   - with no key, the rows are appended, which is why an append model needs
//     an updated-at column (otherwise every build would add everything again).
//
// HISTORY ("Keep every version", SCD type 2). The table holds every version of
// each key, with valid_from, valid_to and is_current. A build, in one
// transaction: closes the current version of every key whose tracked columns
// changed, closes the current version of every key that left the source,
// then adds a current version for every key without one (new keys, and the
// ones just closed). Tracked columns are every column except the key and the
// updated-at column (a new timestamp alone is not a new version).

import { qi } from "@/lib/sqlModels";

export type KeptTableSpec = {
  /** Columns that identify a row. Required for history; optional for incremental. */
  uniqueKey: string[];
  /** A DATE, TIMESTAMP or TIMESTAMPTZ column saying when a row last changed. */
  updatedColumn: string | null;
  /** Incremental only: hours before the newest loaded row to read again, for late rows. */
  lookbackHours: number;
};

export type SourceColumn = { name: string; type: string };

/** Columns a history model adds; its SELECT may not have them. */
export const HISTORY_COLUMNS = ["valid_from", "valid_to", "is_current"] as const;

export const MAX_LOOKBACK_HOURS = 8760;

const TEMPORAL = /^(DATE|TIMESTAMP(_[A-Z]+)?|TIMESTAMP WITH TIME ZONE|TIMESTAMPTZ)$/i;

const keyMatch = (keys: string[], a: string, b: string) =>
  keys.map((k) => `${a}.${qi(k)} = ${b}.${qi(k)}`).join(" AND ");

/**
 * Why this spec cannot build over these columns, or null. Said for the field,
 * so the message stands on its own.
 */
export function keptTableProblem(
  materialization: "incremental" | "history",
  columns: SourceColumn[],
  spec: KeptTableSpec,
): string | null {
  const names = new Set(columns.map((c) => c.name));
  const missingKey = spec.uniqueKey.find((k) => !names.has(k));
  if (missingKey) return `Unique key: the SELECT has no column "${missingKey}".`;
  if (new Set(spec.uniqueKey).size !== spec.uniqueKey.length) {
    return "Unique key: a column is listed twice.";
  }
  if (spec.updatedColumn) {
    const col = columns.find((c) => c.name === spec.updatedColumn);
    if (!col) return `Updated-at column: the SELECT has no column "${spec.updatedColumn}".`;
    if (!TEMPORAL.test(col.type.trim())) {
      return `Updated-at column: "${col.name}" is ${col.type}; it must be a DATE, TIMESTAMP or TIMESTAMPTZ.`;
    }
    if (spec.uniqueKey.includes(spec.updatedColumn)) {
      return "Updated-at column: it cannot also be part of the unique key.";
    }
  }
  if (
    !Number.isInteger(spec.lookbackHours) ||
    spec.lookbackHours < 0 ||
    spec.lookbackHours > MAX_LOOKBACK_HOURS
  ) {
    return `Lookback: a whole number of hours from 0 to ${MAX_LOOKBACK_HOURS.toLocaleString()}.`;
  }
  if (materialization === "incremental") {
    if (!spec.uniqueKey.length && !spec.updatedColumn) {
      return "An incremental model needs an updated-at column, a unique key, or both: with neither, every build would add every row again.";
    }
    if (!spec.updatedColumn && spec.lookbackHours > 0) {
      return "Lookback: it needs an updated-at column to count back from.";
    }
    if (!spec.uniqueKey.length && spec.lookbackHours > 0) {
      return "Lookback: without a unique key, rows read again would be added twice. Add a unique key, or set the lookback to 0.";
    }
  } else {
    if (!spec.uniqueKey.length)
      return "A history model needs a unique key: the columns that identify a row.";
    const reserved = HISTORY_COLUMNS.find((r) => names.has(r));
    if (reserved) {
      return `The SELECT has a column named "${reserved}", which a history model adds itself; rename it.`;
    }
    if (spec.lookbackHours) return "Lookback: a history model reads its whole SELECT every build.";
  }
  return null;
}

/**
 * Why the table cannot take this build's rows, or null: a column added,
 * removed or retyped since the table was made. The fix is a full rebuild,
 * which the message names.
 */
export function columnsChanged(
  source: SourceColumn[],
  target: SourceColumn[],
  materialization: "incremental" | "history",
): string | null {
  const extra = new Set<string>(materialization === "history" ? HISTORY_COLUMNS : []);
  const want = new Map(source.map((c) => [c.name, c.type.toUpperCase()]));
  const have = new Map(
    target.filter((c) => !extra.has(c.name)).map((c) => [c.name, c.type.toUpperCase()]),
  );
  const added = [...want.keys()].filter((n) => !have.has(n));
  const removed = [...have.keys()].filter((n) => !want.has(n));
  const retyped = [...want.keys()].filter((n) => have.has(n) && have.get(n) !== want.get(n));
  if (!added.length && !removed.length && !retyped.length) return null;
  const parts = [
    added.length ? `added ${added.map((n) => `"${n}"`).join(", ")}` : null,
    removed.length ? `removed ${removed.map((n) => `"${n}"`).join(", ")}` : null,
    retyped.length ? `changed the type of ${retyped.map((n) => `"${n}"`).join(", ")}` : null,
  ].filter(Boolean);
  return `The model's SELECT ${parts.join("; ")} since its table was made. Rebuild it in full to take the new shape.`;
}

/** The rows an incremental build reads: past the newest loaded one, less the lookback; one per key. */
export function incrementalSourceSql(body: string, target: string, spec: KeptTableSpec): string {
  let sql = `SELECT * FROM (${body}) AS src`;
  if (spec.updatedColumn) {
    const u = qi(spec.updatedColumn);
    const newest = `(SELECT max(${u}) FROM ${target})`;
    const lookback = spec.lookbackHours ? ` - INTERVAL ${Math.floor(spec.lookbackHours)} HOUR` : "";
    sql += ` WHERE ${newest} IS NULL OR src.${u} > ${newest}${lookback}`;
  }
  if (spec.uniqueKey.length) {
    const order = spec.updatedColumn
      ? ` ORDER BY src.${qi(spec.updatedColumn)} DESC NULLS LAST`
      : "";
    sql += ` QUALIFY row_number() OVER (PARTITION BY ${spec.uniqueKey.map((k) => `src.${qi(k)}`).join(", ")}${order}) = 1`;
  }
  return sql;
}

/** The statement an incremental build writes with: a MERGE on the key, or an append. */
export function incrementalWriteSql(
  target: string,
  columns: SourceColumn[],
  spec: KeptTableSpec,
  source: string,
): string {
  if (!spec.uniqueKey.length) return `INSERT INTO ${target} BY NAME ${source}`;
  const rest = columns.map((c) => c.name).filter((n) => !spec.uniqueKey.includes(n));
  const newer = spec.updatedColumn
    ? ` AND (t.${qi(spec.updatedColumn)} IS NULL OR s.${qi(spec.updatedColumn)} > t.${qi(spec.updatedColumn)})`
    : "";
  const update = rest.length
    ? ` WHEN MATCHED${newer} THEN UPDATE SET ${rest.map((n) => `${qi(n)} = s.${qi(n)}`).join(", ")}`
    : "";
  return (
    `MERGE INTO ${target} AS t USING (${source}) AS s ON ${keyMatch(spec.uniqueKey, "t", "s")}` +
    `${update} WHEN NOT MATCHED THEN INSERT BY NAME`
  );
}

/** When a version began: the updated-at column when there is one, else the build's time. */
function validFrom(spec: KeptTableSpec, alias: string): string {
  return spec.updatedColumn ? `CAST(${alias}.${qi(spec.updatedColumn)} AS TIMESTAMPTZ)` : "now()";
}

/** The first build of a history model. */
export function historyCreateSql(target: string, body: string, spec: KeptTableSpec): string {
  return (
    `CREATE TABLE ${target} AS SELECT s.*, ${validFrom(spec, "s")} AS valid_from, ` +
    `CAST(NULL AS TIMESTAMPTZ) AS valid_to, true AS is_current FROM (${body}) AS s`
  );
}

/** A later build of a history model: three statements, run in one transaction. */
export function historyBuildSql(
  target: string,
  columns: SourceColumn[],
  spec: KeptTableSpec,
  body: string,
): string[] {
  const keys = spec.uniqueKey;
  const tracked = columns
    .map((c) => c.name)
    .filter((n) => !keys.includes(n) && n !== spec.updatedColumn);
  const changed = tracked.length
    ? tracked.map((n) => `t.${qi(n)} IS DISTINCT FROM s.${qi(n)}`).join(" OR ")
    : "false";
  return [
    // 1. The current version of a key whose tracked columns changed ends.
    `UPDATE ${target} AS t SET valid_to = ${validFrom(spec, "s")}, is_current = false ` +
      `FROM (${body}) AS s WHERE t.is_current AND ${keyMatch(keys, "t", "s")} AND (${changed})`,
    // 2. So does the current version of a key that left the source.
    `UPDATE ${target} AS t SET valid_to = now(), is_current = false WHERE t.is_current ` +
      `AND NOT EXISTS (SELECT 1 FROM (${body}) AS s WHERE ${keyMatch(keys, "t", "s")})`,
    // 3. Every key without a current version gets one: new keys, and those just closed.
    `INSERT INTO ${target} BY NAME SELECT s.*, ${validFrom(spec, "s")} AS valid_from, ` +
      `CAST(NULL AS TIMESTAMPTZ) AS valid_to, true AS is_current FROM (${body}) AS s ` +
      `WHERE NOT EXISTS (SELECT 1 FROM ${target} AS t WHERE t.is_current AND ${keyMatch(keys, "t", "s")})`,
  ];
}
