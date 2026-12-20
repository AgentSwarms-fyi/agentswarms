// Change data capture for every source but PostgreSQL (whose wal2json slot is
// in codegen.ts): MySQL and MariaDB's binlog, SQL Server's change tables,
// Snowflake's CHANGES, BigQuery's change history, Databricks' change data
// feed, Oracle's LogMiner, and changes by column for everything else. The
// built-in lakehouse's changes are read by the app (sandboxLake.server.ts).
//
// Every method returns the same events: the row, with _cdc_action (I, U or D),
// _cdc_deleted, _cdc_lsn (where in the log, as text) and _cdc_seq (the order to
// apply them in). And every one keeps the same three rules:
//
// - The position is noted BEFORE the first run's snapshot, so a change made
//   while the table is read is read again rather than missed; a merge applies
//   it twice to the same end.
// - A run starts from the position the last run that LOADED reported. One that
//   fails reads the same changes again.
// - A preview reads a sample of the table and records nothing.
//
// Where a log gives the row before an update, an update that changed the key
// also deletes the old key; the rest of the time the old image is dropped.
import type { CdcMethod } from "@/lib/etlProviders";

/** Rows a preview of a change-data-capture source shows: the table's own. */
const PREVIEW_ROWS = 500;

/** The helper a method's source calls; null: compiled elsewhere. */
export const CDC_READER: Record<CdcMethod, string | null> = {
  wal2json: "_cdc_wal2json",
  lake_changes: null,
  by_column: null,
  binlog: "_cdc_binlog",
  mssql_cdc: "_cdc_mssql",
  logminer: "_cdc_logminer",
  snowflake_changes: "_cdc_snowflake",
  bigquery_changes: "_cdc_bigquery",
  delta_cdf: "_cdc_delta",
};

/** What a method needs installed beyond its connection's driver. */
export const CDC_REQUIREMENTS: Partial<Record<CdcMethod, string[]>> = {
  binlog: ["mysql-replication>=1.0.9"],
};

const COMMON = String.raw`
_CDC_POS = {}


def _cdc_preview():
    return os.environ.get('AGENTSWARMS_ETL_PREVIEW') == '1'


def _cdc_from(key):
    # Where this read starts: the position of the last run that loaded. Within
    # one continuous run, ticks that found nothing moved on in memory only.
    cur = os.environ.get(key + '_CURSOR') or None
    seen = _CDC_POS.get(key)
    return seen[1] if seen and seen[0] == cur else cur


def _cdc_to(key, rows, pos):
    # The position to report, which is kept once this run's rows are loaded. A
    # quiet tick of a continuous run reports none (reporting one is a commit),
    # but for once an hour, so the log cannot outlive a quiet table's place.
    import time
    cur = os.environ.get(key + '_CURSOR') or None
    if rows or cur is None or os.environ.get('ETL_CONTINUOUS') != '1':
        _CDC_POS.pop(key, None)
        return pos
    seen = _CDC_POS.get(key)
    since = seen[2] if seen and seen[0] == cur else time.monotonic()
    if time.monotonic() - since > 3600:
        _CDC_POS.pop(key, None)
        return pos
    _CDC_POS[key] = (cur, pos, since)
    return None


def _cdc_empty(cols=()):
    keep = [c for c in cols if not str(c).startswith('_cdc_')]
    return pd.DataFrame(columns=keep + ['_cdc_action', '_cdc_deleted', '_cdc_lsn', '_cdc_seq'])


def _cdc_snap(df, lsn):
    # The table as it is, as inserts that come before any change.
    return df.assign(_cdc_action='I', _cdc_deleted=False, _cdc_lsn=str(lsn), _cdc_seq=0)


def _cdc_events(df, action, lsn):
    # Rows already in the order to apply them, with what each one did.
    if not len(df.index):
        return _cdc_empty(df.columns)
    action = [str(a) for a in action]
    return df.assign(_cdc_action=action, _cdc_deleted=[a == 'D' for a in action],
                     _cdc_lsn=[str(x) for x in lsn], _cdc_seq=range(1, len(df.index) + 1)).reset_index(drop=True)


def _cdc_frame(rows):
    # A delete may carry its key alone, and pandas makes the whole numbers of a
    # column with gaps floats, good to 15 digits: a longer number stays itself.
    df = pd.DataFrame(rows)
    for k in {k for r in rows for k, v in r.items() if type(v) is int and abs(v) > 2 ** 53}:
        if df[k].dtype.kind == 'f':
            df[k] = pd.Series([r.get(k) for r in rows], index=df.index, dtype=object)
    return df


def _cdc_changed(a, b, keys):
    # Did an update change the row's key?
    return any(str(a.get(k)) != str(b.get(k)) for k in keys)


def _cdc_gone(what, how):
    raise RuntimeError('[etl] cdc: ' + what + ' The changes in between cannot be read. ' + how
                       + ' To start again from the whole table, replace the source step with a new one.')
`;

const BY_COLUMN = String.raw`
def _cdc_truthy(v):
    # A column that marks a row deleted: true, 1, yes, deleted, or a time.
    import re
    if v is None:
        return False
    try:
        if v != v:
            return False
    except Exception:
        pass
    if isinstance(v, str):
        s = v.strip().lower()
        return s in ('1', '1.0', 'true', 't', 'yes', 'y', 'deleted', 'd') or bool(re.match(r'\d{4}-\d{2}-\d{2}', s))
    return bool(v)


def _cdc_column(key, f, col, flag):
    # Changes by column: the rows whose column moved past the last run's, in
    # its order. A row the source removed outright is never seen.
    names = {str(c).lower(): c for c in f.columns}
    for what in (col, flag):
        if what and what not in f.columns and what.lower() not in names:
            raise RuntimeError('[etl] cdc: the table has no column ' + what + '; it has ' + ', '.join(map(str, f.columns)))
    at = col if col in f.columns else names[col.lower()]
    gone = None if not flag else (flag if flag in f.columns else names[flag.lower()])
    if not len(f.index):
        return _cdc_empty(f.columns), None
    first = not os.environ.get(key + '_CURSOR')
    f = f.sort_values(at, kind='stable', na_position='first')
    act = ['D' if gone is not None and _cdc_truthy(v) else ('I' if first else 'U') for v in (f[gone] if gone is not None else f[at])]
    top = f[at].max()
    out = _cdc_events(f, act, f[at])
    print('[etl] cdc: ' + str(len(out)) + ' row(s) by ' + str(at) + ', ' + str(act.count('D')) + ' of them deleted')
    return out, (None if _cdc_preview() or top != top or top is None else str(top))
`;

