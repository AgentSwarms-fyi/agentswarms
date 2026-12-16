# Sandbox lakehouse access

How a sandbox (an ETL run or node preview, an ML training, prediction or
scoring session, a Spark query) reads and writes the lakehouse, and what it
holds while it does.

## Before: engine credentials in the sandbox

Until October 2026 a sandbox that touched the lakehouse was handed the
engine's own credentials: the DuckLake catalog's Postgres connection string
(`ETL_LAKEHOUSE_CATALOG`) and the object store's access key and secret
(`ETL_LAKEHOUSE_S3_KEY_ID`, `ETL_LAKEHOUSE_S3_SECRET`). Generated code
attached DuckLake with them and read and wrote tables directly. That attach helper was
deleted in R232, once nothing called it: there is no code path left that builds a lakehouse
connection inside a sandbox.

Every check the server made before a run (the owner's schemas, R225's query
and policy checks) bounded what the generated code asked for. None of it
bounded what code in the sandbox could do with those credentials. A
pipeline's Custom Python node, or any library in the image, runs with the same
environment. With the catalog string it could read every table's metadata,
statistics and inlined rows; with the storage key, every table's files.

## After: the app does the lakehouse work

The sandbox reaches the lake through the app, over the channel it already
uses for its code and secrets (`/api/notebook/runtime/source`, authenticated
by the session's own token and scoped to the session's owner). The module is
`src/utils/lakehouse/sandboxLake.server.ts`.

| The sandbox asks for                | What the app does                                                                                                                                                                                                                                                                                                |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lake_read` of a declared source    | Runs the source's SELECT as the owner through `governSelect`, the SQL editor's schema check and the owners' policies. Writes the rows as one Parquet file under the session's staging prefix and returns a presigned GET and DELETE for it. A preview's read is capped at the preview's sample size.             |
| `lake_stage` for a declared target  | Returns presigned PUTs under the session's staging prefix.                                                                                                                                                                                                                                                       |
| `lake_commit` of staged loads       | Checks each target again (an accessible schema, never a mount, never a table under another owner's policy, never a table a Sheets workbook holds) and loads every staged batch, with the run's cursors, in one transaction. A merge whose rows lack its key is refused. Deletes the staged files once committed. |
| `lake_cursors`                      | Returns the cursors that committed with the pipeline's last exactly-once load.                                                                                                                                                                                                                                   |
| `lake_artifact` of a declared model | A presigned PUT or GET for one model artifact this run named. Asked for when it is needed, because a training job can outlive a URL minted at its start.                                                                                                                                                         |

A presigned URL carries its method and key inside the signature: a URL to put
one staging file cannot read it, write another, or list anything.

### Under the owner's customer key

When the run's owner is under a customer key that the store can use (an AWS
KMS key on S3, or a Cloud KMS key on Cloud Storage, with `LAKEHOUSE_SSE_KMS`
on; see
[KEY_MANAGEMENT.md](KEY_MANAGEMENT.md#lakehouse-files)), what the run puts
beside the lake is written under that key (R442):

- A URL to put a model artifact, or a staged load, signs the key's headers
  (`x-amz-server-side-encryption`, `-aws-kms-key-id`; on Cloud Storage
  `x-goog-encryption-kms-key-name`, R443) with the host, and the answer names
  them for the sandbox to send. S3 takes a KMS key only from
  headers, never from a query string; with them inside the signature, an
  upload without them, or with another key's, fails `SignatureDoesNotMatch`.
  A stage signs them only when the call says it sends headers
  (`'headers': True`), which the code this app generates does; a pipeline
  ejected to code before R442 stages as before, under the store's own
  encryption.
- The rows a read stages are written by the engine under the key, through a
  credential scoped to that one file, made before the copy and dropped after.
- A read needs nothing: the store decrypts for whoever signed the URL, which
  is the lakehouse's storage identity, so that identity must be allowed to use
  the key.

One read or one commit may run for `LAKEHOUSE_SANDBOX_IO_TIMEOUT_MS` (default
30 minutes) before the engine interrupts it.

### What a run may ask for

When the sandbox fetches its environment, the app builds the run's manifest
(`src/utils/etl/lakeManifest.ts`) and pins it on the session: each lakehouse
source by node id with its SQL, each lakehouse target with its table, write
mode and key, and, for an exactly-once continuous run, the pipeline's own
source nodes as the only cursors it may commit. Every `lake_*` call is served
from the pin, never from what the sandbox sends. A node preview's pin has no
targets, and its session may only read.

### Staging

Staging lives beside the lake, never inside its data path:
`s3://<bucket>/_sandbox_staging/<session-id>/`. A read's file is deleted by
the sandbox once downloaded; a load's files are deleted by the app once
committed; a stopped session's prefix is deleted when it stops; and the
runtime reaper deletes anything no live session owns that nothing has touched
for an hour. When the reaper cannot read the live sessions it skips the
sweep rather than guess.

