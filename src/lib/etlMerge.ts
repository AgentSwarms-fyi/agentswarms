// How a target merges rows (write mode Merge). A strategy says what the run's
// rows do to the rows already there:
//
//   upsert       update the matching rows, insert the new ones (the default)
//   actions      choose: a matching key updates, deletes or leaves its row;
//                a new key is inserted or skipped
//   newer        update a matching row only when a chosen column is newer
//   replace_by   delete every row whose value in chosen columns arrives, then
//                insert the run's rows (a day's rows replace that day)
//   soft_delete  rows marked deleted set a flag instead of being removed
//   scd2         keep history: a changed row is closed and a new version added
//   custom       the owner's own SQL over {{target}} and {{source}}
//
// Change events (a CDC source, through row-wise steps) merge too: the latest
// event per key wins, and a delete deletes, flags or closes its row by the
// strategy. The statement placeholders name the two tables: the target the
// node names, and a staging table holding this run's rows. They are checked
// here, at save, for shape; where they run they are checked again.
import type { MergeDialect } from "@/lib/etlProviders";

export type MergeMatched = "update" | "delete" | "nothing";
export type MergeNotMatched = "insert" | "nothing";
export type MergeStrategy =
  "upsert" | "actions" | "newer" | "replace_by" | "soft_delete" | "scd2" | "custom";

export type MergeOptions = {
  strategy?: MergeStrategy;
  /** Saved before strategies: "custom" is the custom strategy, "keys" the rest. */
  mode?: "keys" | "custom";
  when_matched?: MergeMatched;
  when_not_matched?: MergeNotMatched;
  /** custom: statements over {{target}} and {{source}}. */
  sql?: string;
  /** newer: a matching row updates only when this column is greater in the run's row. */
  newer_column?: string;
  /** replace_by: the columns whose arriving values replace their rows. */
  replace_by?: string[];
  /** soft_delete: the run's column that marks a row deleted (CDC deletes count without one). */
  deleted_when?: string;
  /** soft_delete: the target's flag column, true when deleted. Default is_deleted. */
  deleted_flag?: string;
  /** soft_delete: an optional target column given the time of deletion. */
  deleted_at?: string;
  /** scd2: the columns a version is valid from and to; valid_to empty is the current row. */
  valid_from?: string;
  valid_to?: string;
  /** scd2: rows absent from a run are closed (a full extract), not left current. */
  close_missing?: boolean;
};

export const MERGE_STRATEGY_LABELS: Record<MergeStrategy, string> = {
  upsert: "Update matching rows, insert new ones",
  actions: "Choose what happens to matching and new keys",
  newer: "Update a row only when a column is newer",
  replace_by: "Replace the rows for each value that arrives",
  soft_delete: "Mark deleted rows instead of removing them",
  scd2: "Keep history (type 2)",
  custom: "Your own SQL",
};

export const MERGE_MATCHED_LABELS: Record<MergeMatched, string> = {
  update: "Update the row with the new values",
  delete: "Delete the row",
  nothing: "Leave the row as it is",
};

export const MERGE_NOT_MATCHED_LABELS: Record<MergeNotMatched, string> = {
  insert: "Insert it as a new row",
  nothing: "Skip it",
};

export const DEFAULT_DELETED_FLAG = "is_deleted";
export const DEFAULT_VALID_FROM = "valid_from";
export const DEFAULT_VALID_TO = "valid_to";

/** The strategy a target's options name; options saved before strategies keep their meaning. */
export function mergeStrategy(m: MergeOptions | undefined): MergeStrategy {
  if (m?.strategy) return m.strategy;
  if (m?.mode === "custom") return "custom";
  const matched = m?.when_matched ?? "update";
  const notMatched = m?.when_not_matched ?? "insert";
  return matched === "update" && notMatched === "insert" ? "upsert" : "actions";
}

/** The two actions a merge by key takes. Only the actions strategy chooses; the rest update and insert. */
export function mergeActions(m: MergeOptions | undefined): {
  matched: MergeMatched;
  notMatched: MergeNotMatched;
} {
  if (mergeStrategy(m) !== "actions") return { matched: "update", notMatched: "insert" };
  return { matched: m?.when_matched ?? "update", notMatched: m?.when_not_matched ?? "insert" };
}

export const isCustomMerge = (m: MergeOptions | undefined): boolean =>
  mergeStrategy(m) === "custom";

/** Strategies that match rows on the primary key. */
export const KEYED_STRATEGIES: MergeStrategy[] = [
  "upsert",
  "actions",
  "newer",
  "soft_delete",
  "scd2",
];

