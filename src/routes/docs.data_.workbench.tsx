import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  Note,
  P,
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
          "The SQL workbench: writing a query, which engine runs it, why the first query in a session is slower, and the history of every query you ran.",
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
        description="The SQL workbench: writing a query, which engine runs it, why the first query in a session is slower, and the history of every query you ran."
      />
      <P>
        Part of the <DocLink to="/docs/data">Data Catalog &amp; SQL</DocLink> guide. Ad-hoc SQL over
        every table you can read.
      </P>

      {/* ── WORKBENCH ── */}
      <H2 id="workbench">SQL workbench</H2>
      <P>
        Write SQL against anything connected. Results can be charted, added to a{" "}
        <DocLink to="/docs/bi">dashboard</DocLink>, or exported to CSV/Excel.
      </P>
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
          <strong>Ask in English</strong> — describe the question and the assistant writes the SQL.
          Read it before running: it shows you exactly which join and filter the answer depends on.
        </li>
        <li>
          <strong>Results are capped</strong> for display, with the true match count shown, so a
          runaway query cannot hang the page.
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
        the workbench as on a schedule. Dates and timestamps come back written the same way from
        both, <code>2022-01-04</code> and <code>2022-01-01 00:00:00</code>, in the results grid and
        in exports. Decimals come back at their scale from both: <code>0.1</code>,{" "}
        <code>CAST(SUM(sales) AS DECIMAL(12,2))</code> and a sum of <code>1.0</code>s read the same
        in the workbench as on a schedule. A numeric column of whole numbers only loads as an
        integer in both, so a year reads <code>2000</code> when cast to text or joined into a label,
        and <code>make_date(year, 1, 1)</code> works; one with a fraction anywhere stays a
        floating-point column. Time spans, times of day, bytes, lists, records and maps come back as
        DuckDB writes them, from both: <code>3 days</code>, <code>01:30:00</code>,{" "}
        <code>[0.00, 0.10]</code>, <code>{"{'region': 'EMEA', 'share': 0.25}"}</code>, and a
        timestamp keeps its microseconds. Both are the same DuckDB build, 1.5.5, as is the sandbox
        image&apos;s Python DuckDB, and a test holds them to one release and the same result types,
        so <code>date_trunc</code> on a timestamp is a timestamp in both, and a chart draws the same
        axis from either.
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
        much data the engine read where it says, and what it cost. Totals for the period sit at the
        top; filter by source, engine or failed queries, search the SQL, or sort by cost, time or
        data read. <em>Open in workbench</em> writes a query into the editor with its source chosen,
        without running it, since running a warehouse query again costs again.
      </P>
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
        It is kept as long as runs and traces are (Admin → IAM → Settings, trace retention).
      </P>
      <Note>
        Query history needs migrations <C>20261127000000</C> and <C>20261128000000</C> on the
        database. Until they are applied, the page says so and nothing else changes.
      </Note>

      <NextPrev current="/docs/data/workbench" />
    </>
  );
}