const WAL2JSON = String.raw`
def _cdc_wal2json(key, table, snapshot, slot):
    # PostgreSQL: a logical replication slot, peeked (never consumed blind) each
    # run. What the last run durably loaded, its position, is consumed first, so
    # a crash between peek and load reads the same changes again.
    import json as _json
    import sqlalchemy as sa
    slot = os.environ.get(key + '_SLOT', slot)
    q = lambda n: '"' + n.replace('"', '""') + '"'
    engine = sa.create_engine(os.environ[key + '_URL'])
    with engine.connect().execution_options(isolation_level='AUTOCOMMIT') as con:
        one = lambda sql, **a: con.execute(sa.text(sql), a).first()
        top = one("SELECT n.nspname, c.relname, c.oid, c.relkind::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                  "WHERE c.oid = COALESCE(to_regclass(:q), to_regclass(:t))", t=table, q='.'.join(q(p) for p in table.split('.', 1)))
        if top is None:
            raise RuntimeError('[etl] cdc: there is no table ' + table + ' on the source, or its user may not see it')
        full = q(top[0]) + '.' + q(top[1])
        if top[3] not in ('r', 'p'):
            raise RuntimeError('[etl] cdc: ' + full + ' is not a table (a view or a foreign table), and the change log holds tables only. Choose the table behind it.')
        # A PREVIEW MUST NOT CREATE THE SLOT. The next real run would find it
        # there and take the snapshot for done, and the copy would lack every
        # row the table already had, with nothing in the log to say so.
        if _cdc_preview():
            print('[etl] cdc: preview only — slot not created, no snapshot taken')
            return _cdc_snap(pd.read_sql(sa.text('SELECT * FROM ' + full + ' LIMIT ${PREVIEW_ROWS}'), con), 'preview'), None
        # The log names the table a row is stored in: for a partitioned table,
        # or a hypertable, that is the partition (the chunk), not the table.
        parts = con.execute(sa.text(
            "WITH RECURSIVE t AS (SELECT CAST(:o AS oid) AS oid UNION SELECT i.inhrelid FROM pg_inherits i JOIN t ON i.inhparent = t.oid) "
            "SELECT n.nspname, c.relname, c.relkind = 'p' OR c.relreplident = 'f' OR EXISTS (SELECT 1 FROM pg_index x WHERE x.indrelid = c.oid "
            "AND ((c.relreplident = 'd' AND x.indisprimary) OR (c.relreplident = 'i' AND x.indisreplident))) "
            "FROM t JOIN pg_class c ON c.oid = t.oid JOIN pg_namespace n ON n.oid = c.relnamespace ORDER BY 1, 2"), {'o': top[2]}).fetchall()
        esc = lambda n: ''.join('\\' + ch if ch in " ',.*\\" else ch for ch in n)
        tables = ','.join(esc(r[0]) + '.' + esc(r[1]) for r in parts)
        start = _cdc_from(key)
        blind = [q(r[0]) + '.' + q(r[1]) for r in parts if not r[2]]
        if blind:
            why = ('[etl] cdc: ' + ', '.join(blind[:3]) + (' and ' + str(len(blind) - 3) + ' more' if len(blind) > 3 else '')
                   + ' has no primary key, so the log leaves its updates and deletes out. Give it one, or run ALTER TABLE ' + blind[0] + ' REPLICA IDENTITY FULL.')
            if not start:
                raise RuntimeError(why)
            print(why.replace('cdc: ', 'cdc: WARN ', 1))
        have = one("SELECT confirmed_flush_lsn::text FROM pg_replication_slots WHERE slot_name = :s", s=slot)
        if have is None and start:
            _cdc_gone('the replication slot ' + slot + ' is no longer on the source: it was dropped, or the source is now another server.',
                      'Leave the slot in place between runs.')
        # A slot of this pipeline that no step of it reads any more (the step was
        # removed or replaced) holds the source's log until it is dropped.
        import re
        mine = re.match(r'aswarm_[0-9a-f]{10}_', slot)
        used = {v for k, v in os.environ.items() if k.startswith('ETL_') and k.endswith('_SLOT')} | {slot}
        for r in con.execute(sa.text("SELECT slot_name FROM pg_replication_slots WHERE slot_name LIKE 'aswarm%' AND database = current_database()")) if mine else []:
            if r[0].startswith(mine.group(0)) and r[0] not in used:
                print('[etl] cdc: WARN the slot ' + r[0] + " is of a step this pipeline no longer has, and holds the source's log until you drop it: SELECT pg_drop_replication_slot('" + r[0] + "')")
        if have is None:
            have = one("SELECT lsn::text FROM pg_create_logical_replication_slot(:s, 'wal2json')", s=slot)
            print('[etl] cdc: created slot ' + slot)
        if not start and snapshot:
            # No run has loaded yet, or not the snapshot. Read after the slot is
            # made, so a change made meanwhile is read again, never missed.
            snap = pd.read_sql(sa.text('SELECT * FROM ' + full), con)
            print('[etl] cdc: initial snapshot ' + str(len(snap)) + ' row(s)')
            return _cdc_snap(snap, have[0]), have[0]
        opts = "'format-version', '2', 'add-tables', :t"
        try:
            if start and one("SELECT CAST(:a AS pg_lsn) < CAST(:b AS pg_lsn)", a=have[0], b=start)[0]:
                con.execute(sa.text("SELECT count(*) FROM pg_logical_slot_get_changes(:s, CAST(:lsn AS pg_lsn), NULL, " + opts + ")"), {'s': slot, 'lsn': start, 't': tables})
            got = con.execute(sa.text("SELECT lsn::text, data FROM pg_logical_slot_peek_changes(:s, NULL, NULL, " + opts + ", 'include-pk', 'true')"), {'s': slot, 't': tables}).fetchall()
        except Exception as e:
            if 'can no longer get changes' in str(e) or 'has been invalidated' in str(e) or 'requested WAL segment' in str(e):
                _cdc_gone('the source has let go of the log behind the slot ' + slot + '.',
                          'Run more often, or raise max_slot_wal_keep_size on the source.')
            raise
        kinds = {r[0]: r[1] for r in con.execute(sa.text(
            "SELECT attname, atttypid FROM pg_attribute WHERE attrelid = :o AND attnum > 0 AND NOT attisdropped"), {'o': top[2]})}
        # As the same column reads through SELECT: the driver's own conversion
        # of a date, an array, JSON or bytes, which the log has as text.
        try:
            from psycopg2.extensions import string_types
            raw = con.connection.cursor()
            string_types = {**string_types, **raw.connection.string_types}
        except Exception:
            string_types, raw = {}, None

        def val(name, v):
            kind = kinds.get(name)
            if kind == 1700 and v is not None:
                return float(v)
            if isinstance(v, str) and raw is not None and kind not in (18, 19, 25, 1042, 1043) and kind in string_types:
                try:
                    return string_types[kind]('\\x' + v if kind == 17 else v, raw)
                except Exception:
                    return v
            return v

        acts, lsns, rows, last = [], [], [], None
        for lsn, data in got:
            ch = _json.loads(data)
            last = lsn
            if ch.get('action') == 'T':
                print('[etl] cdc: WARN ' + str(ch.get('table')) + ' was truncated at ' + lsn + '; its log has no row deletes for that, so the target keeps those rows')
            if ch.get('action') not in ('I', 'U', 'D'):
                continue
            row = {c['name']: val(c['name'], c['value']) for c in ch.get('columns') or ch.get('identity') or []}
            was = {c['name']: val(c['name'], c['value']) for c in ch.get('identity') or []}
            pk = [c['name'] for c in ch.get('pk') or []]
            if ch['action'] == 'U':
                # A large value (text, JSON) the update did not touch is left
                # out of the log. As a missing column it would be written over
                # with nothing: from the old row where the log has it, else
                # from the table.
                row.update({k: was[k] for k in kinds if k not in row and k in was})
                gap = [k for k in kinds if k not in row]
                if gap and pk and all(k in row for k in pk):
                    cur = con.execute(sa.text('SELECT ' + ', '.join(map(q, gap)) + ' FROM ' + full + ' WHERE '
                                              + ' AND '.join(q(k) + ' = :k' + str(i) for i, k in enumerate(pk))), {'k' + str(i): row[k] for i, k in enumerate(pk)}).first()
                    if cur is not None:
                        row.update(dict(zip(gap, cur)))
                # An update that changed the key deletes the old one too, or the
                # row stays in the target under the key it no longer has.
                if any(k in was and was[k] != row.get(k) for k in pk):
                    acts.append('D'); lsns.append(lsn); rows.append({k: was.get(k) for k in pk})
            acts.append(ch['action']); lsns.append(lsn); rows.append(row)
    print('[etl] cdc: ' + str(len(rows)) + ' change(s) from slot ' + slot)
    at = last or start or have[0]
    if not rows:
        return _cdc_empty(kinds), at
    return _cdc_events(_cdc_frame(rows), acts, lsns), at
`;

