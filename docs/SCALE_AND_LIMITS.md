# Scale and limits

The question this page answers is **"will this handle my data?"** — asked before
any pilot, and usually answered by a vendor with the word "enterprise".

The honest version is one sentence:

> **Aggregate queries push down into your warehouse, so table size is your
> warehouse's problem. Everything that materialises locally is capped, and the
> caps are listed below.**

A billion-row `GROUP BY` in Snowflake works because Snowflake does the work and
returns a few hundred rows. A billion-row `SELECT *` is refused — by design,
because nothing good is on the other side of it.

Every number here is a default you can change with an environment variable, and
every one is read by code you can grep for.

---

## Where the work happens

| Path                                     | Runs where                                    | Bounded by                           |
| ---------------------------------------- | --------------------------------------------- | ------------------------------------ |
| Warehouse table (linked)                 | **In your warehouse**                         | Result-row cap, timeout, concurrency |
| Local dataset (uploaded/synced)          | **DuckDB**, in the app process or the browser | Dataset row cap                      |
| Prep flow, all sources on one connection | **In your warehouse** (query folding)         | Output-row cap                       |
| Prep flow, mixed or non-foldable         | **Locally**, after fetching                   | Output-row cap                       |
| BI widget, `direct` mode                 | **In your warehouse**, at view time           | Direct-query cap                     |
| BI widget, `import` mode (default)       | **From a cached snapshot**                    | Snapshot cap — see the warning below |

---

## Choosing per dataset, and bounding the total

Each local dataset carries a **storage mode**, visible and changeable on
**Monitoring → Stored data**. That panel lists the datasets actually
holding bytes; the rest — the ones reading directly, which is most of them on a
typical workspace — are one click away behind _"Show N datasets holding
nothing"_. The modes:

| Mode     | What it does                                                  |
| -------- | ------------------------------------------------------------- |
| `auto`   | Mirror it when the row count makes that worth doing (default) |
| `import` | Always mirror — you have said this one matters                |
| `direct` | Never mirror; always read the source                          |

`auto`'s thresholds are `PARQUET_MIN_ROWS` and `PARQUET_MAX_ROWS`: too small
and the mirror costs more than it saves, too large and one table would consume
the whole budget. An **explicit mode always wins** — a setting a heuristic can
override is a setting that lies.

`MIRROR_BUDGET_BYTES` bounds how much one workspace holds. Past it, mirrors are
dropped **least-recently-used first**, and anything pinned to `import` goes only
after every `auto` one has. The owner is told which datasets went, by name.

**Eviction costs speed, never correctness.** A mirror is a cache over the same
rows; a dataset that loses one still answers the same question by reading its
rows, more slowly. Nothing in the capacity system can narrow a query's scope or
change a number — that distinction is why row caps below are disclosed on the
result and evictions are not.

---

## The caps

### Warehouse queries — `src/utils/warehouse/governor.server.ts`

| Setting                             | Default | What it bounds                                     |
| ----------------------------------- | ------- | -------------------------------------------------- |
| `WAREHOUSE_MAX_ROWS`                | `1000`  | Rows returned when a caller doesn't specify        |
| `WAREHOUSE_ABS_MAX_ROWS`            | `5000`  | Hard ceiling — no caller may exceed it             |
| `WAREHOUSE_QUERY_TIMEOUT_MS`        | `60000` | Wall clock for one query, including result polling |
| `WAREHOUSE_MAX_CONCURRENT`          | `8`     | Simultaneous warehouse queries per app process     |
| `WAREHOUSE_MAX_CONCURRENT_PER_USER` | `3`     | Per user, so one person cannot occupy the pool     |
| `WAREHOUSE_QUEUE_TIMEOUT_MS`        | `30000` | How long a query waits for a slot                  |

These bound the **result set**, never the table. `SELECT country, SUM(amount)
FROM billion_row_table GROUP BY country` scans a billion rows in the warehouse
and returns ~200 — entirely fine.

Concurrency limits are **per process**. Behind a load balancer, multiply by
replica count when sizing against your warehouse's `max_connections`.

### Local datasets — `src/utils/data/ingest.server.ts`

| Setting            | Default              | What it bounds                    |
| ------------------ | -------------------- | --------------------------------- |
| `UPLOAD_MAX_ROWS`  | `500000`             | Largest dataset accepted, in rows |
| `UPLOAD_MAX_BYTES` | `104857600` (100 MB) | Largest file accepted             |

