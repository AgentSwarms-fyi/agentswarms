// How a target merges rows (write mode Merge), past "update by key": what
// happens when a key matches (update the row, delete it, or leave it) and
// when it is new (insert it, or skip it); or a MERGE statement of the
// person's own, run against the target with the run's rows as its source.
//
// The statement names the two tables by placeholder, {{target}} and
// {{source}}, which the run replaces with the real names: the target the
// node names, and a staging table holding this run's rows. It is checked
// here, at save, for its shape: one MERGE into the target, using the
// source. Where it runs it is checked again, with the reader's rights.

export type MergeMatched = "update" | "delete" | "nothing";
export type MergeNotMatched = "insert" | "nothing";

export type MergeOptions = {
  /** Absent or "keys": by the primary key, with the actions below. "custom": the statement. */
  mode?: "keys" | "custom";
  when_matched?: MergeMatched;
  when_not_matched?: MergeNotMatched;
  /** A custom MERGE: MERGE INTO {{target}} … USING {{source}} … */
  sql?: string;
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

/** The two actions a merge by key takes; absent means update and insert, as before. */
export function mergeActions(m: MergeOptions | undefined): {
  matched: MergeMatched;
  notMatched: MergeNotMatched;
} {
  return { matched: m?.when_matched ?? "update", notMatched: m?.when_not_matched ?? "insert" };
}

export const isCustomMerge = (m: MergeOptions | undefined): boolean => m?.mode === "custom";

/** Text with the quoted parts and comments taken out, to look for structure. */
function bare(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""');
}

/**
 * Why a merge's options cannot run, or null. `where` is the engine the
 * statement runs in: a lakehouse MERGE takes one WHEN MATCHED action.
 */
export function mergeProblem(
  m: MergeOptions | undefined,
  primaryKey: string[] | undefined,
  where: "lakehouse" | "database",
): string | null {
  if (isCustomMerge(m)) {
    const sql = (m?.sql ?? "").trim();
    if (!sql) return "has no MERGE statement";
    const b = bare(sql).replace(/;\s*$/, "");
    if (!/^MERGE\s+INTO\s+\{\{\s*target\s*\}\}/i.test(b))
      return "needs a MERGE statement that starts MERGE INTO {{target}}";
    if (!/\{\{\s*source\s*\}\}/i.test(b))
      return "needs its MERGE to use {{source}}, this run's rows";
    if (b.includes(";")) return "takes one MERGE statement";
    const other = [...b.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)]
      .map((x) => x[1])
      .filter((x) => !/^(target|source)$/i.test(x));
    if (other.length)
      return `names {{${other[0]}}}; a MERGE statement takes {{target}} and {{source}} only`;
    if (where === "lakehouse" && (b.match(/\bWHEN\s+MATCHED\b/gi) ?? []).length > 1)
      return "has more than one WHEN MATCHED; a lakehouse table takes one (an UPDATE or a DELETE) beside WHEN NOT MATCHED";
    return null;
  }
  if (!primaryKey?.length) return "needs primary key columns";
  const { matched, notMatched } = mergeActions(m);
  if (matched === "nothing" && notMatched === "nothing")
    return "leaves matching rows and skips new ones, so it changes nothing";
  return null;
}

/** A starting statement, with the keys when there are some. */
/** A column name as dlt writes it to a database: lowercase snake_case. */
function dltName(name: string): string {
  return (
    name
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "") || name
  );
}

/**
 * A starting statement. A database template names the columns the step is
 * known to carry, plus dlt's _dlt_load_id and _dlt_id: a table a pipeline run
 * created has both, and _dlt_id may not be empty.
 */
export function mergeTemplate(
  primaryKey: string[] | undefined,
  where: "lakehouse" | "database",
  columns: string[] = [],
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
  if (!cols.length) {
    return [
      "MERGE INTO {{target}} AS t",
      "USING {{source}} AS s",
      `ON ${on}`,
      "WHEN MATCHED THEN UPDATE SET <column> = s.<column>",
      "WHEN NOT MATCHED THEN INSERT (<columns>, _dlt_load_id, _dlt_id)",
      "  VALUES (s.<columns>, s._dlt_load_id, s._dlt_id)",
    ].join("\n");
  }
  const keySet = new Set(keys);
  const sets = cols.filter((c) => !keySet.has(c));
  const all = [...cols, "_dlt_load_id", "_dlt_id"];
  return [
    "MERGE INTO {{target}} AS t",
    "USING {{source}} AS s",
    `ON ${on}`,
    ...(sets.length
      ? [`WHEN MATCHED THEN UPDATE SET ${sets.map((c) => `${c} = s.${c}`).join(", ")}`]
      : []),
    `WHEN NOT MATCHED THEN INSERT (${all.join(", ")})`,
    `  VALUES (${all.map((c) => `s.${c}`).join(", ")})`,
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
