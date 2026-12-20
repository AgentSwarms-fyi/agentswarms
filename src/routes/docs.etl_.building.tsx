import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  FieldList,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Steps,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/etl_/building")({
  head: () => ({
    meta: [
      { title: "Building a pipeline — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Build a pipeline on the visual canvas, in code, or with AI; the systems it connects to; and how its credentials are kept as secrets.",
      },
      { property: "og:title", content: "Building a pipeline — AgentSwarms Documentation" },
      { property: "og:description", content: "Canvas, code and AI; connections and credentials." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/etl/building" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/etl/building" }],
  }),
  component: EtlBuildingPage,
});

function EtlBuildingPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Building a pipeline"
        description="Build a pipeline on the visual canvas, in code, or with AI; the systems it connects to; and how its credentials are kept as secrets."
      />
      <P>
        Part of the <DocLink to="/docs/etl">ETL Pipelines</DocLink> guide. Three ways to make one,
        and what it can reach.
      </P>

      <Shot
        src="/docs-shots/etl/visual-builder.png"
        alt="A Visual pipeline open on its Build tab: Source, Transform and Target buttons, Code and Eject to code, and a three-step graph from a Lakehouse table through Filter rows to a Lakehouse table"
        width={784}
        height={466}
        caption="A Visual pipeline on Build. Add steps with Source, Transform and Target and connect them left to right; Code shows what the graph runs."
      />

      <H2 id="building-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            Somewhere to read from and somewhere to write to that the platform already knows: a
            source crawled in the <DocLink to="/docs/data/catalog">Data Catalog</DocLink>, a
            warehouse or database connection, a platform dataset, or a lakehouse table. A sample
            pipeline needs none of these; it uses the bundled demo datasets.
          </>,
          <>
            Any credential the pipeline needs (an API token, a bucket key) saved under{" "}
            <DocLink to="/docs/secrets">Secrets</DocLink>: a pipeline names secrets, never values.
          </>,
          <>
            For the AI assist panel, a model you can use (see{" "}
            <DocLink to="/docs/models">Models</DocLink>).
          </>,
        ]}
      />

      <H2 id="building">Building one</H2>
      <Steps
        items={[
          {
            title: "Start a pipeline",
            body: (
              <>
                On <strong>ETL Pipelines</strong>, press <strong>New pipeline</strong>. Give it a{" "}
                <strong>Name</strong> (required; for example <C>orders_daily</C>), then choose{" "}
                <strong>Visual canvas</strong> (sources, transforms, targets) or{" "}
                <strong>Code</strong> (hand-written or AI-generated Python), or pick a sample
                pipeline instead. Press <strong>Create</strong>.
              </>
            ),
          },
          {
            title: "Build it",
            body: "On the canvas, add nodes and connect them, as below; in code, write the entrypoint. Save as you go: a graph that does not compile yet still saves.",
          },
          {
            title: "Run it",
            body: (
              <>
                A first run by hand, then a schedule: see{" "}
                <DocLink to="/docs/etl/running">Running and scheduling</DocLink>.
              </>
            ),
          },
        ]}
      />
      <H3 id="canvas">The visual canvas</H3>
      <P>
        A pipeline is a graph: source nodes on the left, transform nodes in the middle, target nodes
        on the right, connected by dragging between handles. Multiple sources can feed a join or a
        union; one output can branch to several targets. Click a node to configure it in the side
        panel; the <strong>Code</strong> toggle shows the exact Python the graph compiles to — what
        you see is literally what a run executes. A graph that isn&apos;t valid yet (a join with one
        input, an unconnected node) still saves; the canvas shows what to fix, and the run button
        refuses until it compiles.
      </P>
      <FieldList
        items={[
          {
            name: "Sources",
            body: (
              <>
                A Data Catalog asset (any table, view, file or dataset the catalog crawled), object
                storage files (CSV, TSV, JSON, JSONL, Parquet, Excel — the datasets the crawl found,
                or a glob like <C>raw/orders/*.csv</C>), a database or warehouse table or SQL query,
                an HTTP API returning JSON, a platform dataset (uploads, prep outputs,
                connector-synced tables), a Lakehouse table, a Kafka, Kinesis or Pub/Sub stream, or
                custom Python.
              </>
            ),
          },
          {
            name: "Transforms",
            body: "Filter (built from conditions, or written), select, rename, derive, join (inner/left/right/outer; empty right keys use the left ones), union, aggregate (group by with sum/mean/min/max/count/…; no group-by runs over every row, no aggregations gives the groups), sort, deduplicate, fill nulls (with a value, text, a number, true or false) or drop them, limit, quality gate (validate columns; fail, warn or drop on violation), SQL over the incoming frame, or custom Python.",
          },
          {
            name: "Targets",
            body: (
              <>
                Object storage (Parquet, CSV or JSONL under{" "}
                <C>&lt;bucket&gt;/&lt;dataset&gt;/&lt;table&gt;/</C>) or a database/warehouse table
                — each with <C>replace</C>, <C>append</C> or <C>merge</C> (by key, with the actions
                you choose, or a MERGE statement of your own:{" "}
                <DocLink to="/docs/etl/building#merging">Merging</DocLink>). SQL-family databases
                load over SQLAlchemy; Snowflake, BigQuery and Databricks load through their native
                bulk paths, and ClickHouse, Redshift, Trino, Athena and Oracle through the
                pipeline&apos;s own writer, all using the connection you already added. Bucket
                targets can also write Delta Lake or Iceberg tables instead of plain files, and a
                Lakehouse target writes ACID, snapshotted tables into the built-in warehouse.
              </>
            ),
          },
        ]}
      />
      <P>
        <strong>Nothing is typed that the platform already knows.</strong> A connection, then its
        schema, then a table; a bucket, then a folder, then a dataset; a lakehouse schema, then a
        table; a catalog source, then its schema or folder, then an asset; secrets by name; AWS
        regions. Every one is a picker, each level narrowing the next, and a target that may create
        something offers <em>New …</em> before asking for a name. Each pick reports its columns, so
        the incremental cursor, the merge keys and the transforms downstream are picked too, before
        any preview has run. Each step after that works out its own columns from its settings (a
        select&apos;s list, a rename&apos;s names, a join&apos;s two sides), so a picker three steps
        down lists them too. What stays a field is what only you know: a URL, a topic, an
        expression, a query.
      </P>

      <H3 id="filter-rows">Filter rows</H3>
      <P>
        <strong>Build it</strong> keeps the rows where conditions hold: each is a column, an
        operator and a value, and the rows that match <em>all</em> of them, or <em>any</em>, go on.
        A number compares as a number; text that looks like one goes in quotes (
        <C>&apos;0123&apos;</C>); a list is separated by commas; <C>{"{{params.name}}"}</C> works as
        a value. The step shows the condition it runs, so nothing is hidden.
      </P>
      <Shot
        src="/docs-shots/etl/filter-rows.png"
        alt="Filter rows, Build it: Keep rows that match all of these; rider_type is one of member; minutes is greater than 30; Add condition; and the line Runs as rider_type in ['member'] and minutes > 30"
        width={310}
        height={490}
      />
      <Table
        headers={["Operator", "Keeps a row when the column"]}
        rows={[
          ["equals, does not equal", "is, or is not, the value"],
          ["is greater than, is at least, is less than, is at most", "compares so with the value"],
          ["is between", "is from the first value to the second, both included"],
          ["is one of, is none of", "is, or is not, any value in the list"],
          [
            "contains, starts with, ends with",
            "holds the text, case by case; an empty cell does not",
          ],
          ["is empty, is not empty", "has no value, or has one"],
          ["is true, is false", "is true, or false; an empty cell is neither"],
        ]}
      />
      <P>
        <strong>Write it</strong> takes the condition as text, in the query syntax (
        <C>amount &gt; 0 and country == &apos;DE&apos;</C>), for what rows cannot say: brackets,
        arithmetic, or <em>and</em> mixed with <em>or</em>. A written condition of simple shape
        reads back into rows when you switch.
      </P>

      <H3 id="merging">Merging into a target</H3>
      <P>
        Write mode <strong>Merge</strong> says what the run&apos;s rows do to the rows already
        there. Pick a strategy under <strong>How rows merge</strong>; the editor lists only the ones
        the target takes. In each run the last row per key is the one that counts.
      </P>
      <Table
        headers={["Strategy", "What happens", "You pick"]}
        rows={[
          [
            "Update matching rows, insert new ones",
            "A row whose key is already there is replaced; a new key is added. The default.",
            "The primary key",
          ],
          [
            "Choose what happens to matching and new keys",
            "A matching key updates, deletes or leaves its row; a new key is inserted or skipped.",
            "The key and the two actions",
          ],
          [
            "Update a row only when a column is newer",
            "A matching row is replaced only when the run's row is greater in that column (a timestamp or a version); a new key is added.",
            "The key and the column",
          ],
          [
            "Replace the rows for each value that arrives",
            "Every row whose value in the chosen columns arrives is deleted, then the run's rows go in: a day's rows replace that day's.",
            "The columns; no key",
          ],
          [
            "Mark deleted rows instead of removing them",
            "A row marked deleted sets a flag column, and a deleted-at time if you name one; the rest update and insert. The table gains the columns it lacks.",
            "The key, the column that marks a row deleted (true, 1, yes, y or deleted) and the flag column",
          ],
          [
            "Keep history (type 2)",
            "A changed row is closed (its valid-to time is set) and a new version added; the current version has no valid-to time. Rows a run does not bring stay current, unless each run reads the whole table and Close rows a run does not bring is on.",
            "The key and the two validity columns",
          ],
          ["Your own SQL", "Your statements over {{target}} and {{source}}, below.", "The SQL"],
        ]}
      />
      <Shot
        src="/docs-shots/etl/merge-strategies.png"
        alt="How rows merge, open: Update matching rows, insert new ones; Choose what happens to matching and new keys; Update a row only when a column is newer; Replace the rows for each value that arrives; Mark deleted rows instead of removing them; Keep history (type 2); Your own SQL"
        width={378}
        height={292}
      />
      <Shot
        src="/docs-shots/etl/merge-by-key.png"
        alt="Choose what happens to matching and new keys: primary key station_id; When a key matches a row, Delete the row; When a key is new, Skip it"
        width={310}
        height={318}
      />
      <P>
        <strong>Your own SQL</strong> names the two tables by placeholder: <C>{"{{target}}"}</C>,
        the target&apos;s table, and <C>{"{{source}}"}</C>, a table holding the run&apos;s rows. It
        is checked when you save. On a <strong>Lakehouse</strong> target it is one MERGE, run as you
        with the query editor&apos;s rights (your schemas, the policies, never a mount), taking one
        WHEN MATCHED action, an UPDATE or a DELETE, beside WHEN NOT MATCHED; the rows&apos; table is
        dropped after, and the statement runs before the run&apos;s positions are kept, so a run
        stopped after it merges the same rows again next time. On a <strong>database</strong> target
        it is one or more statements, separated by semicolons, in the database&apos;s own SQL, run
        in order in one transaction where the database has them, with the connection&apos;s sign-in.
        MySQL and MariaDB have no MERGE: write <C>UPDATE … JOIN</C>, <C>INSERT … SELECT</C> or{" "}
        <C>DELETE … JOIN</C>, as the starting SQL does. A table a run created has dlt&apos;s{" "}
        <C>_dlt_load_id</C> and <C>_dlt_id</C> columns, and <C>_dlt_id</C> may not be empty: insert
        both.
      </P>
      <Code lang="sql">{`MERGE INTO {{target}} AS t
USING {{source}} AS s
ON t.order_id = s.order_id
WHEN MATCHED AND s.status = 'cancelled' THEN DELETE
WHEN NOT MATCHED THEN INSERT BY NAME`}</Code>
      <Shot
        src="/docs-shots/etl/merge-statement.png"
        alt="Your own SQL on a Lakehouse target: MERGE INTO {{target}} AS t USING {{source}} AS s ON t.station_id = s.station_id WHEN MATCHED AND s.docks <= 35 THEN DELETE WHEN NOT MATCHED THEN INSERT BY NAME, and the note on what {{target}} and {{source}} are"
        width={310}
        height={456}
      />
      <P>
        <strong>Where each runs.</strong> On the lakehouse every strategy runs in the app, as
        statements over the run&apos;s own columns, in the load&apos;s transaction. On a database,
        update-and-insert, replace by value and history are dlt&apos;s own; the rest load the
        run&apos;s rows into a staging table next to the target,{" "}
        <C>&lt;table&gt;__stage_&lt;step&gt;</C>, emptied after and kept for the next run, and merge
        as MERGE on SQL Server, Azure Synapse, Snowflake, BigQuery and Databricks, and as UPDATE,
        DELETE and INSERT on the PostgreSQL and MySQL families, where MERGE is missing or new.
        StarRocks and Doris take dlt&apos;s own three. Every strategy has been run end to end
        against PostgreSQL 16, MySQL 8.4, MariaDB 11.4 and SQL Server 2022.
      </P>

      <H3 id="cdc">Change data capture</H3>
      <P>
        A Database source with <strong>Read: Change data capture</strong> reads the table&apos;s
        change log: every insert, update and delete, each as a row with <C>_cdc_action</C> (I, U or
        D), <C>_cdc_deleted</C>, <C>_cdc_lsn</C> (where in the log) and <C>_cdc_seq</C> (the order
        to apply them in). The first run reads the whole table, unless{" "}
        <strong>Initial snapshot</strong> is off; each run after reads what changed since the last
        run that loaded, and a run that stops reads the same changes again, so none is lost. A
        preview never creates the slot or takes the snapshot.
      </P>
      <Table
        headers={["Source", "How", "Needs on the source"]}
        rows={[
          [
            "PostgreSQL, Timescale, AlloyDB",
            "wal2json logical decoding, one replication slot per source, made by the engine",
            "wal_level = logical; wal2json installed and, on servers that have the setting, listed in output_plugin_libraries; a user with the REPLICATION role (rds_replication on RDS); a free replication slot",
          ],
          [
            "CockroachDB, Greenplum, YugabyteDB",
            "Not offered: they have no wal2json",
            "Read incrementally on a cursor column instead",
          ],
        ]}
      />
      <P>
        <strong>Through steps.</strong> Filter, Select, Rename, Derive, Fill nulls, Drop nulls,
        Sort, Limit, Quality gate, SQL and Python pass the events on, their <C>_cdc_</C> columns
        with them. A delete carries the key alone, so a Filter always lets it through (deleting a
        row the filter kept out deletes nothing), and a Quality gate&apos;s column rules judge only
        the live events; a unique rule is refused on events, since a row changed twice in a run is
        two events with one key. Aggregate, Join, Union and De-duplicate would mix inserts, updates
        and deletes, and refuse them: load the changes into a table first, then read that table. If
        a SQL or Python step drops the <C>_cdc_</C> columns, the load stops rather than guess. On
        the Spark engine the events go straight to their target.
      </P>
      <P>
        <strong>Into a target.</strong> Merge applies them, the latest event per key winning: a
        delete deletes the row, sets the flag (Mark deleted rows) or closes the current version
        (Keep history), and no <C>_cdc_</C> column lands in a Lakehouse table. Append keeps every
        event as a row: a change log.
      </P>
      <Shot
        src="/docs-shots/etl/merge-history.png"
        alt="A Lakehouse target fed by change events, Keep history (type 2): the note that the latest event per key wins and a delete closes the current version; primary key order_id; Valid from column valid_from, Valid to column valid_to; Close rows a run does not bring, off and unavailable for change events"
        width={310}
        height={424}
      />

      <H3 id="new-targets">A target that does not exist yet</H3>
      <Table
        headers={["Target", "A new schema or dataset", "A new table"]}
        rows={[
          [
            "Lakehouse",
            "New schema… creates it there and then, owned by you",
            "Named under New table…; the first run creates it with the columns it brings",
          ],
          [
            "Database or warehouse",
            "The first run creates it (the connection's user needs the right); on the Spark engine, create it first",
            "The first run creates it; a merge with a MERGE statement needs it to exist",
          ],
          ["Object storage", "The first run writes its folder", "The first run writes it"],
        ]}
      />
      <P>
        A new name is checked as you type it, with the rule it breaks; a lakehouse name that does
        not fit is offered one that does.
      </P>
      <Callout kind="info" title="A table a pipeline made, dropped by hand">
        dlt keeps a record of the tables it made in each dataset (its <C>_dlt_version</C> table) and
        makes a table only when that record changes. Drop one of its tables by hand and the next run
        fails with the table missing. Drop the dataset&apos;s dlt tables with it, or load into a new
        table name.
      </Callout>
      <H3 id="code">Code</H3>
      <P>
        A full-height Python editor. The contract is small: define <C>entrypoint(inputs=None)</C>,
        return a JSON-able metrics dict (at minimum <C>{"{'rows_loaded': n}"}</C>), read credentials
        from environment variables, and list the packages you import under Requirements — they are
        installed in the sandbox before the run. Ejecting a canvas pipeline hands you its compiled
        Python as a starting point (one-way: edited code cannot be turned back into a graph).
      </P>
      <H3 id="ai">AI generate and refine</H3>
      <P>
        The AI assist panel drafts a pipeline from a brief, or refines the current code from an
        instruction (“add retry logic to the fetch”, “partition by month”). It uses{" "}
        <strong>your</strong> connected provider and the shared model picker, so IAM model rules
        apply here exactly as in BI, and drafts follow the runtime contract — credentials from the
        environment, never literals. A draft is only ever text in the editor until you review, save
        and run it.
      </P>

      <H2 id="connections">Connections and supported systems</H2>
      <P>
        Pipelines reuse the connections the rest of the product already governs — object-storage
        sources from the <DocLink to="/docs/data">Data Catalog</DocLink> (AWS S3, MinIO, R2, Spaces,
        B2, GCS in S3-compat mode) and database connections from{" "}
        <DocLink to="/docs/data">Data sources</DocLink>, including ones shared with you through{" "}
        <DocLink to="/docs/iam">IAM</DocLink>. Credentials are resolved server-side at run start and
        delivered into the sandbox process only.
      </P>
      <Table
        headers={["Systems", "Providers", "Source", "Target"]}
        rows={[
          [
            "PostgreSQL wire",
            "PostgreSQL, CockroachDB, TimescaleDB, AlloyDB, Greenplum, YugabyteDB",
            "✓ (change data capture on PostgreSQL, TimescaleDB, AlloyDB)",
            "✓",
          ],
          ["MySQL wire", "MySQL, MariaDB, SingleStore, StarRocks, Doris, PlanetScale", "✓", "✓"],
          ["SQL Server wire", "SQL Server, Azure Synapse", "✓", "✓"],
          [
            "Cloud warehouses",
            "Snowflake, BigQuery, Databricks",
            "✓ (through its own client)",
            "✓ (native bulk load)",
          ],
          [
            "Query engines and Redshift",
            "Redshift, ClickHouse, Trino, Athena",
            "✓ (through its own client)",
            "✓ (the pipeline's own writer)",
          ],
          [
            "Oracle",
            "Oracle",
            "✓ (a direct connection)",
            "✓ (the pipeline's own writer, a direct connection)",
          ],
        ]}
      />
      <Callout kind="info" title="Oracle needs a direct connection">
        Pipelines reach Oracle through its listener: the connection&apos;s host, port and service
        name (<DocLink to="/docs/data/connections">Connections</DocLink>). One that has only an ORDS
        URL serves the SQL editor, and a run on it stops before it starts, saying what to add.
      </Callout>

      <H3 id="reading-warehouses">Reading a warehouse or query engine</H3>
      <P>
        A source on Snowflake, BigQuery, Databricks, Redshift, ClickHouse, Trino, Athena or Oracle
        reads with that system&apos;s own client, signed in with the connection you already added.
        It offers the same choices as a database source: a whole table, or a{" "}
        <strong>SQL query</strong> in that system&apos;s dialect, and an optional{" "}
        <strong>incremental cursor column</strong>.
      </P>
      <FieldList
        items={[
          {
            name: "Run parameters in the query",
            body: (
              <>
                <C>{"{{params.kind|click}}"}</C> in a query is sent as a bound parameter, never
                pasted into the SQL, so a value cannot change what the query does. That holds for
                every database source, the PostgreSQL, MySQL and SQL Server families too. A query
                with no parameters runs exactly as written. A parameter arrives as text: to compare
                it with a number or a date on BigQuery or Trino, cast it in the query, as in{" "}
                <C>{"CAST({{params.n}} AS INT64)"}</C>.
              </>
            ),
          },
          {
            name: "Incremental cursor",
            body: "The run reads only rows above the last value it loaded. The comparison runs in the source, written as a value of the cursor's own type (a timestamp stays a timestamp), and the stored value moves on only after the load succeeds.",
          },
          {
            name: "Preview",
            body: "Reads the first 500 rows of the query, through the same client.",
          },
          {
            name: "Network",
            body: "The run checks, before it starts, that the system's address is on the sandbox egress allow-list (Settings → Developer runtime), and says which host is missing. Athena also needs its query-results bucket there.",
          },
        ]}
      />
      <Table
        headers={["System", "Signs in with", "Notes"]}
        rows={[
          ["Snowflake", "The connection's access token", "Uses its warehouse, database and role"],
          ["BigQuery", "The service-account key", "Uses its project and location"],
          ["Databricks", "The workspace token", "Reads through the connection's SQL warehouse"],
          [
            "Redshift",
            "The access keys, through the Data API",
            "A workgroup or a cluster; results are read page by page",
          ],
          ["ClickHouse", "The user and password, over HTTP(S)", ""],
          [
            "Trino",
            "The user and password, or an access token",
            "Catalog and schema from the connection",
          ],
          [
            "Athena",
            "The access keys",
            "Query results go to the connection's results location or workgroup",
          ],
          [
            "Oracle",
            "The user and password, straight to the listener",
            "Columns come back in capitals, as Oracle names them; parameters bind as :p0",
          ],
        ]}
      />
      <P>
        Change data capture is not offered on these systems yet; the Read list says so when you pick
        one.
      </P>

      <H3 id="writing-warehouses">Loading into ClickHouse, Redshift, Trino, Athena or Oracle</H3>
      <P>
        A target on one of these five loads through the same client a source uses, with the
        connection you added. It creates the schema and the table when they are missing, adds the
        columns a run brings, and takes all three write modes and every merge strategy. Column names
        are written in lowercase snake_case, as the key and column pickers show them; on Oracle in
        capitals, as Oracle folds names, so SQL written without quotes finds them.
      </P>
      <Table
        headers={["System", "How a load runs", "Keep in mind"]}
        rows={[
          [
            "ClickHouse",
            "A new table is a MergeTree ordered by the merge key. Append inserts; replace fills a copy and swaps it in. A merge reads the rows it touches, deletes their old versions and inserts the new ones.",
            "ClickHouse has no transactions. A run that fails between the delete and the insert leaves those rows out until the next run, which reads them again from the same cursor.",
          ],
          [
            "Redshift",
            "Through the Data API: the run's rows go to a staging table by INSERT statements, then one batch of statements applies them as a single transaction.",
            "INSERT statements are slow for big loads: suited to runs of up to about a hundred thousand rows.",
          ],
          [
            "Trino",
            "The rows go to a staging table in the connection's catalog, then INSERT, DELETE or one MERGE applies them.",
            "The connection needs a catalog. Replace and merge need tables that take DELETE and MERGE, such as Iceberg; append works on any.",
          ],
          [
            "Athena",
            "As Trino, on Iceberg tables. A new table is made at the target's Table location, or under agentswarms-tables/ in the bucket the connection writes query results to.",
            "Each statement is a query Athena runs and bills; suited to runs of up to about a hundred thousand rows.",
          ],
          [
            "Oracle",
            "The rows go to a staging table by array inserts, then UPDATE, DELETE, INSERT and MERGE statements apply them in one transaction.",
            "The schema is a user and must exist. A boolean is NUMBER(1), so it also works on 19c; text is VARCHAR2(4000).",
          ],
        ]}
      />
      <P>
        History (type 2) adds a <C>_row_hash</C> column beside the validity columns: a run row whose
        fingerprint differs from the current version closes it and opens a new one. Your own SQL
        runs on the staging table in the system&apos;s dialect; on ClickHouse, which has no MERGE,
        write <C>DELETE … WHERE key IN (SELECT key FROM {"{{source}}"})</C> and an{" "}
        <C>INSERT … SELECT</C>, as the starting SQL does.
      </P>

      <H2 id="streams">Streams, schema registries and unreadable messages</H2>
      <P>
        A Kafka, Kinesis or Pub/Sub source reads its stream in batches from where the last run
        loaded (<DocLink to="/docs/etl/running">Running</DocLink> covers schedules and continuous
        runs). On a Kafka node, <strong>Payload</strong> says how a message becomes a row: a JSON
        object whose keys become columns, text in one <C>value</C> column, or{" "}
        <strong>Schema registry</strong>.
      </P>
      <P>
        With a schema registry, each message names the schema it was written with, and the run reads
        it with that schema from the registry: <strong>Avro</strong>, <strong>Protobuf</strong> and{" "}
        <strong>JSON Schema</strong>, even mixed in one topic. The app&apos;s own{" "}
        <DocLink to="/docs/schema-registry">Schema Registry</DocLink> works, and so does any other
        Confluent-compatible registry: Confluent, Karapace, or Apicurio&apos;s compatibility API. A
        row carries the message&apos;s fields, its <C>_stream_*</C> details and{" "}
        <C>_stream_schema_id</C>; a key written through the registry is read too.
      </P>
      <FieldList
        items={[
          {
            name: "Registry",
            body: "A registry on the Schema Registry page (yours, or one shared with you; kept there or connected), or another registry by its address. One from the page needs no address, secrets or allow-list entry: the run reads it through the app as the pipeline's owner, and the app asks a connected one through its connection.",
          },
          {
            name: "Schema registry URL",
            body: "Another registry's address, such as http://schema-registry:8081. Its host must be on the sandbox egress allow-list, as the brokers' must.",
          },
          {
            name: "Registry username and password secrets",
            body: "Optional. The secrets, by name, holding its basic-auth username and password; on Confluent Cloud, the API key and secret. Both or neither.",
          },
          {
            name: "Check the registry",
            body: "Asks the registry now: whether this pipeline can reach it, the topic's subject (<topic>-value), its compatibility level, and its recent versions, each with the fields it changed and whether the registry finds it compatible with the one before.",
          },
          {
            name: "Unreadable messages",
            body: "What happens to a message that cannot become a row (below).",
          },
        ]}
      />
      <Shot
        src="/docs-shots/etl/registry-check.png"
        alt="Check the registry on a Kafka node: subject shop-orders-value, 2 versions, compatibility BACKWARD; version 2, id 3, Avro, marked compatible with version 1 and listing added coupon (null|string); version 1, id 2, Avro, 4 fields; below it, Unreadable messages set to Set aside in the quarantine, and go on"
        width={306}
        height={318}
        caption="A topic whose schema gained an optional field. The check reads the registry as the pipeline would; the next run loaded the new coupon column into the table."
      />
      <P>
        A message is <strong>unreadable</strong> when it is not in the registry&apos;s format, names
        a schema the registry does not have, does not decode with its schema, fails its JSON Schema,
        or, on a JSON node, is not JSON.
      </P>
      <Table
        headers={["Unreadable messages", "What happens"]}
        rows={[
          [
            "Set aside in the quarantine, and go on",
            "The default for a new node. The message waits on the pipeline's Quarantine tab, with why; the run loads everything else and moves past it.",
          ],
          [
            "Stop the run",
            "The run fails at the first one, naming where it is and why. Nothing is loaded, and the next run reads it again.",
          ],
          [
            "Keep as text in a value column",
            "The message becomes a row with one value column. How a node saved before this setting existed behaves.",
          ],
        ]}
      />
      <P>
        Messages set aside are kept before anything is loaded, so none is lost if the run fails
        later. They are listed on the{" "}
        <DocLink to="/docs/etl/operating#quarantine-tab">Quarantine tab</DocLink> for 30 days, and
        the first run that sets any aside tells you. When a stream starts using a schema version the
        pipeline has not read before, you are told which fields it changed.
      </P>
      <Callout kind="info" title="Every field any message had">
        A batch keeps every field any of its messages had. Before 19 December 2026 a batch kept only
        its first message&apos;s fields, so a field that only later messages carried, such as a new
        schema version&apos;s, was dropped from the whole batch.
      </Callout>

      <H2 id="credentials">Credentials and secrets</H2>
      <P>
        Storage nodes resolve their catalog source&apos;s credentials; database nodes resolve their
        connection&apos;s. Each node&apos;s variables are namespaced by its id (visible in the
        generated code), and storage access stays scoped to the source&apos;s configured bucket
        prefix. Code-mode pipelines get the pipeline-level destination as:
      </P>
      <Table
        headers={["Variable", "Meaning"]}
        rows={[
          [
            <C key="a">ETL_DEST_BUCKET_URL</C>,
            "s3://bucket[/prefix] — scoped to the source's configured prefix",
          ],
          [<C key="b">ETL_DEST_ENDPOINT_URL</C>, "Custom endpoint (MinIO et al.); unset on AWS"],
          [<C key="c">ETL_DEST_ACCESS_KEY_ID</C>, "Access key"],
          [<C key="d">ETL_DEST_SECRET_ACCESS_KEY</C>, "Secret key"],
        ]}
      />
      <P>
        Anything else the code needs — an API token, a password for a system without a stored
        connection — is bound under Settings → Secret bindings, a row each: the environment
        variable, and one of your <DocLink to="/docs/secrets">Secrets</DocLink> picked by name
        (stored as <C>{"KEY={{secret:NAME}}"}</C>). It arrives the same way. A save refuses a
        binding that does not name a secret. Everything in a run&apos;s environment is readable by
        the pipeline&apos;s own code, so only secrets the pipeline&apos;s owner owns resolve into
        it, and a connection shared with them is refused with a message saying so: a pipeline runs
        only on connections its owner owns. A binding that fails to resolve is dropped rather than
        failing the run, so the code that needed it reports a missing variable — far easier to
        diagnose than a run that never starts.
      </P>

      <NextPrev current="/docs/etl/building" />
    </>
  );
}