### Generated documents — `src/routes/api/chat-docs.ts`

| Setting               | Default            | What it bounds                               |
| --------------------- | ------------------ | -------------------------------------------- |
| `CHAT_DOC_MAX_BYTES`  | `52428800` (50 MB) | Largest generated document the app keeps     |
| `CHAT_DOC_PER_MINUTE` | `30`               | Documents one user may have kept, per minute |

A document above the limit is still delivered for the session; the chat says
it will not be there after a reload.

Local datasets are a laptop-scale convenience — CSVs, sample data, SaaS syncs —
not a warehouse replacement. Past a few million rows, link the warehouse table
instead of importing it.

The SQL workbench's **in-browser** engine (DuckDB-Wasm) is bounded by the
browser tab's memory, and its inline preview shows **50 rows**
(`PLAYGROUND_ROW_CAP`). It holds only the datasets a query has named: a page
lists datasets when it opens and reads a dataset's rows the first time a query
names it (`listDatasets`, `loadDatasets` in `src/lib/sqlEngine.ts`). Before
R566 every page that listed datasets read every row of every one.

### Semantic layer — `src/lib/semanticLayer.ts`

| Constant        | Default | What it bounds                 |
| --------------- | ------- | ------------------------------ |
| `DEFAULT_LIMIT` | `1000`  | Rows when a query doesn't ask  |
| `MAX_LIMIT`     | `10000` | Ceiling for any semantic query |

Dimensions and metrics compile to SQL that runs **where the data lives**, so the
aggregation happens in the warehouse and only the grouped result travels.

### Data preparation — `src/utils/bi/prep.server.ts`

| Setting                | Default  | What it bounds                                   |
| ---------------------- | -------- | ------------------------------------------------ |
| `PREP_SOURCE_ROWS_CAP` | `500000` | Rows loaded from each source table of a prep run |
| `PREP_OUTPUT_ROWS_CAP` | `250000` | Rows a prep flow may write to its output dataset |

**Query folding** is what makes prep scale: when every source in a flow is
linked to the same warehouse connection and every step is expressible in that
dialect, the whole pipeline is compiled to one SQL statement and executed
**inside the warehouse**. The fold is _proved_ before it is trusted — the
generated SQL is run against the real warehouse first, and any parse or
semantic error falls back to local execution. A refusal therefore costs
performance, never correctness.

Folding does **not** happen when sources span different connections or mix
local and warehouse tables, or when a step has no dialect equivalent. The UI
names the reason. In that case rows are fetched and processed locally, and the
caps above apply.

When you add a warehouse table to a flow, _Snapshot_ copies up to **1,000
rows** locally for design-time preview; _Link_ reads the table in place and is
what you want for real volume.

### BI dashboards — `src/utils/bi/refresh.server.ts`

| Setting                       | Default  | What it bounds                                                                                                       |
| ----------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------- |
| `BI_LOCAL_ROWS_PER_TABLE_CAP` | `20,000` | Rows one un-mirrored dataset may contribute to a server-side query: a widget refresh, a data alert, a semantic query |

Reaching that ceiling **fails the refresh** rather than computing the widget
over the first N rows — nothing downstream can tell a figure derived from a
prefix from one derived from the table. Datasets this size normally have a
Parquet mirror (`PARQUET_MIN_ROWS`, 5,000) and never reach it; one that does,
with mirroring off or not yet synced, names the knob in the error. A dataset
shared with the user is never read from a mirror, so the cap always applies to
it.

Only the datasets a query names are loaded, so an oversized one fails the
widgets, alerts and semantic queries that read it and no others. A column or
alias that happens to share a dataset's name counts as naming it.

| Setting / field                                              | Default                  | What it bounds                     |
| ------------------------------------------------------------ | ------------------------ | ---------------------------------- |
| `PUBLIC_BI_SNAPSHOT_ROWS_CAP` or `VITE_BI_SNAPSHOT_ROWS_CAP` | `500` (ceiling `100000`) | Rows cached in a widget's snapshot |
| `DIRECT_QUERY_DEFAULT_ROWS`                                  | `50000`                  | Rows for a `direct`-mode widget    |
| `DIRECT_QUERY_MAX_ROWS`                                      | `100000`                 | Ceiling for `direct` mode          |

