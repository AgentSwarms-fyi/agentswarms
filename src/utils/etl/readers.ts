// Batch reads from the warehouses a SQLAlchemy URL cannot reach: Snowflake,
// BigQuery, Databricks, Redshift (Data API), ClickHouse, Trino and Athena.
// Each reader runs in the sandbox with the connection's own client library
// and credentials (handed over as {stem}_CREDS, scrubbed from logs), and
// returns a pandas frame. A whole table, a SQL query, and incremental on a
// cursor column all come through here; run parameters are bound, never
// pasted into the SQL.
import type { WarehouseProvider } from "@/utils/warehouse/types";

export type Reader =
  | "snowflake"
  | "bigquery"
  | "databricks"
  | "redshift"
  | "clickhouse"
  | "trino"
  | "athena"
  | "oracle";

/** The reader a provider's batch reads go through; null: SQLAlchemy (the wire families). */
export function readerFor(provider: string | undefined): Reader | null {
  switch (provider as WarehouseProvider) {
    case "snowflake":
    case "bigquery":
    case "databricks":
    case "redshift":
    case "clickhouse":
    case "trino":
    case "athena":
    case "oracle":
      return provider as Reader;
    default:
      return null;
  }
}

/** How each client marks a bound value in SQL. */
type BindStyle = "colon" | "pyformat" | "at" | "qmark";
const BIND: Record<Reader | "sqlalchemy", BindStyle> = {
  sqlalchemy: "colon",
  snowflake: "pyformat",
  bigquery: "at",
  databricks: "colon",
  redshift: "colon",
  clickhouse: "pyformat",
  trino: "qmark",
  athena: "pyformat",
  oracle: "colon",
};

const PARAM_RE = /\{\{\s*params\.([A-Za-z_][A-Za-z0-9_]*)\s*(?:\|([^}]*))?\}\}/g;

/**
 * SQL with its {{params.x}} turned into the client's bound values, in order:
 * `p0`, `p1`… With pyformat, a literal % is doubled once anything is bound.
 */
export function bindSql(
  sql: string,
  reader: Reader | "sqlalchemy",
): { text: string; names: { name: string; fallback: string }[] } {
  const style = BIND[reader];
  const names: { name: string; fallback: string }[] = [];
  const raw = String(sql ?? "");
  PARAM_RE.lastIndex = 0;
  const any = PARAM_RE.test(raw);
  PARAM_RE.lastIndex = 0;
  let out = "";
  let last = 0;
  const lit = (s: string) => (style === "pyformat" && any ? s.replace(/%/g, "%%") : s);
  for (let m = PARAM_RE.exec(raw); m; m = PARAM_RE.exec(raw)) {
    out += lit(raw.slice(last, m.index));
    const id = `p${names.length}`;
    names.push({ name: m[1]!, fallback: m[2] ?? "" });
    out +=
      style === "colon"
        ? `:${id}`
        : style === "pyformat"
          ? `%(${id})s`
          : style === "at"
            ? `@${id}`
            : "?";
    last = m.index + m[0].length;
  }
  out += lit(raw.slice(last));
  return { text: out, names };
}

/** The Python packages a reader needs in the sandbox. */
export const READER_REQUIREMENTS: Record<Reader, string[]> = {
  snowflake: ["snowflake-connector-python[pandas]>=3.12"],
  bigquery: ["google-cloud-bigquery[pandas]>=3.25"],
  databricks: ["databricks-sql-connector[pyarrow]>=3.4"],
  redshift: ["boto3>=1.34"],
  clickhouse: ["clickhouse-connect>=0.7"],
  trino: ["trino>=0.329"],
  athena: ["pyathena[pandas]>=3.8"],
  oracle: ["oracledb>=2.5"],
};

