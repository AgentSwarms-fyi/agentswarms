import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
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
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/lakehouse_/tables")({
  head: () => ({
    meta: [
      { title: "Managing lakehouse tables — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "A table's history and querying it as of a moment, materialized views, concurrent writes, maintenance and compaction, and what to do when the catalog and the object store disagree.",
      },
      { property: "og:title", content: "Managing lakehouse tables — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "History, materialized views, concurrency, maintenance and integrity.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/lakehouse/tables" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/lakehouse/tables" }],
  }),
  component: LakehouseTablesPage,
});

function LakehouseTablesPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Managing lakehouse tables"
        description="A table's history and querying it as of a moment, materialized views, concurrent writes, maintenance and compaction, and what to do when the catalog and the object store disagree."
      />
      <P>
        Part of the <DocLink to="/docs/lakehouse">Lakehouse</DocLink> guide. What happens to a table
        over its life, and how to look after it.
      </P>

      <H2 id="tables-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A table in a schema you own or were given, so it has a history to read. The tutorial{" "}
            <DocLink to="/docs/lakehouse" hash="first-table">
              Your first table in ten minutes
            </DocLink>{" "}
            makes one and changes it, which is enough for every section here.
          </>,
          <>
            For a materialized view, a query in the Lakehouse editor whose answer you want kept:{" "}
            <strong>Save as view</strong> sits beside <strong>Explain</strong>. Its scheduled
            refreshes ride the app&apos;s scheduler, as dashboard refreshes do, so nothing else is
            needed.
          </>,
          <>
            Nothing for maintenance or the integrity check: both run on their own, the first every
            hour and the second each time the table list loads.
          </>,
        ]}
      />

      <H2 id="upload-table">Upload a file as a new table</H2>
      <P>
        A file of up to <C>LAKEHOUSE_UPLOAD_MAX_MB</C> (1 GB) becomes a new table in a schema you
        own. A table holds as many rows as the lakehouse does: its rows are Parquet files in object
        storage. The file goes to the server as it is on disk and waits on the server&apos;s own
        disk while the engine reads it; the engine reads every row to type each column, so a value
        far down a column cannot break the load. Rows land in the file&apos;s order. On the test
        install a 712 MB CSV of 10 million rows took about 20 seconds to send and a minute and a
        half to load, and a full Excel sheet of 1,048,575 rows loaded in about 12 seconds.
      </P>
      <Steps
        items={[
          {
            title: "Open the dialog",
            body: (
              <>
                In the Object explorer, the <strong>+</strong> beside a schema you own (
                <em>New table in this schema</em>), then <strong>Upload a file</strong>.
              </>
            ),
          },
          {
            title: "Choose the file and name the table",
            body: (
              <>
                The table name fills in from the file&apos;s name. The line under the picker gives
                the file&apos;s size; a file over the limit, or of a kind the lakehouse does not
                read, is refused there, before anything is sent.
              </>
            ),
          },
          {
            title: "Upload",
            body: (
              <>
                <strong>Upload</strong>. A bar shows the bytes sent, then{" "}
                <em>Loading into the lakehouse…</em>. <strong>Stop upload</strong> cancels while the
                file is still sending, and nothing is saved. The toast says how many rows came in.
              </>
            ),
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "Table name",
            required: true,
            body: "Lower-case letters, digits and _, starting with a letter or _, up to 63 characters. An upload never replaces a table: a name the schema already has is refused before the file is sent.",
          },
          {
            name: "File",
            required: true,
            limits:
              "LAKEHOUSE_UPLOAD_MAX_MB (1 GB); ten uploads a minute per person (UPLOAD_PER_MINUTE)",
            body: "CSV, TSV, Excel (.xlsx or .xlsm), Parquet or JSON, its first row naming the columns. Text that is not UTF-8 (Windows-1252, what Excel on Windows saves as CSV, or UTF-16) is rewritten as UTF-8 before the engine reads it, and the toast says which encoding it was. A short row is filled out with empty cells.",
          },
          {
            name: "Excel sheet",
            body: "Asked when the workbook has more than one sheet; one sheet per upload. A column keeps the type of its first row only when every value fits it, so a column of numbers with text further down comes in as text rather than failing the load. Excel stops a sheet at 1,048,576 rows.",
          },
        ]}
      />
      <P>
        The same upload is on the Data Catalog&apos;s <strong>Upload data</strong> (as{" "}
        <strong>Store as: Lakehouse table</strong>, which also adds the table to the catalog) and on
        a Sheets table sheet&apos;s <strong>Upload file</strong> tab. The server keeps at most three
        uploads at once in each app process; a fourth is asked to wait a minute.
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

      <Shot
        src="/docs-shots/lakehouse/snapshots.png"
        alt="The tutorial.orders table tab: four columns, the snapshots of this table newest first (v1016 deleted, flushed; v1015 inserted, deleted; and older), each with its time and a rows link, and the four current rows"
        width={800}
        height={384}
        caption="tutorial.orders after the Lakehouse tutorial. Each snapshot says what it did; click one to query the table as it was then, or rows to see what it changed."
      />

      <H2 id="matviews">Materialized views</H2>
      <P>
        A query whose answer is worth keeping becomes a table. <strong>Save as view</strong> in the
        query editor stores the result and refreshes it on a schedule — manual, hourly, daily or
        weekly — so a dashboard reads stored rows instead of recomputing. What you get is an
        ordinary lakehouse table: queryable, joinable, partitionable, and governed by the same
        chokepoint as everything else.
      </P>

      <H3 id="save-as-view">Save a query as a view</H3>
      <Steps
        items={[
          {
            title: "Write the query",
            body: (
              <>
                In the Lakehouse editor, write the <C>SELECT</C> whose answer you want kept, and run
                it once to see the rows. <strong>Save as view</strong> is greyed out while the
                editor is empty.
              </>
            ),
          },
          {
            title: "Open the dialog",
            body: (
              <>
                Press <strong>Save as view</strong>, beside <strong>Explain</strong>. The dialog is{" "}
                <em>Save as materialized view</em>.
              </>
            ),
          },
          {
            title: "Name it and pick a schedule",
            body: "Fill in the fields below.",
          },
          {
            title: "Save and build",
            body: (
              <>
                Press <strong>Save and build</strong>. The first build runs at once:{" "}
                <em>Built analytics.daily_revenue — 31 row(s)</em>. The view then appears in the
                Object explorer like any other table.
              </>
            ),
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "Schema",
            required: true,
            default: "The first schema in the list",
            body: (
              <>
                Where the view&apos;s table is written. The list holds only schemas you own that you
                can write to: a data lake mount, an Iceberg namespace and a schema shared with you
                are read-only, so they are not offered.
              </>
            ),
          },
          {
            name: "Table name",
            required: true,
            limits:
              "Lower-case letters, digits and _, not starting with a digit; at most 63 characters",
            example: <C>daily_revenue</C>,
            body: (
              <>
                The table that holds the answer, read as <C>schema.table_name</C>. A name that does
                not fit is said under the field as you type, with one that does: click it to use it.
                Saving on the name of a view you already have redefines that view. Saving on the
                name of an ordinary table is refused (
                <em>… is an existing table, not a materialized view</em>), since the build would
                replace its rows; pick a new name, or drop the table first if replacing it is what
                you mean.
              </>
            ),
          },
          {
            name: "Refresh",
            required: true,
            default: "Daily",
            body: (
              <>
                <strong>Manual</strong>, <strong>Hourly</strong>, <strong>Daily</strong> or{" "}
                <strong>Weekly</strong>. Manual refreshes only when you press{" "}
                <strong>Refresh</strong> on the table&apos;s tab; the others ride the app&apos;s
                scheduler, which runs one pass a minute across every replica.
              </>
            ),
          },
        ]}
      />
      <Shot
        src="/docs-shots/lakehouse/save-as-view.png"
        alt="The Save as materialized view dialog: Schema analytics, Table name typed as Daily Revenue, a red line under it saying a table's name is lower-case letters, digits and _, not starting with a digit, up to 63 characters, with daily_revenue offered as a link, Refresh set to Daily, and Save and build greyed out"
        width={400}
        height={500}
        caption="A name that doesn't fit is said under the field as you type. Click the suggested name to use it; Save and build stays off until the name fits."
      />
      <P>
        If the first build fails, the definition is kept and the toast says why:{" "}
        <em>Saved, but the first build failed: …</em>. Fix the query and save again under the same
        name, or press <strong>Refresh</strong> once what it reads is in place.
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

      <NextPrev current="/docs/lakehouse/tables" />
    </>
  );
}