### Why not a scoped catalog role

DuckLake's catalog is about twenty Postgres tables, plus one inlined-data table
per table and schema version, created on the fly. Row-level security over all
of them, keyed on schema and table ids, would have kept generated code
unchanged, but:

- `ducklake_snapshot_changes` records other tables' names as text, and the
  commit path reads it for conflict detection, so it cannot be filtered;
- inlined-data tables are created by whichever writer needs one, so their
  grants would race between concurrent runs;
- every DuckLake upgrade can add a table, and the policies would have to
  follow it.

A sandbox that holds no catalog string needs none of that.

## ML

A training job, a prediction and a warm scorer are sandboxes like any other,
so they reach the lake the same way (`src/utils/ml/lakeManifest.ts`):

- **The source SELECT is built by the app**, not by the program. That is what
  makes it a thing the app decided — and it means a prep step's own SQL now
  goes through the SQL editor's checks, which it never did while it ran on an
  engine connection inside the sandbox.
- **The app counts, samples and refuses.** Training on a sample of a large
  table is the app's `sampleTo`, using DuckDB's repeatable reservoir so a
  re-run reads the same rows; a forecast's series is refused over the limit
  instead, because a sample of a series is not a shorter series; a prediction
  batch over its limit is refused the same way. All of it counts the rows the
  OWNER may see, so a policy that hides rows changes the count.
- **A data-parallel worker's share** is part of the SELECT the app declares
  for that worker, hashed rather than windowed.
- **Scored rows** are staged and loaded like any other target.
- **Model artifacts** travel through `lake_artifact`: one URL, for one key the
  run declared, for the method it declared. A trainer may write its own and
  read none; an assemble step reads its workers' and writes the whole; a
  prediction and a warm scorer read the version they were asked for. A run
  cannot reach another model's artifact with a URI it made up.

## Notebooks

A notebook's kernel is a sandbox too, and holds no lakehouse or connection
credential. Unlike a pipeline it declares nothing in advance: its owner types
the query as they go. So each call it makes (`part: "nb_*"`, served by
`src/utils/notebookRuntime/notebookData.server.ts`) carries one read or one
write, and the app builds a one-off manifest from it and the owner's rights:

- **`nb_lake_query`**: a SELECT goes through `lakeRead` exactly as a
  pipeline's declared read does (governSelect, the owners' policies, Parquet
  behind a presigned GET), bounded at 1,000,000 rows unless the call asks for
  another bound or none. Any other statement runs through
  `runLakehouseStatement`, as from the Lakehouse editor, under its read and
  write time limits.
- **`nb_lake_stage` and `nb_lake_commit`**: one write to one named table, in
  `append`, `replace` or `upsert`. `writeRefusal` applies at stage and again at
  commit, as for a pipeline's target.
- **`nb_lake_tables`**: the tables in the schemas the owner may read, with
  their columns.
- **`nb_conn_list` and `nb_conn_query`**: the owner's connections and those
  shared with them through an IAM grant; a query is read-only and runs on the
  server, so the credential never reaches the kernel.
- **`nb_conn_url`**: a SQLAlchemy URL for a write, for a connection the owner
  OWNS only, of the Postgres, MySQL or SQL Server family, with only secrets the
  owner owns resolved: the rule ETL targets follow. It is audited as
  `warehouse.credential_to_sandbox`.

Only a notebook's kernel is answered: an interactive or batch session that no
ETL run, ML job, query or MCP server owns. Those sessions are served by their
own branches first, so none of them can reach past what it declared through
these calls.

## Status

| Path                                                                 | Credentials in the sandbox                                                                             |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| ETL, sandbox engine: runs, previews, continuous exactly-once         | **None** (October 2026)                                                                                |
| ETL, Spark engine: lakehouse sources and cursors                     | **None**                                                                                               |
| ETL, Spark engine: lakehouse target (the cluster writes its Parquet) | **A credential scoped to that run's staging prefix**, which expires (R230). No catalog.                |
| Lakehouse queries on Spark                                           | **A read credential scoped to the files the query's plan resolved**, which expires (R230). No catalog. |
| ML training, prediction and warm scoring                             | **None** (R231)                                                                                        |

