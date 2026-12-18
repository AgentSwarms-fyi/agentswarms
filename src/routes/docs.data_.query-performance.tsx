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
  Prereqs,
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/data_/query-performance")({
  head: () => ({
    meta: [
      { title: "Query monitoring and optimisation — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Find the queries that are slow or costly, read the plan their engine chose, act on the tips, and use a faster version that is checked before you see it: in Query history and on every dashboard.",
      },
      {
        property: "og:title",
        content: "Query monitoring and optimisation — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "Slow and costly queries, their plans, tips and checked faster versions.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/data/query-performance" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/data/query-performance" }],
  }),
  component: QueryPerformancePage,
});

function QueryPerformancePage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Query monitoring and optimisation"
        description="Find the queries that are slow or costly, read the plan their engine chose, act on the tips, and use a faster version that is checked before you see it: in Query history and on every dashboard."
      />
      <P>
        Part of the <DocLink to="/docs/data">Data Catalog &amp; SQL</DocLink> guide. Every query run
        for you is recorded: the ones you type, and the ones dashboards, agents, the AI Analyst,
        schedules and checks run on your behalf. This page is the way through them, from a total
        that looks too high to a widget that reads a twelfth of what it did.
      </P>

      <H2 id="prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>Queries that ran: anything you query, refresh or schedule is recorded as it runs.</>,
          <>
            For a faster version, a default model:{" "}
            <strong>Admin → Developer runtime → AI services</strong>. Its calls follow the same
            model rules and budget as any chat.
          </>,
          <>
            On an install that upgraded: migrations <C>20261231010000_query_history_plans.sql</C>{" "}
            (plans and suggestions kept, and the history&apos;s own retention) and{" "}
            <C>20261231020000_query_log_source.sql</C> (which dashboard widget each query ran for).
            Without them the pages say what is missing and work without it.
          </>,
        ]}
      />

      <H2 id="where">Where to look</H2>
      <Shot
        src="/docs-shots/data/query-history.png"
        alt="Data engineering, Query history: Kept 7 days; totals of 1,959 queries, 267 failed, data read, warehouse cost $0.00, AI in SQL under $0.01 and 80 min 43 s running; the period, source, engine and order filters, Failed only and Search the SQL; then the newest queries, each with when, what it was for, the engine, its SQL, rows and time, one of them with the tip A filter wraps its column in a function under its SQL"
        width={716}
        height={716}
        caption="Query history: the period's totals, the filters, and every query, with its first tip under its SQL."
      />
      <Table
        headers={["Where", "What it answers"]}
        rows={[
          [
            "Data engineering → Query history",
            "Every query run for you in a period: what it was for, the engine, how long it took, rows, data read, cost. The totals at the top",
          ],
          [
            "A query's Plan tab",
            "What the engine did with it: files and rows read, rows returned, the time measured, and the plan itself",
          ],
          [
            "A query's Faster version tab",
            "Tips that need no model, and a rewrite from your model that is checked before you see it",
          ],
          [
            "A dashboard's Performance",
            "Each widget's queries, slowest first, and a faster version of a widget's own SQL that can replace it",
          ],
          ["The chart builder's preview", "The same tips for a widget's SQL, before it is saved"],
          [
            "Admin → IAM → Settings → Data retention",
            "How long the history is kept: 7 days unless an administrator chooses 1 to 90",
          ],
        ]}
      />

      <H2 id="find">Find what is slow or costly</H2>
      <Steps
        items={[
          {
            title: "Open Data engineering → Query history",
            body: "The totals cover the period: queries, failures, data read where the engine says, the warehouse cost estimate, AI called from SQL, and time spent running.",
          },
          {
            title: "Pick the period, and narrow it",
            body: "Last 24 hours to Last 90 days (as far back as the history is kept). Source says what a query was for (Dashboard, Agent, Schedule…) and Engine what ran it, each listed with its count.",
          },
          {
            title: "Order it by what worries you",
            body: "Slowest, Most expensive (the warehouse estimate, then AI in SQL) or Most data read. Queries with no figure for that order come last.",
          },
          {
            title: "Read the tip under the SQL",
            body: "A row shows its first tip under its SQL in amber, and how many more. Open the row for the rest.",
          },
        ]}
      />
      <P>
        Every choice is kept in the page&apos;s address, so a view such as &ldquo;dashboard queries
        on the Lakehouse this week, slowest first&rdquo; can be bookmarked or sent to someone who
        can see the same queries. The filters and the columns are described one by one in{" "}
        <DocLink to="/docs/data/workbench" hash="query-history-filters">
          Query history&apos;s filters
        </DocLink>
        .
      </P>

      <H2 id="plan">Read the plan</H2>
      <Shot
        src="/docs-shots/data/query-history-plan.png"
        alt="A Lakehouse query opened on its Plan tab: files read 1, rows read 350,400, rows returned 29,760, time measured 561 ms, then the engine's profile of the statement, and the line EXPLAIN ANALYZE on the Lakehouse: the statement ran once more to be measured, Read 2 hours ago, Read it again"
        width={692}
        height={520}
        caption="The plan of a query that reads a whole year to return a month."
      />
      <P>
        <strong>Show the plan</strong> asks the engine the query ran on. Nothing runs when you open
        a row; the tab says first whether the engine will run the statement once more to measure it,
        or only plan it. The plan is kept with the query, and <strong>Read it again</strong>{" "}
        replaces it.
      </P>
      <Table
        headers={["Engine", "How the plan is read"]}
        rows={[
          [
            "Lakehouse, the server's engine, your browser",
            "EXPLAIN ANALYZE: the statement runs once more and is measured: files read, rows read and returned, time",
          ],
          [
            "PostgreSQL, MySQL, Redshift, Snowflake, Databricks, Trino, Athena, ClickHouse, Azure Synapse",
            "EXPLAIN: the warehouse plans it without running it, so nothing is billed",
          ],
          ["BigQuery", "The plan BigQuery kept for the run, and a dry run of what it reads"],
          ["Spark, the object store", "No plan; the page says why"],
        ]}
      />
      <P>
        What to look for: <strong>rows read</strong> far above <strong>rows returned</strong> means
        the engine read rows only to throw them away, usually because a filter could not be used to
        skip files or partitions. <strong>Files read</strong> that do not fall when you filter by a
        partition column say the same. Statements that change data are not measured, since measuring
        runs them. The full table, with the figures each engine gives, is in{" "}
        <DocLink to="/docs/data/workbench" hash="query-history-plan">
          The plan
        </DocLink>
        .
      </P>

      <H2 id="tips">Act on the tips</H2>
      <P>
        Tips are rules that need no model and cost nothing; the number on the{" "}
        <strong>Faster version</strong> tab counts them. The ones that matter most:
      </P>
      <Table
        headers={["Tip", "What to do"]}
        rows={[
          [
            "A filter wraps its column in a function",
            "Compare the column itself: d >= '2026-03-01' AND d < '2026-04-01' instead of year(d) = 2026 AND month(d) = 3",
          ],
          [
            "A date is read out of text in a filter",
            "The dates are stored as text and parsed on every row. Store the column as a date",
          ],
          ["Reads every column", "Name the columns you use; a column store reads only those"],
          [
            "Reads the whole table",
            "Filter on the column the table is partitioned or clustered by",
          ],
          [
            "Most of its time went on loading the data",
            "The statement was quick and reading the datasets in was not: no rewrite changes that",
          ],
          ["NOT IN over a subquery", "Use NOT EXISTS: NOT IN returns nothing once a NULL appears"],
        ]}
      />
      <P>
        The full list, with when each shows, is in{" "}
        <DocLink to="/docs/data/workbench" hash="query-history-faster">
          Tips and a faster version
        </DocLink>
        .
      </P>

      <H2 id="faster">Get a checked faster version</H2>
      <Shot
        src="/docs-shots/data/query-history-faster.png"
        alt="A Lakehouse query opened on its Faster version tab: two tips, then a checked suggestion that replaces year(ride_date) = 2026 AND month(ride_date) = 3 with a date range; files read 1 and 1, rows read 350,400 against 29,760; the model's note, Copy SQL, and the model and its cost"
        width={690}
        height={616}
        caption="The same query, rewritten and checked: the same rows returned, a twelfth of the rows read."
      />
      <Steps
        items={[
          {
            title: "Press Suggest a faster version",
            body: "Your default model is told the engine, what the query read and returned, its plan and the tips, and asked for one rewrite that returns exactly the same rows and reads less.",
          },
          {
            title: "It is checked before you see it",
            body: "It must keep every function the answer depends on (lower(), upper(), trim(), coalesce()) and be a single read; then the engine plans it and, where it measures, runs it as it did the original and compares the rows returned. A refusal goes back to the model once, with the reason.",
          },
          {
            title: "Read the before and after",
            body: "Files and rows read for each, the change it made and why, and the model's note. Time is not compared: one run of each is too noisy to say.",
          },
          {
            title: "Take it from there",
            body: "Copy SQL, or Open in workbench to run it on the same source. Compare its answer with the original's before you switch.",
          },
        ]}
      />
      <P>
        The model may not add a LIMIT, drop a column, swap an exact figure for an estimate, replace
        SELECT * with a guess at your columns or invent a table: those stay advice in its note. A
        statement that changes data is not rewritten. The suggestion is kept with the query, and its
        cost is shown with it.
      </P>

      <H2 id="dashboards">Dashboards: each widget&apos;s queries</H2>
      <Shot
        src="/docs-shots/bi/query-performance-list.png"
        alt="A dashboard's Query performance panel: Where the rides are, Lakehouse, 3 runs, slowest 5.2 s, typical 1.2 s; Rides by day of the week, 2 runs, typical 634 ms; Every day, 3 runs, typical 558 ms; then the widgets not run in the last 7 days, and Every query is also in Query history, under Dashboard"
        width={767}
        height={396}
        caption="Performance on a dashboard: its widgets, slowest first."
      />
      <P>
        Every query a dashboard runs says which dashboard and widget it ran for: scheduled refreshes
        and sends, Refresh and parameters in the editor, live direct-query views (recorded for the
        owner, whoever looks) and metric widgets. <strong>Performance</strong> in the toolbar, or{" "}
        <strong>Query performance</strong> in a widget&apos;s menu, lists them by widget with the
        typical and slowest time, what they read and their tips. Open a widget for its plan, its
        tips and a faster version of its own SQL.
      </P>
      <Shot
        src="/docs-shots/bi/query-performance.png"
        alt="A widget opened in the panel on Faster version: its tip, then a faster version checked on the Lakehouse, which ran both and compared what they returned: both returned the same 2 rows, value for value; rows read 350,400 against 29,760; Use the faster version and Copy SQL"
        width={767}
        height={700}
        caption="A widget's faster version, compared row for row, ready to replace its SQL."
      />
      <P>
        Here both statements run and every row is compared: the same columns in the same order, the
        same rows value for value, in the same order when the widget sorts them. Only then does{" "}
        <strong>Use the faster version</strong> appear. It saves a version of the dashboard first,
        puts the SQL in the widget and refreshes it; <strong>Undo</strong> in the message that
        follows, or the dashboard&apos;s History, brings the old SQL back. A metric widget, and SQL
        that reads the dashboard&apos;s parameters, get the tips and the plan only. The details are
        in{" "}
        <DocLink to="/docs/bi/building" hash="query-performance">
          Query performance
        </DocLink>
        .
      </P>

      <H2 id="prevent">Catch it before it is saved</H2>
      <Shot
        src="/docs-shots/bi/builder-query-tip.png"
        alt="The chart builder's preview of a column chart of rides by rider type, and under it the tip A filter wraps its column in a function, with how to compare the column with a range instead"
        width={416}
        height={296}
        caption="The builder shows the tips for a widget's SQL under its preview."
      />
      <UL>
        <li>
          The chart builder lists the tips for the SQL it is about to save under its preview, so a
          query that would read a whole table on every refresh is caught while it is written.
        </li>
        <li>
          The BI agent writes a filter on a period as a range on the date column, never year() or
          month() of it, and UNION ALL unless duplicates must go.
        </li>
      </UL>

      <H2 id="who">Who sees what</H2>
      <UL>
        <li>
          Each person sees only their own history: the queries run for them, or billed to them. A
          shared dashboard&apos;s live views are recorded for its owner, with <em>Started by</em>{" "}
          naming the viewer.
        </li>
        <li>
          A dashboard&apos;s Performance is its owner&apos;s, and so is replacing a widget&apos;s
          SQL.
        </li>
        <li>
          Plans, suggestions and checks run as the person asking: their schema grants, their
          datasets, their connections, their model rules and budget. Checks are not added to
          anyone&apos;s history, as a plan is not; each plan and suggestion is in the audit log.
        </li>
      </UL>

      <H2 id="retention">How long it is kept</H2>
      <Shot
        src="/docs-shots/analytics/data-retention.png"
        alt="The Data retention card, with Query history at 7 days, 1 to 90 days, and its note on queries written before the rule"
        width={696}
        height={564}
        caption="Admin → IAM → Settings → Data retention."
      />
      <P>
        Seven days unless an administrator chooses 1 to 90. A plan and a suggestion are deleted with
        their query. Queries recorded before the rule existed keep the trace rule they were written
        under until an administrator applies the new one to them; shortening the window asks first,
        since what falls outside it is deleted.{" "}
        <DocLink to="/docs/analytics" hash="retention">
          Retention
        </DocLink>{" "}
        covers every kind of record.
      </P>

      <H2 id="troubleshooting">When something does not work</H2>
      <Table
        headers={["What you see", "Why", "What to do"]}
        rows={[
          [
            "Not in the database yet: apply migration 20261231020000…",
            "The install has not applied the migration that records each query's widget",
            "Apply it; until then dashboard queries are in Query history under Dashboard",
          ],
          [
            "Not kept with the query",
            "Migration 20261231010000 is not applied",
            "Apply it; the plan or suggestion is still shown",
          ],
          [
            "This engine gives no plan",
            "Spark and the object store have no plan to read",
            "Query the same data from the Lakehouse to measure it",
          ],
          [
            "That query is not in your history any more",
            "It passed the history's retention",
            "Run it again, or ask for a longer window",
          ],
          [
            "Not run: it changes which rows match",
            "The rewrite dropped a function the answer depends on",
            "Suggest again, or rewrite it by hand from the tips",
          ],
          [
            "It does not return the widget's answer",
            "Run side by side, the two answered differently; the message says how",
            "It is not offered for use. Suggest again",
          ],
          [
            "Not compared row for row: 10,000 rows or more",
            "Too many rows to compare every one",
            "Copy it and compare the two yourself",
          ],
          [
            "You have asked for 6 faster versions this minute",
            "Suggestions are limited per person, to keep model spend in check",
            "Wait a minute",
          ],
        ]}
      />
      <Callout kind="info" title="Nothing here changes a query by itself">
        Opening a page runs nothing, a suggestion is only a suggestion, and the one change made for
        you (a widget&apos;s SQL) happens when you press <strong>Use the faster version</strong>,
        after a version of the dashboard is saved.
      </Callout>

      <H3 id="related">Related</H3>
      <UL>
        <li>
          <DocLink to="/docs/data/workbench" hash="query-history">
            Query history, in full
          </DocLink>
          : every filter, column and engine
        </li>
        <li>
          <DocLink to="/docs/bi/building" hash="query-performance">
            A dashboard&apos;s query performance
          </DocLink>
        </li>
        <li>
          <DocLink to="/docs/lakehouse/querying">Querying the Lakehouse</DocLink>: partitions,
          sorting and the statistics that let it skip files
        </li>
      </UL>

      <NextPrev current="/docs/data/query-performance" />
    </>
  );
}
