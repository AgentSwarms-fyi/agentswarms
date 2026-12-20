// Pipeline targets dlt has no destination for here: ClickHouse (over HTTP,
// the connection's own address), Redshift (through the Data API: the
// connection holds keys, not a SQL endpoint), Trino and Athena. Each loads
// with the client the readers use (src/utils/etl/readers.ts), creates the
// schema and the table when they are missing, adds the columns a run brings,
// and runs every merge strategy in the system's own SQL:
//
// - Redshift: the run's rows go to a staging table, then the statements run
//   as one Data API batch, which is one transaction.
// - Trino and Athena: staged the same way, then MERGE (Iceberg tables take
//   MERGE, UPDATE and DELETE; other table formats take append only).
// - ClickHouse: no MERGE, and no UPDATE that reads another table. The rows a
//   merge touches are read, their new versions worked out here, and the old
//   ones deleted before the new go in. ClickHouse has no transactions, so a
//   run that fails between the two re-reads from the same cursor next time
//   (the cursor moves only after a load succeeds) and puts the rows back.
//
// Column names are written as the editor shows them for a database:
// lowercase snake_case (dltName in src/lib/etlMerge.ts).
import type { WarehouseProvider } from "@/utils/warehouse/types";
import { READER_REQUIREMENTS } from "./readers";

export type SqlWriter = "clickhouse" | "redshift" | "trino" | "athena" | "oracle";

/** The writer a provider's loads go through; null: dlt (SQLAlchemy or native). */
export function sqlWriterFor(provider: string | undefined): SqlWriter | null {
  switch (provider as WarehouseProvider) {
    case "clickhouse":
    case "redshift":
    case "trino":
    case "athena":
    case "oracle":
      return provider as SqlWriter;
    default:
      return null;
  }
}

/** The Python packages a writer needs in the sandbox: its reader's client. */
export const SQL_WRITER_REQUIREMENTS: Record<SqlWriter, string[]> = {
  clickhouse: READER_REQUIREMENTS.clickhouse,
  redshift: READER_REQUIREMENTS.redshift,
  trino: READER_REQUIREMENTS.trino,
  athena: READER_REQUIREMENTS.athena,
  oracle: READER_REQUIREMENTS.oracle,
};

