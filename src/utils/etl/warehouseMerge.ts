// A database target's merge beyond what dlt runs itself (src/lib/etlMerge.ts).
// dlt loads the run's rows into a staging table next to the target, the merge
// runs as statements in the target's own SQL through dlt's SQL client, with
// the target's credentials, in one transaction where the database has them,
// and the staging table is emptied. It stays, empty: dlt creates a table only
// when its stored schema changes, so one dropped after a merge would not be
// made again for the next run's load (checked against dlt 1.33).
//
// SQL Server, Synapse, Snowflake, BigQuery and Databricks merge with MERGE.
// The PostgreSQL and MySQL families merge with UPDATE, DELETE and INSERT:
// MERGE is new in PostgreSQL 15 and absent from CockroachDB, Greenplum,
// YugabyteDB and MySQL. A target that does not exist yet is created by the
// first run with rows to insert. dlt runs upsert, replace-by-value and history
// (SCD type 2) itself; this helper closes history rows for change events.
import { mergeStrategy, type MergeOptions, type MergeStrategy } from "@/lib/etlMerge";

/** Strategies the helper runs (the rest are dlt's own). */
const HELPER_STRATEGIES: MergeStrategy[] = ["actions", "newer", "soft_delete", "custom"];

/** Does this database target merge through the helper, not dlt's own merge? */
export function usesWarehouseMerge(c: {
  type?: string;
  write_mode?: string;
  merge?: MergeOptions;
}): boolean {
  if (c.type !== "database" || c.write_mode !== "merge") return false;
  return HELPER_STRATEGIES.includes(mergeStrategy(c.merge));
}

/** Does this database target keep history from change events (dlt loads, the helper closes)? */
export function closesHistory(
  c: { type?: string; write_mode?: string; merge?: MergeOptions },
  cdc: boolean,
): boolean {
  return (
    cdc && c.type === "database" && c.write_mode === "merge" && mergeStrategy(c.merge) === "scd2"
  );
}

