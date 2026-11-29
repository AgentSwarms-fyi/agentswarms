import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  P,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/lakehouse")({
  head: () => ({
    meta: [
      { title: "Lakehouse — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "The built-in columnar warehouse: DuckDB over Parquet in your own object storage, with a transactional catalog, governed SQL, snapshots and NL→SQL.",
      },
      { property: "og:title", content: "Lakehouse — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Your local data warehouse — columnar SQL over Parquet in your own storage.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/lakehouse" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/lakehouse" }],
  }),
  component: LakehouseDocsPage,
});

function LakehouseDocsPage() {
  return (
    <>
      <DocsHeader
        title="Lakehouse"
        description="The built-in columnar warehouse — DuckDB attached to a DuckLake catalog. Use it wherever you'd reach for a data warehouse: fast analytical SQL over tables you own, with open Parquet in your own object storage, a transactional catalog, and stateless compute on every app replica."
      />

      <H2 id="what">What it is</H2>
      <P>
        The lakehouse stores table data as zstd-compressed Parquet in your object storage and keeps
        the transactional catalog — schemas, table manifests, snapshots — in a Postgres the
        deployment provides. Every request opens an ephemeral DuckDB, attaches that shared catalog
        and storage, runs, and closes. Nothing lives on a single machine&apos;s disk, so the
        lakehouse scales exactly like the app tier.
      </P>
      <UL>
        <li>
          <strong>Warehouse SQL</strong> — full DuckDB: joins, window functions, CTEs,{" "}
          <C>SUMMARIZE</C>, vectorised columnar execution.
        </li>
        <li>
          <strong>ACID rows</strong> — <C>INSERT</C>/<C>UPDATE</C>/<C>DELETE</C>/<C>MERGE</C> commit
          through the catalog; every commit is a snapshot you can time-travel-query.
        </li>
        <li>
          <strong>NL→SQL</strong> — ask in plain language; the draft is shown for review and runs
          through the same governed path as typed SQL.
        </li>
        <li>
          <strong>Imports</strong> — any platform dataset becomes a lakehouse table with inferred
          types.
        </li>
      </UL>

      <H2 id="use">Working in the Lakehouse</H2>
      <Steps
        items={[
          {
            title: "Create a schema",
            body: "Schemas are the unit of ownership and sharing. New schema in the sidebar; share it from Admin → IAM.",
          },
          {
            title: "Add tables",
            body: "Define columns, or import a platform dataset (uploads, prep outputs, connector-synced tables, samples).",
          },
          {
            title: "Query",
            body: "Type SQL (Ctrl+Enter runs) or ask in plain language. One statement runs at a time: a second Ctrl+Enter or click while one is running is ignored, so an INSERT never lands twice. Results are a virtualized grid with CSV export.",
          },
          {
            title: "Inspect and time-travel",
            body: "The table view shows columns, a live preview, and the snapshot history — click a version to query the table as it was.",
          },
        ]}
      />

      <H2 id="lake">Querying your data lake</H2>
      <P>
        <strong>Mount data lake</strong> turns a crawled object-storage source into a read-only
        schema — one view per dataset, reading the files in place. Nothing is copied, and you can
        join lake files against lakehouse tables in one query (
        <C>FROM analytics.orders_rollup r LEFT JOIN raw_lake.orders o …</C>). The file-reading calls
        live inside server-authored view bodies, so user SQL never names a path, and each
        mount&apos;s credential is scoped to its own bucket. Mounts are read-only — writes are
        refused with a message saying why. Crawl the source in the Data Catalog first; that is where
        the dataset list comes from.
      </P>

      <H2 id="fast">Making queries fast</H2>
      <P>
        <strong>Partition</strong> on a table&apos;s toolbar picks up to four keys; DuckLake then
        writes one file set per partition value, so a query filtering on those columns opens only
        the matching files. A key is a column&apos;s value or the column through a transform: the{" "}
        <C>day</C>, <C>month</C>, <C>year</C> or <C>hour</C> of a date or timestamp, or a{" "}
        <C>bucket(N)</C> hash of anything. Partition a timestamp by its day, never by its value, and
        a high-cardinality id by a bucket: a key with a value per row writes a file per row and
        makes everything slower. A VARIANT, a nested value or a blob cannot be a key. While you pick
        keys the dialog counts the partitions today&apos;s rows would fall in and how big each would
        be, and warns when a spec cuts the table into many small ones: DuckLake writes a file per
        partition an insert touches, so on object storage such a spec makes every insert slow
        (measured: <C>day(ts), bucket(16, id)</C> on a 498-row table made 263 partitions, and
        re-inserting its rows took 150 s). It applies to files written from then on, so run
        maintenance or rewrite the table to re-lay what already exists. The badge reads back from
        DuckLake&apos;s own catalog, transforms included, so partitioning applied from the SQL
        editor shows up here too.
      </P>
      <P>
        Partitioning decides which file a new row goes to; <strong>clustering</strong> decides the
        order of what is already there. <strong>Layout</strong> on a table&apos;s toolbar shows what
        DuckLake&apos;s own per-file statistics say — for every column, how many of the table&apos;s
        files a lookup on it opens — beside which columns this week&apos;s queries filtered on, and
        advises: cluster by the column people filter on whose files overlap, compact when files are
        small, rewrite again when files landed since the last rewrite. <strong>Rewrite now</strong>{" "}
        puts the files in key order — rows ranged on the first key at row-count quantiles, one range
        per target-sized file, each range sorted by all keys — in one transaction that rolls back
        whole on any failure, with time travel to the previous snapshot intact. A filter on the key
        then opens only the files whose range matches, and the toast says how many it opened before
        and after. The target file size is per table (default <C>LAKEHOUSE_CLUSTER_FILE_BYTES</C>,
        else 128 MiB, never capped). <strong>Keep clustered</strong> hands the table to the hourly
        maintenance pass, which rewrites it again when files were written since and leaves it out of
        file merging, since merging would fold the ranges back together. A rewrite also records its
        keys as DuckLake&apos;s own sort order (<C>SET SORTED BY</C>), so the small inserts that
        land after it are written in key order when the hourly pass flushes them; clearing the
        layout resets it. A sort set from the SQL editor shows as its own badge.
      </P>
      <P>
        A repeated SELECT is served from memory and marked <C>cached</C> in the toolbar and in
        history. The cache key includes the catalog snapshot id, so{" "}
        <strong>any write invalidates it automatically</strong> — no TTL to tune, and no way to read
        a stale answer after an insert. It is keyed per user and consulted after the access check,
        so a revoked grant cannot read a warm result. The cache lives in each replica&apos;s memory:
        behind a load balancer the same query may be a hit on one replica and a miss on another,
        which changes timing but never the answer.
      </P>
      <P>
        <strong>Explain</strong> runs <C>EXPLAIN ANALYZE</C> and shows the plan the engine chose
        alongside what it cost — rows scanned, engine time, rows returned. Rows scanned is the
        number to watch: if a filtered query scans close to the whole table, the filter isn&apos;t
        matching a partition key. Only SELECTs can be profiled, because <C>EXPLAIN ANALYZE</C>{" "}
        executes the statement.
      </P>
      <P>
        Reading remote Parquet costs a footer round trip per file per query, so the engine caches
        that metadata — measured about 20% faster across <em>different</em> queries over the same
        files, the case the result cache doesn&apos;t cover. It stays correct because DuckLake never
        rewrites a data file: a write adds new paths and the catalog decides which are live, so what
        sits behind a cached path can&apos;t change. Files behind a lake mount can be overwritten,
        and the engine validates those.
      </P>
      <P>
        Memory and threads are editable under{" "}
        <strong>Admin → Developer runtime → Data platform</strong>, which wins over the environment
        variables below — so a running deployment can be retuned without a redeploy, and neither is
        capped by the app.
      </P>
      <P>
        Each engine gets <C>LAKEHOUSE_MEMORY_LIMIT</C> (default 2GB) and spills past it to disk
        bounded by <C>LAKEHOUSE_SPILL_LIMIT</C> (default 20GB). Both are set together deliberately:
        with a memory limit and no spill directory, DuckDB fails a query rather than spilling, so a
        large <C>GROUP BY</C> would error instead of just running slower. Set the memory limit to
        roughly half a container&apos;s RAM, and give each replica real scratch disk rather than a
        tmpfs.
      </P>

      <H2 id="history">A table&apos;s history and what changed</H2>
      <P>
        The table tab lists <strong>the snapshots that changed this table</strong>, newest first,
        with what each did: created, inserted, deleted, altered. Click one to query the table as it
        was then. <strong>rows</strong> beside a snapshot that inserted or deleted shows the rows it
        changed, from DuckLake&apos;s change feed: what was inserted, what was deleted, and both
        sides of an update. The feed starts at the snapshot that gave the table its current name. A
        table under someone else&apos;s security policy shows no change feed to its readers: the
        feed returns rows as they were, which the policy cannot filter. Its owner sees it whole.
      </P>

      <H2 id="matviews">Materialized views</H2>
      <P>
        A query whose answer is worth keeping becomes a table. <strong>Save as view</strong> in the
        query editor stores the result and refreshes it on a schedule — manual, hourly, daily or
        weekly — so a dashboard reads stored rows instead of recomputing. What you get is an
        ordinary lakehouse table: queryable, joinable, partitionable, and governed by the same
        chokepoint as everything else.
      </P>
      <P>
        A refresh does only what the answer needs. When nothing the view reads has changed, it
        leaves the table as it is and writes no rows. When the view filters one table without
        aggregating, joining or limiting it, and that table only gained rows, it appends the
        view&apos;s answer for the new rows alone. Anything else, or anything it cannot be sure of
        (a changed definition or policy, a mount, <C>now()</C>, an update or a delete, its own table
        written by something else), rebuilds it. <strong>Refresh</strong> on the table&apos;s tab
        says which it did and why; <strong>Rebuild</strong> recomputes every row.
      </P>
      <P>
        Three properties decide how it behaves when something goes wrong. A refresh is{" "}
        <strong>one commit</strong> (a <C>CREATE OR REPLACE TABLE … AS query</C>, or an append, with
        the record of what it read), so anyone querying mid-refresh sees the old rows or the new
        ones, never a half-built table. A <strong>failed refresh keeps the previous data</strong> —
        stale rows you can see and diagnose beat an empty table — and the table&apos;s badge reads{" "}
        <strong>last refresh failed</strong>, beside the reason and the time of the refresh the rows
        are from. And the definition is <strong>re-checked at every refresh</strong>, not just when
        it was saved, so a grant revoked since then stops the refresh and a definition edited into a
        write is refused rather than executed.
      </P>
      <P>
        Rebuilds run as the view&apos;s owner, since a schedule has no session behind it, and ride
        the same sweep as BI refreshes and ETL schedules — with the same compare-and-set claim, so
        every replica can run the sweep without any view being rebuilt twice. Removing a view
        forgets the definition and leaves the table: deleting your data because you removed a
        schedule would be the wrong default.
      </P>

      <H2 id="policies">Row and column security</H2>
      <P>
        A grant gives someone a whole schema; a <strong>policy</strong> narrows what they see inside
        one table. The <strong>Security</strong> button on a table sets which rows a reader gets and
        which column values are hidden — blanked, or scrambled to a digest that stays groupable and
        joinable but unreadable. Two placeholders make one rule serve everyone:{" "}
        <code className="font-mono">@me</code> becomes the reader&apos;s email and{" "}
        <code className="font-mono">@user_id</code> their id, so <C>owner_email = @me</C> gives each
        person exactly their own rows.
      </P>
      <P>
        Only the schema owner sees the button or the rule — showing a reader the filter would tell
        them precisely what they are denied. The owner is never filtered themselves, because a rule
        its author can&apos;t see through would be impossible to check. And a policed table is
        read-only for everyone else: a reader who sees part of a table must not be able to update or
        delete the parts hidden from them.
      </P>
      <P>
        Enforcement rewrites the reader&apos;s SELECT before it runs, turning each reference to a
        policed table into a subquery that carries the filter and the masks. The rewrite is applied
        to the AST DuckDB itself produced, not to the SQL text — text rewriting can be defeated by
        comments, casing, aliases or a CTE, while the parser sees through all of them. If the
        rewrite can&apos;t be completed, the query is refused rather than run unfiltered. A
        reader&apos;s <C>SUMMARIZE</C> goes through the same rewrite, so its minimums, maximums and
        counts are over the rows and values they may see. Filters are checked against the real table
        when you save, so a typo surfaces then rather than by blocking every reader at once.
      </P>

      <H3 id="tag-policies">Policies by tag</H3>
      <P>
        A policy names one table; a <strong>tag policy</strong> is one rule written once, applied
        wherever the tag is. Tag columns and tables in the Data Catalog (a column&apos;s tags sit in
        the asset drawer&apos;s Columns table and survive re-crawls), then under the lakehouse
        page&apos;s <em>Tag policies</em> button say that every column tagged <C>pii</C> is blanked
        or scrambled, or that every table tagged <C>restricted</C> shows only rows where a condition
        holds. At read time the rules are folded into the same per-table policy the rewrite enforces
        — masks union, filters AND, a blank beats a scramble — so a table with no policy of its own
        but a tagged column gets one. The owner is never filtered.
      </P>

      <H2 id="concurrency">Concurrent writes</H2>
      <P>
        Two replicas writing at once is the case a shared catalog has to get right, so it was
        measured rather than assumed. Concurrent <em>appends</em> to one table both commit — each
        writes its own Parquet files and the catalog just orders the snapshots. Concurrent writes to
        the <em>same rows</em> are different: one commits and the other&apos;s commit fails, and the
        failed one applies <strong>nothing</strong> (verified with a 500-row insert bundled into the
        losing transaction, of which zero rows survived).
      </P>
      <P>
        That atomicity is what makes recovery safe. Because one statement per request runs in
        autocommit, a failed commit means the statement did not happen — so re-running it applies it
        exactly once, never twice. A losing write is retried automatically on a fresh connection,
        since retrying on the snapshot that just lost would simply lose again, with exponential
        backoff and jitter so two replicas that collided don&apos;t line up and collide again. Every
        retry is counted in query history, so a contended table shows rising retry counts long
        before anyone sees a failure. If retries run out you get a plain message saying the
        statement was rolled back and nothing was applied.
      </P>

      <H2 id="maintenance">Maintenance and compaction</H2>
      <P>
        An hourly pass keeps things fast and small: flush rows still inlined in the catalog into
        Parquet, merge adjacent small files (the biggest lever on scan speed), expire snapshots
        older than 7 days, then delete the files only those snapshots referenced. Steps are
        independent — one failing is logged and the rest still run.
      </P>

      <H2 id="integrity">When the catalog and the object store disagree</H2>
      <P>
        A table here is two things: rows of metadata in the catalog Postgres, and Parquet objects in
        your object storage. <strong>Nothing keeps them together.</strong> Replace the object store,
        empty a bucket, or restore a catalog backup from a different day, and the catalog goes on
        describing files that are gone.
      </P>
      <Callout kind="warn" title="A broken table looks healthy">
        <C>count(*)</C> is answered from the catalog&rsquo;s own <C>record_count</C> —{" "}
        <strong>without reading a single Parquet</strong> — so a table whose data has vanished still
        reports its full row count. Measured on an instance whose object store had been replaced:{" "}
        <C>f1_standings</C> reported 21 rows and <C>orders</C> 4, and both returned HTTP 404 the
        moment anyone opened them. The row count was the thing saying everything was fine.
      </Callout>
      <P>
        So the Lakehouse checks. After the table list loads it lists the object store once, compares
        it against the data files the catalog claims, and marks any affected table — showing how
        many <em>unreadable rows</em> are behind the missing files instead of the metadata count. It
        runs after the page renders and never blocks it.
      </P>
      <P>
        Two deliberate limits: superseded files are ignored, since they are supposed to disappear
        after compaction and flagging them would mark every compacted table broken; and if the
        listing hits its ceiling the check reports nothing rather than guessing. There is no
        automatic repair, because there is no correct one — the rows are gone. Re-import the table
        from its source, or drop it.
      </P>

      <H2 id="governance">Governance and access</H2>
      <P>
        DuckDB has no per-user ACLs, so the server enforces everything before SQL reaches the
        engine, at one chokepoint. One statement per request, classified select / DML / DDL —
        anything else (<C>ATTACH</C>, <C>COPY</C>, <C>SET</C>, <C>INSTALL</C>, transactions) is
        refused. Every SELECT is parsed to an AST and each table it reads must resolve to a schema
        you own or hold a grant on; writes must be schema-qualified into an accessible schema. Table
        functions that read files or other systems (<C>read_parquet</C>, <C>read_text</C>,{" "}
        <C>glob</C>, …) are refused in a write as they are in a SELECT; the generators <C>range</C>{" "}
        and <C>generate_series</C> work in both. Every statement — refusals included — lands in your
        query history and the platform audit trail.
      </P>
      <Callout>
        Sharing a lakehouse schema from Admin → IAM grants query <em>and</em> write on its tables.
        The engine-side chokepoint enforces it on every statement, so a shared connection, dashboard
        or agent reads exactly what the schema&apos;s grants allow — never more.
      </Callout>

      <H3 id="customer-keys">Files under a customer&apos;s key</H3>
      <P>
        On S3, a schema whose owner is under a <strong>customer key</strong> in AWS KMS (Admin → IAM
        → Settings → Customer keys) has its files encrypted by the store under that key: every new
        file in the schema, whoever writes it, its small writes (written as files rather than kept
        in the catalog), and Delta Sharing snapshots of its tables. An assignment copies the files
        written before in place under the key, and <strong>Re-encrypt lakehouse files</strong> does
        it on demand. If the customer disables or revokes the key, queries on those schemas fail
        with an error that names the schema and the key; other schemas are unaffected. On Cloud
        Storage the key is in Cloud KMS instead, named the way Cloud Storage names a
        customer-managed key. <C>LAKEHOUSE_SSE_KMS</C> (<C>auto</C> by default, on for AWS S3 and
        Cloud Storage) decides whether the store is asked at all; a key held by the app, or in
        another provider, does not cover files, and the card says so. Destroying a customer key in
        the app leaves its members&apos; files under the customer&apos;s KMS key: for them to become
        unreadable, the customer disables or deletes it. The details are in{" "}
        <C>docs/KEY_MANAGEMENT.md</C>, under Lakehouse files. None of this is needed to use the
        lakehouse: with no customer key, or on the bundled store, files stay on the store&apos;s own
        encryption and the lakehouse does no key work (
        <DocLink to="/docs/keys">Keys &amp; encryption</DocLink> explains the keys from the
        beginning).
      </P>
      <P>
        The same key covers what its members keep beside the lake: their models&apos; artifacts,
        their notebook experiments&apos; saved files, and the rows their pipelines and ML runs stage
        on the way in and out. A sandbox uploads through a URL the app signs for the key, so the
        store refuses an upload that does not arrive under it; a Spark run&apos;s staged write
        carries the key too. A pipeline ejected to code before this release stages under the
        store&apos;s own encryption until it is ejected again.
      </P>

      <H2 id="ecosystem">Across the ecosystem</H2>
      <P>
        The lakehouse registers as a <strong>warehouse connection</strong> (Integrations → Data
        sources → AgentSwarms Lakehouse — no credentials, it runs under your schema grants). That
        one connection wires it into everything:
      </P>
      <Table
        headers={["Surface", "How it reaches the lakehouse"]}
        rows={[
          [
            "BI Workbench & dashboards",
            "Pick the Lakehouse connection as a query source, like any warehouse.",
          ],
          [
            "AI Analyst & agents",
            "The warehouse_query tool runs against it, as the connection's owner.",
          ],
          [
            "Data Catalog",
            "Add a warehouse source over the connection — schemas and tables are crawled with row counts.",
          ],
          [
            "ETL Pipelines",
            "Dedicated Lakehouse table source and target nodes — replace, append or merge, checked against the pipeline owner's schema grants.",
          ],
        ]}
      />
      <P>
        A shared connection always runs as its <strong>owner</strong>: a dashboard or agent using it
        reads what the owner can read, never the viewer&apos;s own grants — the standard the rest of
        the platform&apos;s connections follow.
      </P>

      <H2 id="sharing">Sharing tables outside the platform</H2>
      <P>
        A grant shares a schema with someone who has an account here. <strong>Shares</strong> hand
        tables to people who do not, over the Delta Sharing protocol — the delta-sharing Python
        package, Spark or any other Delta Sharing client. On the lakehouse page,{" "}
        <strong>Shares</strong>: create a share, add the tables you own (each with an optional row
        filter and masked columns on top of the table&apos;s own policy), mint a recipient token and
        give them the profile it shows once.
      </P>
      <Steps
        items={[
          {
            title: "What a recipient receives is a governed snapshot, never your files",
            body: "The lakehouse's Parquet keeps deleted rows and a presigned URL bypasses every policy, so each read serves a SELECT through the same policy rewrite as any reader here, written to Parquet beside the lake with deletes applied. An unchanged table is written once; a change bumps the version the client sees.",
          },
          {
            title: "The recipient's side",
            body: (
              <>
                <C>
                  delta_sharing.load_as_pandas(&quot;finance.share#finance.analytics.revenue&quot;)
                </C>{" "}
                — files arrive through presigned URLs signed for <C>LAKEHOUSE_S3_PUBLIC_ENDPOINT</C>
                , valid for <C>SHARE_URL_EXPIRY_SECONDS</C>. Revoking a token stops the next
                request; every read is audited under the token&apos;s label.
              </>
            ),
          },
        ]}
      />

      <H3 id="share-personal-data">Personal data in a share</H3>
      <P>
        A recipient reads what the table&apos;s policy and the share leave visible, so a column of
        email addresses named <C>contact</C> goes out as it is unless something masks it. A few
        times a day the scheduler reads up to 500 rows of every table in a share that has a live
        token (not revoked, not expired), as its owner, and looks at the values, not only the names,
        the same way a shared dataset is checked. When a personal column reaches the recipients, the
        share&apos;s owner gets a suggestion in the approvals inbox and a notification, naming the
        columns and what they hold. Approving masks them in that share from the recipients&apos;
        next read (blank, or scrambled if the table is shared that way); your own queries and the
        table are unchanged. Rejecting leaves the share as it is, and you are not asked about those
        columns again.
      </P>
      <P>
        You can mask more columns yourself too: in <strong>Shares</strong>, the eye button on a
        shared table takes the column names. Both ways go through one action, checked against who
        owns the share, and both are audited. Masks only add there; to show a column again, remove
        the table from the share and add it back.
      </P>

      <H2 id="iceberg">Iceberg interop</H2>
      <P>
        The lakehouse speaks Apache Iceberg in both directions through the engine&apos;s iceberg
        extension, so a table built here is readable by Spark, Trino, Flink, Snowflake or
        Databricks, and a table they own is queryable here without a copy.
      </P>
      <UL>
        <li>
          <strong>Register a catalog.</strong> Under Lakehouse → <strong>Iceberg</strong>, add an
          Iceberg REST catalog: its endpoint, the warehouse it serves, and how to authenticate
          (none, a bearer token, or OAuth2 client credentials) given as secret names from{" "}
          <strong>Integrations → Secrets</strong>. Lakekeeper, Apache Polaris, Nessie, Unity Catalog
          and Snowflake Open Catalog speak this protocol with those. OAuth2&apos;s server URI is
          optional: left empty, the token is asked for at the catalog&apos;s own{" "}
          <C>/v1/oauth/tokens</C> (before R458 an empty one failed every attach). Tested against
          Apache Polaris 1.8.0 with OAuth2 and credentials it vends; on a MinIO-style store Polaris
          needs <C>&quot;kmsUnavailable&quot;: true</C> in the catalog&apos;s storage config. AWS
          Glue&apos;s and S3 Tables&apos; REST endpoints need AWS SigV4 signing, which this form
          does not offer yet. <em>Table files are read with</em> decides where the file credentials
          come from: the catalog vends them, or the lakehouse&apos;s own storage credentials read
          them when both live in one store, and the catalog is then not asked to vend. The catalog
          is attached and asked for its namespaces before it is saved; registered catalogs attach
          when the engine boots, and one that fails is marked on its row and skipped, then tried
          again every five minutes, in the background: no page or query waits for a catalog that has
          stopped answering, and a query that reads one waits for that catalog alone. A namespace or
          table with a hyphen in its name mounts like any other; a nested namespace (
          <C>finance.eu</C>) is not listed by the engine on this DuckDB version.
        </li>
        <li>
          <strong>Over a private path.</strong> The engine calls the catalog itself, so a catalog on
          a private endpoint keeps its name and resolves privately; there is nothing else to enter.{" "}
          <em>Check network path</em> says where the endpoint and the OAuth2 server resolve, private
          or public. <em>Require a private network path</em>, per catalog, attaches it only when
          both resolve only to private addresses: checked at every attach and at every engine sync,
          which detaches a catalog whose name stops resolving privately and says why on its row; a
          query on one of its mounts then names the catalog and gives that reason. It attaches again
          at the first query after its name resolves privately again. A proxy does not count, since
          the engine reads the proxy settings itself. The table files are read where the catalog
          points; the rule does not reach them.
        </li>
        <li>
          <strong>Mount a namespace.</strong> A namespace becomes a lakehouse schema: one read-only
          view per table, owned by you, shareable through IAM, read through the per-user statement
          guard. Nothing is copied. <em>Refresh</em> brings the views level with the namespace. A
          statement can never name an attached catalog directly; the only way to an Iceberg table is
          a mount you can see.
        </li>
        <li>
          <strong>Read a mounted table.</strong> Its tab shows what the table is, from its own
          metadata: the format version and the v3 features in use (deletion vectors, row lineage,
          VARIANT, nanosecond timestamps, column defaults), the partition spec and whether it
          changed, the sort order, how the schema evolved (renames are told apart from a drop and an
          add), its branches, tags and snapshots with the rows each one left, and upkeep: delete
          files read on every scan, small files, a long history, each with the Spark procedure that
          deals with it.
        </li>
        <li>
          <strong>Maintain a mounted table.</strong> On a deployment with a Spark engine, the
          catalog&apos;s owner runs an upkeep item from the panel: <em>Compact on Spark</em> merges
          small files, <em>Rewrite on Spark</em> rewrites the files deletes apply to without the
          deleted rows, and <em>Expire on Spark</em> removes snapshots older than the days you set,
          keeping at least the newest you set (branches and tags stay; time travel to a removed
          snapshot does not, and that cannot be undone). Each asks first, runs as a Spark job (the
          catalog configured on that job&apos;s own session, its credentials from the job&apos;s
          environment), says what the procedure did, and reads the table again. The rows never
          change. Audited as <C>lakehouse.iceberg.maintain</C>. Spark has Iceberg since R459 moved
          it to 4.1: Iceberg publishes no runtime for Spark 4.2.
        </li>
        <li>
          <strong>Time travel on a mounted table.</strong> Click a snapshot, a branch or a tag to
          see the table as it was there, with that snapshot&apos;s columns. Only the owner of a
          table under a security policy can, since the policy cannot apply to the past.
        </li>
        <li>
          <strong>Publish a table.</strong> On a table tab, <em>Publish to Iceberg</em> writes a
          copy into a catalog namespace as an Iceberg table: the table from the source&apos;s own
          columns, then its rows, as format v2 (read by every engine) or v3, partitioned by up to
          four keys (<C>day(ts)</C>, <C>bucket(16, id)</C>, <C>truncate(2, code)</C> and the rest).
          A table with a VARIANT or nanosecond column is v3 only, and the dialog says so before
          anything is sent. <em>Upsert into it by key</em> updates the rows whose keys match and
          adds the rest, in one catalog commit (one snapshot when every row matched, two when it
          also added rows; on v3 the rewritten rows are marked with deletion vectors); a key that
          appears twice in the source is refused, since the merge could not tell which row to keep,
          and a VARIANT, nested or JSON column cannot be a key. A publish whose rows do not go in
          removes the empty table it made. Replace never leaves the name empty: over a table with
          the same columns it swaps the rows in one commit, so readers see the old rows or the new
          ones; otherwise it stages the new table and renames it into place (a reader can miss the
          table for the moment between the two renames, never find it empty), and a swap that fails
          puts the old table back. Refuse keeps an existing one. Only the owner can publish a table
          that has a security policy: a reader sees it through the owner&apos;s filter and masks,
          which an Iceberg copy cannot carry. Import is the reverse: an Iceberg table copied into a
          schema you created, as a real lakehouse table.
        </li>
        <li>
          <strong>Audited:</strong> catalog definitions through the <C>iceberg_catalog</C> row
          trigger; <C>lakehouse.iceberg.mount</C>, <C>lakehouse.iceberg.refresh</C>,{" "}
          <C>lakehouse.iceberg.publish</C> (with the format version, partition spec or upsert keys),{" "}
          <C>lakehouse.iceberg.import</C>, <C>lakehouse.iceberg.time_travel</C> and{" "}
          <C>lakehouse.iceberg.maintain</C> with the catalog, namespace, table and row counts;{" "}
          <C>lakehouse.changes</C> for a change feed read; <C>lakehouse.iceberg.network_rule</C> and{" "}
          <C>lakehouse.iceberg.private_path.refused</C> for the private-path rule.
        </li>
      </UL>

      <H2 id="spark">Running a query on Spark</H2>
      <P>
        Every query runs on DuckDB inside one app worker — fast per core, spilling to disk, but
        never spanning machines. When the deployment has a Spark engine (the endpoint or per-job
        Kubernetes provider ETL pipelines use, under Admin → Developer runtime), the Query tab
        offers a second place to run a <C>SELECT</C>: <strong>Spark cluster</strong>. The statement
        is governed exactly as on DuckDB, the catalog&apos;s inlined rows are flushed and a snapshot
        pinned, and every table it reads is resolved to that snapshot&apos;s files. A sandbox then
        builds one view per table on the cluster straight from those files — deletes applied by
        position, the catalog&apos;s internal columns dropped — runs the statement in Spark&apos;s
        SQL dialect, and the rows land in the same grid with a <C>spark</C> badge. The cluster never
        opens a catalog session. A table of your own <strong>Iceberg mount</strong> is read by Spark
        from its catalog instead, at the snapshot current when the query was planned, beside
        lakehouse tables in the same statement.
      </P>
      <Callout kind="warn" title="What stays on DuckDB">
        A data-lake mount (its views read raw files Spark cannot see), an Iceberg mount shared with
        you (Spark would need its owner&apos;s catalog credentials), a table under another
        owner&apos;s security policy (Spark cannot apply the filter, and an unfiltered read is never
        the answer), an encrypted lakehouse, and every write. The page names the reason. A query
        holds its cluster for at most <C>LAKEHOUSE_SPARK_QUERY_MINUTES</C> (default 30).
      </Callout>
      <P>
        While a Spark query runs the page checks on it every two seconds. A check that fails is
        tried again; after five failures in a row the page stops waiting and says the query may
        still be running, and the <strong>History</strong> tab shows it when it ends.
      </P>

      <H2 id="scaling">Scaling and limits</H2>
      <P>
        Stateless by construction: replicas need no coordination, and writes serialise through the
        catalog&apos;s ACID commits — a conflicting commit fails cleanly and is retried for you (see
        Concurrent writes). All replicas share the same <C>LAKEHOUSE_*</C> config and can reach the
        catalog Postgres and object store. The ceilings are the same single-node honesty as ETL —
        one query&apos;s working set lives on one replica (vectorised execution and file pruning are
        the speed story, not a cluster) unless it is sent to Spark, and cold reads pay
        object-storage latency. Small inserts are held inlined in the catalog until flushed, so a
        fresh table can show real row counts with little Parquet yet written.
      </P>
      <Callout>
        Configure the engine with <C>LAKEHOUSE_CATALOG_URL</C> and the <C>LAKEHOUSE_*</C> storage
        variables (see <C>docs/LAKEHOUSE.md</C> and <C>.env.example</C>). Unconfigured, the page
        says so instead of half-working.
      </Callout>

      <Callout kind="warn" title="Keep the catalog off the kernel network">
        Only the app talks to the catalog. A pipeline run or a model job holds no lakehouse
        credential: it asks the app for what it declared, and the app reads and loads on its behalf.
        So the catalog belongs on the app&apos;s network and nowhere a notebook kernel can reach.
        Compose has kept it off the kernels&apos; network since R412. An external catalog should be
        reachable from the app, not attached to the kernels&apos; network as earlier versions of
        this page advised. If you attached one there, move it as <C>docs/LAKEHOUSE.md</C> shows.
      </Callout>

      <Callout kind="why" title="The bundled object store is SILO">
        Compose and the Kubernetes manifests ship SILO (<C>pgsty/silo</C>), a maintained fork of the
        MinIO server, since R418. MinIO stopped publishing images anyone can pull, so a fresh
        install failed at the object store and the old build could never be patched. SILO keeps the
        S3 API, the <C>MINIO_*</C> settings, the health paths and the on-disk format, so the service
        is still <C>minio</C>, <C>minio:9000</C> still reaches it, and <C>docker compose up -d</C>{" "}
        replaces the container in place on the same volume. On a volume MinIO wrote, SILO read back
        every object, version, tag, policy, user and service account identically, answered the
        lakehouse&apos;s own signed, presigned, scoped-credential and DuckDB calls, and MinIO could
        still open the volume afterwards. Your own MinIO, if you run one, is unaffected: point{" "}
        <C>LAKEHOUSE_S3_*</C> at it as before.
      </Callout>

      <Callout kind="warn" title="Replace the published default credentials">
        The example settings ship <C>agentswarms-lake-dev</C> as the object store&apos;s secret,
        which is the bundled store&apos;s root password, and <C>change-me</C> as the catalog&apos;s.
        Both services share a network with the Spark cluster, where pipelines&apos; Python code
        runs, so on either default one pipeline author can read and rewrite every table outside
        every policy. The installers replace the object store&apos;s secret, on an existing install
        too; the store keeps its data across the change. Admin → Monitoring marks a lake service
        degraded while the app runs on one. To change the catalog&apos;s, change it inside Postgres
        first, as <C>docs/LAKEHOUSE.md</C> shows: Postgres keeps the password it was created with.
        The installers generate it only for a catalog with no data yet, and print those steps for
        one that already holds data.
      </Callout>

      <H2 id="use-cases">Use cases</H2>
      <H3 id="use-case-plain-language">A plain-language question, with the SQL kept</H3>
      <Steps
        items={[
          {
            title: "Pick the table, open Query",
            body: "The search box filters schemas and tables. Type the question in the ask-in-plain-language box — total amount by customer, largest first — and the generated SQL is shown and run. Edit it like any statement.",
          },
          {
            title: "Read the plan when something is slow",
            body: "Show the plan the engine chose and what it actually cost. Results served from the result cache are marked, and the cache is invalidated by any write, so a cached answer is never stale.",
          },
        ]}
      />
      <H3 id="use-case-missing-files">A table whose files are gone</H3>
      <Steps
        items={[
          {
            title: "The schema list marks it: Missing data files",
            body: "Integrity, above, explains what the marker means and what can still be recovered.",
          },
          {
            title: "Open the table tab and choose Drop",
            body: "A dialog asks to confirm the drop of that exact table. It proceeds through the catalog even though the files cannot be read — the catalog is what says a table exists. Rows that are still needed come back from a backup, not from the catalog.",
          },
        ]}
      />
      <H3 id="use-case-as-of">Answer as of last week</H3>
      <Steps
        items={[
          {
            title: "Open the trace of the original answer under Traces",
            body: "Its Provenance section names the lakehouse snapshot that was current when the answer was given.",
          },
          {
            title: "Use the Replay control",
            body: "The recorded reads run again as of that snapshot — the result must match the recorded fingerprint — and against today, where a difference means the data moved on. The History tab lists the snapshots a table has been through.",
          },
        ]}
      />
      <H3 id="use-case-backup">Back it up and prove the backup</H3>
      <P>
        The catalog and the Parquet are two things; a backup of one without the other is a lakehouse
        that cannot be read. <C>npm run backup</C> captures both plus the application database, and{" "}
        <C>npm run restore -- backups/&lt;timestamp&gt; --drill</C> restores them into scratch
        targets, compares, cleans up and prints DRILL PASSED. The full runbook is in the
        self-hosting guide.
      </P>

      <NextPrev current="/docs/lakehouse" />
    </>
  );
}