const PY = String.raw`
def _lit(dialect, v):
    # The cursor as a literal the engine compares with its column: a number
    # bare; a date or a time typed where the engine will not read text as one.
    import re
    s = str(v)
    if re.fullmatch(r'-?\d+(\.\d+)?', s):
        return s
    if dialect in ('bigquery', 'databricks', 'clickhouse'):
        q = "'" + s.replace('\\', '\\\\').replace("'", "\\'") + "'"
    else:
        q = "'" + s.replace("'", "''") + "'"
    is_date = re.fullmatch(r'\d{4}-\d{2}-\d{2}', s)
    is_time = re.fullmatch(r'\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([+-]\d{2}:?\d{2}|Z)?', s)
    if dialect in ('trino', 'athena', 'oracle'):
        if is_date:
            return 'DATE ' + q
        if is_time:
            t = s.replace('T', ' ')
            t = t[:-1] + ' UTC' if t.endswith('Z') else t
            return "TIMESTAMP '" + t.replace("'", "''") + "'"
    if dialect == 'clickhouse' and is_time:
        return 'parseDateTime64BestEffort(' + q + ', 6)'
    return q


def _frame(rows, cols):
    import pandas as pd
    return pd.DataFrame(rows, columns=cols)


def _read_snowflake(c, sql, args):
    import snowflake.connector
    con = snowflake.connector.connect(
        account=c['account'], authenticator='oauth', token=c['token'],
        warehouse=c.get('warehouse') or None, database=c.get('database') or None,
        schema=c.get('schema') or None, role=c.get('role') or None, application='AgentSwarms')
    try:
        cur = con.cursor()
        cur.execute(sql, args or None)
        try:
            return cur.fetch_pandas_all()
        except Exception:
            return _frame(cur.fetchall(), [d[0] for d in cur.description])
    finally:
        con.close()


def _read_bigquery(c, sql, args):
    from google.cloud import bigquery
    kw = {}
    endpoint = c.get('endpoint') or ''
    if endpoint:
        from google.api_core.client_options import ClientOptions
        kw['client_options'] = ClientOptions(api_endpoint=endpoint)
    if endpoint.startswith('http://'):
        # A local emulator: no Google sign-in to make.
        from google.auth.credentials import AnonymousCredentials
        creds = AnonymousCredentials()
    else:
        from google.oauth2 import service_account
        creds = service_account.Credentials.from_service_account_info(c['service_account'])
    client = bigquery.Client(project=c['project_id'], credentials=creds, location=c.get('location') or None, **kw)
    cfg = bigquery.QueryJobConfig(query_parameters=[bigquery.ScalarQueryParameter(k, 'STRING', v) for k, v in (args or {}).items()])
    return client.query(sql, job_config=cfg).to_dataframe(create_bqstorage_client=False)


def _read_databricks(c, sql, args):
    from databricks import sql as dbsql
    with dbsql.connect(server_hostname=c['server_hostname'], http_path=c['http_path'], access_token=c['access_token'],
                       catalog=c.get('catalog') or None, schema=c.get('schema') or None) as con:
        with con.cursor() as cur:
            cur.execute(sql, args or None)
            return cur.fetchall_arrow().to_pandas()


def _rs_client(c):
    # The Data API, signed with the connection's keys: no network route to
    # the cluster needed.
    import boto3
    kw = dict(region_name=c['region'], aws_access_key_id=c['access_key_id'], aws_secret_access_key=c['secret_access_key'])
    if c.get('endpoint'):
        kw['endpoint_url'] = c['endpoint']
    return boto3.client('redshift-data', **kw)


def _rs_req(c):
    req = dict(Database=c['database'])
    if c.get('workgroup_name'):
        req['WorkgroupName'] = c['workgroup_name']
    else:
        req['ClusterIdentifier'] = c['cluster_identifier']
        if c.get('db_user'):
            req['DbUser'] = c['db_user']
    return req


def _rs_wait(rd, sid):
    import time
    while True:
        d = rd.describe_statement(Id=sid)
        if d['Status'] in ('FINISHED', 'FAILED', 'ABORTED'):
            break
        time.sleep(1)
    if d['Status'] != 'FINISHED':
        raise RuntimeError('Redshift: ' + str(d.get('Error') or d['Status']))
    return d


def _read_redshift(c, sql, args):
    # A result is paged; up to 100 MB a statement.
    rd = _rs_client(c)
    req = dict(_rs_req(c), Sql=sql)
    if args:
        req['Parameters'] = [{'name': k, 'value': str(v)} for k, v in args.items()]
    sid = rd.execute_statement(**req)['Id']
    _rs_wait(rd, sid)
    rows, cols, token = [], None, None
    while True:
        r = rd.get_statement_result(Id=sid, **({'NextToken': token} if token else {}))
        if cols is None:
            cols = [m['name'] for m in r.get('ColumnMetadata', [])]
        for rec in r.get('Records', []):
            rows.append([None if f.get('isNull') else next((v for k, v in f.items() if k != 'isNull'), None) for f in rec])
        token = r.get('NextToken')
        if not token:
            break
    return _frame(rows, cols or [])


def _ch_client(c):
    import clickhouse_connect
    from urllib.parse import urlparse
    u = urlparse(c['url'])
    secure = u.scheme == 'https'
    return clickhouse_connect.get_client(host=u.hostname, port=u.port or (8443 if secure else 8123),
                                         username=c.get('username') or 'default', password=c.get('password') or '',
                                         database=c.get('database') or 'default', secure=secure)


def _read_clickhouse(c, sql, args):
    client = _ch_client(c)
    try:
        return client.query_df(sql, parameters=args or None)
    finally:
        client.close()


def _trino_conn(c):
    import trino
    from trino.auth import BasicAuthentication, JWTAuthentication
    host = str(c['host'])
    scheme = 'http' if host.startswith('http://') or str(c.get('ssl') or '').lower() in ('false', 'disable', 'off', '0') else 'https'
    host = host.replace('https://', '').replace('http://', '').rstrip('/')
    auth = None
    if c.get('access_token'):
        auth = JWTAuthentication(c['access_token'])
    elif c.get('password'):
        auth = BasicAuthentication(c['username'], c['password'])
    return trino.dbapi.connect(host=host, port=int(c.get('port') or (443 if scheme == 'https' else 8080)),
                               user=c.get('username') or 'agentswarms', catalog=c.get('catalog') or None,
                               schema=c.get('schema') or None, http_scheme=scheme, auth=auth)


def _read_trino(c, sql, args):
    con = _trino_conn(c)
    try:
        cur = con.cursor()
        cur.execute(sql, list((args or {}).values()) or None)
        rows = cur.fetchall()
        return _frame(rows, [d[0] for d in cur.description])
    finally:
        con.close()


def _athena_kw(c):
    kw = dict(region_name=c['region'], aws_access_key_id=c['access_key_id'], aws_secret_access_key=c['secret_access_key'],
              aws_session_token=c.get('session_token') or None, s3_staging_dir=c.get('output_location') or None,
              work_group=c.get('workgroup') or None, schema_name=c.get('database') or 'default',
              catalog_name=c.get('catalog') or 'AwsDataCatalog', endpoint_url=c.get('endpoint') or None)
    return {k: v for k, v in kw.items() if v is not None}


def _ora_conn(c):
    # python-oracledb in thin mode: no Instant Client; LOBs come back as text.
    import oracledb
    oracledb.defaults.fetch_lobs = False
    if not c.get('host') or not c.get('service_name'):
        raise RuntimeError('This Oracle connection has no host and service name: pipelines connect directly, not through ORDS. Add them to the connection.')
    return oracledb.connect(user=c['username'], password=c['password'], host=c['host'],
                            port=int(c.get('port') or 1521), service_name=c['service_name'])


def _read_oracle(c, sql, args):
    con = _ora_conn(c)
    try:
        cur = con.cursor()
        cur.execute(sql, args or {})
        return _frame(cur.fetchall(), [d[0] for d in cur.description])
    finally:
        con.close()


def _read_athena(c, sql, args):
    from pyathena import connect
    from pyathena.pandas.cursor import PandasCursor
    cur = connect(cursor_class=PandasCursor, **_athena_kw(c)).cursor()
    return cur.execute(sql, args or None).as_pandas()
`;

/** The readers, emitted once when a source needs one. */
export const READERS_PY: string[] = PY.split("\n");