const PY = String.raw`
def _as_truthy(v):
    # A column that marks a row deleted: true, 1, yes, y, t, deleted.
    if v is None:
        return False
    try:
        if v != v:
            return False
    except Exception:
        pass
    if isinstance(v, str):
        return v.strip().lower() in ('1', '1.0', 'true', 't', 'yes', 'y', 'deleted', 'd')
    return bool(v)


def _cdc_latest(frame, keys):
    # Change events as a merge takes them: the latest event per key.
    f = frame
    if '_cdc_seq' in f.columns:
        f = f.sort_values('_cdc_seq', kind='stable')
    return f.drop_duplicates(subset=keys, keep='last')


def _merge_prepare(frame, o):
    # The run's rows as the merge takes them: one row per key (the last), a
    # marker on the rows that delete, and no change-event columns.
    f = frame
    marked = False
    if o.get('cdc') and '_cdc_deleted' in f.columns:
        f = _cdc_latest(f, o['keys'])
        f = f.assign(_as_deleted=f['_cdc_deleted'].map(_as_truthy).astype(bool))
        marked = True
    else:
        f = f.drop_duplicates(subset=o['keys'], keep='last')
        if o['strategy'] == 'soft_delete' and o.get('deleted_when'):
            f = f.assign(_as_deleted=f[o['deleted_when']].map(_as_truthy).astype(bool))
            marked = True
    f = f[[c for c in f.columns if not str(c).startswith('_cdc_')]]
    if o['strategy'] == 'soft_delete':
        f = f.assign(**{o['flag']: False})
    return f.reset_index(drop=True), marked


def _target_columns(pipe, table):
    # The target's columns, lowercased, as the database lists them; None when
    # there is no such table yet.
    with pipe.sql_client() as _sql:
        try:
            _q = _sql.execute_query('SELECT * FROM ' + _sql.make_qualified_table_name(table) + ' WHERE 1 = 0')
            _cur = _q.__enter__()
        except Exception as _e:
            print('[etl] merge: ' + table + ' not found (' + str(_e).splitlines()[0][:200] + ')')
            return None
        try:
            # dlt's cursors name their columns differently by client: the
            # SQLAlchemy one has no description, a DB-API one has.
            for _names in (lambda: _cur._get_columns(), lambda: [d[0] for d in _cur.description], lambda: [d[0] for d in _cur.native_cursor.description]):
                try:
                    return [str(n).lower() for n in _names()]
                except Exception:
                    continue
            raise RuntimeError('the columns of ' + table + ' could not be read')
        finally:
            _q.__exit__(None, None, None)


def _sql_type(d, kind):
    if kind == 'bool':
        return {'tsql': 'BIT', 'bigquery': 'BOOL'}.get(d, 'BOOLEAN')
    return {'tsql': 'DATETIME2', 'mysql': 'DATETIME(6)', 'postgres': 'TIMESTAMPTZ'}.get(d, 'TIMESTAMP')


def _add_column_sql(d, t, col, kind):
    ty = _sql_type(d, kind)
    if d == 'tsql':
        return 'ALTER TABLE ' + t + ' ADD ' + col + ' ' + ty + ';'
    if d == 'databricks':
        return 'ALTER TABLE ' + t + ' ADD COLUMNS (' + col + ' ' + ty + ')'
    return 'ALTER TABLE ' + t + ' ADD COLUMN ' + col + ' ' + ty


def _delete_where(d, t, cond):
    if d in ('tsql', 'mysql'):
        return 'DELETE _t FROM ' + t + ' AS _t WHERE ' + cond
    return 'DELETE FROM ' + t + ' AS _t WHERE ' + cond


def _update_where(d, t, assign, cond):
    if d == 'tsql':
        return 'UPDATE _t SET ' + assign + ' FROM ' + t + ' AS _t WHERE ' + cond
    return 'UPDATE ' + t + ' AS _t SET ' + assign + ' WHERE ' + cond


def _merge_plan(o, t, s, cols, q):
    # The statements one merge runs, in the target's SQL. cols: the staged
    # columns the target also has; o['nk']: the key names as dlt wrote them.
    d = o['dialect']
    true, false = ('1', '0') if d == 'tsql' else ('TRUE', 'FALSE')
    keys = o['nk']
    on = ' AND '.join('_t.' + q(k) + ' = _s.' + q(k) for k in keys)
    data = [c for c in cols if not c.startswith('_as_')]
    sets = [c for c in data if c not in keys]
    strategy = o['strategy']
    marked = o['marked']
    dm = q('_as_deleted')
    live = ('_s.' + dm + ' = ' + false) if marked else None
    gone = ('_s.' + dm + ' = ' + true) if marked else None
    exists = lambda cond: 'EXISTS (SELECT 1 FROM ' + s + ' AS _s WHERE ' + cond + ')'
    st = []
    if marked:
        if strategy == 'soft_delete':
            assign = q(o['flag']) + ' = ' + true
            if o.get('deleted_at'):
                assign += ', ' + q(o['deleted_at']) + ' = CURRENT_TIMESTAMP'
            st.append(_update_where(d, t, assign, exists(on + ' AND ' + gone)))
        else:
            st.append(_delete_where(d, t, exists(on + ' AND ' + gone)))
    matched, not_matched = (o['matched'], o['not_matched']) if strategy == 'actions' else ('update', 'insert')
    newer = None
    if strategy == 'newer':
        n = q(o['newer'])
        newer = '(_s.' + n + ' > _t.' + n + ' OR _t.' + n + ' IS NULL)'
    ins_cols = ', '.join(q(c) for c in data)
    ins_vals = ', '.join('_s.' + q(c) for c in data)
    if d in ('tsql', 'snowflake', 'bigquery', 'databricks'):
        src = ('(SELECT * FROM ' + s + ' AS _x WHERE _x.' + dm + ' = ' + false + ')') if marked else s
        parts = ['MERGE INTO ' + t + ' AS _t USING ' + src + ' AS _s ON (' + on + ')']
        if matched == 'update' and sets:
            parts.append('WHEN MATCHED' + (' AND ' + newer if newer else '') + ' THEN UPDATE SET ' + ', '.join(q(c) + ' = _s.' + q(c) for c in sets))
        elif matched == 'delete':
            parts.append('WHEN MATCHED THEN DELETE')
        if not_matched == 'insert':
            parts.append('WHEN NOT MATCHED THEN INSERT (' + ins_cols + ') VALUES (' + ins_vals + ')')
        if len(parts) > 1:
            st.append(' '.join(parts))
    else:
        # Which run rows match is fixed first, so a row this merge deletes or
        # inserts never counts twice.
        mk = q('_as_matched')
        st.append('UPDATE ' + s + ' AS _s SET ' + mk + ' = ' + true + ' WHERE EXISTS (SELECT 1 FROM ' + t + ' AS _t WHERE ' + on + ')')
        conds = ['_s.' + mk + ' = ' + true] + ([live] if live else []) + ([newer] if newer else [])
        if matched == 'update' and sets:
            if d == 'mysql':
                st.append('UPDATE ' + t + ' AS _t JOIN ' + s + ' AS _s ON ' + on + ' SET ' + ', '.join('_t.' + q(c) + ' = _s.' + q(c) for c in sets) + ' WHERE ' + ' AND '.join(conds))
            else:
                st.append('UPDATE ' + t + ' AS _t SET ' + ', '.join(q(c) + ' = _s.' + q(c) for c in sets) + ' FROM ' + s + ' AS _s WHERE ' + on + ' AND ' + ' AND '.join(conds))
        elif matched == 'delete':
            st.append(_delete_where(d, t, exists(on + ' AND ' + ' AND '.join(conds))))
        if not_matched == 'insert':
            st.append('INSERT INTO ' + t + ' (' + ins_cols + ') SELECT ' + ins_vals + ' FROM ' + s + ' AS _s WHERE ' + ' AND '.join(['_s.' + mk + ' = ' + false] + ([live] if live else [])))
    if d == 'tsql':
        st = [x + ';' for x in st]
    return st


def _split_sql(sql):
    # Statements, split on the semicolons outside quotes and comments.
    out, cur, i, n = [], '', 0, len(sql)
    while i < n:
        ch, two = sql[i], sql[i:i + 2]
        if two == '--':
            j = sql.find('\n', i)
            j = n if j < 0 else j
            cur += sql[i:j]; i = j
        elif two == '/*':
            j = sql.find('*/', i + 2)
            j = n if j < 0 else j + 2
            cur += sql[i:j]; i = j
        elif ch in ("'", '"', '${"`"}'):
            j = i + 1
            while j < n:
                if sql[j] == ch and j + 1 < n and sql[j + 1] == ch:
                    j += 2
                elif sql[j] == ch:
                    break
                else:
                    j += 1
            cur += sql[i:j + 1]; i = j + 1
        elif ch == ';':
            if cur.strip():
                out.append(cur.strip())
            cur = ''; i += 1
        else:
            cur += ch; i += 1
    if cur.strip():
        out.append(cur.strip())
    return out


