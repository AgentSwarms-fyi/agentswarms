# ETL Pipelines

> Part of the [AgentSwarms docs](../README.md#documentation).

Python pipelines — [dlt](https://dlthub.com) for loading, [ibis](https://ibis-project.org)
and pandas for transforms — that pull from files, APIs and systems the warehouse cannot
see, and land the result in S3-compatible object storage, where the Data Catalog, BI, the
AI Analyst and agents can already reach it.

This page is the operator's view: how execution works, what to enable, and where the
seams are. The user-facing guide lives in the app under **Docs → ETL Pipelines**.

## Where it sits

AgentSwarms already had two transform surfaces. **Prep flows** (BI → Data preparation)
are visual SQL over tables the platform can query — pushed down, never leaving the
engine. The **Semantic Layer** compiles governed metrics. Pipelines are the third leg:
data movement between systems, expressed as a DAG or as Python — API extraction,
raw-file conversion, cross-system joins, anything needing a pip package.

```
   HTTP APIs ──┐                                      ┌─→ object storage
   buckets ────┼─→  batch kernel (sandboxed runtime) ─┼─→ postgres/mysql/mssql
   databases ──┼─→   joins · aggregates · transforms  │      families
   Python ─────┘                                      └─→ (any fan-out)
                                                              │
                                              catalog crawl ──┘→ assets
                                                → BI · Analyst · agents
```

The visual builder is a node graph (XYFlow, the swarm-canvas engine): sources,
transforms (filter/select/rename/derive/join/union/aggregate/sort/dedupe/nulls/
limit/SQL/Python) and targets, compiled deterministically to Python by
`src/utils/etl/codegen.ts`. File formats: CSV, TSV, JSON, JSONL, Parquet and
Excel as sources; Parquet, CSV and JSONL as storage targets. Database sources
and targets cover the three wire families (PostgreSQL, MySQL, SQL Server —
14 of the 22 connection providers) over per-run SQLAlchemy URLs built
server-side in `sqlalchemyUrlFor`. **Snowflake, BigQuery and Databricks are
also native targets** through dlt's own destinations — see
[Native warehouse targets](#native-warehouse-targets). **Snowflake, BigQuery,
Databricks, Redshift, ClickHouse, Trino, Athena and Oracle are sources**
through their own Python clients — see [Warehouse readers](#warehouse-readers)
— and **Redshift, ClickHouse, Trino, Athena and Oracle are targets** through
the pipeline's own writer — see [Warehouse writers](#warehouse-writers). Every
one of the 22 connection providers but the built-in lakehouse (a node of its
own) is now a pipeline source and target. Oracle needs a direct connection
(host, port, service name); one with only an ORDS URL is refused at run start,
saying what to add. `src/lib/etlProviders.ts` is the one table that says what each
provider can do; the editor, the compiler and the docs read it.

## Picking sources and targets

Nothing a pipeline reads from or writes to is typed. The node panel offers
what the platform already knows: the warehouse connections and, behind each,
its schemas and tables read from `information_schema` the moment the picker
opens; the lakehouse schemas the owner can reach and their tables; the buckets
registered as Data Catalog storage sources and the files and partitioned
folders the crawl found in them, with their formats; the secrets under
Settings → Secrets, by name; the AWS regions a Kinesis stream may live in. A
target that may create something offers **New …** and asks for a name only
then. Every pick reports the columns of what was picked, so the incremental
cursor, the merge keys and the transforms downstream are picked from a list
too, before any preview has run. What stays a field is what the platform
cannot know: a URL, a topic on somebody else's broker, a Pub/Sub project, an
expression, a query.

The pickers follow the way each system is organised, one level at a time:
a connection, then its schema, then a table; a bucket, then a folder, then a
file or partitioned dataset; a lakehouse schema, then a table (a target sees
only the schemas it may write to - a mounted lake or Iceberg namespace is
read-only). Every level lists what the previous one holds, with the counts,
formats and rows the crawl knows.

The **Data Catalog asset** source goes one step further: a catalog source,
then its schema or folder, then any table, view, file or dataset the catalog
crawled there. Picking one resolves
it to the source the compiler already knows — a warehouse table through the
catalog source's connection, a bucket file or folder through its storage
source, a lakehouse table through the engine — and stores that resolution on
the node, so a run reads exactly what was picked with the same credentials
and the same access checks (a lakehouse schema the owner cannot reach still
refuses at run start). Lineage records the asset as `catalog:<fqn>`. An
Iceberg REST catalog table is listed but read through a lakehouse mount, and
the entry says so.

A reverse-ETL target's bearer token is a secret picked by name on the node,
resolved as the pipeline owner at run start and scrubbed from logs; the older
env-var binding through Settings → secret bindings still works.

## Filter rows, merges and new targets in the editor

- **Columns before a preview.** `src/lib/etlColumns.ts` works out each
  node's columns from the graph: what a source picker saw (kept on the node as
  `known_columns`, which the run ignores), then each step's effect (a select's
  list, a rename's names, a derive's column, an aggregate's groups and names,
  a join's sides with pandas' `_x`/`_y`). A preview's columns win. A SQL or
  Python step's output is unknown until previewed.
- **Filter rows as conditions.** `src/lib/etlFilter.ts`: a column, an operator
  (equals, compares, between, one of, contains, starts or ends with, empty,
  true or false) and a value per row, joined by and or or. The rows are saved
  as `builder` and written out as the step's `expr`, the query syntax both
  engines already run, so compiled code is what typing the same condition
  gives; a typed condition of simple shape reads back into rows.
- **Aggregate and join as the editor says.** No group-by aggregates over
  every row; no aggregations gives the groups; a join with no right keys uses
  the left ones. Only graphs refused before compile differently.
- **Fill nulls** takes `value_kind` (text, number, true, false); unset, a value
  that reads as a number is one, as before.
- **Merge strategies.** `src/lib/etlMerge.ts`, `merge.strategy`: `upsert`
  (the default; compiled exactly as before), `actions` (`when_matched`:
  update, delete, nothing; `when_not_matched`: insert, nothing), `newer`
  (`newer_column`), `replace_by` (`replace_by` columns, no key), `soft_delete`
  (`deleted_when`, `deleted_flag`, `deleted_at`), `scd2` (`valid_from`,
  `valid_to`, `close_missing`) and `custom` (`sql`). Options saved before
  strategies (`mode: custom`, actions alone) keep their meaning. Which target
  takes which is `src/lib/etlProviders.ts`; checked at save by
  `mergeProblem`. In each run the last row per key counts.
  - Lakehouse: the app runs every strategy (`sandboxLake.server.ts`
    `strategyStatements`), deletes first, then the live rows, as plain
    statements over the run's own columns in the load's transaction; DuckLake
    takes one WHEN MATCHED action per MERGE. A custom MERGE runs through
    `runLakehouseStatement` as the owner, against `_etl_stage_<node>_<id>` in
    the target's schema, dropped after, before the run's positions commit.
  - Database: dlt runs `upsert`, `replace_by` (delete-insert on a merge key)
    and `scd2` itself. With the key as merge key, rows a run does not bring
    stay current; `close_missing` clears a merge key an earlier run stored
    in dlt's schema. The rest go through `src/utils/etl/warehouseMerge.ts`:
    dlt loads the rows into `<table>__stage_<node>`; the statements run
    through dlt's SQL client in one transaction where it has them — MERGE on
    SQL Server, Synapse, Snowflake, BigQuery and Databricks, UPDATE, DELETE
    and INSERT on the PostgreSQL and MySQL families (MERGE is new in
    PostgreSQL 15 and absent from MySQL, CockroachDB, Greenplum and
    YugabyteDB). The staging table is emptied, not dropped: dlt creates a
    table only when its stored schema changes, so a dropped one would not
    come back on the next run. The target's columns are read from the
    database (`_get_columns`, since dlt's SQLAlchemy cursor has no
    description), so a table dlt did not create merges too. A missing target
    is created by the first run with rows to insert. StarRocks and Doris take
    dlt's three only.
  - Checked end to end against PostgreSQL 16.16, MySQL 8.4, MariaDB 11.4 and
    SQL Server 2022, each run in a fresh dlt folder as a sandbox has.
- **Change events through steps.** `cdcLineage` (codegen) marks a CDC source
  and every row-wise step it feeds (filter, select, rename, derive,
  fill_nulls, drop_nulls, sort, limit, quality_gate, sql, python); an
  aggregate, join, union or dedupe fed by one is refused. A select keeps the
  `_cdc_` columns, a filter lets every delete through, a quality gate's
  column rules judge only live events (a unique rule is refused). A target
  fed by the lineage applies the events: dlt's hard-delete and dedup hints
  (by `_cdc_seq`) for update-and-insert; the helper's marker for the other
  strategies; `_cdc_split` and `_history_close` for history (dlt's delete
  hint would add a new current version marked deleted); and the lakehouse's
  `cdc` load, which keeps no `_cdc_` column. On Spark, events go straight to
  a target.
- **New targets.** The lakehouse target's New schema… creates the schema there
  and then (`createLakehouseSchema`); a new table is created by the first
  run. Database and storage targets check new names as typed and say what the
  first run does; a JDBC write on the Spark engine does not create a schema.

## Execution model

A run is a **batch kernel on the notebook runtime** — the same container image,
hardening, egress allow-list and reaper documented in
[DEVELOPER_WORKSPACE_RUNTIME.md](./DEVELOPER_WORKSPACE_RUNTIME.md). No new service, no
new trust surface, and nothing executes in the app process.

The run sequence:

1. `startEtlRun` (`src/utils/etl/service.server.ts`) pins the pipeline's current code
   onto an `etl_runs` row — the pipeline can be edited mid-run, and a run log pointing
   at code that no longer says what ran is evidence of nothing — then starts a batch
   session linked by `etl_run_id`.
2. The sandbox's batch runner fetches its bundle from `/api/notebook/runtime/source`
   with its session token. For an ETL session that bundle is a generated prelude plus
   the pinned script.
3. The prelude fetches the **resolved environment** (`{"part": "etl_env"}` on the same
   route) — destination credentials and `{{secret:NAME}}` bindings — into process
   memory, then pip-installs the pipeline's requirements. Credentials are never
   container env vars (visible to `docker inspect` and pod specs) and never appear in
   code text; the same decision the MCP builder made, for the same reasons.
4. The script's `entrypoint(inputs)` runs; its return value becomes the run's metrics.
5. The result callback (`/api/notebook/runtime/result`) finalises the run: status,
   logs with secret values scrubbed, metrics; updates the pipeline's last-run summary;
   triggers a catalog crawl of the destination; registers catalog lineage
   (each source descriptor → each produced asset, `source_system = 'etl'`,
   replaced wholesale per pipeline so renamed targets never strand old edges);
   notifies the owner on failure.

**Secrets in the output.** Every value the environment hands a run (destination keys, connection URLs,
`{{secret:NAME}}` bindings, the Spark Connect token) is replaced with `***` in what the run prints, and
it is done twice. The sandbox does it first. The `etl_env` reply carries the values as `scrub`, the
prelude keeps them for as long as the run lasts, and the batch runner scrubs the live logs, the final
logs, the error and the traceback it writes on the way out before it posts any of them. Then the platform
scrubs again, against the values that are current when the output arrives.

The sandbox's pass is the one that matters in two cases:

- **A secret is replaced or deleted mid-run.** The platform's list no longer has the value the run
  printed (R292).
- **A node preview.** Its output is shown from its session row, and nothing else scrubs it.

Both passes take the longest value first, and both scrub a log before cutting it, so neither leaves part
of a value behind. A runtime image older than R292 ignores `scrub`, so rebuild
`agentswarms/notebook-runtime` along with the app.

**What the logs hold.** The logs hold everything the run writes to stdout and stderr, in order and
scrubbed. That includes `print`, the `logging` module's default handler, warnings, and libraries that
report through them. Before R299 only stdout was kept. A run's `logging.info` lines went to the container's
log, which is removed with the container, and the Logs dialog showed `print` alone.

**The runtime must be enabled** (Admin → Developer runtime; its containers start with every install; on
Compose). Without it, runs fail immediately with a message saying exactly that.

**What a card's status vouches for.** The chip on a pipeline card is the last
finished run's outcome, and that run's pinned code is what it vouches for. When
the program a run started now would execute differs from it - the pipeline was
edited, its engine switched, or a newer compiler builds its graph differently
(a visual pipeline is recompiled at every run start) - the card says **changed
since this run** under the chip (R183). The comparison uses the code each run
already pins on its `etl_runs` row, compiled the way the run start compiles it;
the next run of the current definition clears it. Before, a save kept
"Succeeded" over a target the pipeline had never written.

## Engines: the sandbox, or a Spark cluster

Every pipeline runs on the **pandas engine** unless it says otherwise: one
batch kernel, an in-memory pandas program, the sizing table below. That is
right for most pipelines, and nothing about it changed.

A pipeline whose data does not fit one box can pick the **Spark engine**
(Settings → Engine). The graph is the same, the canvas is the same, the run
log and metrics are the same; what changes is where the program executes.
The compiler emits a PySpark program instead of a pandas one, and the run's
sandbox drives a Spark cluster over **Spark Connect** — the sandbox holds
only the pure-Python client (no JVM), so every hardening decision made for it
stands, and the cluster is a resource the run attaches to rather than a
second place code runs. Node previews always sample in the sandbox, on
either engine.

**What runs where.** The split is by design and is the same for every
pipeline:

| On the cluster (distributed)                                                                             | In the sandbox, then lifted into Spark                                                                                           |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Object-storage reads and writes (CSV, TSV, JSON, JSONL, Parquet; Delta including MERGE)                  | Spreadsheets (xlsx), HTTP API fetches, platform datasets                                                                         |
| Database reads and writes over JDBC (PostgreSQL, MySQL and SQL Server families)                          | CDC, webhook ingest, stream drains (Kafka, Kinesis, Pub/Sub)                                                                     |
| Every transform: filter, select, rename, derive, join, union, aggregate, sort, dedupe, nulls, limit, SQL | Custom Python (its contract is a whole pandas frame), the lakehouse (DuckLake has no Spark connector), HTTP API and SaaS targets |
| Quality gates                                                                                            |                                                                                                                                  |

**Credentials on a shared cluster.** Storage credentials reach the cluster per
read and per write, never in its shared configuration, and each call builds a
storage client of its own (`fs.s3a.impl.disable.cache`): Hadoop otherwise keeps
one client per bucket per JVM with the credentials that built it, and later
calls with other keys were served by it (R229). After upgrading past R229,
restart Spark Connect once so no client cached before the fix survives.

**A lakehouse target on this engine** is written by the executors and loaded by
the app. The cluster gets a credential the object store limits to that run's
own staging prefix, which expires; the sandbox names the batch and the app
loads it, so no catalog connection reaches either (R230). A store without STS
keeps the lakehouse's credentials and logs that it did — see
[Sandbox lakehouse access](./SANDBOX_LAKEHOUSE_ACCESS.md).

**A SQL step on Spark** is one `SELECT` (or `WITH`) over its input, the table
`t`. Spark SQL can also read a file in place of a table and run statements;
both are refused when the pipeline is saved and when it compiles. Storage is
read through source nodes, whose connections govern it.

The sandbox-side nodes are bounded by design — a CDC peek, a stream drain, a
SaaS push — and none of them is where the size problem lives. Each reuses
the pandas compiler's own emitter for that node, so the two engines cannot
disagree about what it does.

**Same answer on either engine.** Where pandas semantics differ from SQL's,
the pandas behaviour is reproduced on purpose: a null group key forms a
group (`dropna=False`), nulls sort last in either direction, a join suffixes
shared columns `_x`/`_y` and collapses a same-named key to one column, a
null fails a range, regex or allowed-values check. Filter conditions and
derived columns keep their pandas `query`/`eval` spelling; the compiler
translates them to Spark SQL at save time — `and`/`or`/`not`, `&`/`|`/`~`,
`in [...]`, `.isnull()`, the everyday `.str` and `.dt` accessors — and a
construct Spark has no equivalent for is refused at save, naming it and the
fix (usually: a SQL step). A SQL step is Spark SQL on this engine, DuckDB SQL
on the pandas engine; the overlap is large but not total.

Where the two dialects disagree the disagreement is usually silent, which is
the dangerous part — so the one case found in practice is refused at save
rather than left to the run: `regexp_extract(s, pattern)` with no third
argument returns the **whole match** in DuckDB, while Spark reads the absent
argument as **capture group 1** and fails outright if the pattern has no
groups. Left alone it surfaces as `INVALID_PARAMETER_VALUE.REGEX_GROUP_INDEX`
from inside a cluster, minutes in and after the sources have been read. Write
the group you mean — `regexp_extract(x, pattern, 0)` for the whole match, `1`
for the first group — and both engines agree.

**What the Spark engine refuses**, at save time, in words: merge into plain
files (merge needs a Delta or an Iceberg table), merge into a database
(append or replace, or merge on the pandas engine). An Iceberg target was
refused too until R459: there was no Iceberg for Spark 4.2. Which duplicate `dedupe` keeps is
not defined on a cluster; pandas keeps the first.

### Where the cluster comes from

Admin → Developer runtime → Spark engine picks one of two providers for the
whole deployment.

**An endpoint you run (`static`, the default).** One Spark Connect endpoint,
shared by every run; the platform does not manage its lifecycle. Set it there
or as `SPARK_CONNECT_URL` (the setting wins); until one is set the engine
picker says so and the option is disabled. Locally, Compose runs a single-host
Spark 4.1 Connect server with the S3A, Delta, Iceberg and JDBC connectors
already on it, started with everything else:

```bash
docker compose up -d
```

and `sc://spark-connect:15002` is the endpoint. The first start downloads the
connector jars into a volume; later starts are fast. In production the endpoint
can be a standalone cluster, a Spark Connect server in front of one, or a
managed service that speaks Spark Connect.

The Compose server requires a pre-shared **token** (`setup.sh` generates
`SPARK_CONNECT_TOKEN`; the server enforces it and the app sends it to every run,
so a notebook kernel sharing the internal network cannot drive the Spark driver
unauthenticated). It also drops to a non-root user for the driver JVM. A managed
or remote cluster carries the token in the URL instead
(`sc://host:15002;token=…`), or over TLS (`;use_ssl=true;token=…`); either way
the token is kept out of every run log. Leave `SPARK_CONNECT_TOKEN` blank only
for an endpoint that does its own authentication.

**One cluster per run, on Kubernetes (`k8s`).** Available when the app itself
runs in a cluster. Each Spark-engine run gets its own driver pod — which is
also its Spark Connect endpoint — plus the executor pods it asks for, sized in
the admin form (executors per run, cores and memory each, driver memory). They
are deleted when the run ends, so a run's size is the node pool rather than one
box, and nothing is paid for between runs. Apply the reference manifest first:

```bash
kubectl apply -f deploy/k8s/spark/spark-runtime.yaml
```

It carries the `agentswarms-spark` namespace, the ServiceAccount the driver
needs to ask for its executors, the RoleBinding that lets the app's own
ServiceAccount (`agentswarms`, in `deploy/k8s/app/agentswarms.yaml`) create
and delete drivers there, the ResourceQuota that bounds every Spark run at
once, and the NetworkPolicy that lets a sandbox and the app reach a driver.
Spark pods live in their own namespace on purpose: a kernel is under a
default-deny policy whose only way out is the HTTP egress proxy, and a driver
has to reach object storage and databases directly.

Three things keep a per-run cluster from outliving its run. Executors are
_owned_ by the driver pod, so deleting the driver garbage-collects them. The
driver carries `activeDeadlineSeconds` past the run's own timeout, so the
kubelet ends it even if the app never comes back. And every object is labelled
with the run id, so the ETL sweep can find and delete a cluster whose run is
over even when nothing in the database points at it any more.

Provisioning is not instant — resolving the connector jars on a stock image
takes minutes — so the run stays **queued** while its cluster comes up, and the
orphan reaper knows to wait for it. Build an image with the jars baked in and
set `SPARK_PACKAGES=` (empty) to skip that entirely; it is the single biggest
difference to how quickly a Spark run starts.

Either way, Spark Connect is gRPC and cannot go through the HTTP egress proxy,
so the endpoint's host is added to the run's no-proxy list and must be
reachable from the sandbox network directly.

Credentials for object storage travel as per-call data-source options —
scoped to the read or write, never set on the cluster's shared
configuration where another session could read them. Warehouse credentials
go to the JDBC driver the same way.

**Every target is written by the cluster.** Object storage and warehouses
always were. A **lakehouse** target used to be the exception: DuckLake has no
Spark connector, so the result was collected to the driver with `.toPandas()`
and loaded from there — which meant a pipeline sized for a cluster still had
to fit its RESULT in one process, and a big one died holding it.

DuckLake still has no Spark connector. What changed is that it does not need
one. The executors write ordinary Parquet into the lake's own bucket under
`_spark_stage/<node>/<run id>/`, and the driver then issues a single statement
that streams those files into the table. The frame never exists in the driver,
only the statement does. The staging prefix is deleted once the load commits;
if that delete fails the run still succeeds and says where the files were left,
because the rows are already committed and a leftover prefix is rubbish rather
than damage.

The load copies the rows rather than adopting the Parquet where it lies.
DuckDB's `ducklake_add_data_files` can register external files and does work —
but adopted files sit outside DuckLake's own layout, and what compaction,
snapshot expiry and orphan cleanup then do with them is not something this
project has satisfied itself about. Writing twice costs time; losing a file an
old snapshot still references is not a cost.

Only two targets still take the collected result: **HTTP** and **SaaS**. Both
post a few hundred records at a time to an API, so there is nothing for a
cluster to parallelise and the row counts that reach them are small by nature.

**Versions (R459).** One set, chosen so that every piece has a build for the
same Spark: Spark **4.1.4** (`apache/spark:4.1.4-python3`, Java 21), Delta
**4.4.1** (its `delta-spark_4.1_2.13` artifact), Iceberg **1.12.0**
(`iceberg-spark-runtime-4.1_2.13` and `iceberg-aws-bundle`), `hadoop-aws`
**3.4.2** (the image ships hadoop-client 3.4.2, and S3A must match it), and
`pyspark-client` **4.1.4** in the sandbox image (the Connect protocol is
versioned). Spark 4.2 is newer, and was the version until R459, but Iceberg
publishes no runtime for it (`iceberg-spark-runtime-4.2_2.13` is not on Maven
Central, checked 2026-11-08), so it meant a Spark engine without Iceberg.
`src/utils/etl/sparkVersions.ts` is the one place the set is written down;
`tests/unit/sparkVersionSet.test.ts` holds the Compose file, the sandbox
image and the admin form to it. Neither server runs the Spark UI: a Spark
Connect job's call site is its request, and a request carries a read's S3
options, so the UI listed every run's keys (R459).

**Settings and environment.** Each is the settings row first, then the
environment, then the default. The admin form says under a field when the
environment's value is the one in force, and a saved size has a Reset back to
it. `SPARK_PROVIDER` only applies once migration `20261217000000` has run:
before it, the column defaulted to `static` on a row that always exists, so
the variable was never read (R653).

| Setting              | Env                                                           | Default                         | What it does                                                                             |
| -------------------- | ------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------- |
| Clusters come from   | `SPARK_PROVIDER`                                              | `static`                        | `static` (a shared endpoint) or `k8s` (one per run)                                      |
| Endpoint             | `SPARK_CONNECT_URL`                                           | —                               | `static` only: where every run dials                                                     |
| Spark image          | `SPARK_IMAGE`                                                 | `apache/spark:4.1.4-python3`    | driver and executors; the default is pinned by digest (the server's)                     |
| Executors per run    | `SPARK_EXECUTORS`                                             | 2                               | `k8s` only: executor pods one run asks for                                               |
| Cores per executor   | `SPARK_EXECUTOR_CORES`                                        | 1                               | `k8s` only                                                                               |
| Executor memory (MB) | `SPARK_EXECUTOR_MEM_MB`                                       | 2048                            | `k8s` only                                                                               |
| Driver memory (MB)   | `SPARK_DRIVER_MEM_MB`                                         | 2048                            | `k8s` only; collected results land here                                                  |
| —                    | `SPARK_PACKAGES`                                              | the four connectors             | set empty for an image that already has them                                             |
| —                    | `SPARK_K8S_NAMESPACE`                                         | `agentswarms-spark`             | where per-run pods live                                                                  |
| —                    | `SPARK_K8S_SERVICE_ACCOUNT`                                   | `spark-driver`                  | the driver's identity                                                                    |
| —                    | `SPARK_K8S_STARTUP_TIMEOUT_SECONDS`                           | 420                             | how long a driver may take to answer                                                     |
| —                    | `SPARK_K8S_NODE_SELECTOR` / `SPARK_K8S_TOLERATIONS`           | —                               | JSON; the driver pod's placement (executors': the pod template)                          |
| —                    | `SPARK_K8S_EXTRA_CONF`                                        | —                               | comma-separated `spark.*=value` for anything else                                        |
| —                    | `SPARK_K8S_PULL_POLICY`                                       | `IfNotPresent`                  | the image pull policy, for the driver pod and (through Spark) its executors              |
| —                    | `SPARK_K8S_RUN_AS_USER`                                       | 185                             | the driver pod's uid, your Spark image's user (executors: the pod template)              |
| —                    | `SPARK_K8S_DRIVER_CPU_REQUEST` / `SPARK_K8S_DRIVER_CPU_LIMIT` | `500m` / `2`                    | driver CPU                                                                               |
| —                    | `SPARK_K8S_DRIVER_SCRATCH`                                    | `8Gi`                           | the driver's writable scratch (shuffle spill, ivy cache)                                 |
| —                    | `SPARK_K8S_EXECUTOR_POD_TEMPLATE_CONFIGMAP`                   | —                               | a ConfigMap every driver pod mounts, holding the executor pod template (`executor.yaml`) |
| —                    | `SPARK_K8S_EXECUTOR_POD_TEMPLATE`                             | the ConfigMap's `executor.yaml` | the template's path on the driver; needed under a `restricted` Pod Security Standard     |

## Quality gates

The **Quality gate** transform validates the frame flowing through it. Rules:
`not_null`, `unique`, `range` (min/max, half-open allowed), `regex`,
`allowed_values` — all column-scoped — plus `row_count_min` for the frame
itself. Each rule carries a severity:

| Severity | On violation                                              |
| -------- | --------------------------------------------------------- |
| `fail`   | Abort the run with `RuntimeError: Quality gate <name>: …` |
| `warn`   | Log `[quality] WARN …` and continue                       |
| `drop`   | Log `[quality] DROP …`, remove offending rows, continue   |

`drop` is not offered for `row_count_min`: a frame that is too short has no
offending rows to remove, so the only answers are abort and carry on. A saved
rule that asks for it is recorded and run as `fail`.

Every rule's outcome — violating row counts included, zero or not — lands in
the run's `quality` metric, so a Runs-tab entry answers "what did the gate see"
without re-running anything. `[quality]` log lines carry the same numbers for
live tailing. Nulls violate `range` and `regex` (use `not_null` to name that
explicitly); `unique` counts every row of a duplicated key, not just the
extras. Malformed rules (no column, range without bounds, unknown check) are
compile-time save errors, not runtime surprises.

Verified against the seeded `orders.csv` (308 rows, planted defects): warn
`not_null(customer_id)` reported 6, warn `unique(order_id)` reported 16, drop
`range(amount, min 0)` removed 4 — 304 rows loaded; flipping the null rule to
`fail` aborted the run with the rule and row count in the error.

## Streamed rows (webhook ingest)

`POST /api/etl/ingest` (same Bearer trigger token as `/api/etl/run`) stages
JSON rows for a pipeline — up to 1,000 rows / 1MB per request, 500k backlog
cap, globally rate-limited. An **ingest** source node drains the staging in id
order with the CDC consume/peek shape: each run first deletes what the
previous run durably loaded (ids at or below the engine cursor), then reads
the rest and reports the new max id as its watermark. Push whenever events
happen and let the schedule load them, or call `/api/etl/run` right after
pushing for near-real-time. Rows arrive with `_ingest_id` and
`_ingest_received_at` alongside their own fields. Node previews read the
backlog without consuming it. Verified live: 3 pushed rows loaded, 2 more
pushed, second run drained the first 3 and loaded exactly the 2 new ones.

## Streaming sources (Kafka, Kinesis, Pub/Sub)

Three source nodes read a stream in **micro-batches on the pipeline's own
schedule**: a **Kafka / Redpanda topic** (and anything that speaks the Kafka
protocol - Confluent, MSK, Event Hubs), an **Amazon Kinesis stream** and a
**Google Pub/Sub subscription**. A run reads from where the previous run
durably loaded, up to _messages per run_ or until the stream has been quiet
for _stop after quiet_, and reports the new positions - Kafka offsets per
partition, Kinesis sequence numbers per shard - as its engine-managed
watermark, the same `etl_pipeline_state` cursor the CDC source uses. The
cursor is persisted only when the run's load committed, so a run that fails
after reading re-reads the same messages: **at-least-once, never lost**. A
cursor that cannot be read is not a missing one: the run does not start, and
the retry ladder tries again, rather than reading every source from the
beginning (R253). No
consumer-group offsets are committed to the broker; the platform is the
record, and a preview reads without moving anything. Pub/Sub is the
exception, because it has no replayable position: a message is acknowledged
as it is read (never on a preview), so give the subscription a dead-letter
topic, or use Kafka, when a failed run must not lose messages.

Rows carry the payload - a JSON object's keys become columns, or one `value`
column for text - plus `_stream_*` metadata (`_stream_topic`,
`_stream_partition`, `_stream_offset`, `_stream_key`, `_stream_timestamp`
for Kafka; shard, sequence, key and arrival time for Kinesis; message id,
publish time and attributes for Pub/Sub). Schedule the pipeline every minute
for a near-real-time feed into the lakehouse, or make it **continuous** (next
section) for a feed measured in seconds; the merge target with primary keys
deduplicates a replayed batch.

Credentials are **secrets by name**: the node names the secrets (Settings →
Secrets) holding the SASL username and password, the AWS access key pair, or
the service-account JSON, and the run resolves them as the owner into the
node's env stem (`ETL_<NODE>_SASL_USERNAME`, `ETL_<NODE>_ACCESS_KEY_ID`,
`ETL_<NODE>_CREDENTIALS_JSON`, …). Their values never enter the graph. The
broker or service host must already be on the **sandbox egress allow-list**
(Admin → Developer runtime); a run refuses before it starts when it is not,
naming the host - a pipeline author cannot widen where the sandbox may
reach. **The same check covers an HTTP API source and a reverse-ETL HTTP
target**, whose URLs are the ones most likely to point somewhere new: without
it, the run reached the proxy and came back as a urllib3 `ProxyError` ending
in `Tunnel connection failed: 403 Forbidden`, which names no host and reads
like the endpoint is down. A host is judged reachable if the allow-list
admits it the way the proxy does (a leading dot covers the domain and its
subdomains) **or** if it bypasses the proxy entirely — the app itself,
`localhost`, in-cluster suffixes. A URL completed by a run parameter
(`https://{{params.host}}/v1`) has no host to check and is left to the proxy.
One rule the pre-flight cannot see: an entry on a public suffix
(`.github.io`, `.s3.eu-west-1.amazonaws.com`) covers only itself at the proxy.
A run refused for that comes back as the proxy's own refusal, which the error
explanation turns into the host to add.

The **port** is a separate rule with the same symptom, and it is checked in the
same pre-flight. A host listed by name is reached on any port. A host listed
by IP address is reached on 80, 443, 9000 and 19000 only, and in pull mode
(ECS, EKS) every host is, because the proxy's own network rules let only those
out. Found live under the old proxy, which held every host to those ports:
a reverse-ETL target pointed at a receiver on `:8099` got
`403 Client Error: Forbidden for url: http://…:8099/hook`, which reads as the
endpoint saying no. The refusal names the node, the port and the allowed set.
The app's copy of that list is checked against the proxy's (`aclgen`) and the
AWS security group by tests, so the three cannot drift. Kafka is a raw TCP protocol, so the brokers must be reachable from the
kernel network itself (the same Docker network, a VPC peering, or
`NOTEBOOK_NETWORK`); Kinesis and Pub/Sub are HTTPS and go through the egress
proxy like every other web call. The runtime image ships `confluent-kafka`,
`boto3` and `google-cloud-pubsub`.

**Every column any message had.** A batch's columns are every key any of its
messages carried, in the order first seen. Until 2026-12-19 they were the
first message's keys alone, so a field only later messages had (a new schema
version's, a key added upstream) was dropped from the whole batch.

### Schema registry (Avro, Protobuf, JSON Schema)

A Kafka node's **Payload** can be **Schema registry**: the message is in the
registry's wire format (a zero byte, a four-byte schema id, then the encoded
body), and the run decodes it with the schema the registry holds under that
id. Avro, Protobuf and JSON Schema are all read, in the same topic if a
producer mixes them. Any Confluent-compatible registry API works: Confluent
Platform and Cloud, Karapace, and Apicurio's compatibility endpoint. Give the
node the registry's **URL** and, when it asks for basic authentication (an
API key and secret on Confluent Cloud), the two **secrets by name** that hold
them; they resolve into `ETL_<NODE>_REGISTRY_USERNAME` and
`ETL_<NODE>_REGISTRY_PASSWORD` like every other stream credential. The
registry is HTTP, so its host goes through the egress proxy and must be on
the **sandbox egress allow-list** with the brokers.