/** Text with the quoted parts and comments taken out, to look for structure. */
function bare(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""')
    .replace(/`(?:[^`]|``)*`/g, "``");
}

/** A custom SQL text as its statements, split on the semicolons outside quotes and comments. */
export function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let cur = "";
  let i = 0;
  const s = sql;
  while (i < s.length) {
    const ch = s[i]!;
    const two = s.slice(i, i + 2);
    if (two === "--") {
      const end = s.indexOf("\n", i);
      const stop = end < 0 ? s.length : end;
      cur += s.slice(i, stop);
      i = stop;
    } else if (two === "/*") {
      const end = s.indexOf("*/", i + 2);
      const stop = end < 0 ? s.length : end + 2;
      cur += s.slice(i, stop);
      i = stop;
    } else if (ch === "'" || ch === '"' || ch === "`") {
      let j = i + 1;
      while (j < s.length) {
        if (s[j] === ch && s[j + 1] === ch) j += 2;
        else if (s[j] === ch) break;
        else j++;
      }
      cur += s.slice(i, j + 1);
      i = j + 1;
    } else if (ch === ";") {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      i++;
    } else {
      cur += ch;
      i++;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type MergeContext = {
  /** The rows are change events from a CDC source. */
  cdc?: boolean;
  /** A database target's merge dialect; null: the strategies dlt runs itself only. */
  dialect?: MergeDialect | null;
};

/**
 * Why a merge's options cannot run, or null. A lakehouse custom merge is one
 * MERGE (run through the query editor's path, one WHEN MATCHED action); a
 * database's is statements in its own SQL.
 */
export function mergeProblem(
  m: MergeOptions | undefined,
  primaryKey: string[] | undefined,
  where: "lakehouse" | "database",
  ctx: MergeContext = {},
): string | null {
  const strategy = mergeStrategy(m);
  if (
    where === "database" &&
    ctx.dialect === null &&
    ["actions", "newer", "soft_delete", "custom"].includes(strategy)
  ) {
    return "is not available on this database: it merges by update and insert, by replacing the rows for a value, or keeping history";
  }
  if (strategy === "custom") {
    const sql = (m?.sql ?? "").trim();
    if (!sql) return where === "lakehouse" ? "has no MERGE statement" : "has no SQL";
    const b = bare(sql).replace(/;\s*$/, "");
    if (!/\{\{\s*source\s*\}\}/i.test(b)) return "needs its SQL to use {{source}}, this run's rows";
    const other = [...b.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)]
      .map((x) => x[1])
      .filter((x) => !/^(target|source)$/i.test(x));
    if (other.length) return `names {{${other[0]}}}; the SQL takes {{target}} and {{source}} only`;
    if (where === "lakehouse") {
      if (!/^MERGE\s+INTO\s+\{\{\s*target\s*\}\}/i.test(b))
        return "needs a MERGE statement that starts MERGE INTO {{target}}";
      if (b.includes(";")) return "takes one MERGE statement";
      if ((b.match(/\bWHEN\s+MATCHED\b/gi) ?? []).length > 1)
        return "has more than one WHEN MATCHED; a lakehouse table takes one (an UPDATE or a DELETE) beside WHEN NOT MATCHED";
      return null;
    }
    if (!/\{\{\s*target\s*\}\}/i.test(b))
      return "needs its SQL to name {{target}}, the table it merges into";
    if (ctx.dialect === "mysql" && /\bMERGE\s+INTO\b/i.test(b))
      return "uses MERGE, which this database does not have: write INSERT … ON DUPLICATE KEY UPDATE, UPDATE … JOIN or DELETE … JOIN instead";
    if (ctx.dialect === "clickhouse" && /\bMERGE\s+INTO\b/i.test(b))
      return "uses MERGE, which ClickHouse does not have: write DELETE FROM {{target}} WHERE (key) IN (SELECT key FROM {{source}}), then INSERT INTO {{target}} … SELECT … FROM {{source}}";
    return null;
  }
  if (strategy === "replace_by") {
    if (ctx.cdc)
      return "cannot replace rows by value from change events; choose another strategy for a change data capture source";
    const cols = m?.replace_by ?? [];
    if (!cols.length) return "needs the columns whose values it replaces";
    return null;
  }
  if (!primaryKey?.length) return "needs primary key columns";
  if (strategy === "actions") {
    const { matched, notMatched } = mergeActions(m);
    if (matched === "nothing" && notMatched === "nothing")
      return "leaves matching rows and skips new ones, so it changes nothing";
  }
  if (strategy === "newer" && !m?.newer_column?.trim())
    return "needs the column that says which row is newer";
  if (strategy === "soft_delete") {
    if (!ctx.cdc && !m?.deleted_when?.trim()) return "needs the column that marks a row deleted";
    const flag = (m?.deleted_flag ?? DEFAULT_DELETED_FLAG).trim();
    if (!IDENT_RE.test(flag)) return `has a flag column "${flag}" that is not a plain name`;
    const at = m?.deleted_at?.trim();
    if (at && !IDENT_RE.test(at)) return `has a deleted-at column "${at}" that is not a plain name`;
    if (at && at === flag) return "uses one column for the flag and the time";
  }
  if (strategy === "scd2") {
    const from = (m?.valid_from ?? DEFAULT_VALID_FROM).trim();
    const to = (m?.valid_to ?? DEFAULT_VALID_TO).trim();
    for (const c of [from, to])
      if (!IDENT_RE.test(c)) return `has a validity column "${c}" that is not a plain name`;
    if (from === to) return "needs two different validity columns";
    if (m?.close_missing && ctx.cdc)
      return "cannot close rows missing from a run of change events, which carry only what changed";
  }
  return null;
}