def _run_statements(_sql, stmts):
    # In one transaction where the client has them; one by one where not.
    try:
        tx = _sql.begin_transaction()
        tx.__enter__()
    except Exception:
        tx = None
    if tx is None:
        for x in stmts:
            _sql.execute_sql(x)
        return
    ok = False
    try:
        for x in stmts:
            _sql.execute_sql(x)
        ok = True
    finally:
        if ok:
            tx.__exit__(None, None, None)
        else:
            import sys
            tx.__exit__(*sys.exc_info())


def _merge_into(pipe, frame, table, stage, o):
    # Merge as the target says: this run's rows into a staging table next to
    # the target, the statements in its SQL, the staging table emptied.
    import re
    import dlt
    from dlt.common.normalizers.naming.snake_case import NamingConvention
    _n = NamingConvention().normalize_identifier
    label = o['label']
    custom = o['strategy'] == 'custom'
    if not custom:
        missing = [k for k in o['keys'] if k not in frame.columns]
        if missing:
            raise RuntimeError('Target "' + label + '": the rows to merge have no ' + ', '.join(missing) + ' column, which its key needs. Nothing was loaded.')
    f, marked = (frame, False) if custom else _merge_prepare(frame, o)
    o = dict(o, marked=marked, nk=[_n(k) for k in o['keys']])
    for k in ('flag', 'deleted_at', 'newer'):
        if o.get(k):
            o[k] = _n(o[k])
    if o['strategy'] == 'soft_delete':
        f = f.rename(columns={c: _n(c) for c in f.columns})
    d = o['dialect']
    if d in ('postgres', 'mysql') and not custom:
        f = f.assign(_as_matched=False)
    tcols = _target_columns(pipe, table)
    if tcols is None:
        if custom:
            raise RuntimeError('Target "' + label + '": its SQL needs ' + table + ' to exist. Run once with write mode Append, or create the table in the database.')
        live = f[~f['_as_deleted']] if marked else f
        live = live[[c for c in live.columns if not str(c).startswith('_as_')]]
        if o['strategy'] == 'actions' and o['not_matched'] != 'insert':
            print('[etl] merge: ' + table + ' does not exist and new rows are skipped: nothing to do')
            return
        if len(live.index):
            pipe.run(dlt.resource(live.to_dict('records'), name=table, write_disposition='append'))
        print('[etl] merge: ' + table + ' did not exist; created with ' + str(len(live)) + ' row(s)')
        return
    if not custom:
        lacking = [k for k in o['nk'] if k.lower() not in tcols]
        if lacking:
            raise RuntimeError('Target "' + label + '": ' + table + ' has no column ' + ', '.join(lacking) + ' to match rows on.')
    if o['strategy'] == 'soft_delete':
        with pipe.sql_client() as _sql:
            _t = _sql.make_qualified_table_name(table)
            for name, kind in ((o['flag'], 'bool'), (o.get('deleted_at'), 'ts')):
                if name and name.lower() not in tcols:
                    _sql.execute_sql(_add_column_sql(d, _t, _sql.escape_column_name(name), kind))
                    tcols.append(name.lower())
    pipe.run(dlt.resource(f.to_dict('records'), name=stage, write_disposition='replace'))
    with pipe.sql_client() as _sql:
        _t = _sql.make_qualified_table_name(table)
        _s = _sql.make_qualified_table_name(stage)
        q = _sql.escape_column_name
        try:
            if custom:
                stmts = []
                for x in _split_sql(o['custom']):
                    x = re.sub(r'\{\{\s*target\s*\}\}', lambda _m: _t, x, flags=re.I)
                    x = re.sub(r'\{\{\s*source\s*\}\}', lambda _m: _s, x, flags=re.I)
                    stmts.append(x + (';' if d == 'tsql' else ''))
            else:
                cols = [c for c in pipe.default_schema.get_table_columns(stage) if c.lower() in tcols]
                stmts = _merge_plan(o, _t, _s, cols, q)
            _run_statements(_sql, stmts)
            print('[etl] merge: ' + str(len(f)) + ' row(s) merged into ' + table + ' (' + o['strategy'] + ')')
        finally:
            _sql.execute_sql('DELETE FROM ' + _s + ' WHERE 1 = 1' + (';' if d == 'tsql' else ''))


