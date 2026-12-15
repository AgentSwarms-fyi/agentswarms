import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  GuideMap,
  H2,
  H3,
  NextPrev,
  P,
  Shot,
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

      <H2 id="guide">What you can do here</H2>
      <GuideMap
        groups={[
          {
            title: "Query it",
            body: "SQL over its tables and over files already in your object store.",
            links: [
              {
                to: "/docs/lakehouse",
                hash: "first-table",
                label: "Tutorial: your first table in ten minutes",
              },
              { to: "/docs/lakehouse", hash: "use", label: "Work in the Lakehouse" },
              {
                to: "/docs/lakehouse/querying",
                hash: "lake",
                label: "Query your data lake in place",
              },
              { to: "/docs/lakehouse/querying", hash: "fast", label: "Make queries fast" },
              { to: "/docs/lakehouse/querying", hash: "spark", label: "Run a query on Spark" },
              {
                to: "/docs/lakehouse/sql",
                label: "SQL reference: windows, JSON, MERGE, history tables, time zones",
              },
            ],
          },
          {
            title: "Look after its tables",
            body: "History, views, concurrent writes and housekeeping.",
            links: [
              {
                to: "/docs/lakehouse/tables",
                hash: "history",
                label: "See a table's history and query the past",
              },
              { to: "/docs/lakehouse/tables", hash: "matviews", label: "Keep a materialized view" },
              {
                to: "/docs/lakehouse/tables",
                hash: "concurrency",
                label: "Write from several places at once",
              },
              {
                to: "/docs/lakehouse/tables",
                hash: "maintenance",
                label: "Compact and maintain tables",
              },
              {
                to: "/docs/lakehouse/tables",
                hash: "integrity",
                label: "Fix a table whose files are gone",
              },
            ],
          },
          {
            title: "Secure it",
            body: "Who sees which rows and columns, and whose key the files are under.",
            links: [
              {
                to: "/docs/lakehouse/security",
                hash: "policies",
                label: "Set row and column security",
              },
              {
                to: "/docs/lakehouse/security",
                hash: "tag-policies",
                label: "Apply policies by tag",
              },
              { to: "/docs/lakehouse/security", hash: "governance", label: "Govern access" },
              {
                to: "/docs/lakehouse/security",
                hash: "customer-keys",
                label: "Keep files under a customer's key",
              },
            ],
          },
          {
            title: "Share it",
            body: "With other tools and other organisations, in open formats.",
            links: [
              {
                to: "/docs/lakehouse/sharing",
                hash: "sharing",
                label: "Share a table outside the platform",
              },
              {
                to: "/docs/lakehouse/sharing",
                hash: "iceberg",
                label: "Read and publish Iceberg tables",
              },
              {
                to: "/docs/lakehouse/sharing",
                hash: "ecosystem",
                label: "Use it from other tools",
              },
              { to: "/docs/lakehouse", hash: "scaling", label: "Know its scale and limits" },
            ],
          },
        ]}
      />

      <H2 id="what">What it is</H2>
      <P>
        The lakehouse stores table data as zstd-compressed Parquet in your object storage and keeps
        the transactional catalog — schemas, table manifests, snapshots — in a Postgres the
        deployment provides. Storage and compute are separate: each app worker keeps one DuckDB
        engine with that catalog and storage attached, and every query takes its own connection on
        it. A worker starts its engine as soon as the worker starts, and keeps trying for up to ten
        minutes while the catalog is still starting up, so the first query after a restart does not
        wait for the engine. No table lives on a machine&apos;s disk, so the data grows without
        touching the app, and adding or removing app replicas adds or removes query capacity without
        moving any data.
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
            body: "Schemas are the unit of ownership and sharing. New schema at the top of the page; share it from Admin → IAM.",
          },
          {
            title: "Add tables",
            body: "Define columns (VARCHAR, INTEGER, BIGINT, DOUBLE, DECIMAL(18,4), BOOLEAN, DATE, TIMESTAMP, TIMESTAMPTZ or JSON; any other type, such as a STRUCT, a list or a MAP, through CREATE TABLE in the Query tab), import a platform dataset (uploads, prep outputs, connector-synced tables, samples), or upload a file of up to 1 GB (CSV, TSV, Excel, Parquet or JSON) into a new table with no limit on its rows.",
          },
          {
            title: "Query",
            body: (
              <>
                Type SQL (Ctrl+Enter runs) or ask in plain language. One statement runs at a time: a
                second Ctrl+Enter or click while one is running is ignored, so an INSERT never lands
                twice. <strong>Time zone</strong>, next to <strong>Run</strong>, runs the statement
                in a zone of your choice (UTC unless you pick one). Results are a virtualized grid
                with CSV export. Every SQL feature, with an example that runs as written:{" "}
                <DocLink to="/docs/lakehouse/sql">SQL reference</DocLink>.
              </>
            ),
          },
          {
            title: "Inspect and time-travel",
            body: "The table view shows columns, a live preview, and the snapshot history — click a version to query the table as it was.",
          },
        ]}
      />

      <Shot
        src="/docs-shots/lakehouse/table-tab.png"
        alt="The bikeshare.bike_stations table tab: 480 rows, the Security, Partition, Layout, Query, Insert row and Drop buttons, its six columns with their types, an empty snapshot list and the first rows of the table"
        width={800}
        height={560}
        caption="A table opened from the Object explorer gets its own tab: its columns and types, the snapshots that changed it, and a live preview of its rows."
      />

      <P>
        In a window narrower than 1024 pixels the Object explorer is folded away to leave the editor
        room. Press <strong>Tables</strong>, beside the Query tab, to open it over the editor;
        opening a table, or <strong>Close</strong>, folds it away again.
      </P>

      <Shot
        src="/docs-shots/lakehouse/explorer-narrow.png"
        alt="The Lakehouse in an 800-pixel window: the Object explorer open over the query editor, with the bikeshare schema expanded to its two tables and a Close button at the top"
        width={800}
        height={694}
        caption="In a narrow window, Tables opens the Object explorer over the editor. Each table shows its row count and size, and the foot counts the schemas and tables you can see."
      />

      <Callout title="Naming a table">
        A table&apos;s name is lower-case letters, digits and <C>_</C>, not starting with a digit,
        up to 63 characters: <C>orders</C>, <C>daily_revenue</C> and a staging model&apos;s{" "}
        <C>_stg_orders</C> all fit. A schema&apos;s name follows the same rule but starts with a
        letter. The engine keeps a name as it is written, quoted or not, and a table&apos;s pages
        (security, sharing, partitioning, layout) take only such names, so the editor refuses{" "}
        <C>CREATE TABLE sales.Orders</C> and says the name that fits: <em>Write sales.orders</em>.
        The same goes for a view and for <C>RENAME TO</C>. A table named otherwise, by a tool
        outside the app or before this rule, opens to a card that says so and puts the rename in the
        editor for you: <C>ALTER TABLE sales.&quot;Orders&quot; RENAME TO orders</C>. Columns keep
        any name: <C>&quot;CustomerID&quot;</C> can be hidden, partitioned or clustered on like any
        other.
      </Callout>

      <H2 id="first-table">Tutorial: your first table in ten minutes</H2>
      <P>
        A table of four orders, made by hand. Then a question asked in plain language, the plan the
        engine chose for it, a change to one row, and the table as it was before the change. You
        need nothing beyond what the install already has: no files, no connections, no storage
        setup. Everything quoted below is from a real run on December 5, 2026; your timings and
        snapshot numbers will differ.
      </P>
      <Steps
        items={[
          {
            title: "Create a schema",
            body: (
              <>
                Open <strong>Data engineering → Lakehouse</strong> and press{" "}
                <strong>New schema</strong>. Type <C>tutorial</C> and press <strong>Create</strong>.
                Names are lowercased as you type, so <C>Tutorial</C> becomes <C>tutorial</C>. The
                toast says <em>Schema &quot;tutorial&quot; created</em>, and the schema joins the
                Object explorer with <C>(0)</C> tables.
              </>
            ),
          },
          {
            title: "Define a table",
            body: (
              <>
                Hover over <C>tutorial</C> in the Object explorer and press the <strong>+</strong>{" "}
                that appears beside it (<em>New table in this schema</em>). From the keyboard, Tab
                onto the schema and once more; the <strong>+</strong> shows while focus is in the
                row, and a touch screen shows it always. Keep <strong>Define columns</strong> and
                name the table <C>orders</C>. The first column, <C>id</C> <C>INTEGER</C>, is already
                there. Press <strong>Add column</strong> three times for <C>customer</C>{" "}
                <C>VARCHAR</C>, <C>amount</C> <C>DECIMAL(18,4)</C> and <C>ordered_on</C> <C>DATE</C>
                . Press <strong>Create table</strong>, and the schema shows <C>(1)</C>.
              </>
            ),
          },
          {
            title: "Insert four orders",
            body: (
              <>
                On the <strong>Query</strong> tab, paste the <C>INSERT</C> below into the editor and
                press <strong>Ctrl+Enter</strong>. An insert answers with one row, <C>Count 4</C>:
                the number of rows it wrote (the run took 976 ms). Running it again would write four
                more. Only a second press while the first is still running is ignored.
              </>
            ),
          },
          {
            title: "Ask in plain language",
            body: (
              <>
                In the box above the editor, type{" "}
                <C>total amount by customer in tutorial.orders, largest first</C> and press{" "}
                <strong>Enter</strong> (or <strong>Draft SQL</strong>). The draft replaces what is
                in the editor, with a one-line explanation above it. Nothing has run yet. The run
                drafted{" "}
                <C>
                  SELECT customer, SUM(amount) AS total_amount FROM tutorial.orders GROUP BY
                  customer ORDER BY total_amount DESC
                </C>
                . Read the draft before you press <strong>Run</strong>: the model only writes it,
                and the same access checks apply to its SQL as to yours. The answer was{" "}
                <C>Initech 310.0000</C>, <C>Acme 160.5000</C>, <C>Globex 75.0000</C>. Notice the
                total&apos;s type in the grid header, <C>decimal(38,4)</C> rather than the
                column&apos;s <C>(18,4)</C>: a <C>SUM</C> widens a decimal so that it cannot
                overflow.
              </>
            ),
          },
          {
            title: "See what it read",
            body: (
              <>
                Press <strong>Explain</strong>. The panel above the grid reads{" "}
                <C>0 files read · 4 rows from the scans · 3 returned</C>, then the time, and under
                it the plan, bottom to top: a <C>TABLE_SCAN</C> of <C>orders</C>, a{" "}
                <C>HASH_GROUP_BY</C>, an <C>ORDER_BY</C>. No file was opened. Rows from a small
                insert are kept in the catalog itself until a flush writes them out as Parquet, and
                the scan&apos;s box in the plan says the same: <C>Total Files Read: 0</C>,{" "}
                <C>Inlined Tables Read: 1</C>. That lasts until the top of the hour, when the{" "}
                <DocLink to="/docs/lakehouse/tables" hash="maintenance">
                  hourly maintenance pass
                </DocLink>{" "}
                writes inlined rows out as Parquet. Press Explain again after it and the panel reads{" "}
                <C>1 file read · 4 rows from the scans · 3 returned</C>, with the file&apos;s name
                in the scan&apos;s box: the same rows, now in a file. On a table that has been
                written to files, files read is the figure to watch (see{" "}
                <DocLink to="/docs/lakehouse/querying" hash="fast">
                  Making queries fast
                </DocLink>
                ).
              </>
            ),
          },
          {
            title: "Change a row",
            body: (
              <>
                Replace the editor&apos;s text with{" "}
                <C>UPDATE tutorial.orders SET amount = 95 WHERE id = 2</C> and press{" "}
                <strong>Ctrl+Enter</strong>. It answers <C>Count 1</C>.
              </>
            ),
          },
          {
            title: "Read the table's history",
            body: (
              <>
                Click <C>orders</C> under <C>tutorial</C>. The table tab shows its four columns, the
                rows as they are now (Globex at <C>95.0000</C>), and{" "}
                <strong>Snapshots of this table</strong>: <C>v1002 inserted, deleted</C>,{" "}
                <C>v1001 inserted</C>, <C>v1000 created</C>. An update is recorded as the old row
                deleted and the new one inserted. The numbers belong to the whole lakehouse, not to
                this table: every write anywhere takes the next one, so yours will differ and need
                not be consecutive. Press <strong>rows</strong> beside the newest snapshot. The note
                reads <em>Rows changed in v1002: 1 updated</em>, and the grid shows Globex twice:{" "}
                <C>update_preimage</C> at <C>75.0000</C> and <C>update_postimage</C> at{" "}
                <C>95.0000</C>. Come back after the hour turns and a newer snapshot sits on top,{" "}
                <C>v1003 flushed</C> in the run: the maintenance pass moved the rows into a file. It
                changed no row, so it has no <strong>rows</strong> button.
              </>
            ),
          },
          {
            title: "Query the table as it was",
            body: (
              <>
                Click the snapshot before the update (<C>v1001 inserted</C> in the run). The Query
                tab opens with{" "}
                <C>SELECT * FROM &quot;tutorial&quot;.&quot;orders&quot; AT (VERSION =&gt; 1001)</C>
                , limited to 100 rows. Press <strong>Run</strong>, and Globex is back at{" "}
                <C>75.0000</C>. Nothing was restored: the past is read in place, and the table
                itself still says 95.
              </>
            ),
          },
        ]}
      />
      <Code lang="The insert to paste (step 3)">{`INSERT INTO tutorial.orders VALUES
  (1, 'Acme',    120.50, DATE '2026-11-02'),
  (2, 'Globex',   75,    DATE '2026-11-03'),
  (3, 'Acme',     40,    DATE '2026-11-10'),
  (4, 'Initech', 310,    DATE '2026-11-12')`}</Code>
      <Callout kind="info" title="Where to go from here">
        On the table&apos;s toolbar, <strong>Security</strong> limits which rows and columns each
        person sees (
        <DocLink to="/docs/lakehouse/security" hash="policies">
          Row and column security
        </DocLink>
        ), <strong>Partition</strong> and <strong>Layout</strong> decide which files a filter opens,
        and <strong>Monitor this table</strong> watches it for staleness or a drop in rows (the{" "}
        <DocLink to="/docs/data-monitors" hash="first-monitor">
          next tutorial
        </DocLink>{" "}
        does that to this table). To clean up, press <strong>Drop</strong> on the table&apos;s
        toolbar. It asks first, and it cannot be undone: the rows, the files and the history all go.
      </Callout>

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
      <Table
        headers={["One query on DuckDB", "Default", "Where to change it"]}
        rows={[
          [
            "Memory before it spills to disk",
            "2GB",
            "Admin → Developer runtime → Data platform, or LAKEHOUSE_MEMORY_LIMIT",
          ],
          ["Threads", "4", "Admin → Developer runtime → Data platform, or LAKEHOUSE_THREADS"],
          ["Disk it may spill to", "20GB", "LAKEHOUSE_SPILL_LIMIT"],
          [
            "Time before a Query tab statement is stopped",
            "10 minutes for a read, 2 hours for a write",
            "Admin → Developer runtime → Data platform; see Running a long statement",
          ],
          ["Rows shown in the grid", "10,000", "Fixed; the query itself reads everything it needs"],
        ]}
      />
      <P>
        The engine is shared by the worker&apos;s other requests, so these are the size of one
        query, not a reserved machine. What makes a large table fast on one node is reading less:
        only the columns a query names, only the files its filter can match (partitioning and
        clustering, under{" "}
        <DocLink to="/docs/lakehouse/querying" hash="fast">
          Making queries fast
        </DocLink>
        ), and the Parquet footers already cached. When a query still needs more than one machine,
        run it on{" "}
        <DocLink to="/docs/lakehouse/querying" hash="spark">
          Spark
        </DocLink>
        , which reads the same snapshot&apos;s files across a cluster, or build a materialized view
        so the heavy work happens once.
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

      <Callout kind="why" title="The bundled object store is SeaweedFS">
        Compose and the Kubernetes manifests ship SeaweedFS (Apache-2.0), built here as the{" "}
        <C>object-store</C> image. It replaced SILO, a fork of MinIO (AGPL-3.0), so that everything
        the install runs is permissively licensed. The service is still <C>minio</C> on port 9000.
        Only the S3 API is reachable: the store&apos;s own parts listen inside its container alone,
        and every request needs a signature. Its data is in a new volume, because SeaweedFS cannot
        read SILO&apos;s format: an install that kept tables in the bundled store copies them once
        with <C>bash scripts/migrate-object-store.sh</C>, which checks every object byte for byte
        and leaves the old volume as it was. On the switch, the lakehouse&apos;s signed, presigned
        and scoped-credential calls, DuckDB, a DuckLake through its whole life, and Spark all ran
        against it. Your own MinIO or S3, if you use one, is unaffected.
      </Callout>

      <Callout kind="warn" title="Replace the published default credentials">
        The example settings ship <C>agentswarms-lake-dev</C> as the object store&apos;s secret,
        which is the bundled store&apos;s root password, and <C>change-me</C> as the catalog&apos;s.
        Both services share a network with the Spark cluster, where pipelines&apos; Python code
        runs, so on either default one pipeline author can read and rewrite every table outside
        every policy. The installers replace the object store&apos;s secret, on an existing install
        too; the store keeps its data across the change. Observability → Monitoring marks a lake
        service degraded while the app runs on one. To change the catalog&apos;s, change it inside
        Postgres first, as <C>docs/LAKEHOUSE.md</C> shows: Postgres keeps the password it was
        created with. The installers generate it only for a catalog with no data yet, and print
        those steps for one that already holds data.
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