> [!IMPORTANT]
> **Read this before trusting a total.** Warehouse-backed widgets default to
> `import` mode: a cached snapshot of at most **500 rows**, which is fast and
> cheap and renders instantly for shared links. If a chart sums raw rows in the
> browser and the refresh hit that cap, **the number shown is a partial sum**.
>
> Two ways to get a complete number:
>
> - **`agg_pushdown`** — do the `GROUP BY` in SQL so the widget stores
>   already-aggregated rows. New widgets default to this wherever the chart type
>   supports it. It is deliberately **not** switched on retroactively, because
>   doing so would silently change numbers on existing dashboards.
> - **`query_mode: "direct"`** — re-run the query against the warehouse at view
>   time for current truth, at the cost of a warehouse query per view.
>
> The cap itself is configurable, one value read by both the browser (which
> creates snapshots) and the server (which refreshes them).
> `PUBLIC_BI_SNAPSHOT_ROWS_CAP` is read when the app starts, so changing it
> takes a restart; the server hands the same value to the page, so both sides
> agree. `VITE_BI_SNAPSHOT_ROWS_CAP` is the build-time alternative: `docker
compose` passes it as a build arg, and changing it means rebuilding the image.
> When both are set, `PUBLIC_` wins. Raising it grows every dashboard record,
> which is the cost being traded.
>
> A widget whose last refresh filled the cap sets `truncated`, and the UI says
> so rather than showing a confident wrong total. Public embeds and share links
> always render the snapshot, never a live query.

**Incremental refresh** (`incremental: { column, days }`) re-queries only the
recent window and keeps older snapshot rows. Whole time buckets are recomputed
rather than partial aggregates merged — `avg` and `count_distinct` cannot be
merged from partials. The assumption you accept is the usual one: history
outside the window is immutable, so a late edit to an old row is not seen until
a full refresh.

### Data catalog

The catalog reads **metadata only** — row counts come from stored statistics,
never a scan, so a billion-row table costs the same to browse as an empty one.
The asset table renders the first **500** matches of the current filter, and a
browser holds at most **20,000** assets; past that the page says how many it
loaded of how many exist.

A crawl lists at most **50,000 objects** per bucket (`CATALOG_MAX_OBJECTS`) and
infers a schema for the **20** largest groups. A listing that stops at the cap
removes nothing and says so, because an asset it did not see may simply be past
where it stopped. A Hive Metastore or Glue crawl reads up to **1,000** databases
and **10,000** tables, and counts up to **1,000** partitions per table. CSV/JSON schemas come from a **128 KB** head-of-file
sample; Parquet schemas come from the file's **footer**, which is also where
its exact row count is read from — neither downloads the file.

### Model registry — `src/utils/modelRegistry.functions.ts`

| Setting                   | Default | What it bounds                           |
| ------------------------- | ------- | ---------------------------------------- |
| `MODEL_REGISTRY_MAX_ROWS` | `5,000` | Models the browse page loads in one read |

The registry is read by paging in **1,000-row** steps up to that ceiling, with
the exact row count read first so the page can tell a whole catalogue from a
prefix of one. When the ceiling bites, the header says "the first N of M live
models" and a line above the filters says the rest are not loaded — the filters
and the search box work over the rows in hand, so a model past the ceiling is
not one page away, it is unreachable from that screen.

Two helpers exist for reading past it. `src/lib/pagedSelect.ts` pages by
offset for the rows themselves and reports whether its own ceiling stopped
it; `src/lib/cursorScan.ts` pages by cursor, which is what a MEMBERSHIP
question needs and what stays correct when the server's cap is smaller than
the page requested. Neither treats a short page as proof of the end.

**`.limit()` is not a ceiling you control.** PostgREST caps every response at
its `db-max-rows`, which is **1,000** on a default Supabase project; a
`.limit(2000)` above that is silently halved and supabase-js returns the short
page with no error. Any read that must be complete has to page and compare
against an exact count, which is what `pageTraces` in `src/lib/traceWindow.ts`
exists for. Paging also needs a unique column last in the ORDER BY — without it
a page boundary landing inside a tie can repeat or skip rows.

### Object-store queries — `src/utils/catalog/objectStoreQuery.server.ts`

| Setting           | Default  | What it bounds                              |
| ----------------- | -------- | ------------------------------------------- |
| `OBJECT_ROWS_CAP` | `50,000` | Rows read from EACH file a query references |