const BINLOG = String.raw`
def _cdc_mysql_json(v):
    # JSON out of the binlog has bytes for its text, keys included.
    if isinstance(v, bytes):
        return v.decode('utf-8', 'replace')
    if isinstance(v, dict):
        return {_cdc_mysql_json(k): _cdc_mysql_json(x) for k, x in v.items()}
    return [_cdc_mysql_json(x) for x in v] if isinstance(v, list) else v


def _cdc_mysql_val(v, is_json):
    # As the same column reads through SELECT: a decimal as a number, JSON as text.
    import decimal
    import json as _json
    if isinstance(v, decimal.Decimal):
        return float(v)
    if v is not None and (is_json or isinstance(v, (dict, list))):
        return _json.dumps(_cdc_mysql_json(v), default=str, ensure_ascii=False)
    if isinstance(v, (set, frozenset)):
        return ','.join(sorted(str(x) for x in v))
    return v


def _cdc_binlog(key, table, snapshot):
    # MySQL and MariaDB: the binlog, read as a replica reads it, from the last
    # position to its end now. Nothing is left behind on the server.
    import json as _json
    import re
    import zlib
    import sqlalchemy as sa
    sch, _, tbl = table.partition('.')
    q = lambda n: '${"`"}' + n.replace('${"`"}', '${"`"}${"`"}') + '${"`"}'
    full = q(sch) + '.' + q(tbl)
    url = sa.engine.make_url(os.environ[key + '_URL'])
    engine = sa.create_engine(url)
    num = lambda f: int(str(f).rsplit('.', 1)[-1])
    with engine.connect() as con:
        # The binlog holds a TIMESTAMP in UTC; the snapshot reads it the same.
        con.execute(sa.text("SET time_zone = '+00:00'"))
        if _cdc_preview():
            return _cdc_snap(pd.read_sql(sa.text('SELECT * FROM ' + full + ' LIMIT ${PREVIEW_ROWS}'), con), 'preview'), None
        have = {str(k).lower(): str(v) for k, v in con.execute(sa.text(
            "SHOW VARIABLES WHERE Variable_name IN ('log_bin', 'binlog_format', 'binlog_row_image', 'binlog_row_metadata', 'binlog_transaction_compression', 'log_bin_compress', 'binlog_row_value_options')"))}
        need = [n + ' = ' + w + ' (it is ' + (have.get(n) or 'not there') + ')' for n, w in
                (('log_bin', 'ON'), ('binlog_format', 'ROW'), ('binlog_row_image', 'FULL'), ('binlog_row_metadata', 'FULL'))
                if (have.get(n) or '').upper() != w]
        # Written any of these ways, a change is in the log in a form that is
        # passed over here: refused, for it would be missed without a word.
        need += [n + ' = ' + w + ' (it is ' + have[n] + ')' for n, w in
                 (('binlog_transaction_compression', 'OFF'), ('log_bin_compress', 'OFF'), ('binlog_row_value_options', "''"))
                 if (have.get(n) or 'OFF').upper() not in ('OFF', '0')]
        if need:
            raise RuntimeError('[etl] cdc: the source needs ' + '; '.join(need) + '. Check setup on the source step says how.')
        here = None
        for sql in ('SHOW BINARY LOG STATUS', 'SHOW MASTER STATUS', 'SHOW BINLOG STATUS'):
            try:
                here = con.execute(sa.text(sql)).first()
                break
            except Exception as e:
                why = str(e).splitlines()[0]
        if not here:
            raise RuntimeError("[etl] cdc: the binlog's position cannot be read: " + why + '. The user needs REPLICATION CLIENT (BINLOG MONITOR on MariaDB).')
        end = (str(here[0]), int(here[1]))
        pos = lambda f, p: _json.dumps({'file': str(f), 'pos': int(p)})
        start = _cdc_from(key)
        if not start:
            if not snapshot:
                print('[etl] cdc: changes are read from ' + end[0] + ':' + str(end[1]) + ' on')
                return _cdc_empty(), pos(*end)
            snap = pd.read_sql(sa.text('SELECT * FROM ' + full), con)
            print('[etl] cdc: initial snapshot ' + str(len(snap)) + ' row(s)')
            return _cdc_snap(snap, end[0] + ':' + str(end[1])), pos(*end)
        at = _json.loads(start)
        kept = [str(r[0]) for r in con.execute(sa.text('SHOW BINARY LOGS'))]
        if at['file'] not in kept:
            _cdc_gone('the binlog file ' + at['file'] + ' has been purged from the source (it keeps ' + (kept[0] if kept else 'none') + ' on).',
                      'Keep binlogs for longer than the time between runs (binlog_expire_logs_seconds).')
        pk = [str(r[0]) for r in con.execute(sa.text(
            "SELECT column_name FROM information_schema.columns WHERE table_schema = :s AND table_name = :t AND column_key = 'PRI' ORDER BY ordinal_position"),
            {'s': sch, 't': tbl})]
    from pymysqlreplication import BinLogStreamReader
    from pymysqlreplication.event import QueryEvent, XidEvent
    from pymysqlreplication.row_event import DeleteRowsEvent, UpdateRowsEvent, WriteRowsEvent
    # A replica id of this source's own: two readers with one id cut each other off.
    server_id = zlib.crc32(os.environ.get(key + '_SLOT', key).encode('utf-8')) % 4294967000 + 100
    # MariaDB as well: the library's MariaDB mode starts from a GTID and reads
    # the whole log when it is given a file and a position instead.
    stream = BinLogStreamReader(
        connection_settings={'host': url.host, 'port': int(url.port or 3306), 'user': url.username, 'passwd': url.password or '',
                             **{k: v for k, v in engine.dialect.create_connect_args(url)[1].items() if k.startswith('ssl')}},
        server_id=server_id, blocking=False, resume_stream=True, log_file=at['file'], log_pos=int(at['pos']),
        only_schemas=[sch], only_tables=[tbl],
        only_events=[WriteRowsEvent, UpdateRowsEvent, DeleteRowsEvent, XidEvent, QueryEvent])
    acts, lsns, rows = [], [], []
    last = (at['file'], int(at['pos']))

    def add(a, r, where, docs):
        if any(str(k).startswith('UNKNOWN_COL') for k in r):
            raise RuntimeError('[etl] cdc: changes written before binlog_row_metadata was FULL carry no column names. To start from the whole table, replace the source step with a new one.')
        acts.append(a)
        lsns.append(where)
        rows.append({k: _cdc_mysql_val(v, k in docs) for k, v in r.items()})

    try:
        for ev in stream:
            where = str(stream.log_file) + ':' + str(stream.log_pos)
            # 245: a JSON column, whatever the value in it is.
            docs = {c.name for c in getattr(ev, 'columns', None) or [] if c.type == 245}
            if isinstance(ev, WriteRowsEvent):
                for r in ev.rows:
                    add('I', r['values'], where, docs)
            elif isinstance(ev, DeleteRowsEvent):
                for r in ev.rows:
                    add('D', r['values'], where, docs)
            elif isinstance(ev, UpdateRowsEvent):
                for r in ev.rows:
                    if _cdc_changed(r['before_values'], r['after_values'], pk):
                        add('D', r['before_values'], where, docs)
                    add('U', r['after_values'], where, docs)
            elif isinstance(ev, QueryEvent):
                # A TRUNCATE is a statement in the log, not a delete of each row.
                said = ev.query.decode('utf-8', 'replace') if isinstance(ev.query, bytes) else str(ev.query)
                if re.match(r'\s*truncate\b', said, re.I) and re.search(r'(^|[^A-Za-z0-9_$])' + re.escape(tbl) + r'([^A-Za-z0-9_$]|$)', said, re.I):
                    print('[etl] cdc: WARN the table was truncated at ' + where + '; its log has no row deletes for that, so the target keeps those rows')
            elif isinstance(ev, XidEvent):
                # The end of a transaction: the one place a later read may start.
                # A source written to without pause is read up to where its log
                # ended when this read began.
                last = (str(stream.log_file), int(stream.log_pos))
                if (num(last[0]), last[1]) >= (num(end[0]), end[1]):
                    break
        else:
            # Read to the end, which is between transactions.
            if stream.log_file and int(stream.log_pos or 0):
                last = (str(stream.log_file), int(stream.log_pos))
    finally:
        stream.close()
    if (num(last[0]), last[1]) < (num(end[0]), end[1]) and not rows:
        last = end
    print('[etl] cdc: ' + str(len(rows)) + ' change(s), up to ' + last[0] + ':' + str(last[1]))
    return _cdc_events(_cdc_frame(rows), acts, lsns), pos(*last)