const PY = String.raw`
_W_TYPES = {
    'redshift': {'int': 'BIGINT', 'float': 'DOUBLE PRECISION', 'bool': 'BOOLEAN', 'ts': 'TIMESTAMP', 'tstz': 'TIMESTAMPTZ', 'date': 'DATE', 'dec': 'DECIMAL(38,9)', 'str': 'VARCHAR(65535)'},
    'trino': {'int': 'BIGINT', 'float': 'DOUBLE', 'bool': 'BOOLEAN', 'ts': 'TIMESTAMP(6)', 'tstz': 'TIMESTAMP(6) WITH TIME ZONE', 'date': 'DATE', 'dec': 'DECIMAL(38,9)', 'str': 'VARCHAR'},
    'athena': {'int': 'bigint', 'float': 'double', 'bool': 'boolean', 'ts': 'timestamp', 'tstz': 'timestamp', 'date': 'date', 'dec': 'decimal(38,9)', 'str': 'string'},
    'clickhouse': {'int': 'Int64', 'float': 'Float64', 'bool': 'Bool', 'ts': 'DateTime64(6)', 'tstz': "DateTime64(6, 'UTC')", 'date': 'Date32', 'dec': 'Decimal(38, 9)', 'str': 'String'},
    # NUMBER(1) for a boolean: BOOLEAN is new in 23ai, and 19c is common.
    # A time zone is converted to UTC; a TIMESTAMP holds it.
    'oracle': {'int': 'NUMBER(19)', 'float': 'BINARY_DOUBLE', 'bool': 'NUMBER(1)', 'ts': 'TIMESTAMP(6)', 'tstz': 'TIMESTAMP(6)', 'date': 'DATE', 'dec': 'NUMBER(38,9)', 'str': 'VARCHAR2(4000)'},
}


def _w_name(n):
    # A column as the editor names it for a database: lowercase snake_case.
    # The writer's own columns keep their names.
    import re
    s = str(n)
    if s.startswith('_cdc_') or s.startswith('_as_') or s == '_row_hash':
        return s
    t = re.sub(r'([a-z0-9])([A-Z])', r'\1_\2', s).lower()
    t = re.sub(r'[^a-z0-9_]+', '_', t).strip('_')
    return t or s


def _w_kind(s):
    import pandas as pd
    from pandas.api import types as pt
    if pt.is_bool_dtype(s):
        return 'bool'
    if pt.is_integer_dtype(s):
        return 'int'
    if pt.is_float_dtype(s):
        return 'float'
    if isinstance(s.dtype, pd.DatetimeTZDtype):
        return 'tstz'
    if pt.is_datetime64_any_dtype(s):
        return 'ts'
    k = pd.api.types.infer_dtype(s, skipna=True)
    return {'boolean': 'bool', 'integer': 'int', 'floating': 'float', 'mixed-integer-float': 'float',
            'decimal': 'dec', 'date': 'date', 'datetime': 'ts', 'datetime64': 'ts'}.get(k, 'str')


def _w_q(d, n):
    if d == 'clickhouse':
        return '${"`"}' + str(n).replace('\\', '\\\\').replace('${"`"}', '\\${"`"}') + '${"`"}'
    return '"' + str(n).replace('"', '""') + '"'


def _w_ts(d, ts):
    # One moment for a whole merge, as a literal: a closed version's end is
    # its successor's start.
    txt = ts.strftime('%Y-%m-%d %H:%M:%S.%f')
    if d == 'clickhouse':
        return "toDateTime64('" + txt + "', 6)"
    if d == 'redshift':
        return "CAST('" + txt + "' AS TIMESTAMP)"
    return "TIMESTAMP '" + txt + "'"


def _w_lit(d, v, kind):
    # A value as a SQL literal, for the systems loaded by INSERT … VALUES.
    import math
    import json
    import pandas as pd
    if v is None:
        return 'NULL'
    try:
        if pd.isna(v):
            return 'NULL'
    except (TypeError, ValueError):
        pass
    if kind == 'bool':
        return 'TRUE' if bool(v) else 'FALSE'
    if kind == 'int':
        return str(int(v))
    if kind == 'float':
        x = float(v)
        if math.isinf(x) or math.isnan(x):
            return 'NULL'
        r = repr(x)
        # 1.0 is a decimal to Trino; with an exponent it is a double everywhere.
        return r if ('e' in r or 'E' in r) else r + 'E0'
    if kind == 'dec':
        return str(v)
    if kind in ('ts', 'tstz'):
        ts = pd.Timestamp(v)
        if ts.tzinfo is not None:
            ts = ts.tz_convert('UTC').tz_localize(None)
        txt = ts.strftime('%Y-%m-%d %H:%M:%S.%f')
        if d == 'redshift':
            return "CAST('" + txt + ("+00' AS TIMESTAMPTZ)" if kind == 'tstz' else "' AS TIMESTAMP)")
        if d == 'trino' and kind == 'tstz':
            return "TIMESTAMP '" + txt + " UTC'"
        return "TIMESTAMP '" + txt + "'"
    if kind == 'date':
        txt = pd.Timestamp(v).strftime('%Y-%m-%d')
        return ("CAST('" + txt + "' AS DATE)") if d == 'redshift' else ("DATE '" + txt + "'")
    s = json.dumps(v, default=str, ensure_ascii=False) if isinstance(v, (dict, list)) else str(v)
    s = "'" + s.replace('\x00', '').replace("'", "''") + "'"
    if d == 'redshift' and '\\' in s:
        # Redshift may read a backslash in a literal as an escape; CHR(92) is
        # a backslash whichever way it reads.
        s = '(' + "' || CHR(92) || '".join(s.split('\\')) + ')'
    return s


def _w_hash(f, cols):
    # A version's fingerprint for history: a changed row is a new version.
    import hashlib
    import json
    import pandas as pd
    out = []
    for row in f[sorted(cols)].itertuples(index=False, name=None):
        vals = []
        for x in row:
            try:
                na = x is None or bool(pd.isna(x))
            except (TypeError, ValueError):
                na = False
            vals.append(None if na else str(x))
        out.append(hashlib.md5(json.dumps(vals, ensure_ascii=False).encode('utf-8')).hexdigest())
    return out


def _w_open(kind, c, o):
    w = {'d': kind, 'c': c, 'q': lambda n: _w_q(kind, n)}
    q = w['q']
    if kind == 'trino':
        cat = c.get('catalog')
        if not cat:
            raise RuntimeError('Target "' + o['label'] + '": the Trino connection names no catalog to write to. Set one on the connection; an Iceberg catalog takes every write mode.')
        w['qual'] = lambda sch, t: q(cat) + '.' + q(sch) + '.' + q(t)
        w['con'] = _trino_conn(c)
    elif kind == 'athena':
        from pyathena import connect
        w['qual'] = lambda sch, t: q(sch) + '.' + q(t)
        w['con'] = connect(**_athena_kw(c))
    elif kind == 'redshift':
        w['qual'] = lambda sch, t: q(sch) + '.' + q(t)
        w['rd'] = _rs_client(c)
    elif kind == 'oracle':
        w['qual'] = lambda sch, t: q(sch) + '.' + q(t)
        w['con'] = _ora_conn(c)
    else:
        w['qual'] = lambda sch, t: q(sch) + '.' + q(t)
        w['cl'] = _ch_client(c)
    return w


def _w_run(w, stmts):
    # In order. On Redshift each batch of up to 40 is one transaction.
    d = w['d']
    if not stmts:
        return
    if d == 'oracle':
        # One transaction for the lot (DDL commits on its own, as Oracle does).
        cur = w['con'].cursor()
        try:
            for x in stmts:
                cur.execute(x)
            w['con'].commit()
        except Exception:
            w['con'].rollback()
            raise
        return
    if d == 'redshift':
        rd, c = w['rd'], w['c']
        for i in range(0, len(stmts), 40):
            part = stmts[i:i + 40]
            if len(part) == 1:
                sid = rd.execute_statement(**dict(_rs_req(c), Sql=part[0]))['Id']
            else:
                sid = rd.batch_execute_statement(**dict(_rs_req(c), Sqls=part))['Id']
            _rs_wait(rd, sid)
        return
    for x in stmts:
        if d == 'clickhouse':
            w['cl'].command(x, settings={'mutations_sync': 2, 'allow_nondeterministic_mutations': 1})
        else:
            cur = w['con'].cursor()
            cur.execute(x)
            if d == 'trino':
                cur.fetchall()


def _w_columns(w, sch, t):
    # The table's columns, lowercased; None when there is no such table.
    d, c = w['d'], w['c']
    if d == 'oracle':
        cur = w['con'].cursor()
        cur.execute('SELECT column_name FROM all_tab_columns WHERE owner = :s AND table_name = :t ORDER BY column_id', {'s': sch, 't': t})
        return [str(x[0]).lower() for x in cur.fetchall()] or None
    if d == 'clickhouse':
        r = w['cl'].query('SELECT name FROM system.columns WHERE database = {d:String} AND table = {t:String} ORDER BY position', parameters={'d': sch, 't': t})
        names = [str(x[0]) for x in r.result_rows]
    else:
        if d == 'redshift':
            f = _read_redshift(c, 'SELECT column_name FROM information_schema.columns WHERE table_schema = :s AND table_name = :t ORDER BY ordinal_position', {'s': sch, 't': t})
        elif d == 'trino':
            f = _read_trino(c, 'SELECT column_name FROM ' + w['q'](c['catalog']) + '.information_schema.columns WHERE table_schema = ? AND table_name = ? ORDER BY ordinal_position', {'s': sch, 't': t})
        else:
            f = _read_athena(c, 'SELECT column_name FROM information_schema.columns WHERE table_schema = %(s)s AND table_name = %(t)s ORDER BY ordinal_position', {'s': sch, 't': t})
        names = [str(x) for x in f.iloc[:, 0]] if len(f.columns) else []
    return [n.lower() for n in names] or None


def _w_create(w, sch, t, cols, keys, loc):
    d, q = w['d'], w['q']
    ty = _W_TYPES[d]
    if d == 'athena':
        defs = ', '.join('${"`"}' + n + '${"`"} ' + ty[k] for n, k in cols)
        return ['CREATE DATABASE IF NOT EXISTS ${"`"}' + sch + '${"`"}',
                'CREATE TABLE IF NOT EXISTS ${"`"}' + sch + '${"`"}.${"`"}' + t + '${"`"} (' + defs + ") LOCATION '" + loc + "' TBLPROPERTIES ('table_type'='ICEBERG')"]
    qt = w['qual'](sch, t)
    if d == 'oracle':
        # A schema is a user: it must exist already.
        return ['CREATE TABLE ' + qt + ' (' + ', '.join(q(n) + ' ' + ty[k] for n, k in cols) + ')']
    if d == 'clickhouse':
        keep = set(keys)
        defs = ', '.join(q(n) + ' ' + (ty[k] if n in keep else 'Nullable(' + ty[k] + ')') for n, k in cols)
        order = ('(' + ', '.join(q(k) for k in keys) + ')') if keys else 'tuple()'
        return ['CREATE DATABASE IF NOT EXISTS ' + q(sch), 'CREATE TABLE IF NOT EXISTS ' + qt + ' (' + defs + ') ENGINE = MergeTree ORDER BY ' + order]
    defs = ', '.join(q(n) + ' ' + ty[k] for n, k in cols)
    schema = (q(w['c']['catalog']) + '.' if d == 'trino' else '') + q(sch)
    return ['CREATE SCHEMA IF NOT EXISTS ' + schema, 'CREATE TABLE IF NOT EXISTS ' + qt + ' (' + defs + ')']


def _w_drop(w, sch, t):
    if w['d'] == 'oracle':
        # No IF EXISTS before 23ai: ORA-00942 (no such table) is fine.
        return "BEGIN EXECUTE IMMEDIATE 'DROP TABLE " + w['qual'](sch, t) + " PURGE'; EXCEPTION WHEN OTHERS THEN IF SQLCODE != -942 THEN RAISE; END IF; END;"
    if w['d'] == 'athena':
        return 'DROP TABLE IF EXISTS ${"`"}' + sch + '${"`"}.${"`"}' + t + '${"`"}'
    return 'DROP TABLE IF EXISTS ' + w['qual'](sch, t)


def _w_add(w, sch, t, n, k):
    d, q = w['d'], w['q']
    ty = _W_TYPES[d][k]
    if d == 'athena':
        return 'ALTER TABLE ${"`"}' + sch + '${"`"}.${"`"}' + t + '${"`"} ADD COLUMNS (${"`"}' + n + '${"`"} ' + ty + ')'
    if d == 'oracle':
        return 'ALTER TABLE ' + w['qual'](sch, t) + ' ADD (' + q(n) + ' ' + ty + ')'
    if d == 'clickhouse':
        return 'ALTER TABLE ' + w['qual'](sch, t) + ' ADD COLUMN IF NOT EXISTS ' + q(n) + ' Nullable(' + ty + ')'
    return 'ALTER TABLE ' + w['qual'](sch, t) + ' ADD COLUMN ' + q(n) + ' ' + ty


def _w_ensure(w, sch, t, cols, keys, loc, have):
    # The table as this run needs it: made when missing, given the columns
    # it lacks. Returns its columns.
    if have is None:
        _w_run(w, _w_create(w, sch, t, cols, keys, loc))
        print('[etl] ' + sch + '.' + t + ' created')
        return [n for n, _ in cols]
    for n, k in cols:
        if n.lower() not in have:
            _w_run(w, [_w_add(w, sch, t, n, k)])
            have.append(n.lower())
            print('[etl] ' + sch + '.' + t + ': column ' + n + ' added')
    return have


def _w_insert(w, sch, t, f, kinds):
    d = w['d']
    if not len(f.index):
        return
    if d == 'clickhouse':
        w['cl'].insert_df(table=t, df=f, database=sch)
        return
    if d == 'oracle':
        _w_ora_insert(w, sch, t, f, kinds)
        return
    q = w['q']
    head = 'INSERT INTO ' + w['qual'](sch, t) + ' (' + ', '.join(q(n) for n in f.columns) + ') VALUES '
    # Each system's longest statement: the Data API takes 100 KB, Athena 256 KB.
    limit = {'redshift': 90000, 'athena': 240000}.get(d, 900000)
    ks = [kinds[n] for n in f.columns]
    stmts, buf, size = [], [], len(head)
    for row in f.itertuples(index=False, name=None):
        v = '(' + ', '.join(_w_lit(d, x, k) for x, k in zip(row, ks)) + ')'
        b = len(v.encode('utf-8')) + 2
        if buf and size + b > limit:
            stmts.append(head + ', '.join(buf))
            buf, size = [], len(head)
        buf.append(v)
        size += b
    if buf:
        stmts.append(head + ', '.join(buf))
    if d == 'redshift':
        _w_run(w, stmts)
    else:
        for x in stmts:
            _w_run(w, [x])


def _w_stage(w, sch, stage, f, kinds, loc):
    # This run's rows beside the target, in a table of their own.
    _w_run(w, [_w_drop(w, sch, stage)])
    _w_run(w, _w_create(w, sch, stage, [(x, kinds[x]) for x in f.columns], [], loc))
    _w_insert(w, sch, stage, f, kinds)


def _w_plan(w, o, mode, strategy, t, tn, s, data, ts):
    # The statements one load runs: Redshift's form, or MERGE (Trino, Athena).
    d, q = w['d'], w['q']
    cols = ', '.join(q(x) for x in data)
    scols = ', '.join('_s.' + q(x) for x in data)
    if mode == 'append':
        return ['INSERT INTO ' + t + ' (' + cols + ') SELECT ' + cols + ' FROM ' + s]
    if mode == 'replace':
        return ['DELETE FROM ' + t, 'INSERT INTO ' + t + ' (' + cols + ') SELECT ' + cols + ' FROM ' + s]
    if strategy == 'custom':
        import re
        out = []
        for x in _split_sql(o['custom']):
            x = re.sub(r'\{\{\s*target\s*\}\}', lambda _m: t, x, flags=re.I)
            x = re.sub(r'\{\{\s*source\s*\}\}', lambda _m: s, x, flags=re.I)
            out.append(x)
        return out
    rs = d == 'redshift'
    TS = _w_ts(d, ts)
    keys = o['nk']
    on = ' AND '.join('_t.' + q(k) + ' = _s.' + q(k) for k in keys)
    if strategy == 'replace_by':
        rb = o['replace_by']
        distinct = '(SELECT DISTINCT ' + ', '.join(q(x) for x in rb) + ' FROM ' + s + ')'
        if rs:
            gone = 'DELETE FROM ' + t + ' USING ' + distinct + ' AS _s WHERE ' + ' AND '.join(q(tn) + '.' + q(x) + ' = _s.' + q(x) for x in rb)
        else:
            gone = 'MERGE INTO ' + t + ' AS _t USING ' + distinct + ' AS _s ON (' + ' AND '.join('_t.' + q(x) + ' = _s.' + q(x) for x in rb) + ') WHEN MATCHED THEN DELETE'
        return [gone, 'INSERT INTO ' + t + ' (' + cols + ') SELECT ' + cols + ' FROM ' + s]
    marked = o['marked']
    dm = '_s.' + q('_as_deleted')
    if strategy == 'scd2':
        vf, vt, h = q(o['valid_from']), q(o['valid_to']), q('_row_hash')
        changed = '(_t.' + h + ' IS NULL OR _t.' + h + ' <> _s.' + h + (' OR ' + dm + ' = TRUE' if marked else '') + ')'
        st = []
        if rs:
            st.append('UPDATE ' + t + ' AS _t SET ' + vt + ' = ' + TS + ' FROM ' + s + ' AS _s WHERE ' + on + ' AND _t.' + vt + ' IS NULL AND ' + changed)
        else:
            st.append('MERGE INTO ' + t + ' AS _t USING ' + s + ' AS _s ON (' + on + ' AND _t.' + vt + ' IS NULL) WHEN MATCHED AND ' + changed + ' THEN UPDATE SET ' + vt + ' = ' + TS)
        if o.get('close_missing'):
            # A full extract: a current row the run does not bring is closed.
            missing = ('(SELECT DISTINCT ' + ', '.join('_c.' + q(k) for k in keys) + ' FROM ' + t + ' AS _c LEFT JOIN ' + s + ' AS _s ON '
                       + ' AND '.join('_c.' + q(k) + ' = _s.' + q(k) for k in keys) + ' WHERE _c.' + vt + ' IS NULL AND _s.' + q(keys[0]) + ' IS NULL)')
            onm = ' AND '.join('_t.' + q(k) + ' = _m.' + q(k) for k in keys)
            if rs:
                st.append('UPDATE ' + t + ' AS _t SET ' + vt + ' = ' + TS + ' FROM ' + missing + ' AS _m WHERE ' + onm + ' AND _t.' + vt + ' IS NULL')
            else:
                st.append('MERGE INTO ' + t + ' AS _t USING ' + missing + ' AS _m ON (' + onm + ' AND _t.' + vt + ' IS NULL) WHEN MATCHED THEN UPDATE SET ' + vt + ' = ' + TS)
        current = '(SELECT ' + ', '.join(q(k) for k in keys) + ' FROM ' + t + ' WHERE ' + vt + ' IS NULL)'
        st.append('INSERT INTO ' + t + ' (' + cols + ', ' + vf + ', ' + vt + ') SELECT ' + scols + ', ' + TS + ', CAST(NULL AS ' + _W_TYPES[d]['ts'] + ') FROM ' + s
                  + ' AS _s LEFT JOIN ' + current + ' AS _c ON ' + ' AND '.join('_c.' + q(k) + ' = _s.' + q(k) for k in keys)
                  + ' WHERE _c.' + q(keys[0]) + ' IS NULL' + (' AND ' + dm + ' = FALSE' if marked else ''))
        return st
    matched, not_matched = (o['matched'], o['not_matched']) if strategy == 'actions' else ('update', 'insert')
    sets = [x for x in data if x not in keys]
    newer = None
    if strategy == 'newer':
        n = q(o['newer'])
        newer = '(_s.' + n + ' > _t.' + n + ' OR _t.' + n + ' IS NULL)'
    flag_set = None
    if strategy == 'soft_delete':
        flag_set = q(o['flag']) + ' = TRUE' + ((', ' + q(o['deleted_at']) + ' = ' + TS) if o.get('deleted_at') else '')
    if rs:
        mk = '_s.' + q('_as_matched')
        ont = ' AND '.join(q(tn) + '.' + q(k) + ' = _s.' + q(k) for k in keys)
        # Which run rows match is fixed first, so a row this merge deletes or
        # inserts never counts twice.
        st = ['UPDATE ' + s + ' AS _s SET ' + q('_as_matched') + ' = TRUE FROM ' + t + ' AS _t WHERE ' + on]
        if marked:
            if flag_set:
                st.append('UPDATE ' + t + ' AS _t SET ' + flag_set + ' FROM ' + s + ' AS _s WHERE ' + on + ' AND ' + dm + ' = TRUE')
            else:
                st.append('DELETE FROM ' + t + ' USING ' + s + ' AS _s WHERE ' + ont + ' AND ' + dm + ' = TRUE')
        conds = [mk + ' = TRUE'] + ([dm + ' = FALSE'] if marked else []) + ([newer] if newer else [])
        if matched == 'update' and sets:
            st.append('UPDATE ' + t + ' AS _t SET ' + ', '.join(q(x) + ' = _s.' + q(x) for x in sets) + ' FROM ' + s + ' AS _s WHERE ' + on + ' AND ' + ' AND '.join(conds))
        elif matched == 'delete':
            st.append('DELETE FROM ' + t + ' USING ' + s + ' AS _s WHERE ' + ont + ' AND ' + ' AND '.join(conds))
        if not_matched == 'insert':
            st.append('INSERT INTO ' + t + ' (' + cols + ') SELECT ' + scols + ' FROM ' + s + ' AS _s WHERE ' + ' AND '.join([mk + ' = FALSE'] + ([dm + ' = FALSE'] if marked else [])))
        return st
    clauses = []
    if marked:
        clauses.append('WHEN MATCHED AND ' + dm + ' THEN ' + ('UPDATE SET ' + flag_set if flag_set else 'DELETE'))
    if matched == 'update' and sets:
        clauses.append('WHEN MATCHED' + (' AND ' + newer if newer else '') + ' THEN UPDATE SET ' + ', '.join(q(x) + ' = _s.' + q(x) for x in sets))
    elif matched == 'delete':
        clauses.append('WHEN MATCHED THEN DELETE')
    if not_matched == 'insert':
        clauses.append('WHEN NOT MATCHED' + (' AND NOT ' + dm if marked else '') + ' THEN INSERT (' + cols + ') VALUES (' + scols + ')')
    return ['MERGE INTO ' + t + ' AS _t USING ' + s + ' AS _s ON (' + on + ') ' + ' '.join(clauses)] if clauses else []


def _w_py(v, kind):
    # A value as python-oracledb binds it.
    import json
    import math
    import pandas as pd
    if v is None:
        return None
    try:
        if pd.isna(v):
            return None
    except (TypeError, ValueError):
        pass
    if kind == 'bool':
        return 1 if bool(v) else 0
    if kind == 'int':
        return int(v)
    if kind == 'float':
        x = float(v)
        return None if math.isnan(x) else x
    if kind in ('ts', 'tstz'):
        ts = pd.Timestamp(v)
        if ts.tzinfo is not None:
            ts = ts.tz_convert('UTC').tz_localize(None)
        return ts.to_pydatetime()
    if kind == 'date':
        return pd.Timestamp(v).to_pydatetime()
    if kind == 'dec':
        return v
    return json.dumps(v, default=str, ensure_ascii=False) if isinstance(v, (dict, list)) else str(v)


def _w_ora_insert(w, sch, t, f, kinds):
    # Array binding: one round trip per 5,000 rows, values never in the SQL.
    import oracledb
    q = w['q']
    cols = list(f.columns)
    sql = 'INSERT INTO ' + w['qual'](sch, t) + ' (' + ', '.join(q(n) for n in cols) + ') VALUES (' + ', '.join(':' + str(i + 1) for i in range(len(cols))) + ')'
    types = {'int': oracledb.DB_TYPE_NUMBER, 'bool': oracledb.DB_TYPE_NUMBER, 'dec': oracledb.DB_TYPE_NUMBER,
             'float': oracledb.DB_TYPE_BINARY_DOUBLE, 'ts': oracledb.DB_TYPE_TIMESTAMP, 'tstz': oracledb.DB_TYPE_TIMESTAMP,
             'date': oracledb.DB_TYPE_DATE, 'str': 4000}
    ks = [kinds[c] for c in cols]
    rows = [tuple(_w_py(x, k) for x, k in zip(r, ks)) for r in f.itertuples(index=False, name=None)]
    cur = w['con'].cursor()
    try:
        for i in range(0, len(rows), 5000):
            cur.setinputsizes(*[types[k] for k in ks])
            cur.executemany(sql, rows[i:i + 5000])
        w['con'].commit()
    except Exception:
        w['con'].rollback()
        raise


def _w_plan_ora(w, o, mode, strategy, t, s, data, ts):
    # Oracle's statements: aliases may not start with an underscore, MERGE
    # takes no AS and one WHEN MATCHED, a boolean is 1 or 0.
    q = w['q']
    cols = ', '.join(q(x) for x in data)
    scols = ', '.join('sr.' + q(x) for x in data)
    TS = "TIMESTAMP '" + ts.strftime('%Y-%m-%d %H:%M:%S.%f') + "'"
    if mode == 'append':
        return ['INSERT INTO ' + t + ' (' + cols + ') SELECT ' + cols + ' FROM ' + s]
    if mode == 'replace':
        return ['DELETE FROM ' + t, 'INSERT INTO ' + t + ' (' + cols + ') SELECT ' + cols + ' FROM ' + s]
    if strategy == 'custom':
        import re
        out = []
        for x in _split_sql(o['custom']):
            x = re.sub(r'\{\{\s*target\s*\}\}', lambda _m: t, x, flags=re.I)
            x = re.sub(r'\{\{\s*source\s*\}\}', lambda _m: s, x, flags=re.I)
            out.append(x)
        return out
    keys = o['nk']
    on = ' AND '.join('tg.' + q(k) + ' = sr.' + q(k) for k in keys)
    if strategy == 'replace_by':
        rb = o['replace_by']
        return ['DELETE FROM ' + t + ' tg WHERE EXISTS (SELECT 1 FROM ' + s + ' sr WHERE ' + ' AND '.join('tg.' + q(x) + ' = sr.' + q(x) for x in rb) + ')',
                'INSERT INTO ' + t + ' (' + cols + ') SELECT ' + cols + ' FROM ' + s]
    marked = o['marked']
    dm = 'sr.' + q('_as_deleted')
    if strategy == 'scd2':
        vf, vt, h = q(o['valid_from']), q(o['valid_to']), q('_row_hash')
        changed = '(tg.' + h + ' IS NULL OR tg.' + h + ' <> sr.' + h + (' OR ' + dm + ' = 1' if marked else '') + ')'
        st = ['UPDATE ' + t + ' tg SET ' + vt + ' = ' + TS + ' WHERE tg.' + vt + ' IS NULL AND EXISTS (SELECT 1 FROM ' + s + ' sr WHERE ' + on + ' AND ' + changed + ')']
        if o.get('close_missing'):
            st.append('UPDATE ' + t + ' tg SET ' + vt + ' = ' + TS + ' WHERE tg.' + vt + ' IS NULL AND NOT EXISTS (SELECT 1 FROM ' + s + ' sr WHERE ' + on + ')')
        st.append('INSERT INTO ' + t + ' (' + cols + ', ' + vf + ', ' + vt + ') SELECT ' + scols + ', ' + TS + ', CAST(NULL AS TIMESTAMP(6)) FROM ' + s
                  + ' sr WHERE NOT EXISTS (SELECT 1 FROM ' + t + ' tg WHERE ' + on + ' AND tg.' + vt + ' IS NULL)' + (' AND ' + dm + ' = 0' if marked else ''))
        return st
    matched, not_matched = (o['matched'], o['not_matched']) if strategy == 'actions' else ('update', 'insert')
    sets = [x for x in data if x not in keys]
    newer = None
    if strategy == 'newer':
        n = q(o['newer'])
        newer = '(sr.' + n + ' > tg.' + n + ' OR tg.' + n + ' IS NULL)'
    mk = q('_as_matched')
    live = [dm + ' = 0'] if marked else []
    # Which run rows match is fixed first, so a row this merge deletes or
    # inserts never counts twice.
    st = ['UPDATE ' + s + ' sr SET ' + mk + ' = 1 WHERE EXISTS (SELECT 1 FROM ' + t + ' tg WHERE ' + on + ')']
    if marked:
        if strategy == 'soft_delete':
            flag_set = q(o['flag']) + ' = 1' + ((', ' + q(o['deleted_at']) + ' = ' + TS) if o.get('deleted_at') else '')
            st.append('UPDATE ' + t + ' tg SET ' + flag_set + ' WHERE EXISTS (SELECT 1 FROM ' + s + ' sr WHERE ' + on + ' AND ' + dm + ' = 1)')
        else:
            st.append('DELETE FROM ' + t + ' tg WHERE EXISTS (SELECT 1 FROM ' + s + ' sr WHERE ' + on + ' AND ' + dm + ' = 1)')
    if matched == 'update' and sets:
        src = '(SELECT * FROM ' + s + ' WHERE ' + mk + ' = 1' + (' AND ' + q('_as_deleted') + ' = 0' if marked else '') + ')'
        st.append('MERGE INTO ' + t + ' tg USING ' + src + ' sr ON (' + on + ') WHEN MATCHED THEN UPDATE SET '
                  + ', '.join('tg.' + q(x) + ' = sr.' + q(x) for x in sets) + (' WHERE ' + newer if newer else ''))
    elif matched == 'delete':
        st.append('DELETE FROM ' + t + ' tg WHERE EXISTS (SELECT 1 FROM ' + s + ' sr WHERE ' + ' AND '.join([on, 'sr.' + mk + ' = 1'] + live) + ')')
    if not_matched == 'insert':
        st.append('INSERT INTO ' + t + ' (' + cols + ') SELECT ' + scols + ' FROM ' + s + ' sr WHERE ' + ' AND '.join(['sr.' + mk + ' = 0'] + live))
    return st


def _w_ch_keys(w, sch, name, f, keys, kinds):
    # Keys, each with what happens to its rows, staged in ClickHouse.
    q = w['q']
    qk = w['qual'](sch, name)
    defs = ', '.join(q(k) + ' ' + _W_TYPES['clickhouse'][kinds[k]] for k in keys)
    _w_run(w, ['DROP TABLE IF EXISTS ' + qk, 'CREATE TABLE ' + qk + ' (' + defs + ', ' + q('_as_op') + ' String) ENGINE = MergeTree ORDER BY tuple()'])
    if len(f.index):
        w['cl'].insert_df(table=name, df=f, database=sch)
    return qk


def _w_ch(w, f, data, kinds, o, sch, t, stage, ts, mode, strategy, tcols):
    # ClickHouse: no MERGE, so the touched rows are read and rewritten.
    import pandas as pd
    cl, q = w['cl'], w['q']
    qt, qs = w['qual'](sch, t), w['qual'](sch, stage)
    run = lambda *x: _w_run(w, list(x))
    if mode == 'append':
        cl.insert_df(table=t, df=f[data], database=sch)
        return
    if mode == 'replace':
        # A copy filled, then swapped in: readers see the old rows or the new.
        run('DROP TABLE IF EXISTS ' + qs, 'CREATE TABLE ' + qs + ' AS ' + qt)
        if len(f.index):
            cl.insert_df(table=stage, df=f[data], database=sch)
        try:
            run('EXCHANGE TABLES ' + qt + ' AND ' + qs)
        except Exception as e:
            print('[etl] replace: no EXCHANGE here (' + str(e).splitlines()[0][:120] + '); emptied, then loaded')
            run('TRUNCATE TABLE ' + qt, 'INSERT INTO ' + qt + ' (' + ', '.join(q(x) for x in data) + ') SELECT ' + ', '.join(q(x) for x in data) + ' FROM ' + qs)
        run('DROP TABLE IF EXISTS ' + qs)
        return
    if strategy in ('custom', 'replace_by'):
        _w_stage(w, sch, stage, f[data], kinds, None)
        try:
            if strategy == 'custom':
                run(*_w_plan(w, o, 'merge', strategy, qt, t, qs, data, ts))
            else:
                rb = ', '.join(q(x) for x in o['replace_by'])
                run('DELETE FROM ' + qt + ' WHERE (' + rb + ') IN (SELECT ' + rb + ' FROM ' + qs + ')',
                    'INSERT INTO ' + qt + ' (' + ', '.join(q(x) for x in data) + ') SELECT ' + ', '.join(q(x) for x in data) + ' FROM ' + qs)
        finally:
            run('DROP TABLE IF EXISTS ' + qs)
        return
    keys, marked = o['nk'], o['marked']
    K = '(' + ', '.join(q(k) for k in keys) + ')'
    TS = _w_ts('clickhouse', ts)
    qk = _w_ch_keys(w, sch, stage, f[keys].assign(_as_op='run'), keys, kinds)
    try:
        current = (' AND ' + q(o['valid_to']) + ' IS NULL') if strategy == 'scd2' else ''
        ex = cl.query_df('SELECT * FROM ' + qt + ' WHERE ' + K + ' IN (SELECT ' + ', '.join(q(k) for k in keys) + ' FROM ' + qk + ')' + current)
        ex = ex.drop_duplicates(subset=keys, keep='last') if len(ex.index) else ex
        m = f.merge(ex, on=keys, how='left', suffixes=('', '__t'), indicator='_as_m') if len(ex.index) else f.assign(_as_m='left_only')
        hit = m['_as_m'] == 'both'
        gone = m['_as_deleted'].astype(bool) if marked else pd.Series(False, index=m.index)
        live = ~gone
        ops = []
        out = None
        if strategy == 'scd2':
            vf, vt = o['valid_from'], o['valid_to']
            same = hit & live & (m['_row_hash'] == m['_row_hash__t']) if '_row_hash__t' in m.columns else pd.Series(False, index=m.index)
            ops.append(m.loc[hit & (gone | ~same), keys].assign(_as_op='close'))
            new = m.loc[live & ~same, data]
            out = new.assign(**{vf: pd.Series(ts, index=new.index), vt: pd.Series(pd.NaT, index=new.index, dtype='datetime64[us]')})
        else:
            matched, not_matched = (o['matched'], o['not_matched']) if strategy == 'actions' else ('update', 'insert')
            upd = hit & live
            if strategy == 'newer':
                n = o['newer']
                was = m[n + '__t'] if n + '__t' in m.columns else pd.Series(None, index=m.index, dtype=object)
                both = m[n].notna() & was.notna()
                newer = pd.Series(False, index=m.index)
                newer[both] = (m.loc[both, n] > was[both]).astype(bool)
                upd = upd & (newer | was.isna())
            if marked:
                ops.append(m.loc[hit & gone, keys].assign(_as_op='flag' if strategy == 'soft_delete' else 'del'))
            parts = []
            if matched in ('update', 'delete'):
                ops.append(m.loc[upd, keys].assign(_as_op='del'))
            if matched == 'update':
                parts.append(m.loc[upd])
            if not_matched == 'insert':
                parts.append(m.loc[~hit & live])
            if parts:
                rows = pd.concat(parts)
                out = rows[[x for x in tcols if x in rows.columns]]
        ops = pd.concat(ops) if ops else pd.DataFrame(columns=keys + ['_as_op'])
        if len(ops.index):
            cl.insert_df(table=stage, df=ops, database=sch)
        has = set(ops['_as_op']) if len(ops) else set()
        sel = lambda op, neg='': K + neg + ' IN (SELECT ' + ', '.join(q(k) for k in keys) + ' FROM ' + qk + " WHERE " + q('_as_op') + " = '" + op + "')"
        st = []
        if strategy == 'scd2':
            vt = q(o['valid_to'])
            if o.get('close_missing'):
                st.append('ALTER TABLE ' + qt + ' UPDATE ' + vt + ' = ' + TS + ' WHERE ' + vt + ' IS NULL AND ' + sel('run', ' NOT'))
            if 'close' in has:
                st.append('ALTER TABLE ' + qt + ' UPDATE ' + vt + ' = ' + TS + ' WHERE ' + vt + ' IS NULL AND ' + sel('close'))
        if 'flag' in has:
            st.append('ALTER TABLE ' + qt + ' UPDATE ' + q(o['flag']) + ' = true' + ((', ' + q(o['deleted_at']) + ' = ' + TS) if o.get('deleted_at') else '') + ' WHERE ' + sel('flag'))
        if 'del' in has:
            st.append('DELETE FROM ' + qt + ' WHERE ' + sel('del'))
        run(*st)
        if out is not None and len(out.index):
            cl.insert_df(table=t, df=out.reset_index(drop=True), database=sch)
    finally:
        run('DROP TABLE IF EXISTS ' + qk)


def _w_athena_loc(c, o, sch, t):
    loc = (o.get('location') or '').strip()
    if loc:
        return loc.rstrip('/') + '/'
    out = c.get('output_location') or ''
    if not out.startswith('s3://'):
        raise RuntimeError('Target "' + o['label'] + '": a new Athena table needs an S3 location. Give the target one, or a query result location on the connection.')
    return 's3://' + out[5:].split('/')[0] + '/agentswarms-tables/' + sch + '/' + t + '/'


def _w_write(kind, c, frame, o):
    # A pipeline target on ClickHouse, Redshift, Trino or Athena.
    import pandas as pd
    label, sch, t = o['label'], o['schema'], o['table']
    mode = o['mode']
    strategy = o.get('strategy') or 'upsert'
    stage = t + '__stage_' + o['node']
    marked = False
    if mode == 'merge' and strategy not in ('custom', 'replace_by'):
        missing = [k for k in o['keys'] if k not in frame.columns]
        if missing:
            raise RuntimeError('Target "' + label + '": the rows to merge have no ' + ', '.join(missing) + ' column, which its key needs. Nothing was loaded.')
        f, marked = _merge_prepare(frame, o)
    elif mode == 'merge' and strategy == 'replace_by':
        f = frame[[x for x in frame.columns if not str(x).startswith('_cdc_')]]
    else:
        f = frame
    f = f.rename(columns={x: _w_name(x) for x in f.columns})
    dup = f.columns[f.columns.duplicated()]
    if len(dup):
        raise RuntimeError('Target "' + label + '": more than one column is written as ' + ', '.join(map(str, dup)) + '; rename one of them first.')
    if kind == 'oracle':
        # Oracle folds names it is not given in quotes to capitals: so are these,
        # and SQL written without quotes finds them.
        f = f.rename(columns={x: (x if x.startswith('_') else x.upper()) for x in f.columns})
        sch, t = sch.upper(), t.upper()
        stage = t + '__STAGE_' + o['node'].upper()
        _w_name0 = _w_name
        _nm = lambda x: _w_name0(x).upper()
    else:
        _nm = _w_name
    nm = lambda x: _nm(x) if x else x
    o = dict(o, marked=marked, nk=[_nm(k) for k in o['keys']], flag=nm(o.get('flag')),
             deleted_at=nm(o.get('deleted_at')), newer=nm(o.get('newer')),
             replace_by=[_nm(x) for x in o.get('replace_by') or []],
             valid_from=nm(o.get('valid_from')), valid_to=nm(o.get('valid_to')))
    if not len(f.index) and mode != 'replace':
        print('[etl] ' + sch + '.' + t + ': no rows to ' + ('merge' if mode == 'merge' else 'append'))
        return 0
    ts = pd.Timestamp.now(tz='UTC').tz_localize(None).floor('us')
    if mode == 'merge' and strategy == 'scd2':
        f = f.assign(_row_hash=_w_hash(f, [x for x in f.columns if not x.startswith('_as_')]))
    if kind in ('redshift', 'oracle') and mode == 'merge' and strategy in ('upsert', 'actions', 'newer', 'soft_delete'):
        f = f.assign(_as_matched=False)
    kinds = {x: _w_kind(f[x]) for x in f.columns}
    data = [x for x in f.columns if not x.startswith('_as_')]
    spec = [(x, kinds[x]) for x in data]
    extra = []
    if mode == 'merge' and strategy == 'scd2':
        extra = [o['valid_from'], o['valid_to']]
    elif mode == 'merge' and strategy == 'soft_delete' and o.get('deleted_at'):
        extra = [o['deleted_at']]
    spec += [(x, 'ts') for x in extra if x not in data]
    order = o['nk'] if (kind == 'clickhouse' and mode == 'merge' and o['nk'] and strategy not in ('custom', 'replace_by') and not f[o['nk']].isna().any().any()) else []
    w = _w_open(kind, c, o)
    loc = _w_athena_loc(c, o, sch, t) if kind == 'athena' else None
    have = _w_columns(w, sch, t)
    if have is None and mode == 'merge' and strategy == 'custom':
        raise RuntimeError('Target "' + label + '": its SQL needs ' + sch + '.' + t + ' to exist. Run once with write mode Append, or create the table in the database.')
    tcols = _w_ensure(w, sch, t, spec, order, loc, have)
    if mode == 'merge' and strategy not in ('custom', 'replace_by'):
        lacking = [k for k in o['nk'] if k.lower() not in [x.lower() for x in tcols]]
        if lacking:
            raise RuntimeError('Target "' + label + '": ' + sch + '.' + t + ' has no column ' + ', '.join(lacking) + ' to match rows on.')
    if kind == 'clickhouse':
        _w_ch(w, f, data, kinds, o, sch, t, stage, ts, mode, strategy, tcols)
    else:
        _w_stage(w, sch, stage, f, kinds, loc.rstrip('/') + '__stage/' if loc else None)
        try:
            if kind == 'oracle':
                _w_run(w, _w_plan_ora(w, o, mode, strategy, w['qual'](sch, t), w['qual'](sch, stage), data, ts))
            else:
                _w_run(w, _w_plan(w, o, mode, strategy, w['qual'](sch, t), t, w['qual'](sch, stage), data, ts))
        finally:
            _w_run(w, [_w_drop(w, sch, stage)])
    what = mode if mode != 'merge' else 'merge: ' + strategy
    print('[etl] ' + str(len(f)) + ' row(s) into ' + sch + '.' + t + ' (' + what + ')')
    return len(f)
`;

/** The run-time writer, emitted once when a target needs it. */
export const SQL_WRITERS_PY: string[] = PY.split("\n");