The **Registry** field also lists the registries on the Schema Registry page
(Data engineering → Schema Registry, [SCHEMA_REGISTRY.md](./SCHEMA_REGISTRY.md)),
the caller's and the ones shared with them, kept there or connected. One of
them needs no URL, no secrets and no allow-list entry for the run (the app
asks a connected one through its connection): the run reads it through the app with its own session
token, as the pipeline's owner, who must still be able to read it when the
run starts (a run whose owner can no longer see it fails before it starts,
saying so). The node stores the registry's id as `registry_builtin`.

- **Avro** is read with `fastavro`, pinned and installed for the run (the
  runtime image has the other two decoders already). References to schemas
  in other subjects are fetched and resolved; logical types arrive as dates,
  timestamps and decimals. It comes from PyPI, which the sandbox may always
  reach; an install with no route to PyPI adds `fastavro==1.14.0` to its
  runtime image.
- **Protobuf** messages carry message indexes after the schema id, so one
  schema with several messages, or nested ones, works. The reader takes the
  registry's own descriptor where it serves one (`format=serialized`), and
  otherwise reads the `.proto` text itself: Karapace 6.2 answers 500 for the
  descriptor of any schema that imports another subject. Timestamps and
  wrapper types read as values; a oneof member, a proto3 `optional` or a
  message field that was not set is empty, not its default.