`;

const MSSQL = String.raw`
def _cdc_mssql(key, table, snapshot):
    # SQL Server: the change table its capture job fills, between two log
    # sequence numbers, as text (0x and 20 digits), which sorts as they do.
    import sqlalchemy as sa
    sch, _, tbl = table.partition('.')
    q = lambda n: '[' + n.replace(']', ']]') + ']'
    full = q(sch) + '.' + q(tbl)
    engine = sa.create_engine(os.environ[key + '_URL'])
    with engine.connect() as con:
        one = lambda sql, **a: con.execute(sa.text(sql), a).scalar()
        if _cdc_preview():
            return _cdc_snap(pd.read_sql(sa.text('SELECT TOP ${PREVIEW_ROWS} * FROM ' + full), con), 'preview'), None
        if not one('SELECT is_cdc_enabled FROM sys.databases WHERE database_id = DB_ID()'):
            raise RuntimeError('[etl] cdc: change data capture is off in this database. Check setup on the source step says how to turn it on.')
        made = [str(r[0]) for r in con.execute(sa.text(
            'SELECT capture_instance FROM cdc.change_tables WHERE source_object_id = OBJECT_ID(:t) ORDER BY create_date DESC'), {'t': full})]
        if not made:
            raise RuntimeError('[etl] cdc: ' + table + ' is not captured. Check setup on the source step says how to turn it on.')
        # Where a capture begins; nothing until its job has first run.
        low = lambda i: (lambda x: x if x and x.strip('0x') else None)(one('SELECT CONVERT(varchar(22), sys.fn_cdc_get_min_lsn(:i), 1)', i=i))
        step = lambda x, f: one('SELECT CONVERT(varchar(22), sys.' + f + '(CONVERT(binary(10), :x, 1)), 1)', x=x)
        high = one('SELECT CONVERT(varchar(22), sys.fn_cdc_get_max_lsn(), 1)') or ''
        start = _cdc_from(key)
        if not start:
            import time
            for _ in range(15):
                if low(made[0]):
                    break
                time.sleep(2)
            else:
                raise RuntimeError('[etl] cdc: the capture of ' + table + ' has not started: is SQL Server Agent running?')
            # The job runs behind the table: a capture just turned on starts
            # past the last thing it captured.
            here = max(high, step(low(made[0]), 'fn_cdc_decrement_lsn'))
            if not snapshot:
                print('[etl] cdc: changes are read from ' + here + ' on')
                return _cdc_empty(), here
            snap = pd.read_sql(sa.text('SELECT * FROM ' + full), con)
            print('[etl] cdc: initial snapshot ' + str(len(snap)) + ' row(s)')
            return _cdc_snap(snap, here), here
        since = step(start, 'fn_cdc_increment_lsn')
        # A table captured twice over a schema change: the newest capture that
        # reaches back to where the last run stopped.
        use = next((i for i in made if (low(i) or 'z') <= since), None)
        if use is None:
            _cdc_gone('the source no longer keeps the changes after ' + start + '.',
                      'Keep them for longer than the time between runs (sys.sp_cdc_change_job, @retention in minutes).')
        if not high or since > high:
            print('[etl] cdc: 0 change(s)')
            return _cdc_empty(), start
        pk = [str(r[0]) for r in con.execute(sa.text(
            'SELECT c.name FROM sys.indexes i JOIN sys.index_columns k ON k.object_id = i.object_id AND k.index_id = i.index_id '
            'JOIN sys.columns c ON c.object_id = k.object_id AND c.column_id = k.column_id '
            'WHERE i.is_primary_key = 1 AND i.object_id = OBJECT_ID(:t) ORDER BY k.key_ordinal'), {'t': full})]
        df = pd.read_sql(sa.text(
            'SELECT CONVERT(varchar(22), __$start_lsn, 1) AS _as_lsn, * FROM cdc.' + q('fn_cdc_get_all_changes_' + use)
            + "(CONVERT(binary(10), :a, 1), CONVERT(binary(10), :b, 1), N'all update old') ORDER BY __$start_lsn, __$seqval, __$operation"),
            con, params={'a': since, 'b': high})
    op = df['__$operation'].astype(int)
    # 3 and 4 are one update, before and after: the row before counts only as
    # the delete of a key the update changed.
    pk = [c for c in pk if c in df.columns]
    # As text before the shift, which would make a whole number a decimal.
    was = df[pk].astype(str)
    moved = (was != was.shift(-1)).any(axis=1) if pk else pd.Series(False, index=df.index)
    df = df[(op != 3) | moved]
    act = df['__$operation'].astype(int).map({1: 'D', 2: 'I', 3: 'D', 4: 'U'})
    lsn = df['_as_lsn']
    df = df[[c for c in df.columns if not str(c).startswith('__$') and c != '_as_lsn']]
    print('[etl] cdc: ' + str(len(df)) + ' change(s), up to ' + high)
    return _cdc_events(df, act, lsn), high