**Bucket queries are not pushed down.** The engine that can reach `s3://` needs
network access, and DuckDB has no setting that grants that while denying the
local filesystem — so it never sees user SQL. The referenced files are read up
to the cap and the query runs in the sandboxed engine over those rows, which
means a `WHERE` clause does not reduce what is fetched.

Only files the query names are read: a bucket with two hundred objects costs
one read, not two hundred, to select from one of them. A file that hits the cap
is named back to the caller, because the answer is then over a prefix of that
file rather than all of it.

### Formats

| Format        | Schema | Query | How                                       |
| ------------- | ------ | ----- | ----------------------------------------- |
| Parquet       | ✅     | ✅    | Built in. Footer read in place            |
| CSV / TSV     | ✅     | ✅    | Built in                                  |
| JSON / NDJSON | ✅     | ✅    | Built in                                  |
| **ORC**       | ✅     | ✅    | Community extension, downloaded, isolated |
| **Avro**      | ❌     | ❌    | No extension build exists — see below     |

**ORC is handled differently from everything else**, for two measured reasons.

`read_orc` does not use DuckDB's virtual filesystem. On the same connection,
one statement apart: `read_parquet('s3://…')` returns 4 columns and
`read_orc('s3://…')` returns "no files found matching". `http://` fails the
same way; a local path works. So an ORC object is **downloaded whole** before
it is read, bounded by:

| Setting                  | Default              | What it bounds                       |
| ------------------------ | -------------------- | ------------------------------------ |
| `ORC_MAX_DOWNLOAD_BYTES` | `268435456` (256 MB) | Largest ORC object that will be read |

A partial download is not a smaller ORC — the footer is at the end — so a file
over the ceiling is refused with its size rather than fetched and then failed.

And **ORC runs in a child process**, because the extension can abort the host.
On `TestOrcFile.test1.orc`, a conformance file published by the Apache ORC
project, `DESCRIBE` succeeds and reading rows panics inside the extension's
Arrow bridge in a function that cannot unwind — it calls `abort()`. That is
reachable by putting a file with a nested column in a bucket the crawler reads,
so it is never given the chance to run in the server. A crashed read kills the
child, and the message says the reader failed rather than blaming the file.

Flat ORC files read fine; nested `STRUCT`/`LIST`/`MAP` columns are where it
breaks. Schemas are read for both, so a nested file is still cataloged with its
columns even though it cannot be queried.

**Avro is cataloged but cannot be read.** It needs the DuckDB `avro` community
extension, which has no published build for the DuckDB version this project
uses — checked against the community repository for `windows_amd64`,
`linux_amd64`, `linux_arm64` and `osx_arm64`, all 404, while ORC returns 200
from the same host. The last release was for DuckDB v1.1.3. An `.avro` file
still appears in the catalog with its name and size, and the reason it has no
columns is stated rather than left as a silent gap.

### Skills in the prompt