- **JSON Schema** messages are JSON, validated against their schema. A
  message that does not match is unreadable (below), and the reason names
  the field and the rule it broke (`qty fails minimum 1`), never the value.
- A **key** written through the registry is decoded too, into
  `_stream_key` as text; a key in any other form reads as text. Keys are never
  quarantined.
- Each row carries `_stream_schema_id`. The schemas a run met (subject,
  version, fields) are kept per node, so a later run that meets a new one
  tells the owner which fields changed (see [Alerts](#alerts)).

**Check the registry**, in the node's editor, asks the registry from the app:
whether it answers, the topic's subject (`<topic>-value`, the topic name
strategy), its compatibility level, and its recent versions, each with the
fields it changed and the registry's own verdict on whether it is compatible
with the version before. The check is held to the run's rule: a registry
whose host a run could not reach is refused, saying so, rather than answering
"works" for a pipeline every run of which would fail.

A registry that cannot be reached, or refuses the credentials, fails the run
(the retry ladder tries again, and the messages are read again); it is the
messages, not the registry, that a node sets aside.

### Unreadable messages and the quarantine

**Unreadable messages** on a stream node decides what happens to a message
that cannot become a row: not in the registry's format, a schema id the
registry does not have, a body that does not decode with its schema, JSON that
fails its JSON Schema, or, on a JSON node, bytes that are not UTF-8 JSON.

| Setting                                    | What happens                                                                                                                                       |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Set aside in the quarantine, and go on** | The default for a new node. The message is kept on the pipeline's **Quarantine** tab; the run loads the rest.                                      |
| **Stop the run**                           | The run fails at the first one, naming its position and reason. Nothing is loaded; the next run reads it again.                                    |
| **Keep as text in a value column**         | The message becomes a row with one `value` column. How every node behaved before there was a choice, and still how a node saved before it behaves. |

Set-aside messages are posted to the platform **before** the run loads
anything. A post the platform could not take for a moment (a 5xx answer, or no
answer) is tried twice more, two and four seconds apart; a refusal is not. If
it still fails the run stops with the platform's reason, so the position never
moves past a message kept nowhere; one message is kept once however often it is read,
because the quarantine holds one row per pipeline, node and position
(`p<partition>@<offset>`, `<shard>@<sequence>`, or the Pub/Sub message id).
A set-aside message still moves the position past it, and counts toward
_messages per run_, so a topic full of bad messages drains in bounded runs.

The **Quarantine** tab lists them, newest first, with where each came from
and why. **Download** gives them as JSON lines, the bytes in base64 (up to the
first 16 KB of each, with its full size), to fix and send again; **Delete**
removes them. Each message and its key are sealed under the owner's key, as an
inbox notification is; the reason beside it names a rule and a schema id,
never a value. A run keeps at most 1,000 and counts the rest, and every
message is purged after 30 days. A run that sets any aside tells the owner
once, with the first reason.

## Auto-ingest from object storage

An object-storage source reads its whole prefix on every run. That is right
for a file that is replaced, and wrong for a landing zone where files arrive
and stay: every run re-reads everything, and an append target doubles it.
**Only files not loaded before** (on the source node) turns the prefix into a
feed:

- Every run lists the prefix and reads only the files it has not loaded. The
  engine keeps a **ledger** on the source's cursor: the newest modification
  time it loaded and the keys stamped with that exact time, so two files
  landing in the same second are told apart without a growing manifest. The
  ledger is written only after the run's load committed, like every other
  cursor, so a failed run re-reads the same files.
- **Files per run** (default 500) bounds one run; the rest wait for the next,
  so a backlog of ten thousand files drains in order rather than in one
  frame.
- A file uploaded again later carries a newer time and **loads again as a
  new version** — the honest reading of an object store, where a re-upload is
  a new object. A merge target with primary keys makes that idempotent; an
  append target keeps both versions.
- An idle run hands downstream an empty frame with the columns of the last
  load, so transforms after the source keep working between arrivals.
- The source is now **drainable**, so the pipeline can run **continuous**: one
  long-running run watches the prefix every few seconds, and with a lakehouse
  target it is exactly-once.
- **Not with a row-level cursor.** Auto-ingest and an incremental cursor are two
  cursors for one source and share one state slot, so a node with both is
  refused at save, by name. Auto-ingest loads only new FILES; the cursor loads
  only new ROWS. Pick the one that matches how the data arrives.
- **Sandbox engine only.** The Spark engine reads a prefix whole; a pipeline
  with this setting is refused at save on that engine, by name.

There is no notification-driven discovery (bucket events): the listing is the
discovery, which works on every S3-compatible store, MinIO included, and costs
one LIST per run, taken fresh each time (the listing is never served from
a cache, so a file that lands mid-run is seen on the next tick). Verified live
against a local MinIO: a continuous, exactly-once pipeline watching
`landing/*.csv` loaded each dropped file once within a tick, a run restarted
after a stop resumed from the committed ledger and read only the file that
had arrived meanwhile, a re-dropped file loaded again as a new version, and
an idle prefix cost nothing but the listing.

## Continuous pipelines

A scheduled stream pipeline reads in micro-batches on the scheduler's clock:
one run per sixty-second sweep, each paying a sandbox start, so the feed is a
minute or two behind at best. **Continuous** (Settings → Schedule) keeps one
long-running run live instead. The compiled program is the same; a run told
to loop drains the source, transforms, loads, reports its positions and
counters to the platform, advances its own cursors, and goes again — after
_poll every_ seconds only when a tick found nothing, straight away when it
did, so a backlog drains at full speed and an idle stream costs one poll.

What holds it together:

- **Positions persist every tick, after the load.** The engine cursor
  (`etl_pipeline_state`) is written when the tick's load has committed, the
  same rule a scheduled run follows at its end. A crash between a commit and
  its report replays at most one tick's batch: **at-least-once**, with a
  replay window of seconds rather than a run. A merge target with primary keys
  makes that replay invisible.
- **Exactly-once into the lakehouse.** When every target is a lakehouse
  table, the tick is one DuckLake transaction: every target's load and the
  tick's source positions — written to a hidden `_agentswarms.etl_cursors`
  table in the same catalog — commit together, or not at all. The next run
  resumes from the positions that committed _with the rows_, not from the
  report, so the crash window above closes: a crash before the commit loses
  nothing and replays the tick; a crash after it cannot replay. The card says
  _exactly-once_ beside _continuous_ when a pipeline qualifies; a pipeline
  with a storage, database, HTTP or SaaS target stays at-least-once, because
  those targets have no part in the lakehouse's transaction.
- **The sweep keeps it alive.** Every sixty seconds the scheduler starts a
  run for any active continuous pipeline that has none live. A run ends on its
  own at the **rollover** (`ETL_CONTINUOUS_ROLLOVER_MINUTES`, default 720): a
  bounded container lifetime, so memory and logs reset and an image upgrade
  reaches a pipeline that never stops. A run that fails outright is restarted
  after `ETL_CONTINUOUS_RESTART_BACKOFF_SECONDS` (default 300), not every
  sweep. The sandbox's wall-clock limit sits past the rollover, so a run is
  never cut off mid-tick.
- **The card is live.** _streaming · rows · ticks_ updates as the run reports;
  the Runs tab shows the same counters on the live run and the totals on a
  finished one. **Stop** on the card cancels the live run; pause the pipeline
  as well if it should stay stopped, because an active one is restarted by the
  next sweep.
- **What it needs.** A visual pipeline (the loop wraps the compiled graph; a
  code pipeline owns its own entrypoint) with a source that can be drained
  again and again — a Kafka, Kinesis or Pub/Sub stream, webhook ingest, change
  data capture, or an incremental cursor. A plain batch source would re-read
  everything on every tick, and the save refuses it. Concurrent runs are off
  by construction: two live runs would drain the same stream twice. Chaining
  does not fire at a rollover — a continuous run "succeeds" every time it rolls
  over, which is not the event a chain means.

Verified live against a local Redpanda from the ETL page: a Kafka topic
fed in bursts while a continuous pipeline loaded it into a lakehouse table
every three seconds; every message arrived once, the card counted them as
they landed, and Stop ended the sandbox.

## Reverse ETL (HTTP API targets)

The **HTTP API** target pushes the incoming frame to an external endpoint in
JSON batches (`POST`/`PUT`/`PATCH`, configurable rows-per-request, optional
`{<wrap_key>: rows}` envelope). Auth is a Bearer token read from an env var
bound to a platform secret (Settings → secret bindings) — resolved in the
sandbox's memory and scrubbed from logs. A non-2xx response fails the run,
which the retry ladder then handles. Verified live against a local sink:
5 rows arrived as 3 batches with the bound bearer header, and the token
never appeared in run logs.

## Reverse ETL into a SaaS tool

The **SaaS tool** target pushes rows back into HubSpot or Salesforce through a
connection you have already made — the same one that syncs contacts _in_ syncs
them back _out_, so there is no second copy of the CRM's credential to manage.

Pick the connection, the object (Contacts, Companies, Deals, Accounts, Leads,
Opportunities…), and the column that identifies a record: a HubSpot **unique
property** such as `email`, or a Salesforce **External ID field**. Every other
column is sent as a field. It is an **upsert** — the same row twice updates
rather than duplicates.

### Why this is not just the HTTP API target with a URL filled in

**These APIs answer `200` and report per-record failures inside the body.** The
HTTP target checks the status code, sees 200, and records every row as loaded.
So a run that pushed 5,000 contacts and had 4,000 rejected for a missing
required property shows in the run history as a complete success, and nobody
finds out until somebody asks the CRM why the numbers are wrong.

This target reads the response the way each vendor actually writes it —
HubSpot's `numErrors`/`errors`, Salesforce's per-record `success` flag — and
**fails the run**, naming what was rejected and why. A Salesforce reply that is
not a per-record list at all counts as every record in the batch failing,
because "the shape was wrong so nothing was checked" must never read as
success.

Two more things it knows that a URL does not:

- **The batch cap.** HubSpot takes 100 records per request and Salesforce 200.
  Exceeding it rejects the whole batch, not one record, so the cap is applied
  here rather than left in a number you have to look up.
- **The id column must exist.** Checked against the frame before the first
  request, because otherwise every record is rejected one batch at a time.

### What it deliberately does not do

**Only HubSpot and Salesforce can be written to.** The other connectors —
Stripe, Shopify, Jira, Zendesk, Google Sheets — are read-only here. Creating a
charge or an issue from a nightly pipeline is a different kind of decision from
updating a CRM record, and this is not the door for it.

**A shared connection can be read from but not written to.** An IAM share
grants the ability to pull rows out; pushing records into somebody else's CRM
is a bigger step, and it should be its own grant rather than a side effect of
that one. Reverse-ETL targets resolve owner-only.

**Partial batches are not rolled back.** Salesforce is called with
`allOrNone: false`, so one bad record does not block the rest — the run fails
and tells you which records were rejected, and re-running is safe because an
upsert on the same key updates rather than duplicates.

The CRM's host must be on the egress allow-list (`api.hubapi.com`, or your
Salesforce My Domain) under **Admin → Developer runtime**. A run blocked by the
proxy **says so by name** — a 403 whose body is not JSON did not come from a
JSON API, so the error names the host to add rather than leaving you reading
the proxy's refusal as though the CRM had refused you. The proxy answers 407
`Request rejected by proxy` and names the host itself; the error explanation
reads that too, and also reads `407 Proxy Authentication Required`, which is
how some clients print the same refusal over plain HTTP. No proxy credentials
are involved.