`;

const SNOWFLAKE = String.raw`
def _cdc_snowflake(key, table, snapshot):
    # Snowflake: the net changes between two moments (CHANGES). An update comes
    # as the old row deleted and the new one inserted, in that order here.
    c = json.loads(os.environ[key + '_CREDS'])
    if _cdc_preview():
        return _cdc_snap(_read_snowflake(c, 'SELECT * FROM ' + table + ' LIMIT ${PREVIEW_ROWS}', None), 'preview'), None
    # A few seconds back, so a commit being stamped now is not stepped over.
    now = str(_read_snowflake(c, "SELECT TO_VARCHAR(DATEADD(second, -5, CURRENT_TIMESTAMP()), 'YYYY-MM-DD HH24:MI:SS.FF9 TZHTZM') AS T", None).iloc[0, 0])
    ts = lambda x: "TO_TIMESTAMP_TZ('" + x.replace("'", '') + "', 'YYYY-MM-DD HH24:MI:SS.FF9 TZHTZM')"
    start = _cdc_from(key)
    if not start:
        if not snapshot:
            print('[etl] cdc: changes are read from ' + now + ' on')
            return _cdc_empty(), now
        snap = _read_snowflake(c, 'SELECT * FROM ' + table, None)
        print('[etl] cdc: initial snapshot ' + str(len(snap)) + ' row(s)')
        return _cdc_snap(snap, now), now
    try:
        df = _read_snowflake(c, 'SELECT * FROM ' + table + ' CHANGES (INFORMATION => DEFAULT) AT (TIMESTAMP => ' + ts(start) + ') END (TIMESTAMP => ' + ts(now) + ')', None)
    except Exception as e:
        raise RuntimeError('[etl] cdc: ' + str(e)[:600] + ' (The table needs CHANGE_TRACKING = TRUE, and Time Travel that reaches back to the last run, ' + start + '.)')
    gone = df['METADATA$ACTION'].astype(str).str.upper() == 'DELETE'
    upd = df['METADATA$ISUPDATE'].map(lambda v: str(v).lower() in ('true', '1'))
    df = df.assign(_as_o=(~gone).astype(int)).sort_values('_as_o', kind='stable')
    act = ['D' if g else ('U' if u else 'I') for g, u in zip(gone[df.index], upd[df.index])]
    df = df[[x for x in df.columns if not str(x).startswith('METADATA$') and x != '_as_o']]
    print('[etl] cdc: ' + str(len(df)) + ' change(s), up to ' + now)
    return _cdc_events(df, act, [now] * len(act)), now