def _cdc_split(frame, keys):
    # Change events for a history table: the live rows to version, and the
    # keys whose latest event is a delete. A quiet run has no rows, and may
    # carry only the change-event columns.
    if not len(frame.index):
        return frame.iloc[0:0], frame.iloc[0:0]
    missing = [k for k in keys if k not in frame.columns]
    if missing:
        raise RuntimeError('The change events have no ' + ', '.join(missing) + ' column, which the history key needs. Nothing was loaded.')
    f = _cdc_latest(frame, keys)
    if '_cdc_deleted' in f.columns:
        gone = f['_cdc_deleted'].map(_as_truthy).astype(bool)
    else:
        gone = f[keys[0]].map(lambda _x: False).astype(bool)
    live = f[~gone]
    live = live[[c for c in live.columns if not str(c).startswith('_cdc_')]]
    return live.reset_index(drop=True), f[gone][keys].reset_index(drop=True)

def _history_close(pipe, gone, table, stage, o):
    # History from change events: a delete closes its key's current row.
    import dlt
    from dlt.common.normalizers.naming.snake_case import NamingConvention
    _n = NamingConvention().normalize_identifier
    if not len(gone.index):
        return
    d = o['dialect']
    nk = [_n(k) for k in o['keys']]
    vt = _n(o['valid_to'])
    pipe.run(dlt.resource(gone.to_dict('records'), name=stage, write_disposition='replace'))
    with pipe.sql_client() as _sql:
        _t = _sql.make_qualified_table_name(table)
        _s = _sql.make_qualified_table_name(stage)
        q = _sql.escape_column_name
        on = ' AND '.join('_t.' + q(k) + ' = _s.' + q(k) for k in nk)
        cond = '_t.' + q(vt) + ' IS NULL AND EXISTS (SELECT 1 FROM ' + _s + ' AS _s WHERE ' + on + ')'
        try:
            _run_statements(_sql, [_update_where(d, _t, q(vt) + ' = CURRENT_TIMESTAMP', cond) + (';' if d == 'tsql' else '')])
            print('[etl] merge: ' + str(len(gone)) + ' deleted key(s) closed in ' + table)
        finally:
            _sql.execute_sql('DELETE FROM ' + _s + ' WHERE 1 = 1' + (';' if d == 'tsql' else ''))
`;

/** The run-time helper, emitted once when a target needs it. */
export const WAREHOUSE_MERGE_PY: string[] = PY.split("\n");