## Cost attribution

The dashboard's **Runtime · 7d** card totals sandbox wall-clock across
pipelines, and each pipeline row shows its own `runtime 7d` and `rows 7d` —
computed from run start/finish stamps in `computeEtlOverview`, so a
still-running run accrues up to now and queued time costs nothing.

## Staging copies

**Duplicate** (copy icon on a pipeline row) creates `<name> (copy)`: same
graph, code, destination, alert policy and defaults — but manual schedule, a
fresh trigger token and no run history. Re-point its connections and
destination, then enable its schedule to promote.

## Change data capture

A database source in **CDC** mode (a lakehouse source too) reads what changed
in a table instead of querying it. `cdcMethodOf` (`src/lib/etlProviders.ts`)
says how: the source's own log where it has one, or, by the node's choice or
where there is none, a column that moves forward. `CDC_METHODS` in the same
file holds what each method reads and needs, which the editor shows and the
handbook repeats (a test keeps them in step).

| Source | Method | Position kept between runs |
| --- | --- | --- |
| PostgreSQL, TimescaleDB, AlloyDB | `_cdc_wal2json`: a `wal2json` slot (below) | LSN |
| MySQL, MariaDB | `_cdc_binlog`: python-mysql-replication, non-blocking, from the last position to the log's end when the read began, stopping only between transactions | `{"file", "pos"}` |
| SQL Server, Azure SQL | `_cdc_mssql`: `fn_cdc_get_all_changes_<capture>(…, 'all update old')`, the newest capture instance that reaches back to the last position | LSN, as text |
| Oracle | `_cdc_logminer`: committed data only, values by `DBMS_LOGMNR.MINE_VALUE` from the redo side, or the undo side where the change did not touch the column; in a pluggable database Oracle finds the log files, elsewhere they are added to the session | `{"mine", "commit"}`: the oldest transaction then open, and the last commit read |
| Snowflake | `_cdc_snowflake`: `CHANGES (INFORMATION => DEFAULT) AT … END …` | a timestamp, five seconds behind now |
| BigQuery | `_cdc_bigquery`: `CHANGES(TABLE …, start, end)` a day at a time, eleven minutes behind now; the snapshot is `FOR SYSTEM_TIME AS OF` the same moment | a timestamp |
| Databricks | `_cdc_delta`: `table_changes(…, from, to)` | table version |
| Lakehouse | `lakeChangesSql` (`src/utils/lakehouse/lakeChanges.server.ts`), run by the app: `ducklake_table_changes` between snapshots, under the change feeds' access rules | snapshot id |
| Any database or warehouse | `_cdc_column`: the provider's own batch read, pushed down on the column | the column's highest value |

