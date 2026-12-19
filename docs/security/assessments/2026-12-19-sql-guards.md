# SQL guards: what a read-only query can still do — 2026-12-19

**Scope:** the SQL-safety surface only — the read-only check in front of every
warehouse (`src/lib/sqlSafety.ts`, `src/lib/sqlLexer.ts`), each warehouse
driver (`src/utils/warehouse/drivers.server.ts`), the lakehouse's statement
checks (`src/utils/lakehouse/core.server.ts`, `sqlRefs.ts`), the server's
local engines (`src/utils/data/`), and SQL the server builds from names and
values. Dependencies, images and secrets are not part of this pass. It follows
the fix for escape strings (`E'\''`, "SQL guards read quotes the way the
database does"), which made the guards read each database's quoting; this pass
asked what a statement the guards accept can still do.

- [How this was run](#how-this-was-run)
- [Findings](#findings)
- [Checked and sound](#checked-and-sound)
- [Status log](#status-log)

---

## How this was run

Manual review of every path that sends user- or model-authored SQL to an
engine, then each candidate driven against the engine itself, through the
app's own guard:

- **PostgreSQL 18.7** (`postgres:18-alpine`, a throwaway container): the guard,
  then the statement sent as `pgQuery` sends it (a pool, the extended
  protocol), once as the database owner and once as a role granted only
  `SELECT`.
- **DuckDB 1.5.5** (`@duckdb/node-api` 1.5.5-r.2): the lakehouse's write-path
  checks, then the statement run, to see what the engine actually reads.
- **AlaSQL 4.19.1**, the build the server loads.
- **SQL Server** was not available: those findings come from the guard's
  answers and from how SQL Server runs a batch, and are marked likely.

Confidence is **confirmed** (reproduced against the engine) or **likely**
(consistent with the code and the engine's documented behaviour, not
executed).

## Findings

| Id               | Severity | Confidence | What                                                                                                        | Status |
| ---------------- | -------- | ---------- | ----------------------------------------------------------------------------------------------------------- | ------ |
| VA-2026-12-19-01 | High     | Confirmed  | A read-only PostgreSQL query writes through a function, and leaves settings and locks on the pooled session | Fixed  |
| VA-2026-12-19-02 | High     | Likely     | SQL Server runs a statement written after a query without a `;`                                             | Fixed  |
| VA-2026-12-19-03 | Medium   | Confirmed  | A lakehouse write reads the catalog inside `MERGE … USING (…)` / `DELETE … USING (…)`                       | Fixed  |
| VA-2026-12-19-04 | Medium   | Confirmed  | With `LOCAL_ENGINE=alasql`, one query stops the server process                                              | Fixed  |
| VA-2026-12-19-05 | Low      | Confirmed  | Catalog names pasted unescaped into SQL on the lakehouse's own connection                                   | Fixed  |
| VA-2026-12-19-06 | Medium   | Likely     | MySQL-family sessions are not read-only either                                                              | Open   |
| VA-2026-12-19-07 | High     | Likely     | Oracle's SQL goes to ORDS as a script, where `/` can end a statement                                        | Open   |

**VA-2026-12-19-01 — A read-only PostgreSQL query writes through a function,
and leaves settings and locks on the pooled session.** High, confirmed. The
guard reads words; a `SELECT` that calls a function passes it, and the driver
ran it in an ordinary session. As the database owner: `SELECT purge_orders()`
(a function that deletes) emptied the table, `SELECT setval('orders_id_seq', 1)`
reset the sequence, and `pg_terminate_backend()` ended another session. With a
role granted only `SELECT`: `SELECT set_config('TimeZone', 'Pacific/Kiritimati',
false)` stayed on the pooled connection, and the next query on it, anyone's,
read its timestamps in that zone; `SELECT pg_advisory_lock(42)` stayed held
after the query. A pool is keyed by the connection's credentials, so everyone
who uses a connection shares its sessions. **Fix:** `readOnlyQuery` runs every
postgres-family query as `BEGIN READ ONLY` → the statement → `ROLLBACK` →
`pg_advisory_unlock_all()`, and a pooled client whose query failed is
discarded rather than returned. Measured: the function, `setval` and the
delete are refused ("cannot execute … in a read-only transaction"), the
setting is undone, the lock is released, and reads answer as before.
`tests/unit/warehouseReadOnlySession.test.ts`; against a real server,
`tests/integration/pgOneStatement.test.ts`. What reaches outside the session
(`dblink`) is not stopped, which SECURITY.md now says.

**VA-2026-12-19-02 — SQL Server runs a statement written after a query
without a `;`.** High, likely. The driver sends the text as one batch
(tedious's `execSql`), and T-SQL needs no separator between statements. The
guard accepted, for `sqlserver` and `azure_synapse`: `SELECT 1 SHUTDOWN WITH
NOWAIT`, `SELECT 1 KILL 57`, `SELECT 1 BACKUP DATABASE sales TO DISK =
'\\host\share\sales.bak'` (a copy of the database on someone else's share),
`DISABLE TRIGGER`, `DBCC CHECKIDENT … RESEED`, `DECLARE … WRITETEXT` (writes a
column), `DENY` and `RECEIVE` (empties a Service Broker queue). What runs
depends on the login's rights. **Fix:** read as SQL Server, the guard also
refuses SQL Server's statement words: the reserved ones (`SHUTDOWN`, `KILL`,
`BACKUP`, `RESTORE`, `DBCC`, `DECLARE`, `BEGIN`, `COMMIT`, `SET`, `USE` outside
`USE HINT`/`USE PLAN`, …), which no query can use as a bare name, and the
others as phrases (`DISABLE TRIGGER`, `SEND ON CONVERSATION`, …) plus
`RECEIVE`. `OFFSET … FETCH`, `[bracketed]` names, `CASE … END` and query hints
still read. `tests/unit/tsqlBatchStatements.test.ts`.

**VA-2026-12-19-03 — A lakehouse write reads the catalog inside `MERGE …
USING (…)` and `DELETE … USING (…)`.** Medium, confirmed. A write's reads come
from a text scan (DuckDB will not parse a write into an AST), and the scan read
a bracket after any `USING` as `JOIN … USING (id)`'s column list, so an
unqualified name in it was not checked. `MERGE INTO own.copied USING
(duckdb_views CROSS JOIN own.t) s ON false WHEN NOT MATCHED THEN INSERT VALUES
(s.sql)` classified as a write to the caller's own schema and copied the
definition of every view in the engine, another user's included; the other
catalog views give every schema, table and column name the same way. **Fix:**
only a `USING` after `JOIN` names columns; after `DELETE … FROM` or `MERGE INTO`
it names a table, and its brackets are read as a subquery or a bracketed join.
`tests/unit/lakehouseEscapeStrings.test.ts`, which also runs the MERGE on
DuckDB to show what it reads.

**VA-2026-12-19-04 — With `LOCAL_ENGINE=alasql`, one query stops the server
process.** Medium (an opt-out configuration), confirmed. BI refreshes, prep
flows and the agents' `sql_query` tool run local SQL on AlaSQL there, behind
the read-only check, which accepts `SELECT * FROM TXT('anything')`. AlaSQL's
FROM functions read files and URLs asynchronously, and the Node build's reader
then throws from its callback (`error is not a function`): an uncaught
exception, whether or not the file exists, and the process exits. With a URL
the request is sent first. No file's contents came back to the query, and no
way to run JavaScript was found. **Fix:** `sandboxAlasql` replaces every FROM
function but the in-memory ones (`RANGE`, `UNNEST`, `INFORMATION_SCHEMA`) and
every INTO function with one that refuses before reading, on the AlaSQL module
all three server loaders share. `tests/unit/alasqlSandbox.test.ts`.

**VA-2026-12-19-05 — Catalog names pasted unescaped into SQL on the
lakehouse's own connection.** Low, confirmed in the code, not reachable. The
Lakehouse overview (`lakehouse.functions.ts`) and the catalog crawler
(`crawler.server.ts`) built a row-count query from schema and table names read
back from the catalog, inside `'…'` and `"…"` without escaping, and ran it on
the connection that reads every schema, where every statement in the text
runs. Every place a table or view is created holds names to `[a-z0-9_]` (the
SQL editor, uploads, Sheets, both kinds of mount), so no name with a quote was
found. **Fix:** both escape the names. Pinned in
`tests/unit/lakehouseEscapeStrings.test.ts`.

**VA-2026-12-19-06 — MySQL-family sessions are not read-only either.** Medium,
likely, **open**. `mysqlQuery` runs a query in an ordinary session, so a
function that writes runs, and `GET_LOCK()` or a user variable stays on the
pooled connection. MySQL itself runs one statement per query here
(`multipleStatements` is off). The same shape of fix (`START TRANSACTION READ
ONLY` … `ROLLBACK`, `RELEASE_ALL_LOCKS()`) was not made because the family's
other members (SingleStore, StarRocks, Doris, PlanetScale) were not available
to test, and a statement one of them refuses would stop every query to it.
Until then the guard and a read-only database user are the boundary
(SECURITY.md).

**VA-2026-12-19-07 — Oracle's SQL goes to ORDS as a script, where a `/` line
can end a statement.** High, likely, **open**. `oracleQuery` posts the text to
ORDS's REST-enabled SQL endpoint (`/_/sql`, `application/sql`), which runs a
SQL script, not one statement. In a script a `/` alone on a line runs what is
before it, so `SELECT 1 FROM dual` + `/` + a second statement may run both
without a `;`, and Oracle has statements no word in the guard names (`RENAME`,
`COMMENT`, `FLASHBACK TABLE`, `PURGE`, `AUDIT`, `NOAUDIT`, `LOCK TABLE`). Not
run: no ORDS instance was available, so neither the script splitting nor the
commands ORDS accepts were checked. The likely fix is to refuse a line that is
only `/` when the text goes to Oracle, or to send the statement through
ORDS's JSON form with a single statement, after checking it against a real
ORDS.

## Checked and sound

- **One statement per request** on Snowflake (the SQL API's
  `MULTI_STATEMENT_COUNT` is left at 1), Databricks, Trino and Athena; MySQL
  with `multipleStatements` off; PostgreSQL with the extended protocol.
- **ClickHouse** runs every query with `readonly=1`.
- **PostgreSQL refuses DML inside `query_to_xml()`** ("DELETE is not allowed in
  a non-volatile function").
- **`SELECT DISTINCT FROM t`**, which the write scan skips, is a parser error
  in DuckDB.
- **Lakehouse names and values the server builds into SQL:** schema and table
  inputs are held to `^[a-z][a-z0-9_]{0,62}$` by the server functions' input
  validation, mount view names are reduced to `[a-z0-9_]`, the statement time
  zone is checked against the zone list where every statement passes, and
  Sheets column names are held to an identifier pattern.
- **PostgREST filters built from request values** (`.or(…)`) take only UUIDs
  and timestamps checked by their input validation.
- **The Spark generator** writes a pipeline's node id into Python unescaped;
  a pipeline can already run its own Python (Custom Python nodes), so that
  gives its author nothing new.

## Status log

- VA-2026-12-19-01 to 05 — **fixed** in the change that adds this record.
  Every new guard has a test, each test was shown to fail with its fix undone
  (nine mutants, all caught) and a control mutant survived.
- VA-2026-12-19-06 and 07 — **open**, for the reasons above.