`;

const BIGQUERY = String.raw`
def _cdc_bigquery(key, table, snapshot):
    # BigQuery: the table's change history (CHANGES), which ends ten minutes
    # ago and takes a day at a time.
    c = json.loads(os.environ[key + '_CREDS'])
    name = '${"`"}' + table + '${"`"}'
    if _cdc_preview():
        return _cdc_snap(_read_bigquery(c, 'SELECT * FROM ' + name + ' LIMIT ${PREVIEW_ROWS}', None), 'preview'), None
    text = lambda t: pd.Timestamp(t).tz_convert('UTC').strftime('%Y-%m-%d %H:%M:%S.%f+00')
    now = text(_read_bigquery(c, 'SELECT TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 11 MINUTE) AS t', None).iloc[0, 0])
    ts = lambda x: "TIMESTAMP '" + x.replace("'", '') + "'"
    start = _cdc_from(key)
    if not start:
        if not snapshot:
            print('[etl] cdc: changes are read from ' + now + ' on')
            return _cdc_empty(), now
        # The table as it was then, so the next run's changes follow on from it.
        snap = _read_bigquery(c, 'SELECT * FROM ' + name + ' FOR SYSTEM_TIME AS OF ' + ts(now), None)
        print('[etl] cdc: initial snapshot ' + str(len(snap)) + ' row(s), as of ' + now)
        return _cdc_snap(snap, now), now
    a, end, parts = pd.Timestamp(start), pd.Timestamp(now), []
    while a < end:
        b = min(a + pd.Timedelta(days=1), end)
        try:
            parts.append(_read_bigquery(c, 'SELECT * FROM CHANGES(TABLE ' + name + ', ' + ts(text(a)) + ', ' + ts(text(b)) + ')', None))
        except Exception as e:
            raise RuntimeError('[etl] cdc: ' + str(e)[:600] + ' (The table needs enable_change_history = TRUE, and a time travel window that reaches back to the last run, ' + start + '.)')
        a = b
    parts = [x for x in parts if len(x.index)]
    if not parts:
        print('[etl] cdc: 0 change(s), up to ' + now)
        return _cdc_empty(), max(start, now)
    df = pd.concat(parts, ignore_index=True)
    kind = df['_CHANGE_TYPE'].astype(str).str.upper()
    df = df.assign(_as_o=(kind != 'DELETE').astype(int)).sort_values(['_CHANGE_TIMESTAMP', '_as_o'], kind='stable')
    act = [{'INSERT': 'I', 'DELETE': 'D'}.get(k, 'U') for k in kind[df.index]]
    lsn = df['_CHANGE_TIMESTAMP']
    df = df[[x for x in df.columns if x not in ('_CHANGE_TYPE', '_CHANGE_TIMESTAMP', '_as_o')]]
    print('[etl] cdc: ' + str(len(df)) + ' change(s), up to ' + now)
    return _cdc_events(df, act, lsn), now