The helpers are `src/utils/etl/cdcReaders.ts`, emitted only for the methods a
graph uses. All of them keep the same rules:

- **No gap.** The position is noted before the first run's snapshot, so a
  change made while the table is read is read again, never missed.
- **At least once.** A run starts from the position the last run that loaded
  reported. One that fails reads the same events again, and a merge applied
  twice ends at the same rows.
- **No silent loss.** When the source no longer keeps what the next run needs
  (a purged binlog, a cleaned-up change table, an expired snapshot), the run
  fails and says which, and how to keep it longer.
- **A preview** shows rows of the table and records nothing.
- **A changed key** deletes the old one. MySQL, SQL Server, Oracle and
  PostgreSQL (`include-pk`) compare the key before and after; Snowflake,
  Databricks and the lakehouse give the row before, which goes out as a delete
  ahead of the row after.
- **Quiet ticks** of a continuous run report no position (under exactly-once a
  report is a commit, and on the lakehouse a commit is a new snapshot), but for
  once an hour, so a log cannot expire under a quiet table's place.

By column cannot see a row removed outright, nor one committed late with an
older value than the last run's highest; the editor says so beside the choice.

**What is refused, so that nothing is missed in silence.** A PostgreSQL table
that has no primary key and does not log whole rows; a MySQL or MariaDB binlog
that is compressed, or has partial JSON updates (python-mysql-replication does
not read those events, and would pass over them); Oracle changes from before an
`ALTER TABLE` that LogMiner can no longer name the columns of. A `TRUNCATE` is
one statement in the PostgreSQL, MySQL, MariaDB and Oracle logs, and the run
warns. A row that InnoDB's foreign-key cascade changes is not in the binlog at
all, which only Check setup can tell. The handbook's Change data capture page
lists every limitation, by source (`src/routes/docs.etl_.cdc.tsx`).

**Run against real servers**, each read being compared with the table it
copies: PostgreSQL 16.16, MySQL 8.4.11, MariaDB 11.4.13, SQL Server 2022 CU27
and Oracle Database 23.26 Free, in a pluggable database and in the root.
Snowflake, BigQuery and Databricks follow the vendors' documentation and have
not been run against an account.

**Check setup** (`cdcProbe.server.ts`) runs the method's checks through the
connection's read-only query path and lists what is missing with the statement
that turns it on. A check whose read fails is "could not be read", not
"missing".

The PostgreSQL method reads a logical-replication slot (wal2json, format v2).
The engine names and creates the slot (`aswarm_<pipeline>_<node>`), takes an optional initial
snapshot AFTER slot creation so nothing falls in the gap, and hands each run
last run's durably-loaded LSN as the cursor: a run first CONSUMES the slot up
to that LSN, then PEEKS everything newer — a crash between read and load
re-reads the same changes rather than losing them (at-least-once). The snapshot
reports the slot's own LSN, so a run with no cursor is one whose snapshot never
loaded, and it takes the snapshot again; a cursor without its slot means the
slot was dropped, and the run stops. The log names the table a row is stored
in, so the tables asked for are the table and everything that inherits from it:
partitions, and a hypertable's chunks. A large value an update did not touch is
left out of the log, and is taken from the old row or from the table. Values
arrive as text and go through the driver's own converters, so that a date or a
JSON column is what the snapshot has. Rows carry
`_cdc_action` (I/U/D), `_cdc_deleted`, `_cdc_lsn` and `_cdc_seq`, the order
the slot gave them (the LSN as text does not sort: `0/9` after `0/10`).

What the target does with the log is the target's choice:

- **Append / plain files** — a change event log, every version kept.
- **Merge + Delta table** — an applied mirror of the source table: dlt's
  upsert merge handles inserts and updates, and an explicit transactional
  delete pass applies `_cdc_deleted` rows (dlt's delta upsert has no
  hard-delete path of its own — its merge builder only update/inserts).
- **Merge into a database or the lakehouse** — by the target's strategy (see
  Filter rows, merges and new targets above): a mirror, flagged deletes, or a
  history of every version.

Deleting a pipeline drops its slots best-effort — a leaked slot would make
the source database retain WAL forever. Requirements: PostgreSQL, Timescale
or AlloyDB with `wal_level = logical` and the wal2json plugin (Debian/Ubuntu:
`postgresql-<v>-wal2json`); on releases that have `output_plugin_libraries`
(current PostgreSQL minors), wal2json listed there, or slot creation fails
with "library "wal2json" may not be used as an output plugin"; plus TCP
reachability from the runtime network. CockroachDB, Greenplum and YugabyteDB
have no wal2json; their changes come by column.

Verified live against a wal2json Postgres: snapshot, then three mutation
rounds — the Delta mirror matched the source table exactly (inserts, updates
AND deletes), the LSN cursor advanced through `etl_pipeline_state`, and
deleting the pipeline removed the slot.

## Open-table formats

An object-storage target can write **Delta Lake** or **Iceberg** tables
instead of plain files (Table format on the target node). dlt's filesystem
destination does the writing — delta-rs for Delta, pyiceberg for Iceberg —
so the result is a real table: `_delta_log/` transaction log, or Iceberg's
`data/` + `metadata/` tree with manifests and snapshots. File format is
forced to Parquet (that is what the table formats materialise); requirements
pull `dlt[deltalake]` / `dlt[pyiceberg]` automatically. The crawler hides
each format's bookkeeping (underscore rule for Delta; json/avro under a
`metadata/` segment for Iceberg) and catalogs the data files as one asset,
which is also the fqn lineage records. Verified live against MinIO: both
formats written, crawled as single clean assets with correct row counts.

**On the Spark engine (R459).** Both formats run on the cluster too. Delta is
Delta Lake's own writer (MERGE included); "evolve" adds new columns
(`mergeSchema`), and replace takes the frame's shape (`overwriteSchema`), where
before R459 either failed on Spark. An Iceberg target writes **the same table
the pandas engine writes**, so a pipeline can move between engines: the run
lists `metadata/*.json` at `dataset/table` and registers the last one (dlt's own
rule) in an Iceberg JDBC catalog over an in-memory SQLite database that lives
in the run's Spark session, commits (append, replace, or Iceberg's MERGE), and
the next metadata file is named `NNNNN-<uuid>.metadata.json`, one past the
file it read, which sorts where the pandas engine looks. A new table is
format v2. The run also writes dlt's two columns, `_dlt_load_id` and
`_dlt_id`: dlt makes them required, and Iceberg cannot add a required column,
so without them each engine refused the other's table (measured). Measured on
one table, in turn: pandas creates 100 rows, Spark appends (200), Spark merges
by key (250), pandas appends (350), Spark replaces (100), pandas appends (200),
every count equal in pyiceberg and DuckDB. Neither engine locks the table
against a second writer at the same moment (there is no catalog to lock), so
one pipeline per table.

## Alerts

