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
                bulk paths using the connection you already added. Bucket targets can also write
                Delta Lake or Iceberg tables instead of plain files, and a Lakehouse target writes
                ACID, snapshotted tables into the built-in warehouse.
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
        Write mode <strong>Merge</strong> matches incoming rows to the target&apos;s by key and says
        what happens to each. <strong>By key</strong> picks the key columns and two actions; left as
        they come, it updates matching rows and inserts new ones, as it always has.
      </P>
      <Table
        headers={["When a key matches a row", "When a key is new"]}
        rows={[
          ["Update the row with the new values", "Insert it as a new row"],
          ["Delete the row", "Skip it"],
          ["Leave the row as it is", ""],
        ]}
      />
      <Shot
        src="/docs-shots/etl/merge-by-key.png"
        alt="A Lakehouse target in write mode Merge (upsert): How rows merge, By key: choose what happens; primary key station_id; When a key matches a row, Delete the row; When a key is new, Skip it"
        width={310}
        height={336}
      />
      <P>
        <strong>With a MERGE statement</strong> takes one statement of your own, which starts{" "}
        <C>MERGE INTO {"{{target}}"}</C> and reads <C>{"{{source}}"}</C>, a table holding the
        run&apos;s rows. It is checked when you save. On a Lakehouse target it runs as you, with the
        query editor&apos;s rights (your schemas, the policies, never a mount), and takes one WHEN
        MATCHED action, an UPDATE or a DELETE, beside WHEN NOT MATCHED; the rows&apos; table is
        dropped after, and the statement runs before the run&apos;s positions are kept, so a run
        stopped after it merges the same rows again next time. On a database target it runs in the
        database, in its own SQL, with the connection&apos;s sign-in; the rows&apos; table sits next
        to the target as <C>&lt;table&gt;__stage_&lt;step&gt;</C> and is emptied after, so the next
        run can load it again.
      </P>
      <Code lang="sql">{`MERGE INTO {{target}} AS t
USING {{source}} AS s
ON t.order_id = s.order_id
WHEN MATCHED AND s.status = 'cancelled' THEN DELETE
WHEN NOT MATCHED THEN INSERT BY NAME`}</Code>
      <Shot
        src="/docs-shots/etl/merge-statement.png"
        alt="The same target With a MERGE statement: MERGE INTO {{target}} AS t USING {{source}} AS s ON t.station_id = s.station_id WHEN MATCHED AND s.docks <= 35 THEN DELETE WHEN NOT MATCHED THEN INSERT BY NAME, and the note on what {{target}} and {{source}} are"
        width={310}
        height={416}
      />
      <P>
        Actions other than update-and-insert, and a statement of your own, need a database with
        MERGE: PostgreSQL 15 or later, SQL Server, Azure Synapse, Snowflake, BigQuery or Databricks.
        Elsewhere (MySQL and its kin) the editor says so and a merge updates and inserts.
      </P>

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
        headers={["Database family", "Providers", "Source", "Target"]}
        rows={[
          [
            "PostgreSQL wire",
            "PostgreSQL, CockroachDB, TimescaleDB, AlloyDB, Greenplum, YugabyteDB",
            "✓",
            "✓",
          ],
          ["MySQL wire", "MySQL, MariaDB, SingleStore, StarRocks, Doris, PlanetScale", "✓", "✓"],
          ["SQL Server wire", "SQL Server, Azure Synapse", "✓", "✓"],
          [
            "Own protocols",
            "Snowflake, BigQuery, Redshift, Databricks, Trino, Athena, Oracle, ClickHouse",
            "stage via object storage",
            "stage via object storage",
          ],
        ]}
      />
      <Callout kind="info" title="Why some systems say “stage via object storage”">
        Those systems authenticate in ways that cannot ride a plain connection URL into a sandbox
        (IAM roles, token-only auth, service accounts). Land Parquet in a bucket they can read
        instead — every one of them ingests object storage natively, and the pipeline refuses at
        save time with this exact guidance rather than failing inside a container.
      </Callout>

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