| Variable                  | Default | What it bounds                                                                                                                                                                         |
| ------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SKILLS_INLINE_MAX_CHARS` | `8000`  | Combined skill-body size an agent may carry with every body inlined into the prompt. Past it, the prompt carries a compact index and the model loads a body on demand via `use_skill`. |

The default is measured, not guessed: all six bundled sample skills together
are ~6.7k characters, so any configuration built from them stays on the
classic inline path and nothing observable changes. Deferral exists for the
setups inlining punishes — many skills, or a few very long playbooks — where
most of what is resent on every turn is instructions for situations that are
not happening this turn. Swarm nodes attach skills per node and are
deliberately narrow, so in practice they stay inline; the gate applies to
them identically if one is ever overloaded.

### The swarm API

Per API key, enforced server-side on `/api/swarm/run`:

| Variable                       | Default  | What it bounds                                                                      |
| ------------------------------ | -------- | ----------------------------------------------------------------------------------- |
| `SWARM_RUN_RATE_LIMIT_PER_MIN` | `30`     | Requests per key per minute → 429                                                   |
| `SWARM_RUN_MAX_CONCURRENT`     | `5`      | Runs in flight per key — the one protecting your provider quota                     |
| `SWARM_RUN_TIMEOUT_MS`         | `600000` | Wall clock per run (10 min). Anything that may approach it should use `async: true` |

The run timeout is also what decides synchronous versus asynchronous calls —
a swarm with a human-approval node in any branch must be called async, because
a parked run can outlive any HTTP connection. See the API guide in the app at
`/docs/api`.

### Knowledge bases (RAG)

Per synced source: **500 items**, **400,000 characters** per document, and a
crawl depth of **5**. Retrieval is pgvector (HNSW cosine) in your Postgres by
default; `VECTOR_STORE=qdrant` moves the vector search into Qdrant, which is
what an index too large for the database — or one that must survive losing it —
wants. The chunk text stays in Postgres either way, so keyword search and the
storage growth below are unchanged.

What one answer reads: the best `KB_PASSAGES_PER_ANSWER` passages (**12**) over
every document together, each of up to `KB_CITATION_CHARS_PER_CHUNK` characters
(**1,600**), and the whole turn is capped at `KB_GROUNDING_MAX_CHARS`
(**16,000**, about 4,000 tokens). Raise both for a model with a large window and
questions that need much of a document; lower them for a small model. Below
`KB_MIN_SIMILARITY` (**0.3**) on the best chunk, with no passage holding every
word of the question, a turn is not grounded at all. See KNOWLEDGE_BASES.md → What
the model reads.

How the index is counted: both the "does this document already have chunks"
probe in the backfill and the per-document counts on the Knowledge page read
`kb_chunks` by **cursor**, not by offset, through `src/lib/cursorScan.ts`. They
used to be single unbounded selects, which PostgREST answers with at most
`db-max-rows` (**1,000** on a default Supabase project) and no error — so past a
thousand chunks the backfill re-embedded documents it had already embedded and
the page badged them "Pending embedding". The client scan stops at **50,000**
chunks and the page then says its coverage could not be read in full rather than
drawing a bar from a prefix.

What a tool costs before it is called: every enabled tool's schema rides on
every request. Most are 150–700 tokens; the `sql_query` description carries the
user's tables inline and is budgeted by `SQL_TOOL_SCHEMA_MAX_CHARS` (**4,000**
characters, about 1,000 tokens): columns until the budget is spent, names
after, `list_data_tables` for the rest.

---

## What this means in practice

**Works well:** warehouse tables of any size queried through the semantic layer,
prep flows that fold, `direct`-mode widgets, dashboards over pre-aggregated
results, catalog browsing of thousands of assets.

**Does not:** importing a billion rows into a local dataset, `SELECT *` of a
huge table into the browser, or trusting an `import`-mode widget's raw-row sum
without `agg_pushdown`.

**Sizing the app itself:** the container is CPU-light and roughly 0.5–1 GB RSS —
it streams JSON between browsers and APIs. The stateful component that grows is
Postgres (traces, audit, KB vectors); see
[SYSTEM_REQUIREMENTS.md](./SYSTEM_REQUIREMENTS.md).

**Scaling out:** the container is stateless with no sticky sessions. Background
work takes a cross-instance database lease, and `DISABLE_INPROCESS_SCHEDULER`
pins scheduling to one node. Remember that pool and rate limits are per process.

**Where a governed query's first milliseconds go:** every lakehouse statement
resolves which schemas the caller may read before it runs anything, and that is
a query against the application database — one round trip, measured at 85 ms
from inside the app container against a hosted Supabase. It is paid whether the
statement touches eight hundred rows or eight million, which is why a trivial
query never finishes faster than that floor. A deployment that cares about the
floor should look at where its application database is before anything else on
this page: the number above is network, not work.

### Machine learning — `src/utils/notebookRuntime/config.server.ts`

Training and batch prediction run inside batch sandboxes of the notebook
runtime, so the sandbox limits (`batch_cpu_limit`, `sandbox_tmpfs_mb`) apply
as well. Each value below is resolved per call as **settings row → environment
variable → default**; the settings row is edited under **Admin → Developer
runtime** and takes effect on the next job, no redeploy. Since R550 that
includes `ML_EVALUATIONS_PER_SWEEP`, `ML_EXPLAIN_MAX_ROWS` and
`ML_EXPLAIN_TOP_K`, which used to be environment only; the page shows each
value in force and whether it came from the page, the environment or the
default, and a save writes only what was changed. The four Spark sizes apply
only under `SPARK_PROVIDER=k8s`; a `static` cluster is sized where it runs.

| Setting                                  | Default                      | What it bounds                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ML_TRAIN_MAX_ROWS`                      | 2,000,000                    | Rows one training run reads. A larger table is reservoir-sampled to this many, and the version says so.                                                                                                                                                                                                                                  |
| `ML_TRAIN_TIME_BUDGET_MINUTES`           | 30                           | Wall-clock budget per run, and the most a run may ask for; candidates are skipped, not aborted, once 85% is spent.                                                                                                                                                                                                                       |
| `ML_TRAIN_MEM_LIMIT_MB`                  | 8192                         | Memory ceiling of a training sandbox. A model that needs more fails with the sandbox's OOM, not silently.                                                                                                                                                                                                                                |
| `ML_SERVE_MEM_LIMIT_MB`                  | 2048                         | Memory ceiling of a SCORER replica, which holds one fitted model resident rather than fitting one — measured at 169 MB. Separate from the training budget because on Kubernetes a namespace ResourceQuota counts this per copy, so it decides how many copies of a model you may run.                                                    |
| `ML_MAX_CONCURRENT_TRAININGS_PER_USER`   | 2                            | Training jobs one user may have live at once.                                                                                                                                                                                                                                                                                            |
| `ML_PREDICT_MAX_ROWS`                    | 5,000,000                    | Rows one batch prediction may score.                                                                                                                                                                                                                                                                                                     |
| `ML_API_RATE_LIMIT_PER_MIN`              | 60                           | Calls a minute one ML API key may make, across every `/api/ml/*` endpoint (global limiter).                                                                                                                                                                                                                                              |
| `ML_TRAIN_WORKERS`                       | 1                            | Sandboxes one training job spreads its work across: the algorithm search, where the job keeps the best worker's model, and a refit too large for one container, where each worker fits its own hashed slice of the rows and the fits are averaged into one model.                                                                        |
| `FEATURE_STORE_URL`                      | —                            | Where the online feature store is, e.g. `redis://valkey:6379`. Unset means there is none and every feature lookup reads the lakehouse — correct, and measured at 127 ms at best against ~2 ms.                                                                                                                                           |
| `FEATURE_STORE_STALE_MINUTES`            | 60                           | How old a view's stored rows may be before lookups stop trusting them and read the lakehouse instead. Each view may override it.                                                                                                                                                                                                         |
| `FEATURE_STORE_MAX_KEYS`                 | 500,000                      | Keys one refresh will write before it stops. A store holding part of its view is correct — the rest is read from the lakehouse — and the panel says how much it holds.                                                                                                                                                                   |
| `FEATURE_STORE_MAXMEMORY`                | 256mb                        | What the bundled valkey is given. It evicts its coldest keys rather than refusing writes, so exceeding it costs lookups their speed, never their correctness.                                                                                                                                                                            |
| `ML_PARALLEL_MIN_ROWS`                   | 25,000                       | Fewest rows a worker of a split refit may get. Below it the trainer samples down to `ML_TRAIN_MAX_ROWS` and fits in one container instead, because a slice too small costs more accuracy than the sampling it replaces: measured, 25,000 rows a worker costs about half a point of F1 against a single fit and 2,500 costs three points. |
| `SPARK_CONNECT_URL`                      | —                            | Spark Connect endpoint for pipelines on the Spark engine (Settings → Engine); unset = the engine is unavailable.                                                                                                                                                                                                                         |
| `SPARK_PROVIDER`                         | `static`                     | Where a Spark-engine run's cluster comes from: `static` (a shared endpoint) or `k8s` (one driver + executors per run, deleted when it ends).                                                                                                                                                                                             |
| `SPARK_IMAGE`                            | `apache/spark:4.1.4-python3` | Driver and executor image under `k8s`. Must match the sandbox client's major.minor.                                                                                                                                                                                                                                                      |
| `SPARK_EXECUTORS`                        | 2                            | Executor pods one Spark-engine run asks for.                                                                                                                                                                                                                                                                                             |
| `SPARK_EXECUTOR_CORES`                   | 1                            | Cores per executor.                                                                                                                                                                                                                                                                                                                      |
| `SPARK_EXECUTOR_MEM_MB`                  | 2048                         | Memory per executor.                                                                                                                                                                                                                                                                                                                     |
| `SPARK_DRIVER_MEM_MB`                    | 2048                         | Driver memory; collected results land here.                                                                                                                                                                                                                                                                                              |
| `ETL_CONTINUOUS_ROLLOVER_MINUTES`        | 720                          | How long a continuous pipeline's run lives before it ends cleanly and the sweep starts the next.                                                                                                                                                                                                                                         |
| `ETL_CONTINUOUS_RESTART_BACKOFF_SECONDS` | 300                          | After a continuous run fails outright, how long the sweep waits before starting another.                                                                                                                                                                                                                                                 |
| `SPARK_PACKAGES`                         | the four connectors          | Connector jars resolved at driver start; set empty for an image that already carries them.                                                                                                                                                                                                                                               |
| `SPARK_K8S_STARTUP_TIMEOUT_SECONDS`      | 420                          | How long a per-run driver may take to answer before the run fails.                                                                                                                                                                                                                                                                       |
| `ML_TRAIN_GPUS`                          | 0                            | GPUs a training sandbox asks for when it runs XGBoost, the GPU candidate: a Docker device request, or `nvidia.com/gpu` on Kubernetes. Imports, forecasts and predictions never ask.                                                                                                                                                      |
| `ML_DRIFT_ALERT_PSI`                     | 0.25                         | Population stability index above which a batch prediction audits `ml.drift.alert` and notifies the owner.                                                                                                                                                                                                                                |
| `ML_DECAY_ALERT_RATIO`                   | `0.1`                        | How much worse than its training metric a model may score against real outcomes before its owner is told. A ratio, so it reads the same for a metric that should rise and one that should fall.                                                                                                                                          |
| `ML_EVALUATIONS_PER_SWEEP`               | `20`                         | Prediction runs measured against outcomes in one scheduler pass. A cadence bound, not a resource cap.                                                                                                                                                                                                                                    |
| `ML_EXPLAIN_MAX_ROWS`                    | `20`                         | Rows one request may have explained. Each feature costs an extra prediction per row.                                                                                                                                                                                                                                                     |
| `ML_EXPLAIN_TOP_K`                       | `8`                          | Features returned per explained row, largest contribution first.                                                                                                                                                                                                                                                                         |
| `ML_FAIRNESS_MIN_RATIO`                  | `0.8`                        | Selection-rate ratio below which a fairness check asks for review. The four-fifths rule from the US EEOC guidelines — a rule of thumb, not a law, and not the standard everywhere.                                                                                                                                                       |
| `ML_ARTIFACT_MAX_MB`                     | 512                          | Largest artifact a notebook run may save into the lake bucket through the app; the kernel holds no bucket credentials, so the bytes travel through the platform.                                                                                                                                                                         |
| `ML_MAX_DEPLOYMENTS_PER_USER`            | 2                            | Warm inference endpoints one person may hold open; each is a container holding a model in memory.                                                                                                                                                                                                                                        |
| `ML_MAX_DEPLOYMENTS_TOTAL`               | 10                           | Warm inference endpoints this instance may hold open at once.                                                                                                                                                                                                                                                                            |
| `AI_GATEWAY_RATE_LIMIT_PER_MIN`          | 60                           | Calls a minute one AI-gateway key may make unless the key sets its own (global limiter across replicas).                                                                                                                                                                                                                                 |
| `AI_GATEWAY_FALLBACK_MODELS`             | —                            | Comma-separated `provider/model` entries every gateway call may fall back to, after the key's own chain.                                                                                                                                                                                                                                 |
| `AI_GATEWAY_METRICS_MAX_ROWS`            | 10,000                       | Rows one metrics API query (`/api/v1/metrics/query`) may return; a smaller `limit` in the request wins.                                                                                                                                                                                                                                  |
| `AI_GATEWAY_CACHE_SIMILARITY`            | 0.97                         | Cosine similarity a cached question must reach before its answer is reused, for keys with the cache on.                                                                                                                                                                                                                                  |
| `AI_GATEWAY_CACHE_TTL_HOURS`             | 24                           | Hours a cached gateway answer stays reusable; expired rows are never served.                                                                                                                                                                                                                                                             |
| `AI_GATEWAY_CACHE_MAX_TEMPERATURE`       | 0.3                          | Above this temperature a turn is neither served from nor written to the semantic cache.                                                                                                                                                                                                                                                  |
| `DATA_MONITORS_PER_SWEEP`                | 20                           | Due data monitors one scheduler sweep runs; a check must answer within 60 seconds.                                                                                                                                                                                                                                                       |
| `DATA_MONITOR_ANOMALY_SIGMA`             | 3                            | Standard deviations from a volume monitor's learned baseline beyond which it alerts (needs five runs of history).                                                                                                                                                                                                                        |
| `SHEETS_MAX_CELLS`                       | 200,000                      | Non-empty cells one Sheets grid sheet may hold; a save past it is refused. Large data belongs in a table sheet, which lives in the lakehouse.                                                                                                                                                                                            |
| `SHEETS_PAGE_ROWS`                       | 500                          | Rows a Sheets table sheet fetches from the lakehouse per page while scrolling.                                                                                                                                                                                                                                                           |
| `LAKEHOUSE_UPLOAD_MAX_MB`                | 1024                         | Largest file (MB) one upload brings into a new lakehouse table, from Sheets, the Lakehouse page or the Data Catalog: CSV, TSV, Excel, Parquet or JSON. It waits on the app server's disk while it loads; the table holds as many rows as the lakehouse does. Formerly SHEETS_UPLOAD_MAX_MB, still read.                                  |
| `SHEETS_IMPORT_MAX_SHEETS`               | 100                          | Most sheets one Excel or CSV import brings into a workbook.                                                                                                                                                                                                                                                                              |
| `SHEETS_EXPORT_MAX_ROWS`                 | 100,000                      | Most rows of a table sheet written into a downloaded .xlsx or .csv; save larger tables to the lakehouse instead.                                                                                                                                                                                                                         |
| `SHEETS_VERSION_INTERVAL_MINUTES`        | 30                           | The least time between two automatic versions of a Sheets workbook (taken as people save); named versions and the one before a restore are not limited.                                                                                                                                                                                  |
| `SHEETS_VERSIONS_MAX`                    | 50                           | Automatic versions kept per Sheets workbook; older ones are pruned first, named ones are kept.                                                                                                                                                                                                                                           |
| `SHEETS_ASSIST_PER_MINUTE`               | 30                           | Model calls one person's Sheets assistant and Fill with AI may make in a minute; each step of a question is one call.                                                                                                                                                                                                                    |
| `SHEETS_AI_FILL_MAX_ROWS`                | 2,000                        | Most rows one Fill with AI in Sheets works through (sent 50 at a time).                                                                                                                                                                                                                                                                  |
| `AI_SQL_MAX_CALLS_PER_STATEMENT`         | 200                          | Model calls one lakehouse statement may make through `ai_*` functions (distinct inputs; cached answers are free).                                                                                                                                                                                                                        |
| `LAKEHOUSE_SPARK_QUERY_MINUTES`          | 30                           | Wall clock one lakehouse query may hold the Spark cluster; the batch sandbox's own limit is sized for training jobs.                                                                                                                                                                                                                     |
| `AI_SQL_CACHE_TTL_DAYS`                  | 30                           | Days an `ai_*` answer is reused for the same input and model before the model is asked again.                                                                                                                                                                                                                                            |
| `REMOTE_FUNCTION_HOSTS`                  | none (off)                   | Hosts a lakehouse remote function may call, separated by commas (`*.example.com` for its subdomains); none listed means remote functions are off.                                                                                                                                                                                        |
| `REMOTE_FUNCTION_MAX_ROWS_PER_STATEMENT` | 1000                         | Values one lakehouse statement may send to remote functions (distinct inputs; answers already kept are free).                                                                                                                                                                                                                            |
| `DOCUMENT_VISION_MAX_PAGES`              | 200                          | Pages one scanned PDF or image upload may have read by the vision model (one model call per page).                                                                                                                                                                                                                                       |
| `NOTEBOOK_K8S_GPU_NODE_SELECTOR`         | —                            | Kubernetes only: JSON node selector for GPU training pods (`ML_TRAIN_GPUS` > 0).                                                                                                                                                                                                                                                         |
| `NOTEBOOK_K8S_GPU_TOLERATIONS`           | —                            | Kubernetes only: JSON tolerations for GPU training pods, for a tainted GPU pool.                                                                                                                                                                                                                                                         |

Nothing here is a ceiling in the code. On a 64-core, 512 GB machine set
`ML_TRAIN_MAX_ROWS` to the size of your largest table and
`ML_TRAIN_MEM_LIMIT_MB` to what a sandbox may take, and the trainer will use
it; the admin page shows what the host actually has so the numbers are chosen
against reality.
