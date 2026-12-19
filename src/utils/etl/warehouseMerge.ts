// A database target's merge past dlt's own (update matching rows, insert new
// ones): another pair of actions, or the owner's MERGE statement. dlt loads
// the run's rows into a staging table next to the target; one MERGE runs in
// the warehouse, through dlt's SQL client with the target's own credentials;
// the staging table goes. A target that does not exist yet is created by
// the first run that inserts.
//
// Only warehouses with a MERGE statement take it: PostgreSQL 15 and later,
// SQL Server, Azure Synapse, Snowflake, BigQuery and Databricks.
import { isCustomMerge, mergeActions, type MergeOptions } from "@/lib/etlMerge";

/** Providers whose SQL has a MERGE statement. */
export const MERGE_PROVIDERS = new Set([
  "postgres",
  "timescaledb",
  "alloydb",
  "sqlserver",
  "azure_synapse",
  "snowflake",
  "bigquery",
  "databricks",
]);

/** Does this database target merge through the helper, not dlt's own merge? */
export function usesWarehouseMerge(c: {
  type?: string;
  write_mode?: string;
  merge?: MergeOptions;
}): boolean {
  if (c.type !== "database" || c.write_mode !== "merge") return false;
  if (isCustomMerge(c.merge)) return true;
  const { matched, notMatched } = mergeActions(c.merge);
  return !(matched === "update" && notMatched === "insert");
}

/** The run-time helper, emitted once when a target needs it. */
export const WAREHOUSE_MERGE_PY: string[] = [
  ``,
  `def _merge_sql(t, s, cols, keys, matched, not_matched, q):`,
  `    # One MERGE for the actions the target names, columns by name.`,
  `    on = ' AND '.join('t.' + q(k) + ' = s.' + q(k) for k in keys)`,
  `    parts = ['MERGE INTO ' + t + ' AS t USING ' + s + ' AS s ON (' + on + ')']`,
  `    if matched == 'update':`,
  `        sets = [c for c in cols if c not in keys]`,
  `        if sets:`,
  `            parts.append('WHEN MATCHED THEN UPDATE SET ' + ', '.join(q(c) + ' = s.' + q(c) for c in sets))`,
  `    elif matched == 'delete':`,
  `        parts.append('WHEN MATCHED THEN DELETE')`,
  `    if not_matched == 'insert':`,
  `        parts.append('WHEN NOT MATCHED THEN INSERT (' + ', '.join(q(c) for c in cols) + ') VALUES (' + ', '.join('s.' + q(c) for c in cols) + ')')`,
  `    return ' '.join(parts)`,
  ``,
  `def _merge_into(pipe, frame, table, stage, keys, matched, not_matched, custom, label, tds):`,
  `    # Merge as the target says: this run's rows into a staging table, one`,
  `    # MERGE in the warehouse, the staging table dropped.`,
  `    import re`,
  `    from dlt.common.normalizers.naming.snake_case import NamingConvention`,
  `    nk = [NamingConvention().normalize_identifier(k) for k in keys]`,
  `    with pipe.sql_client() as _sql:`,
  `        _t = _sql.make_qualified_table_name(table)`,
  `        try:`,
  `            _sql.execute_sql('SELECT 1 FROM ' + _t + ' WHERE 1 = 0')`,
  `            _exists = True`,
  `        except Exception:`,
  `            _exists = False`,
  `    if not _exists:`,
  `        if custom:`,
  `            raise RuntimeError('Target "' + label + '": its MERGE needs ' + table + ' to exist. Run once with write mode Append, or create the table in the database.')`,
  `        if not_matched == 'insert':`,
  `            pipe.run(dlt.resource(frame.to_dict('records'), name=table, write_disposition='append'))`,
  `            print('[etl] merge: ' + table + ' did not exist; created with ' + str(len(frame)) + ' new row(s)')`,
  `        else:`,
  `            print('[etl] merge: ' + table + ' does not exist and new rows are skipped: nothing to do')`,
  `        return`,
  `    pipe.run(dlt.resource(frame.to_dict('records'), name=stage, write_disposition='replace'))`,
  `    with pipe.sql_client() as _sql:`,
  `        _t = _sql.make_qualified_table_name(table)`,
  `        _s = _sql.make_qualified_table_name(stage)`,
  `        q = _sql.escape_column_name`,
  `        try:`,
  `            if custom:`,
  `                _stmt = re.sub(r'\\{\\{\\s*target\\s*\\}\\}', lambda _m: _t, custom, flags=re.I)`,
  `                _stmt = re.sub(r'\\{\\{\\s*source\\s*\\}\\}', lambda _m: _s, _stmt, flags=re.I).strip().rstrip(';')`,
  `            else:`,
  `                _staged = list(pipe.default_schema.get_table_columns(stage))`,
  `                _known = pipe.default_schema.get_table_columns(table)`,
  `                _cols = [c for c in _staged if (c in _known if _known else not c.startswith('_dlt_'))]`,
  `                _stmt = _merge_sql(_t, _s, _cols, nk, matched, not_matched, q)`,
  `            _sql.execute_sql(_stmt + (';' if tds else ''))`,
  `            print('[etl] merge: ' + str(len(frame)) + ' row(s) merged into ' + table)`,
  `        finally:`,
  `            _sql.execute_sql('DROP TABLE IF EXISTS ' + _s)`,
  ``,
];
