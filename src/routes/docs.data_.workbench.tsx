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
  Note,
  P,
  Prereqs,
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/data_/workbench")({
  head: () => ({
    meta: [
      { title: "Querying data with SQL — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "The SQL workbench: writing a query, uploading a file to query, which engine runs it, why the first query in a session is slower, and the history of every query you ran.",
      },
      { property: "og:title", content: "Querying data with SQL — AgentSwarms Documentation" },
      { property: "og:description", content: "The SQL workbench, its engines, and query history." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/data/workbench" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/data/workbench" }],
  }),
  component: DataWorkbenchPage,
});

function DataWorkbenchPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Querying data with SQL"
        description="The SQL workbench: writing a query, uploading a file to query, which engine runs it, why the first query in a session is slower, and the history of every query you ran."
      />
      <P>
        Part of the <DocLink to="/docs/data">Data Catalog &amp; SQL</DocLink> guide. Ad-hoc SQL over
        every table you can read.
      </P>

      <H2 id="workbench-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            Something to query: a table you uploaded (<strong>Upload data</strong> at the bottom of
            the workbench&apos;s left panel), a prepared dataset, or a{" "}
            <DocLink to="/docs/data/connections">warehouse connection</DocLink> or storage bucket.
            An account with no tables gets the sample ones, marked <em>sample</em>, on its first
            visit.
          </>,
          <>
            A browser that may run WebAssembly and web workers, for the local engine.{" "}
            <DocLink to="/engine-check">/engine-check</DocLink> says whether yours can.
          </>,
          <>
            For the BI agent and SQL chat, a model you can use (see{" "}
            <DocLink to="/docs/models">Models</DocLink>).
          </>,
        ]}
      />

      {/* ── WORKBENCH ── */}
      <H2 id="workbench">SQL workbench</H2>
      <P>
        Write SQL against anything connected. Open it from{" "}
        <strong>Data engineering → Data Catalog</strong>: tables down the left, the editor and
        results in the middle, the BI agent on the right.
      </P>

      <Shot
        src="/docs-shots/data/workbench.png"
        alt="The Workbench at 800px: the Database explorer with saas_sales open, a sales-by-region query in the editor, and its three rows under Results"
        width={800}
        height={548}
        caption="A local query on the saas_sales sample: 3 rows in 10ms. The explorer lists your tables and their columns; Recent queries keeps what you ran."
      />
      <Steps
        items={[
          {
            title: "Choose where the query runs",
            body: (
              <>
                The source list beside <strong>Format</strong> offers{" "}
                <strong>Local (in-browser)</strong>, then each warehouse connection and storage
                bucket you can use. It appears once you have one; until then everything runs
                locally.
              </>
            ),
          },
          {
            title: "Write the query",
            body: (
              <>
                A read-only <C>SELECT</C>, a <C>WITH</C> query, or on local tables a FROM-first one
                (<C>FROM orders SELECT region</C>). A column named after a SQL keyword, such as{" "}
                <C>merge</C> or <C>update</C>, goes in double quotes (<C>&quot;merge&quot;</C>);
                unquoted, the editor refuses it as a possible write and says so. Clicking a local
                table makes it the one the editor names (its badge sits beside{" "}
                <strong>SQL editor</strong>), and so does <strong>Query in Workbench</strong> on a
                local table in the Data Catalog; a metric you save from the BI agent is filed under
                that table. Clicking a warehouse table writes <C>SELECT * FROM</C> it with a{" "}
                <C>LIMIT 50</C>. <strong>Format</strong> lays the query out one clause per line.
              </>
            ),
          },
          {
            title: "Run it",
            body: (
              <>
                <strong>Run query</strong>, or <C>Ctrl</C>+<C>Enter</C> (<C>⌘</C>+<C>Enter</C> on a
                Mac). The header over the results gives the rows returned, and how long it took.
              </>
            ),
          },
          {
            title: "Keep the result",
            body: (
              <>
                <strong>CSV</strong> and <strong>Excel</strong> download the query&apos;s rows, not
                only the ones on screen: a local query runs again without the display limit, up to
                100,000 rows. A warehouse query is not run again, since each run is billed, so its
                file holds the rows that came back. A file that holds fewer rows than the query
                returned is named <C>query-result-first-N-rows</C>, and the message says so. To keep
                a question, ask it in the BI agent, which offers <strong>Add to dashboard</strong>{" "}
                and <strong>Save as metric</strong> under its answer.
              </>
            ),
          },
        ]}
      />
      <Code lang="sql">{`-- Monthly revenue and order count for the last 12 months
SELECT date_trunc('month', o.created_at) AS month,
       COUNT(*)                          AS orders,
       SUM(o.amount)                     AS revenue
FROM   orders o
WHERE  o.status = 'settled'
  AND  o.created_at >= current_date - INTERVAL '12 months'
GROUP  BY 1
ORDER  BY 1;`}</Code>
      <UL>
        <li>
          <strong>Ask in English</strong> — the panel on the right has two tabs.{" "}
          <strong>BI agent</strong> plans the question from the semantic layer and answers with SQL,
          a chart and a short write-up; suggested questions and your saved metrics sit above its
          box, and a model picker under it. <strong>SQL chat</strong> is a free-form chat whose
          agent writes and runs SQL against your tables. Read the SQL before trusting the answer: it
          shows you exactly which join and filter the answer depends on. <strong>BI agent</strong>{" "}
          in the editor&apos;s title row shows or hides the panel.
        </li>
        <li>
          <strong>Results are capped</strong> so a runaway query cannot hang the page: 50 rows from
          the local engine, shown as <em>first 50 of 1,234 rows</em>; 1,000 from a warehouse by
          default (<C>WAREHOUSE_MAX_ROWS</C>), shown as <em>first 1,000 rows · more not fetched</em>
          , since a warehouse says it stopped but not how many rows there were.
        </li>
        <li>
          <strong>Recent queries</strong> under the table list keep what you ran, refused ones
          included. Clicking one puts it back in the editor with its source chosen.
        </li>
      </UL>

      <H3 id="workbench-upload">Upload a file</H3>
      <P>
        A file becomes a dataset the workbench, the BI agent and every page that reads datasets can
        query, or a new lakehouse table of up to 1 GB with no limit on its rows. The server reads it
        either way, so its size is not limited by your browser&apos;s memory.
      </P>
      <Steps
        items={[
          {
            title: "Open the dialog",
            body: (
              <>
                <strong>Upload data</strong> at the bottom of the <strong>Database explorer</strong>{" "}
                opens <em>Upload data</em>. The line under the button says what this server takes:
                up to 1 GB as a lakehouse table unless your administrator set another limit, or the
                smaller dataset limit where the lakehouse is not set up.
              </>
            ),
          },
          {
            title: "Choose the file",
            body: (
              <>
                Drop it on the dashed box, or click the box (or focus it and press Enter) to browse.
                The dialog shows the file&apos;s name, size and format; JSON and Excel add{" "}
                <em>read whole-file</em>, since the server must have all of them before the first
                row.
              </>
            ),
          },
          {
            title: "Choose where it is stored",
            body: (
              <>
                <strong>Store as</strong> offers a <strong>Dataset</strong>, kept in the database
                and queried in your browser, or a <strong>Lakehouse table</strong>, queried on the
                server. Each says its limits. A file larger than a dataset takes, or a Parquet file,
                can only be a lakehouse table, and the dataset choice says why.
              </>
            ),
          },
          {
            title: "Check the table name",
            body: (
              <>
                It starts as the file&apos;s name. For a dataset, <em>Saved as</em> under it shows
                the name the table will really have; for a lakehouse table, pick the schema it lands
                in beside the name. <strong>Choose another</strong> starts again.
              </>
            ),
          },
          {
            title: "Create the dataset",
            body: (
              <>
                <strong>Create dataset</strong>. A bar shows <em>Uploading — N%</em>, then{" "}
                <em>Uploaded. Parsing and writing rows on the server…</em>. When it ends, the dialog
                reads <em>Dataset created</em>: the table&apos;s name, its rows, columns and format,
                and the <em>Detected schema</em>, a type per column. <strong>Upload another</strong>{" "}
                or <strong>Done</strong>. For a lakehouse table the button is{" "}
                <strong>Create table</strong>, the bar shows the bytes sent and then{" "}
                <em>Loading into the lakehouse…</em>, and the dialog ends on{" "}
                <em>Lakehouse table created</em> with its rows and column types. The table is added
                to the data catalog under the Lakehouse source, tagged <C>upload</C>, and the{" "}
                <strong>Catalog</strong> tab lists it as soon as you go back to it. Its rows are in
                the file&apos;s order.
              </>
            ),
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "File",
            required: true,
            body: (
              <>
                CSV (<C>.csv</C>), TSV (<C>.tsv</C>, <C>.tab</C>), JSON, NDJSON (<C>.ndjson</C>,{" "}
                <C>.jsonl</C>), Excel (<C>.xlsx</C>) or, into the lakehouse only, Parquet. A
                CSV&apos;s or a sheet&apos;s first row is the column names, and a row longer than it
                keeps its extra cells as <C>column_N</C>. Text that is not UTF-8 (Excel on Windows
                saves CSV as Windows-1252) is read in its own encoding. JSON is an array of objects,
                or an object holding one under <C>data</C>, <C>rows</C> or <C>records</C>. Excel
                reads the first sheet only. A legacy <C>.xls</C> is refused with{" "}
                <em>re-save it as .xlsx</em>.
              </>
            ),
            limits: (
              <>
                A dataset: 100 MB (<C>UPLOAD_MAX_BYTES</C>) and 500,000 rows (<C>UPLOAD_MAX_ROWS</C>
                ); a file over either is refused in words. A lakehouse table: 1 GB (
                <C>LAKEHOUSE_UPLOAD_MAX_MB</C>) and no row limit. Ten uploads a minute per person (
                <C>UPLOAD_PER_MINUTE</C>).
              </>
            ),
          },
          {
            name: "Table name",
            required: true,
            body: (
              <>
                The name you query it by. Letters become lower case, anything else that is not a
                letter, digit or <C>_</C> becomes <C>_</C>, and a name that does not then start with
                a letter gets <C>t_</C> in front: <C>2024 Sales.csv</C> is saved as{" "}
                <C>t_2024_sales</C>. A dataset you already have with that name is replaced, and its
                current rows are kept as a version you can restore from the dataset&apos;s page.
              </>
            ),
            default: "The file's name, without its extension",
            example: <C>q3_orders</C>,
          },
          {
            name: "Store as",
            body: (
              <>
                <strong>Dataset</strong> or <strong>Lakehouse table</strong>. A lakehouse table
                needs a schema you own (create one on the Lakehouse page) and a new name: lower-case
                letters, digits and <C>_</C>, up to 63 characters. An upload never replaces a
                lakehouse table: a name already taken is refused before the file is sent, with{" "}
                <em>… already exists. Pick a new name</em>. An Excel file with several sheets asks
                which one.
              </>
            ),
            default: "Dataset, unless the file is too large for one or is Parquet",
          },
        ]}
      />
      <P>
        Empty rows are skipped, and the result says how many. A cell holding a NUL character cannot
        be stored, so the character is removed and the result counts the cells. A column read with
        the wrong type is fixed in a <DocLink to="/docs/data-prep">data prep</DocLink> flow.
      </P>

      <H3 id="workbench-layout">On a smaller screen</H3>
      <P>
        The Workbench has three columns: the <strong>Database explorer</strong> on the left, the SQL
        editor with its results in the middle, and the <strong>BI agent</strong> and{" "}
        <strong>SQL chat</strong> panel on the right. A side panel sits beside the editor only while
        the editor keeps enough room to write in (20rem). At 1280px wide with the app menu open, all
        three fit.
      </P>

      <Shot
        src="/docs-shots/data/workbench-agent-floating.png"
        alt="The BI agent panel open over the SQL editor on an 800px window, with suggested questions and an empty conversation"
        width={544}
        height={752}
        caption="At 800px the panel opens over the editor instead of squeezing it. Its own button, top right, or Escape closes it."
      />
      <UL>
        <li>
          <strong>On a narrower window</strong>, such as 1024px, the BI agent panel starts closed.
          Press <strong>BI agent</strong> in the editor&rsquo;s header and it opens over the editor;
          close it with its own button or Escape. A chat in progress is kept while it is closed.
        </li>
        <li>
          <strong>Fold the explorer</strong> with the button beside its Refresh, and it becomes a
          slim rail; the rail&rsquo;s button brings it back. Folding it can make room for the BI
          agent beside the editor, for example on a 1024px window with the app menu folded too.
        </li>
        <li>
          <strong>Your choices are kept per browser.</strong> A panel closed because the window was
          narrow is not saved as closed, so widening the window brings back the layout you chose.
        </li>
      </UL>

      <H3 id="workbench-engine">Which engine runs your SQL</H3>
      <P>
        Queries against a <strong>connected warehouse</strong> run on that warehouse. Queries
        against <strong>uploaded tables and prepared datasets</strong> run on{" "}
        <strong>DuckDB</strong> — in your browser for the workbench and Ask&nbsp;AI, and on the
        server for scheduled refreshes, prep flows and agent tools.
      </P>
      <Callout kind="why">
        It is the <em>same</em> engine in both places, which is the point. Local queries used to run
        on a different in-browser engine that lacked window functions, so a question like
        &ldquo;what percentage of total sales does each region account for?&rdquo; could return a
        different answer in the workspace than on a schedule — and did so <em>silently</em>: a
        running total came back as zero for every row rather than erroring. Window functions, CTEs
        and correlated subqueries all work now, and they behave identically wherever they run. Every
        engine also runs in <strong>UTC</strong>, whatever your browser&apos;s or the server&apos;s
        time zone, so <code>current_date</code> and a timestamp cast to a date name the same day in
        the workbench as on a schedule. (The Lakehouse Query tab can run one statement in another
        zone; see{" "}
        <DocLink to="/docs/lakehouse/querying" hash="time-zone">
          Run a statement in your time zone
        </DocLink>
        .) Dates and timestamps come back written the same way from both, <code>2022-01-04</code>{" "}
        and <code>2022-01-01 00:00:00</code>, in the results grid and in exports. Decimals come back
        at their scale from both: <code>0.1</code>, <code>CAST(SUM(sales) AS DECIMAL(12,2))</code>{" "}
        and a sum of <code>1.0</code>s read the same in the workbench as on a schedule. A numeric
        column of whole numbers only loads as an integer in both, so a year reads <code>2000</code>{" "}
        when cast to text or joined into a label, and <code>make_date(year, 1, 1)</code> works; one
        with a fraction anywhere stays a floating-point column. Time spans, times of day, bytes,
        lists, records and maps come back as DuckDB writes them, from both: <code>3 days</code>,{" "}
        <code>01:30:00</code>, <code>[0.00, 0.10]</code>,{" "}
        <code>{"{'region': 'EMEA', 'share': 0.25}"}</code>, and a timestamp keeps its microseconds.
        Both are the same DuckDB build, 1.5.5, as is the sandbox image&apos;s Python DuckDB, and a
        test holds them to one release and the same result types, so <code>date_trunc</code> on a
        timestamp is a timestamp in both, and a chart draws the same axis from either.
      </Callout>
      <H3 id="workbench-first-query">The first query in a session is slower</H3>
      <P>
        The engine is WebAssembly — roughly <strong>8 MB</strong>, fetched once and then cached by
        your browser for every later visit. You will see{" "}
        <strong>&ldquo;Starting the SQL engine…&rdquo;</strong> with a progress bar while that
        happens.
      </P>
      <UL>
        <li>
          It starts <strong>as soon as you open a data page</strong>, not when you press Run, so it
          usually finishes while you are still choosing a table.
        </li>
        <li>
          A dataset&apos;s rows are loaded into it the first time a query names that dataset, and
          only that dataset&apos;s. Opening a page lists your datasets without reading their rows. A
          query waits for the datasets it names, so it answers over every row rather than the ones
          loaded so far. Its time includes that wait.
        </li>
        <li>
          Each page you open reads them afresh: the rows a query uses were read no earlier than you
          opened the page.
        </li>
        <li>
          It downloads <strong>once per browser</strong>, not per query, per dataset or per tab.
        </li>
        <li>
          It is served <strong>from your own deployment</strong>, never a CDN — so an air-gapped
          install works, and no third party sees that you loaded it.
        </li>
      </UL>
      <Callout kind="info" title="If it never finishes">
        A Content-Security-Policy or corporate proxy that blocks WebAssembly or web workers will
        stop it loading, and the strip says so rather than leaving Run looking broken. Open{" "}
        <DocLink to="/engine-check">/engine-check</DocLink> — it reports which stage failed and
        which build your browser selected, which is normally enough for whoever administers the
        policy to fix it.
      </Callout>

      <H2 id="query-history">Query history</H2>
      <P>
        <strong>Data engineering → Query history</strong> lists every query run for you, not only
        the ones you typed: the workbench, and the dashboards, agents, the AI Analyst, schedules,
        data monitors, metrics, sheets and data prep that ran one on your behalf. Each says what it
        was for, which engine and connection ran it, how long it took, how many rows came back, how
        much data the engine read where it says, and what it cost.
      </P>
      <H3 id="query-history-filters">Filters and order</H3>
      <P>
        Every choice is kept in the page&apos;s address, so a filtered view can be bookmarked or
        sent to someone who can see the same queries.
      </P>
      <FieldList
        items={[
          {
            name: "Period",
            body: "How far back the page looks, from now: Last 24 hours, Last 7 days, Last 30 days or Last 90 days.",
            default: "Last 7 days",
          },
          {
            name: "Source",
            body: (
              <>
                What a query was for: <em>Workbench</em>, <em>Dashboard</em>, <em>Report</em>,{" "}
                <em>Sheet</em>, <em>Agent</em>, <em>AI Analyst</em>, <em>Schedule</em>,{" "}
                <em>Data monitor</em>, <em>Metric</em>, <em>Data prep</em>, <em>Pipeline</em>,{" "}
                <em>SQL model</em>, <em>ML model</em>, <em>Replay</em>, <em>Lakehouse</em> or{" "}
                <em>App</em>. Only the sources with a query in the period are listed, each with its
                count.
              </>
            ),
            default: "Every source",
          },
          {
            name: "Engine",
            body: "What ran it: In your browser, Local engine, Lakehouse, Spark, Object store, or the warehouse's own name. Listed with counts, like Source.",
            default: "Every engine",
          },
          {
            name: "Order",
            body: "Newest first, Most expensive (warehouse cost, then AI in SQL), Slowest or Most data read. Queries with no figure for the chosen order come last.",
            default: "Newest first",
          },
          {
            name: "Failed only",
            body: "Shows only queries that ended in an error. A statement you cancelled, or one stopped at its time limit, did not fail, so it is not among them. Pressed again, it shows them all.",
            default: "Off",
          },
          {
            name: "Search the SQL",
            body: "Keeps the queries whose SQL contains the words, as typed: % and _ are matched as themselves, not as wildcards. Case does not matter.",
            limits: "200 characters",
          },
        ]}
      />
      <P>
        The totals at the top (<em>Queries</em>, <em>Failed</em>, <em>Data read</em>,{" "}
        <em>Warehouse cost</em>, <em>AI in SQL</em>, <em>Time running</em>) cover the period and
        follow <strong>Source</strong> and <strong>Engine</strong>. <strong>Failed only</strong> and
        the search narrow the list, not the totals: they choose which queries to look at, not what
        the period cost. <em>Data read</em> shows a dash when no engine in the period reports it,
        rather than 0 B.
      </P>

      <H3 id="query-history-rows">Reading a row</H3>
      <Table
        headers={["Column", "What it shows"]}
        rows={[
          ["When", "How long ago it ran; hover for the date and time"],
          [
            "For",
            "The source, and under it the engine and the connection's name where there is one",
          ],
          [
            "SQL",
            "The query on one line; under it, the error for a failed one, or in grey what a statement cancelled or stopped at its time limit said. Click to open the row",
          ],
          ["Rows", "Rows returned, or a dash when the engine did not say"],
          ["Time", "How long it ran"],
          ["Read", "Data read, from the engines that report it"],
          ["Cost", "The warehouse estimate and any AI in SQL together, or a dash when neither"],
        ]}
      />
      <P>
        An open row shows the whole SQL, then whichever of these apply: the <em>Error</em>, or{" "}
        <em>Stopped</em> for a statement cancelled or stopped at its limit, the{" "}
        <em>Warehouse cost</em> with the price it was estimated at, <em>AI in SQL</em>, the{" "}
        <em>Engine&apos;s query id</em> to look it up in the warehouse&apos;s own console, and{" "}
        <em>Started by</em> when someone you share a connection with ran it on yours.{" "}
        <strong>Copy SQL</strong> copies it. <strong>Open in workbench</strong> writes it into the
        editor with its source chosen, without running it, since running a warehouse query again
        costs again; Lakehouse and Spark queries do not have it, because the workbench does not run
        on those engines. Open them from the <DocLink to="/docs/lakehouse">Lakehouse</DocLink>{" "}
        instead. The list shows 100 queries at a time; <strong>Show more</strong> reads the next
        100.
      </P>
      <H3 id="query-history-cost">What a cost is based on</H3>
      <Table
        headers={["Engine", "What is recorded about cost"]}
        rows={[
          [
            "Athena",
            "Bytes scanned, priced at $5 per TB with a 10 MB minimum, unless your server sets QUERY_COST_ATHENA_USD_PER_TB",
          ],
          [
            "BigQuery",
            "Bytes processed, and the bytes billed priced at $6.25 per TiB on demand (QUERY_COST_BIGQUERY_USD_PER_TIB); a cached answer bills nothing",
          ],
          [
            "Trino",
            "Bytes processed, and the engine's query id; no amount, as Trino has no price per query",
          ],
          [
            "Lakehouse",
            "Time and rows, and the model cost of any ai_* functions the statement called",
          ],
          [
            "Other warehouses, the local engine, your browser",
            "Time and rows; these are billed by the hour or not at all, so no amount is made up",
          ],
        ]}
      />
      <P>
        An amount is an estimate at the price shown beside it, and the price used is kept with the
        query, so a later change of price does not rewrite last month. The server alone writes the
        history: you can read yours, and no one can edit or delete what a query cost. A query that
        runs for nobody in particular (a catalog crawl, a connection test) is not in anyone&apos;s.
        It is kept as long as runs and traces are (Admin → IAM → Settings → Data retention).
      </P>
      <Note>
        Query history needs migrations <C>20261127000000</C> and <C>20261128000000</C> on the
        database. Until they are applied, the page says so and nothing else changes.
      </Note>

      <NextPrev current="/docs/data/workbench" />
    </>
  );
}