`;

const DELTA = String.raw`
def _cdc_delta(key, table, snapshot):
    # Databricks: the change data feed, by table version. An update comes as
    # the row before and the row after.
    c = json.loads(os.environ[key + '_CREDS'])
    if _cdc_preview():
        return _cdc_snap(_read_databricks(c, 'SELECT * FROM ' + table + ' LIMIT ${PREVIEW_ROWS}', None), 'preview'), None
    now = int(_read_databricks(c, 'DESCRIBE HISTORY ' + table + ' LIMIT 1', None)['version'].iloc[0])
    start = _cdc_from(key)
    if not start:
        if not snapshot:
            print('[etl] cdc: changes are read from version ' + str(now + 1) + ' on')
            return _cdc_empty(), str(now)
        snap = _read_databricks(c, 'SELECT * FROM ' + table + ' VERSION AS OF ' + str(now), None)
        print('[etl] cdc: initial snapshot ' + str(len(snap)) + ' row(s), version ' + str(now))
        return _cdc_snap(snap, now), str(now)
    if int(start) >= now:
        print('[etl] cdc: 0 change(s)')
        return _cdc_empty(), start
    try:
        df = _read_databricks(c, "SELECT * FROM table_changes('" + table + "', " + str(int(start) + 1) + ', ' + str(now) + ')', None)
    except Exception as e:
        raise RuntimeError('[etl] cdc: ' + str(e)[:600] + ' (The table needs delta.enableChangeDataFeed = true since before version ' + str(int(start) + 1) + ', and its history kept that long.)')
    kind = df['_change_type'].astype(str)
    df = df.assign(_as_o=(~kind.isin(['delete', 'update_preimage'])).astype(int)).sort_values(['_commit_version', '_as_o'], kind='stable')
    act = [{'insert': 'I', 'update_postimage': 'U'}.get(k, 'D') for k in kind[df.index]]
    lsn = df['_commit_version']
    df = df[[x for x in df.columns if x not in ('_change_type', '_commit_version', '_commit_timestamp', '_as_o')]]
    print('[etl] cdc: ' + str(len(df)) + ' change(s), up to version ' + str(now))
    return _cdc_events(df, act, lsn), str(now)
`;

const LOGMINER = String.raw`
def _cdc_ora_val(v, kind, scale):
    if v is None:
        return None
    if kind in ('NUMBER', 'FLOAT', 'BINARY_FLOAT', 'BINARY_DOUBLE'):
        x = float(v)
        return int(v) if scale == 0 and x == int(x) else x
    if kind == 'DATE' or kind.startswith('TIMESTAMP'):
        return pd.Timestamp(v)
    return v