Scoped credentials on Spark are only worth anything if the cluster uses the
credentials a call passes. It did not: Hadoop caches one S3A client per
bucket per JVM, and the cached client kept the credentials that built it.
Since R229 every call the generated Spark code makes builds its own client
(`fs.s3a.impl.disable.cache`), which is what the scoped credentials rely on.

## The Spark cluster's own credentials

A sandbox reaches the lake through the app. The Spark cluster cannot: its
executors read and write object storage themselves, and there is no app in the
middle. So it gets a credential the STORE limits, minted per run through STS
AssumeRole with a session policy (`src/utils/lakehouse/sts.server.ts`):

- **An ETL lakehouse target** may write, read back and delete under that run's
  own staging prefix, `_sandbox_staging/<session>/out/`, and nothing else. The
  app then loads the batch the sandbox names and deletes what it loaded.
- **A lakehouse query on Spark** may read the directories of the files its
  governed plan resolved, and nothing else — one prefix per table, not one per
  file, so the policy stays small for a large table.
- Listing is bounded to the same prefixes, so a credential cannot enumerate
  the bucket to find what else is there. Nothing is granted on the bucket
  itself.
- On AWS, use of a KMS key through S3 in the bucket's region
  (`kms:ViaService`): `kms:Decrypt` to read, and `kms:GenerateDataKey` too to
  write. A file under a KMS key (a customer's, or the bucket's own SSE-KMS
  default) is read only by an identity that may use the key, and a session may
  do only what its role and its session policy both allow, so a policy of S3
  actions alone left the cluster unable to read such a file (found in R442;
  the stand-in enforces no session policy, so this is read from AWS's rules,
  not measured). The role still decides which keys. Other stores get no KMS
  statement. A Spark run whose owner is under a customer key also stages its
  write under that key (`fs.s3a.encryption.algorithm` `SSE-KMS`).

Neither carries the catalog any more: the ETL target's load is the app's, and a
Spark query reads Parquet the app resolved before the query was planned.

The store enforces the policy, so a cluster holding the credential cannot
widen it and nothing running there has to be trusted to respect a prefix.
Verified against MinIO, against SILO, and since the store moved to SeaweedFS
against that, the bundled store (`tests/unit/objectStoreLakeLive.test.ts`): a session scoped to
one prefix read and wrote inside it and was refused outside it, a sibling whose
name only starts the same way included.

Stores differ. SeaweedFS (the bundled store), MinIO and AWS S3 answer AssumeRole; R2 and GCS's S3 endpoint do
not. A deployment whose store has no STS keeps the lakehouse's own credentials
for the cluster and says so in the log once per process;
`LAKEHOUSE_STS_REQUIRED=true` makes that a refusal instead. AWS also needs a
role to assume (`LAKEHOUSE_STS_ROLE_ARN`); SeaweedFS and MinIO derive the session
from the calling key.

How long the credential lasts (R465): 12 hours by default on SeaweedFS and MinIO,
one hour on AWS, where a role's maximum session is an hour unless its owner
raised it (asking for more is refused outright, and the run fell back to the
lakehouse's own credentials). When the app reaches the store as its own role,
not with keys (docs/LAKEHOUSE.md, "Keys or a role"), AssumeRole is role
chaining: the call carries the app's session token, and AWS refuses more than
an hour, so the request is capped at one hour whatever
`LAKEHOUSE_STS_DURATION_SECONDS` says. SeaweedFS and MinIO do not chain at all:
there a Spark run gets the app's own temporary credentials, token included
(`tests/unit/lakeCredentialChainLive.test.ts`). A run longer than an hour on
AWS needs keys with a raised role maximum, or a role of its own (EKS, per run).

A scoped credential is not value-scrubbed out of a run's log the way the
deployment's own secrets are: it is minted per session, so the code that
scrubs a log later cannot know it. It expires, it reaches one run's files, and
the generated program never prints it.

## What changed for users

- A pipeline reading a shared table under its owner's row filter or column
  masks works, and reads only the rows and values the owner allows. R225
  refused it, because the sandbox had no way to apply the policy.
- Writing a shared table under a policy stays refused.
- A Custom Python node that read the `ETL_LAKEHOUSE_*` variables or opened
  its own DuckLake connection no longer can: the lakehouse is reached through
  sources and targets.