/** A column name as dlt writes it to a database: lowercase snake_case. */
export function dltName(name: string): string {
  return (
    name
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "") || name
  );
}

/** Targets the pipeline's own writer loads: their tables carry no dlt columns. */
const WRITER_DIALECTS: MergeDialect[] = ["redshift", "trino", "clickhouse", "oracle"];

/**
 * A starting statement for the custom strategy, in the target's SQL. A
 * database template names the columns the step is known to carry, plus dlt's
 * _dlt_load_id and _dlt_id where dlt loads: a table a pipeline run created
 * has both, and _dlt_id may not be empty.
 */
export function mergeTemplate(
  primaryKey: string[] | undefined,
  where: "lakehouse" | "database",
  columns: string[] = [],
  dialect: MergeDialect | null = null,
): string {
  const keys = (primaryKey?.length ? primaryKey : ["id"]).map((k) =>
    where === "database" ? dltName(k) : k,
  );
  const on = keys.map((k) => `t.${k} = s.${k}`).join(" AND ");
  if (where === "lakehouse") {
    return [
      "MERGE INTO {{target}} AS t",
      "USING {{source}} AS s",
      `ON ${on}`,
      "WHEN MATCHED THEN UPDATE BY NAME",
      "WHEN NOT MATCHED THEN INSERT BY NAME",
    ].join("\n");
  }
  const cols = [...new Set(columns.map(dltName))].filter((c) => !c.startsWith("_dlt_"));
  const keySet = new Set(keys);
  const sets = cols.length ? cols.filter((c) => !keySet.has(c)) : ["<column>"];
  const dltCols = dialect && WRITER_DIALECTS.includes(dialect) ? [] : ["_dlt_load_id", "_dlt_id"];
  const all = cols.length ? [...cols, ...dltCols] : ["<columns>", ...dltCols];
  const setList = (prefix: string) => sets.map((c) => `${prefix}${c} = s.${c}`).join(", ");
  const insertCols = all.join(", ");
  const insertVals = all.map((c) => `s.${c}`).join(", ");
  if (dialect === "clickhouse") {
    const k = keys.join(", ");
    return [
      `DELETE FROM {{target}} WHERE (${k}) IN (SELECT ${k} FROM {{source}});`,
      `INSERT INTO {{target}} (${insertCols})`,
      `SELECT ${all.join(", ")} FROM {{source}};`,
    ].join("\n");
  }
  if (dialect === "oracle") {
    // Oracle's MERGE: no AS before an alias, one WHEN MATCHED.
    return [
      "MERGE INTO {{target}} t",
      "USING {{source}} s",
      `ON (${on})`,
      `WHEN MATCHED THEN UPDATE SET ${setList("t.")}`,
      `WHEN NOT MATCHED THEN INSERT (${insertCols})`,
      `  VALUES (${insertVals})`,
    ].join("\n");
  }
  if (dialect === "postgres" || dialect === "redshift") {
    return [
      `UPDATE {{target}} AS t SET ${setList("")}`,
      `FROM {{source}} AS s WHERE ${on};`,
      `INSERT INTO {{target}} (${insertCols})`,
      `SELECT ${insertVals} FROM {{source}} AS s`,
      `WHERE NOT EXISTS (SELECT 1 FROM {{target}} AS t WHERE ${on});`,
    ].join("\n");
  }
  if (dialect === "mysql") {
    return [
      `UPDATE {{target}} AS t JOIN {{source}} AS s ON ${on}`,
      `SET ${setList("t.")};`,
      `INSERT INTO {{target}} (${insertCols})`,
      `SELECT ${insertVals} FROM {{source}} AS s`,
      `WHERE NOT EXISTS (SELECT 1 FROM {{target}} AS t WHERE ${on});`,
    ].join("\n");
  }
  return [
    "MERGE INTO {{target}} AS t",
    "USING {{source}} AS s",
    `ON ${on}`,
    `WHEN MATCHED THEN UPDATE SET ${setList("")}`,
    `WHEN NOT MATCHED THEN INSERT (${insertCols})`,
    `  VALUES (${insertVals})${dialect === "tsql" ? ";" : ""}`,
  ].join("\n");
}

/** The statement with its two placeholders replaced by real, quoted names. */
export function fillMerge(sql: string, target: string, source: string): string {
  return sql
    .trim()
    .replace(/;\s*$/, "")
    .replace(/\{\{\s*target\s*\}\}/gi, target)
    .replace(/\{\{\s*source\s*\}\}/gi, source);
}