def _cdc_logminer(key, table, snapshot):
    # Oracle: the redo log through LogMiner, committed transactions only. A
    # position is two numbers: how far back to mine (the oldest transaction
    # still open last time) and the last commit already read.
    import json as _json
    con = _ora_conn(json.loads(os.environ[key + '_CREDS']))
    sch, _, tbl = table.partition('.')
    full = '"' + sch + '"."' + tbl + '"'
    try:
        cur = con.cursor()
        def frame(sql):
            cur.execute(sql)
            return pd.DataFrame(cur.fetchall(), columns=[d[0] for d in cur.description])
        if _cdc_preview():
            return _cdc_snap(frame('SELECT * FROM ' + full + ' FETCH FIRST ${PREVIEW_ROWS} ROWS ONLY'), 'preview'), None
        cur.execute("ALTER SESSION SET NLS_DATE_FORMAT = 'YYYY-MM-DD HH24:MI:SS' NLS_TIMESTAMP_FORMAT = 'YYYY-MM-DD HH24:MI:SS.FF6' NLS_TIMESTAMP_TZ_FORMAT = 'YYYY-MM-DD HH24:MI:SS.FF6 TZH:TZM' NLS_NUMERIC_CHARACTERS = '.,'")
        # The oldest open transaction first, then now: one that starts between
        # the two reads has nothing before either.
        cur.execute('SELECT MIN(start_scn) FROM v$transaction')
        oldest = cur.fetchone()[0]
        cur.execute('SELECT current_scn FROM v$database')
        now = int(cur.fetchone()[0])
        back = min(int(oldest), now) if oldest else now
        pos = _json.dumps({'mine': back, 'commit': now})
        start = _cdc_from(key)
        if not start:
            if not snapshot:
                print('[etl] cdc: changes are read from SCN ' + str(now) + ' on')
                return _cdc_empty(), pos
            snap = frame('SELECT * FROM ' + full)
            print('[etl] cdc: initial snapshot ' + str(len(snap)) + ' row(s)')
            return _cdc_snap(snap, now), pos
        at = _json.loads(start)
        cur.execute('SELECT column_name, data_type, data_scale FROM all_tab_columns WHERE owner = :o AND table_name = :t ORDER BY column_id', o=sch, t=tbl)
        cols = [(str(n), str(k), s) for n, k, s in cur.fetchall()]
        cols = [x for x in cols if x[1] not in ('CLOB', 'NCLOB', 'BLOB', 'LONG', 'LONG RAW', 'BFILE', 'XMLTYPE', 'JSON')]
        cur.execute("SELECT k.column_name FROM all_constraints c JOIN all_cons_columns k ON k.owner = c.owner AND k.constraint_name = c.constraint_name "
                    "WHERE c.constraint_type = 'P' AND c.owner = :o AND c.table_name = :t ORDER BY k.position", o=sch, t=tbl)
        pk = [str(r[0]) for r in cur.fetchall()]
        begin = ('BEGIN DBMS_LOGMNR.START_LOGMNR(STARTSCN => :a, ENDSCN => :b, OPTIONS => DBMS_LOGMNR.DICT_FROM_ONLINE_CATALOG + DBMS_LOGMNR.COMMITTED_DATA_ONLY); END;')
        def mine():
            try:
                cur.execute(begin, a=int(at['mine']), b=now)
            except Exception as e:
                if 'ORA-01291' not in str(e) and 'ORA-01292' not in str(e):
                    raise
                # In a pluggable database Oracle finds the logs itself, and one
                # is gone. Anywhere else the session is told which to read:
                # archived, then online.
                cur.execute("SELECT MIN(name) FROM v$archived_log WHERE name IS NOT NULL AND deleted = 'NO' AND standby_dest = 'NO' AND next_change# > :a AND first_change# <= :b GROUP BY thread#, sequence# "
                            "UNION ALL SELECT MIN(f.member) FROM v$log l JOIN v$logfile f ON f.group# = l.group# WHERE l.archived = 'NO' AND l.status <> 'UNUSED' AND l.first_change# <= :b AND l.next_change# > :a GROUP BY l.group#",
                            a=int(at['mine']), b=now)
                try:
                    for (name,) in cur.fetchall():
                        cur.execute('BEGIN DBMS_LOGMNR.ADD_LOGFILE(LOGFILENAME => :f); END;', f=name)
                except Exception:
                    raise e
                cur.execute(begin, a=int(at['mine']), b=now)
        try:
            mine()
        except Exception as e:
            if 'ORA-01291' in str(e) or 'ORA-01292' in str(e) or 'ORA-01284' in str(e):
                _cdc_gone('the redo logs from SCN ' + str(at['mine']) + ' on are gone from the source.', 'Keep archived logs for longer than the time between runs.')
            raise RuntimeError('[etl] cdc: LogMiner did not start: ' + str(e).splitlines()[0] + ' (The user needs LOGMINING and SELECT_CATALOG_ROLE; a pluggable database is mined from inside it on Oracle 21c or later.)')
        # The new value where the change wrote one, else the old: with every
        # column logged, one of the two holds it.
        new = lambda n: "CASE WHEN DBMS_LOGMNR.COLUMN_PRESENT(redo_value, '" + n + "') = 1 THEN DBMS_LOGMNR.MINE_VALUE(redo_value, '" + n + "') ELSE DBMS_LOGMNR.MINE_VALUE(undo_value, '" + n + "') END"
        ref = lambda n: (sch + '.' + tbl + '.' + n).replace("'", "''")
        sql = ('SELECT commit_scn, operation_code, ' + ', '.join(new(ref(n)) for n, _k, _s in cols)
               + ''.join(", DBMS_LOGMNR.MINE_VALUE(undo_value, '" + ref(n) + "')" for n in pk)
               + ", CASE WHEN operation_code = 5 THEN SUBSTR(sql_redo, 1, 200) END, status, CASE WHEN operation_code <> 5 AND status <> 0 THEN info END"
               + ' FROM v$logmnr_contents WHERE seg_owner = :o AND table_name = :t AND operation_code IN (1, 2, 3, 5) AND commit_scn > :c')
        acts, lsns, rows = [], [], []
        cur.execute(sql, o=sch, t=tbl, c=int(at['commit']))
        for r in cur:
            if int(r[1]) == 5:
                # A statement, not a delete of each row.
                if str(r[-3] or '').strip().lower().startswith('truncate'):
                    print('[etl] cdc: WARN ' + full + ' was truncated at SCN ' + str(r[0]) + '; its log has no row deletes for that, so the target keeps those rows')
                continue
            if 'ictionary' in str(r[-1] or ''):
                # The log names columns by number, and only the table as it is
                # now says which they were.
                _cdc_gone(full + ' was altered, and SCN ' + str(r[0]) + ' is from before that, which LogMiner cannot name the columns of any more.',
                          'Let a run finish before altering the table.')
            row = {n: _cdc_ora_val(v, k, s) for (n, k, s), v in zip(cols, r[2:2 + len(cols)])}
            kinds = {n: (k, s) for n, k, s in cols}
            old = dict(row, **{n: _cdc_ora_val(v, *kinds[n]) for n, v in zip(pk, r[2 + len(cols):])})
            if int(r[1]) == 3 and _cdc_changed(old, row, pk):
                acts.append('D'); lsns.append(r[0]); rows.append(old)
            acts.append({1: 'I', 2: 'D'}.get(int(r[1]), 'U')); lsns.append(r[0]); rows.append(row)
        try:
            cur.execute('BEGIN DBMS_LOGMNR.END_LOGMNR; END;')
        except Exception:
            pass
        print('[etl] cdc: ' + str(len(rows)) + ' change(s), up to SCN ' + str(now))
        return _cdc_events(_cdc_frame(rows), acts, lsns), pos
    finally:
        con.close()
`;

const LAKE = String.raw`
def _lake_changes(key, node_id):
    # The built-in lakehouse: the app works the events out, between the snapshot
    # the last run ended at and the newest, and says which that is.
    out = _lake_call('lake_read', {'id': node_id, 'since': _cdc_from(key)})
    f = _lake_rows(out)
    print('[etl] cdc: ' + str(len(f)) + (' row(s), initial snapshot' if out.get('snapshot') else ' change(s)') + ', up to snapshot ' + str(out['until']))
    return f, None if _cdc_preview() else str(out['until'])
`;

const PARTS: Record<CdcMethod, string> = {
  wal2json: WAL2JSON,
  lake_changes: LAKE,
  by_column: BY_COLUMN,
  binlog: BINLOG,
  mssql_cdc: MSSQL,
  snowflake_changes: SNOWFLAKE,
  bigquery_changes: BIGQUERY,
  delta_cdf: DELTA,
  logminer: LOGMINER,
};

/** The helpers the methods a graph uses need, once each. */
export function cdcPython(methods: Iterable<CdcMethod>): string[] {
  const parts = [...new Set(methods)].map((m) => PARTS[m]);
  return parts.length ? [COMMON, ...parts].join("\n").split("\n") : [];
}