Each pipeline has an alert policy (Settings → Alerts): **run fails** (on by
default, fires only after the retry ladder is exhausted), **run recovers**
(on by default — the first success after a failure), and **every success**
(off by default; noisy on tight schedules), and **data issues** (on by default):
a stream node meeting a registry schema it had not read before, with the
fields that changed; a `warn` target logging [schema drift](#schema-drift);
and a run setting messages aside in the quarantine, once per run. A
continuous run says each as it happens, not at its rollover. Delivery goes through the
platform's notification chokepoint: an in-app notification row plus a
best-effort mirror to every Slack / Teams / Discord / generic-webhook channel
connected on the Integrations page. A dead webhook never fails the run —
channel errors are logged and surfaced as delivery-health badges on the
Integrations page.

## Platform dataset sources

The **Platform dataset** source node reads a dataset that already lives on the
platform — an upload, a prep-flow output, or a table synced from a SaaS
connector (Salesforce, HubSpot, …). The sandbox fetches the rows from the app
over its own session token (`{"part": "etl_dataset"}` on the source route), so
ownership is enforced server-side, nothing is signed for a browser, and no
extra credentials exist to leak. Reads are capped at 200,000 rows with a loud
`[etl] WARN … truncated` log line beyond that. Lineage records the upstream as
`platform:<dataset name>`.

## Node previews

Select any canvas node and **Preview data** runs its ancestors in the sandbox
on sampled sources (500 rows per source) and shows the first 50 rows of the
frame that node produces — a target previews exactly what it would load. The
preview is a freshly compiled script with no dlt, no writes and no watermark
movement; source credentials resolve exactly as a real run's do (over HTTP into
process memory), destinations and drift baselines are skipped. A broken graph
fails at the compile step with the compiler's message, before any container
starts.

## What a lakehouse node may read and write

A pipeline runs as its owner, and its lakehouse nodes get the same checks as
the owner's queries in the Lakehouse SQL editor:

- **Every schema a source query reads** must be the owner's own or shared with
  them. The node's own schema field is only where the query starts. Table
  functions such as `read_parquet()` and unqualified table names are refused,
  as they are in the editor.
- **A shared table under its owner's row filter or column masks** is read
  through the policy: the pipeline gets the rows and values its owner may
  see, exactly as the SQL editor shows them.
- **A shared table under a policy is read-only** for everyone but its owner,
  so a pipeline cannot target it.

These are checked before a run or a preview starts, so a graph that cannot run
fails with its node's name, and again by the app on every read and load.

## The sandbox holds no lakehouse credential

A pipeline's code runs in a sandbox, and since October 2026 that sandbox is
given **no lakehouse credential at all**: no catalog connection string, no
object-store key. The app does the lakehouse work for it, over the session
channel the sandbox already uses for its code and secrets:

- **A source** is read by the app, as the pipeline's owner, through the SQL
  editor's checks and the owners' policies. The rows come back as one Parquet
  file behind a short-lived presigned URL, which the sandbox deletes once read.
- **A target's** rows go up as Parquet to a presigned URL under the run's own
  staging prefix, and the app loads them into the table. A merge refuses rows
  that lack its primary key instead of matching the whole table.
- **Exactly-once** continuous runs gather every target's rows for a tick and
  hand them to the app with the tick's positions; the app commits both in one
  transaction, and a restarted run resumes from the positions that committed.

The app serves only what the run declared when it started: its own lakehouse
sources, by node, and its own targets. A Custom Python node can call the
helpers, and it can read nothing else and write nowhere else. Staging lives
beside the lake (`_sandbox_staging/<session>/`), is deleted when a load
commits, and the runtime reaper deletes whatever a dead session leaves.

The Spark engine's lakehouse target is the exception for now: the cluster
writes its Parquet itself, so that target still runs with the store's
credentials. See [Sandbox lakehouse access](./SANDBOX_LAKEHOUSE_ACCESS.md).

## Lakehouse targets never reach the catalog from the kernel

A pipeline whose target is a lakehouse table, on either engine, does not attach
DuckLake inside the kernel (R230). The sandbox engine stages its rows; the Spark
engine's executors write Parquet into the run's staging prefix with a
credential scoped to it. In both cases the app loads the staged files into the
declared target. The kernel never holds the catalog's connection string, so the
catalog needs no route from the kernel network. Since R412 it has none
(VA-42): see
[Lakehouse § only the app reaches the catalog](./LAKEHOUSE.md#only-the-app-reaches-the-catalog).

## Native warehouse targets

Database targets route by provider. PostgreSQL, MySQL and SQL Server families
load over SQLAlchemy as before. **Snowflake, BigQuery and Databricks** load
through their native bulk paths (dlt's `snowflake`, `bigquery` and
`databricks` destinations — staged loads, not row-by-row inserts), reusing the
same warehouse connections the BI workspace holds: Snowflake authenticates
with the stored programmatic access token over the OAuth authenticator,
BigQuery with the service-account key, Databricks with the workspace token
against `/sql/1.0/warehouses/<id>`. The engine hands the sandbox one
`ETL_<NODE>_DEST_CREDS` JSON env var per native target; every token in it is
registered with the log scrubber. Requirements pull the matching dlt extra
(`dlt[snowflake]`, …) instead of a SQLAlchemy driver.

Reading these systems is the job of the [warehouse readers](#warehouse-readers).
Redshift, ClickHouse, Trino and Athena load through the
[warehouse writers](#warehouse-writers), not dlt.

## Warehouse readers

A database source on Snowflake, BigQuery, Databricks, Redshift, ClickHouse,
Trino or Athena compiles to a call into one generated helper per system
(`READERS_PY` in `src/utils/etl/readers.ts`, emitted only when a source needs
it):

| Provider | Client | Signs in with |
| --- | --- | --- |
| Snowflake | `snowflake-connector-python` | the stored access token, OAuth authenticator |
| BigQuery | `google-cloud-bigquery` | the service-account key (an `http://` endpoint means an emulator, anonymous) |
| Databricks | `databricks-sql-connector` | the workspace token, the connection's SQL warehouse |
| Redshift | `boto3` Data API | the access keys; workgroup or cluster; polled, then paged |
| ClickHouse | `clickhouse-connect` | user and password over HTTP(S) |
| Trino | `trino` | user and password, or an access token |
| Athena | `pyathena` (pandas cursor) | the access keys; results to the connection's output location |
| Oracle | `oracledb` (python-oracledb, thin mode) | user and password straight to the listener (host, port, service name); LOBs fetched as text |

- **Credentials** travel as one `ETL_<NODE>_CREDS` JSON env var built by
  `readerCreds` in `service.server.ts`; every secret in it is registered with
  the log scrubber. The pipeline-owner rule is unchanged.
- **Egress** is checked before the run starts: `readerHosts` lists the hosts a
  reader will call (Athena adds its results bucket), and a host missing from
  the sandbox allow-list refuses the run, naming it.
- **Run parameters** in a source query (`{{params.NAME|default}}`) are bound,
  never pasted: `:p0` for the SQL families (SQLAlchemy `text()`), Databricks
  and Redshift (the Data API's named `Parameters`); `%(p0)s` for Snowflake,
  ClickHouse and Athena (a literal `%` is doubled once anything is bound);
  `@p0` for BigQuery (STRING parameters); `?` for Trino; `:p0` for Oracle. A
  value arrives as text. A query with no reference compiles exactly as before.
- **Incremental** reads push the cursor down as a literal of the cursor's type
  (`_lit`): numbers bare, `TIMESTAMP '…'` on Trino and Athena,
  `parseDateTime64BestEffort('…')` on ClickHouse.
- **Preview** wraps the query in a 500-row `LIMIT` (Oracle: `FETCH FIRST 500
  ROWS ONLY`, and subquery aliases that do not start with an underscore).
- **Spark engine:** these sources read on the driver.
- **Requirements** add the client package per reader (`READER_REQUIREMENTS`).

Tested: ClickHouse 25.8 and Trino 484 in containers, Snowflake on fakesnow,
BigQuery on its emulator (the emulator hangs on any TIMESTAMP comparison, so
incremental BigQuery reads wait for a real project), Redshift on a stubbed
Data API client. Databricks and Athena need a real account.

## Warehouse writers

dlt has no destination here for Trino, Oracle's thin driver or the Redshift
Data API, and its
ClickHouse destination speaks the native TCP protocol, which the connection
(an HTTP URL) does not hold. So a database target on Redshift, ClickHouse,
Trino, Athena or Oracle compiles to `_w_write(kind, creds, frame, options)`
(`SQL_WRITERS_PY` in `src/utils/etl/sqlWriters.ts`), which uses the readers'
connections (`_ch_client`, `_rs_client`, `_trino_conn`, `_athena_kw`,
`_ora_conn`). The
credentials arrive as `ETL_<NODE>_DEST_CREDS`, built by `readerCreds`, and the
egress pre-flight checks `readerHosts` ("writes to"). No dlt is installed for
these targets; `requirementsFor` adds the reader's client.

What every writer does:

- Normalises column names to lowercase snake_case (the editor's `dltName`),
  leaving `_cdc_*`, `_as_*` and `_row_hash` alone.
- Creates the schema and the table when missing, typed from the frame
  (`_W_TYPES`); adds the columns a run brings (`ALTER TABLE … ADD COLUMN`).
- Prepares merge rows with the merge helper's `_merge_prepare` (latest change
  event per key, `_as_deleted`, the soft-delete flag), so change events and
  every strategy work as on the other targets.
- Stages the run's rows in `<table>__stage_<node>` (dropped after), then runs
  the plan from `_w_plan`.

Per system:

| System | Loads by | Merge statements | Atomicity |
| --- | --- | --- | --- |
| Redshift | multi-row `INSERT … VALUES` through the Data API, 90 KB a statement, 40 a batch | `UPDATE … FROM`, `DELETE … USING`, `INSERT … SELECT`; matches fixed first in `_as_matched` | the plan is one `batch_execute_statement`: one transaction |
| Trino | `INSERT … VALUES`, 900 KB a statement | one `MERGE` with `WHEN MATCHED AND _as_deleted`, the update or delete, and `WHEN NOT MATCHED … INSERT`; replace-by and deletes by `MERGE … THEN DELETE` | one MERGE commits atomically on Iceberg |
| Athena | as Trino, 240 KB a statement; new tables are Iceberg at the target's `location`, else `s3://<results bucket>/agentswarms-tables/<schema>/<table>/` | as Trino | as Trino |
| Oracle | `executemany` with array binding and `setinputsizes`, 5,000 rows a round trip | `UPDATE … WHERE EXISTS`, `DELETE … WHERE EXISTS`, `INSERT … SELECT` and `MERGE` (no `AS`, one `WHEN MATCHED … UPDATE … WHERE newer`), aliases `tg`/`sr` (no leading underscore); matches fixed first in `_as_matched` | the plan is one transaction (DDL commits on its own) |
| ClickHouse | `insert_df` | the rows a merge touches are read (`SELECT … WHERE key IN stage`), their new versions worked out in pandas, the old ones removed by lightweight `DELETE` (or closed/flagged by `ALTER TABLE … UPDATE` with constant values), the new ones inserted | none: a failure between delete and insert is repaired by the next run, which re-reads from the same cursor |

Values in `INSERT … VALUES` are rendered by `_w_lit`: doubles carry an
exponent (Trino reads `1.0` as a decimal), times are converted to UTC,
Redshift strings spell a backslash as `CHR(92)` (whichever way a literal is
read), and dates and times are cast. History (type 2) fingerprints each row in
`_row_hash`; a changed fingerprint closes the current version (one timestamp
literal for the whole merge, so the closed version's end is its successor's
start) and inserts a new one; a full extract closes current rows the run does
not bring; a delete event closes its key.

Replace on ClickHouse fills a copy (`CREATE TABLE … AS`) and swaps it in with
`EXCHANGE TABLES`. A new ClickHouse merge table is a `MergeTree` ordered by
the merge key (when the run has no null keys), so the key lookups stay cheap.

Tested end to end: the whole writer on DuckDB in Redshift's statements and in
MERGE (`tests/unit/etlSqlWriters.test.ts`); against ClickHouse 25.8 (16
cases), Trino 484 on an Iceberg catalog (14), and Redshift's statements on
PostgreSQL 16 behind a stand-in Data API client that runs a batch as one
transaction (15). Athena's DDL and a real Redshift wait for real accounts.

## Version history

Every save that changes a pipeline's content (graph, generated or hand-written
code, requirements, mode) snapshots it into `etl_pipeline_versions` —
settings-only saves (schedule, retries, destination) do not. The Settings tab
lists the newest 50 with one-click **Restore**; restoring writes the old
content back and records the restore as the newest version, so history only
moves forward and a regretted restore has its own undo. Rows are
service-role-written and owner-read-only, and deleting a pipeline cascades its
history away.

Edits stay in the editor until **Save** (which turns on when there is something
to save; **Run now** saves first). Going back to the list, following a link, or
closing the tab with unsaved edits asks first — "Discard the changes to
"orders"?" — and Cancel keeps them (R275).

Save writes only over the pipeline the editor opened. If it was saved from
another tab or session since, Save is refused — "This pipeline was changed in
another tab or session after this page read it" — and a banner offers **Reload**
or **Overwrite with mine**; **Run now**, which saves first, does not run then.
Runs write the same row, so the check compares a fingerprint of the definition
(`src/lib/etlDefinition.ts`), not the row's `updated_at` (R287).

## Schema drift

Each target carries a **schema policy**: `evolve` (default — load whatever
arrives, today's behavior), `warn`, or `strict`. The generated code captures
the frame's column→dtype map for every target into `metrics.schemas`; on
success the engine persists it to `etl_pipeline_state` under
`schema:<node>` rows — the same pattern as incremental cursors, and stored
server-side for the same reason. The next run of a `warn`/`strict` target
receives last run's shape as `ETL_<NODE>_SCHEMA` and diffs **before the
load**: added columns, removed columns, retyped columns.

- `strict` aborts with `RuntimeError: [schema] schema drift on <dataset>.<table>: added …` —
  the destination still holds the previous run's data, because nothing was
  written yet.
- `warn` prints the same message as a `[schema] WARN` log line and loads anyway,
  updating the stored baseline, and tells the owner (the **data issues** alert).

**A new column reaches a lakehouse table.** Under `evolve` and `warn`, a load
that brings a column its table lacks adds it first, as a nullable column of the
type it was staged as, in the same transaction as the rows; the rows already
there read NULL in it. Until 2026-12-19 such a load failed with `Table "…" does
not have a column with name "…"`, so a topic whose registry schema gained an
optional field stopped its pipeline. Under `strict` the run stopped before the
load, and a write from a notebook (`lake.write`) still refuses a column the
table does not have. A nested type is written from the engine's own
description of it, every field name quoted; a column the engine cannot name
plainly fails the load and says to add it to the table first.

**An empty batch is neither checked nor recorded.** A quiet stream run's frame
is its `_stream_*` columns alone. Until 2026-12-19 it was checked like any
other: `strict` stopped the run with every payload column "removed", `warn`
logged it, and the metadata-only shape became the baseline, so the next real
batch read as every column "added". A **continuous** run now also moves the
baseline after every tick's load; before, each tick compared with the shape
the run started with, and one change was reported on every tick until the
run rolled over.

Verified live: a strict target loaded orders.csv (baseline stored), a second
run with one derived column added aborted naming exactly `added audit_flag`,
and the warn policy loaded it with the WARN line in the run logs.

## Lineage

Every successful run writes edges into `catalog_lineage`: one per (source,
produced asset) pair. Sources are labeled with what they actually are — an
object-storage path (`raw/orders/*.csv`), a database table, an HTTP URL, or
`python` for script sources. A target's fqn is the glob the file actually
lands under, so the edge meets the fqn the crawl gives the asset and the Data
Catalog's asset drawer shows it under "Data lineage · from source". That means
naming the file, not the format: dlt gzips text output, so a jsonl target is
`<dataset>/<table>/*.jsonl.gz` and a csv target `*.csv.gz`, while parquet stays
`*.parquet`. The Spark engine writes its own names (`part-*.json`,
`part-*.snappy.parquet`) and reports those instead — one graph, two globs,
depending on which engine ran it.

**Column lineage** rides beside it. A run reports the columns every node's
frame actually had, and the engine traces each target column back to the
source columns it came from by what each transform is known to do: a rename
maps names, a derive reads the columns its expression names, an aggregate
maps each output to the column it summarises, a join keeps both sides (with
pandas' `_x` / `_y` suffixes read as left and right), a union merges, a filter
keeps everything. A Python or SQL step is opaque: every output column is
recorded as depending on every input column of that step, and the edge says
so — the drawer shows those with a `≈`, so a guess is never presented as a
fact. Edges are written beside the table edges, replaced wholesale with them,
and capped so one wide opaque step cannot flood the table. The asset drawer
lists them under **Column lineage**, per column, upstream and downstream. A
SQL model's build adds its own edges the same way: each output column of the
model's SELECT, traced through DuckDB's parse to the lakehouse columns it
reads (aliases, functions, CTEs, subqueries, joins and `SELECT *`), which is
what joins a pipeline's column lineage to a model's.

Two systems share the table without clobbering each other: crawler-derived
lineage (Databricks system tables) refreshes only rows with
`source_system = 'databricks'`, ETL runs replace only their own pipeline's
rows (`pipeline_id` column, added in migration `20260836000000`; deleting a
pipeline cascades its edges away).

**Compressed text, end to end.** dlt writes text formats gzipped by default
(`<load>.jsonl.gz`, `<load>.csv.gz`), and every place that reads a bucket has
to know it. The format detector reports the inner format; column inference
decompresses the ranged-GET sample (sync-flush, so a truncated tail is fine);
the row estimate decompresses before counting lines, and returns a count rather
than an estimate when the sample covered the whole object; the dataset's glob
carries the real extension, so the Workbench, an ETL catalog-asset source and
the lakehouse mount all open files that exist; and the object-storage SOURCE
opens keys with `compression='infer'`, so a pipeline reading what another
pipeline wrote is an ordinary read.

Each of those was a separate break, found by running the bundled
reconciliation sample and then trying to query its output — see
[Adversarial log R17](./ADVERSARIAL_LOG.md).

## Data-size limits and machine sizing

On the default **pandas** engine, each run executes in ONE sandbox container
as an in-memory process: a single run never spans machines, and its working
set must fit in the container's RAM. That is the boundary this section sizes
for. A pipeline switched to the **Spark** engine does span machines — see
[Engines: the sandbox, or a Spark cluster](#engines-the-sandbox-or-a-spark-cluster)
— and is the fourth way out when the numbers below stop working. Pandas typically needs **3–5× the raw data size** in memory
(joins, wide aggregations and SCD-style self-comparisons sit at the high
end), and the per-kernel ceiling is the **batch memory limit** in Admin →
Developer runtime (default 4096 MB, 2 CPUs).

Sizing guidance for the machine running the kernels (the Docker host in the
default setup — add the app itself ~1 GB, Postgres/Supabase if co-hosted,
and multiply the kernel column by how many runs you allow concurrently):

| Data per run  | Transforms                      | Kernel mem limit         | Host machine (kernels + app) |
| ------------- | ------------------------------- | ------------------------ | ---------------------------- |
| ≤ 100 MB      | anything                        | 2 GB (under the default) | 4 GB / 2 vCPU                |
| 100 MB – 1 GB | filters, derives, dedupe        | 4 GB                     | 8 GB / 4 vCPU                |
| 100 MB – 1 GB | joins, aggregations, SCD, fuzzy | 8 GB                     | 16 GB / 4 vCPU               |
| 1 – 5 GB      | simple linear transforms        | 16 GB                    | 32 GB / 8 vCPU               |
| 1 – 5 GB      | joins / wide reshapes           | 24–32 GB                 | 64 GB / 8+ vCPU              |
| > 5–10 GB     | any                             | — not this tool          | see below                    |

Past a few GB per run, do not grow the kernel — change the shape of the work:

1. **Narrow the read**: incremental cursors (or CDC) so each run moves only
   the delta, not the history.
2. **Push transforms into the lakehouse**: land raw with a light pipeline into
   a lakehouse target, then do the joins and aggregations in SQL. DuckDB
   streams and spills to disk instead of holding a frame in RAM, so this is
   the move that changes the ceiling rather than raising it. The same applies
   to an external warehouse — load raw into Snowflake / BigQuery / Databricks
   (native bulk targets) and transform there. ELT instead of ETL.
3. Split one huge pipeline into chained smaller ones (`run after`), each with
   a bounded working set.

Host-level sizing — how many of these runs can happen at once, and how that
interacts with the lakehouse engine and app replicas on the same machine — is
in [System requirements § Sizing ETL and the lakehouse](./SYSTEM_REQUIREMENTS.md#3a-sizing-etl-and-the-lakehouse).

A run that exceeds its kernel memory dies with a container OOM (surfaced as
a failed run whose logs end abruptly); raise the batch memory limit or apply
one of the three moves above.

## Horizontal scaling

Two layers scale independently:

**Run execution (the data plane) scales out.** Kernels are dispatched
through a backend selected in Admin → Developer runtime:

- `docker` — kernels run on one Docker host; scale UP that host, and cap
  concurrency with the runtime's session limits.
- `k8s` — every run is its own pod, scheduled across the cluster; this is
  the horizontal path. Many pipelines run in parallel across nodes.
- `e2b` — runs land in externally hosted sandboxes; capacity is theirs.

Whichever backend, the unit of parallelism is the RUN: ten pipelines can
execute on ten nodes at once, but one run's dataframe still lives on one
machine (see sizing above) — unless the pipeline is on the Spark engine,
where the run's data is spread across the cluster's executors and the
sandbox is only the driver's client (see Engines above).

**The app tier scales out behind a load balancer.** App replicas are
stateless — all state lives in Postgres — and the ETL engine's scheduler
decisions are ATOMIC CLAIMS, so replicas do not duplicate work:

- a due pipeline's clock advance is a compare-and-set on `next_run_at`; one
  replica wins the tick, the rest skip it;
- a due retry claims `retrying → queued` with one winner;
- run finalisation claims the terminal status from a live one exactly once,
  so chains, alerts, lineage and crawls cannot double-fire even if the
  result callback and the orphan reaper race.

Requirements for a multi-replica deployment: all replicas share the same
database and the same runtime backend; sticky sessions are not needed
(result callbacks and trigger/ingest endpoints work on any replica). The one
per-host concern is the egress allowlist files, which each Docker host's
egress proxy reads locally — apply egress changes on every host (the k8s backend
carries egress policy in its own manifests).

## Credentials

Connections are the ones the rest of the product governs: Data Catalog storage
sources (AWS, MinIO, R2, Spaces, B2) and warehouse connections the pipeline's
owner owns. A connection shared with them through IAM is refused at run start,
saying so: everything below lands in the run's environment, where the
pipeline's own code can print it, and a shared connection's grantee is never
meant to receive its credential (R419, VA-2026-10-25-45; until then it loaded
like any other through `loadWarehouseConnectionForUser`). Each graph node's credentials
resolve at run start under its own env stem (`envKey(nodeId)` → `ETL_<NODE>_URL`,
`ETL_<NODE>_ACCESS_KEY_ID`, …); storage access stays scoped to the source's
configured bucket prefix. Code-mode pipelines keep the documented `ETL_DEST_*`
contract from the pipeline-level destination. User bindings
(`KEY={{secret:NAME}}`) ride along; one that fails to resolve is dropped rather
than fatal, so the code that needed it reports a missing variable. Every secret
that reaches the environment — bindings, stream and reverse-ETL secrets, the
keys of a bucket whose source config holds a reference — resolves only if the
pipeline's owner owns it: a secret merely shared with them never does, for the
same reason (VA-2026-10-25-29).

## Scheduling and triggering

Hourly/daily/weekly schedules are swept by the same dispatcher that drives BI refreshes
and catalog crawls (`processDueEtlPipelines` in `src/utils/etl/schedule.server.ts`,
hooked into `runCronPass`), under the shared cron lease — N app replicas produce one
sweep. `next_run_at` advances **before** the run starts: an overrunning pipeline skips a
beat instead of queueing a backlog behind itself.

External systems trigger through `POST /api/etl/run` with a per-pipeline bearer token
(minted in Settings, stored as SHA-256, shown once). One 404 covers "no such pipeline",
"no token minted" and "wrong token" — distinguishing them would tell a token guesser
which ids exist. `ETL_TRIGGER_PER_MIN` (default 6) rate-limits per pipeline, counted in
Postgres so the ceiling holds across replicas.

## Operability: retries, cron, params, chaining, incremental

The run engine owns the operational behaviours a mature ETL tool is judged on:

- **Retries** — up to 5 per pipeline, exponential backoff from 1 minute,
  engine-owned (`failOrRetry` in `src/utils/etl/service.server.ts`). Both
  failure paths — a sandbox error and a launch that could not start — converge
  on the same ladder, attempts reuse one run row (logs accumulate per attempt),
  and the failure notification fires only when the ladder is exhausted. The
  retry sweep rides the shared cron lease in `schedule.server.ts`.
- **Cron schedules** — five-field expressions in an IANA timezone
  (`src/lib/cron.ts`, no dependency): Vixie OR-rule day matching, `*/n` steps,
  DST via Intl. Validation happens at save; a snapped quarter-hour stride keeps
  next-occurrence exact in :30/:45-offset zones (Kolkata is a test case).
- **Overlap policy** — refused by default across ALL triggers while a run is
  queued/running/retrying; `allow_concurrent` opts a pipeline out.
- **Parameters** — `default_params` merged under per-run params (UI dialog or
  trigger body), pinned on the run row, delivered to `entrypoint(inputs)` via
  the existing `NB_INPUTS` plumbing. Backfills are parameterised runs.
  - **In a visual pipeline**, reference one as `{{params.NAME}}` in a source
    path, an HTTP URL, a database source query (bound as a parameter, never
    pasted), a filter expression or a SQL step, with an optional
    default after a pipe: `landing/{{params.day|2026-01-01}}/*.csv`. A field
    with no reference compiles exactly as before. A parameter with neither a
    value nor a default reads as the empty string, so a scheduled run that
    passes nothing still runs.
  - **In code mode**, read `inputs` directly in `entrypoint(inputs)`.
- **Chaining** — `run_after` starts a pipeline on another's success; cycles are
  refused at save (`etl.functions.ts` walks the chain), and the child's own
  overlap guard prevents storms.
- **Engine-managed incremental** — source nodes carry
  `incremental.cursor_column`; the compiler emits a pushed-down `WHERE` (DB)
  or a row filter (storage) reading `ETL_<NODE>_CURSOR`, reports the new
  maximum in `metrics.watermarks`, and finalize persists it to
  `etl_pipeline_state` AFTER the durable load — crash-safe in the
  re-read-not-skip direction. Empty reads keep the previous cursor.
- **Live logs** — the batch runner streams captured stdout to the result
  callback every 5 s (`{"partial": true}`); the run row's logs update while
  running and the Logs dialog tails them. **Changing the runner requires an
  image rebuild**: `docker compose build`.

Verified live (no sandbox required for most of it): the retry ladder walked to
exhaustion with correct attempt counts and audit events
(`etl.run.retry_scheduled` ×2 → `etl.run.failed`), overlap refused during
backoff, chain fired on success, and the full incremental circle ran against
MinIO — 308 rows, watermark persisted, cursor re-injected by `resolveRunEnv`,
second run loaded 0.

## Beyond pipelines: one graph from ingest to model

A pipeline chains to another pipeline with **Run after**; that was the whole
of orchestration, and SQL models and ML schedules ran on their own clocks
beside it. A pipeline can now also say what to start **when a run succeeds**,
in Settings → "After it succeeds, also…":

- **Build SQL models** — every active model you own, rebuilt in dependency
  order, or only the models you pick, with everything they depend on built
  first. The build is the same one the SQL Models page runs, recorded there
  with the trigger `chain`, and a failing model still skips its downstream.
- **Run ML schedules** — any retrain or batch-predict schedule you own,
  started exactly as its own clock would start it, recorded on the model's
  Operations tab.

Both run **as the pipeline's owner**, so the grants are the owner's, and both
are their own runs with their own records: a model that fails to build or a
retrain that is refused shows on its own page and never rewrites the
pipeline's outcome — the pipeline did succeed. The save path refuses a model
name that is not yours and a schedule that is not yours, by name.

The typical shape is ingest → transform → train: a pipeline that lands raw
rows in the lakehouse, chained to the staging and fact models, chained to the
retrain schedule whose features those facts are. Each step is visible where
it always was; the graph is the new part.

## Governance

- **RLS on both tables** (`etl_pipelines`, `etl_runs`); runs are readable by their
  owner and written only by the server, so a client cannot forge a "succeeded" row.
- **Audit events** on create, update, delete, run start and run outcome
  (`etl.pipeline.*`, `etl.run.*`).
- **AI generation** goes through the caller's own provider and the shared model
  picker, so IAM model allow-lists apply. Drafts are text in an editor until reviewed,
  saved and run.
- **Concurrency**: three runs per account at once; batch CPU/memory/time ceilings come
  from the runtime settings like every other batch kernel.

## Sample pipelines

Six worked scenarios ship in `src/lib/etlTemplates.ts`, offered by the New
pipeline dialog: a medallion branch-out (three targets from one source), an
orders/payments reconciliation (outer join + defect classification), SCD Type 2
(history with validity ranges, computed by reading the destination back), an
incremental watermark load (state persisted in the destination bucket), fuzzy
contact dedupe (canonical match keys + survivorship), and clickstream
sessionization (30-minute-gap windowing). They run against deterministic messy
datasets in `public/etl-samples/` — every defect in that data is deliberate and
counted. `orders.json` carries the same 308 rows as `orders.csv` inside the
envelope a paginated API returns (`{"meta": …, "data": {"items": […]}}`), so an
**HTTP API (JSON)** source is demonstrable on a fresh install with records path
`data.items` and nothing else to set up, and the scenarios were verified end-to-end against those counts (the
reconciliation recovers exactly the 25 missing / 12 mismatched / 6 duplicated
payments the generator planted). `tests/unit/etlTemplates.test.ts` keeps the
templates compiling and the datasets present.

## Local development with an S3 store

The stack is testable end to end with nothing but one S3-compatible container.
This uses the store Compose bundles (SeaweedFS, built as the `object-store`
image); any S3-compatible store works the same way:

```bash
# 1. Run the bundled store, and make the bucket
docker run -d --name dev-s3 -p 9000:9000 -v dev-s3-data:/data \
  -e AWS_ACCESS_KEY_ID=devaccesskey -e AWS_SECRET_ACCESS_KEY=devsecretkey123 \
  ghcr.io/agentswarms-fyi/object-store:local
curl -X PUT --aws-sigv4 'aws:amz:us-east-1:s3' \
  --user devaccesskey:devsecretkey123 http://127.0.0.1:9000/etl

# 2. In the app: Data Catalog → Sources → add an object-storage source
#    (provider MinIO, which means any S3-compatible store)
#    endpoint http://127.0.0.1:9000, bucket "etl", path-style on,
#    credentials devaccesskey/devsecretkey123.

# 3. ETL Pipelines → New pipeline → pick that source as destination → Run now.
```

The loaded Parquet appears under `etl/<dataset>/<table>/`, the post-run crawl registers
it as catalog assets, and BI object-store queries can read it immediately.

**Two things the first real sandbox run teaches** (both verified live, the hard
way):

1. **The endpoint must be reachable from inside a container.** `127.0.0.1`
   points at the sandbox itself — publish the store on `0.0.0.0` and use the host's
   LAN address (e.g. `http://192.168.1.10:19000`) in the catalog source, so the
   host-side crawler and the kernels resolve the same thing.
2. **The kernel egress proxy must allow it.** Kernels reach the network only
   through the default-deny egress proxy. Add the store's address under
   Admin → Developer runtime → Egress allowlist; raw IPs are written to a
   separate `allowed_ips` file because a domain rule never matches an IP-form
   URL, and a listed address is reached on 80, 443, 9000 and 19000, the
   object-store ports included. The proxy restarts on save.

## Files

| Piece                                        | Where                                                  |
| -------------------------------------------- | ------------------------------------------------------ |
| Visual graph → Python compiler               | `src/utils/etl/codegen.ts`                             |
| Run lifecycle, env resolution, log scrubbing | `src/utils/etl/service.server.ts`                      |
| Schedule sweep                               | `src/utils/etl/schedule.server.ts`                     |
| RPC for the page                             | `src/utils/etl.functions.ts`                           |
| AI generate/refine                           | `src/routes/api/etl.generate.ts`                       |
| External trigger                             | `src/routes/api/etl.run.ts`                            |
| UI                                           | `src/routes/_authenticated/etl.tsx`                    |
| Schema                                       | `supabase/migrations/20260834000000_etl_pipelines.sql` |
| Tests                                        | `tests/unit/etlPipelines.test.ts`                      |

The compiler treats every user string as an injection surface (`pyStr`/`pyIdent` — the
discipline the agent/swarm exporters learned the hard way), and its tests feed every
generated script to CPython's `compile()` rather than trusting shape checks.

## Known limits

- **Redshift, Trino, Athena, Oracle and ClickHouse are not destinations.** The
  five targets are object storage, a PostgreSQL/MySQL/SQL Server database, the
  lakehouse, an HTTP API and a SaaS object; Snowflake, BigQuery and Databricks
  arrive through dlt's native destinations. For the rest, land Parquet and
  query it, or use prep flows for in-warehouse transforms.
- **First run pays cold start + pip install** (a couple of minutes for the dlt stack).
- **Merge on object storage is dlt's merge** — correct, but not a warehouse
  MERGE; heavy upsert workloads belong in a warehouse. A lakehouse target
  merges as delete-then-insert inside one DuckLake transaction instead.
