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
  Steps,
  Table,
} from "@/components/docs/DocsShell";
import { SQL_EXAMPLES, SQL_REFERENCE_TABLES, type SqlGroup } from "@/lib/sqlReference";

export const Route = createFileRoute("/docs/lakehouse_/sql")({
  head: () => ({
    meta: [
      { title: "SQL reference — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "The SQL the lakehouse runs, with an example for each: joins, grouping sets, window functions, QUALIFY, recursive CTEs, JSON and nested data, MERGE, incremental loads, history tables, dates and time zones, NULLs and conversions, your own functions and procedures, and remote functions your endpoint answers.",
      },
      { property: "og:title", content: "SQL reference — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "The SQL the lakehouse runs, with a tested example for each feature.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/lakehouse/sql" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/lakehouse/sql" }],
  }),
  component: SqlReferencePage,
});

/** One group's examples, from the list the test runs (src/lib/sqlReference.ts). */
function SqlExamples({ group }: { group: SqlGroup }) {
  return (
    <>
      {SQL_EXAMPLES.filter((e) => e.group === group).map((e) => (
        <div key={e.id}>
          <H3 id={`sql-${e.id}`}>{e.title}</H3>
          <Code lang="sql">{e.sql}</Code>
          <P>{e.note}</P>
        </div>
      ))}
    </>
  );
}

function SqlReferencePage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="SQL reference"
        description="The SQL the lakehouse runs, with an example for each: joins, grouping sets, window functions, QUALIFY, recursive CTEs, JSON and nested data, MERGE, incremental loads, history tables, dates and time zones, NULLs and conversions, your own functions and procedures, and remote functions your endpoint answers."
      />
      <P>
        Part of the <DocLink to="/docs/lakehouse">Lakehouse</DocLink> guide. Every example below
        runs as written in the Query tab: each one is checked by the same statement guard and run on
        lakehouse tables, in the same kind of catalog, in the project&apos;s tests, so the page
        cannot show SQL that the tab refuses.
      </P>

      <H2 id="sql-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A signed-in account, and a schema you can write to for the examples that change data
            (Lakehouse → <strong>New schema</strong>).
          </>,
          <>
            The examples read the tables below, in a schema named <C>sales</C>. Create them with the{" "}
            <strong>Create table</strong> dialog or a <C>CREATE TABLE</C> statement, or swap in your
            own tables.
          </>,
        ]}
      />
      <Table
        headers={["Table", "Columns"]}
        rows={SQL_REFERENCE_TABLES.map((t) => [<C key={t.name}>{t.name}</C>, t.columns])}
      />

      <H2 id="sql-where">Where SQL runs</H2>
      <Table
        headers={["Editor", "What it accepts"]}
        rows={[
          [
            "Lakehouse → Query",
            <>
              Reads (<C key="a">SELECT</C>, <C key="b">WITH</C>, <C key="c">FROM</C>-first,{" "}
              <C key="d">DESCRIBE</C>, <C key="e">SUMMARIZE</C>, <C key="f">SHOW</C>) and writes (
              <C key="g">INSERT</C>, <C key="h">UPDATE</C>, <C key="i">DELETE</C>,{" "}
              <C key="j">MERGE</C>, <C key="k">TRUNCATE</C>, <C key="l">CREATE</C>/
              <C key="m">DROP</C>/<C key="n">ALTER</C> a table or view), one statement per run.
              Tables are named <C key="o">schema.table</C>.
            </>,
          ],
          [
            "Data Catalog → Workbench",
            <>
              Reads only. In your browser and on stored files: <C key="a">SELECT</C>,{" "}
              <C key="b">WITH</C> and <C key="c">FROM</C>-first, in the same dialect as the
              lakehouse. On a connection: <C key="d">SELECT</C>, <C key="e">WITH</C>,{" "}
              <C key="f">SHOW</C>, <C key="g">DESCRIBE</C> and <C key="h">EXPLAIN</C>, in that
              database&apos;s own dialect.
            </>,
          ],
        ]}
      />
      <P>
        A column named after a SQL keyword (<C>merge</C>, <C>update</C>) is written in double quotes
        in the Workbench: <C>SELECT &quot;merge&quot; FROM t</C>.
      </P>

      <H2 id="sql-joins">Joins</H2>
      <P>
        Inner, left, right and full joins work as in any SQL database, and so do semi and anti joins
        (rows that have, or have no, match) and as-of joins (each row to the latest earlier match).
      </P>
      <SqlExamples group="joins" />

      <H2 id="sql-aggregation">Aggregation and grouping</H2>
      <P>
        <C>GROUP BY</C> with <C>HAVING</C>, and the grouping extensions that compute several levels
        of totals in one pass: <C>ROLLUP</C>, <C>CUBE</C> and <C>GROUPING SETS</C>.
      </P>
      <SqlExamples group="aggregation" />

      <H2 id="sql-windows">Window functions</H2>
      <P>
        Ranking, the row before or after, running totals and moving averages, over a partition and
        an order. <C>QUALIFY</C> filters on a window function the way <C>HAVING</C> filters on an
        aggregate.
      </P>
      <SqlExamples group="windows" />

      <H2 id="sql-queries">CTEs and subqueries</H2>
      <P>
        Named subqueries (<C>WITH</C>), recursive ones for hierarchies, correlated subqueries and{" "}
        <C>LATERAL</C>.
      </P>
      <SqlExamples group="queries" />

      <H2 id="sql-semi">Semi-structured data</H2>
      <P>
        JSON columns and values, structs (objects), lists (arrays), maps and <C>VARIANT</C> values:
        parse text, follow a path, and turn a nested value into rows.
      </P>
      <SqlExamples group="semi" />

      <H2 id="sql-changes">Changing data: merges, loads and history</H2>
      <P>
        <C>MERGE</C> applies a batch of changes in one statement. With it: upserts (SCD type 1),
        incremental loads that also take late-arriving rows, and deduplication. <C>changes()</C>
        reads what changed in a table, and a change feed remembers how far you have read (see{" "}
        <DocLink to="/docs/lakehouse/tables" hash="changes">
          Read a table&apos;s changes in SQL
        </DocLink>
        ). A history table (SCD type 2) takes two statements, run one after the other.
      </P>
      <P>
        On a lakehouse table, a <C>MERGE</C> takes one <C>WHEN MATCHED</C> action, an <C>UPDATE</C>{" "}
        or a <C>DELETE</C>, beside any number of <C>WHEN NOT MATCHED … INSERT</C> clauses. To remove
        some rows and update others from one batch, mark the removed ones in the update (
        <C>SET deleted = …</C>, as in the change-feed example below), or run a <C>DELETE</C> and
        then the <C>MERGE</C>.
      </P>
      <SqlExamples group="changes" />
      <Callout kind="info" title="Let a SQL model run these for you">
        A SQL model stored as <strong>Incremental</strong> runs the incremental load on every build,
        with its unique key and lookback; one stored as <strong>History</strong> runs both history
        steps in one transaction. See{" "}
        <DocLink to="/docs/sql-models" hash="incremental">
          SQL Models
        </DocLink>
        .
      </Callout>
      <Callout kind="info" title="Every write keeps the table's history">
        Each statement that changes a table is a new snapshot of it, so the version before a{" "}
        <C>MERGE</C> or a rewrite can still be read and compared: see{" "}
        <DocLink to="/docs/lakehouse/tables">Managing tables</DocLink>.
      </Callout>

      <H2 id="sql-time">Dates, times and time zones</H2>
      <P>
        Date arithmetic, truncation, formatting and parsing, and time zones. A statement runs in UTC
        unless you choose a zone with the <strong>Time zone</strong> control next to{" "}
        <strong>Run</strong>: then <C>current_date</C>, the day a <C>TIMESTAMPTZ</C> falls on, and
        how <C>TIMESTAMPTZ</C> values read all follow that zone, and the result line says{" "}
        <em>times in</em> the zone. Stored values never change: a <C>TIMESTAMPTZ</C> is an instant,
        shown in the zone you chose.
      </P>
      <SqlExamples group="time" />

      <H2 id="sql-nulls">NULLs and type conversions</H2>
      <P>
        <C>NULL</C> follows standard SQL: it equals nothing, not even <C>NULL</C>. Conversions fail
        loudly with <C>CAST</C> and quietly, as <C>NULL</C>, with <C>TRY_CAST</C>.
      </P>
      <SqlExamples group="nulls" />

      <H2 id="sql-functions">Your own functions</H2>
      <P>
        A function is a named expression over its parameters, saved once and called in any of your
        statements: <C>net_amount(amount, tax_rate)</C> standing for <C>amount * (1 - tax_rate)</C>.
        Make them under <strong>Lakehouse → Functions</strong>.
      </P>
      <Steps
        items={[
          {
            title: "Open Functions",
            body: (
              <>
                On the Lakehouse page, <strong>Functions</strong> at the top lists yours. Choose{" "}
                <strong>New function</strong>.
              </>
            ),
          },
          {
            title: "Name it and give its parameters",
            body: "Each parameter has a name and a type; an argument is converted to that type when the function is called.",
          },
          {
            title: "Write the body and save",
            body: "One expression, using the parameters by name. The body is checked when you save it.",
          },
          {
            title: "Test it, then call it",
            body: (
              <>
                <strong>Test</strong> runs it once with values you type. Then call it like any
                function: <C>SELECT net_amount(amount, 0.2) FROM sales.orders</C>.
              </>
            ),
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "Name",
            body: "Lower-case letters, digits and underscores, starting with a letter, up to 63 characters. It cannot be the name of a built-in function (lower, round, …), a word SQL keeps for itself (values, using, exists, …), or the name of another of your functions.",
          },
          {
            name: "Parameters",
            body: "Up to 16, each with a name and a type: VARCHAR, BOOLEAN, INTEGER, BIGINT, DOUBLE, DECIMAL(18,2), DECIMAL(38,10), DATE, TIMESTAMP, TIMESTAMPTZ, INTERVAL, JSON, or any (the argument as it comes). net_amount('5', '0.5') is 2.5; net_amount('x', 1) is an error naming the type.",
          },
          {
            name: "Body",
            body: "One expression, up to 4,000 characters: arithmetic, CASE, built-in functions, lists, structs and lambdas, and your other functions. It reads only what it is given: no table, no SELECT inside it, no column that is not a parameter. Pass a value in as a parameter instead.",
          },
          {
            name: "Returns",
            body: "Converts the result to this type. Left as the body gives it, the result has whatever type the expression produces.",
            default: "As the body gives it",
          },
          {
            name: "Description",
            body: "Optional, up to 500 characters, shown in the list.",
          },
        ]}
      />
      <Code lang="sql">{`-- net_amount(amount DECIMAL(18,2), tax_rate DOUBLE) = amount * (1 - tax_rate)
SELECT id, net_amount(amount, 0.2) AS net FROM sales.orders;

-- Functions can call each other: gross(x DOUBLE) = x + vat(x)
SELECT gross(amount) FROM sales.orders;`}</Code>
      <Callout kind="info" title="Things to know">
        Your functions work in the Query tab (and its Explain), in SQL models stored as a table,
        incremental or history, in materialized views (<strong>Save as view</strong>, a table
        rebuilt as its owner), and in workflow SQL steps. They are yours: other people&apos;s
        statements cannot call them. A view, and a model stored as a view, cannot call them, because
        a view is read later where they do not exist; store it as a table. The browser engine and
        Spark do not know them. Saving, changing and deleting a function is recorded in the audit
        log. They need migration <C>20261227000000</C>.
      </Callout>

      <H2 id="sql-procedures">Procedures: several statements as one</H2>
      <P>
        A procedure is several statements saved under one name, run as one with{" "}
        <C>CALL name(values)</C> in the Query tab or a workflow SQL step. They run in one
        transaction: if any statement fails, none of them is applied. Make them under{" "}
        <strong>Lakehouse → Functions → Procedures</strong>.
      </P>
      <Code lang="sql">{`-- refresh_day(day DATE):
DELETE FROM sales.daily WHERE day = $day;
INSERT INTO sales.daily
SELECT ordered_on AS day, region, sum(amount) AS revenue
FROM sales.orders WHERE ordered_on = $day GROUP BY ALL;

-- Then, anywhere a statement runs:
CALL refresh_day(DATE '2026-12-01')`}</Code>
      <FieldList
        items={[
          {
            name: "Name",
            body: "Lower-case letters, digits and underscores, starting with a letter, up to 63 characters; one per name among your procedures.",
          },
          {
            name: "Parameters",
            body: "Up to 16, each with a name and a type from the same list as functions (no any). A statement uses one as $name. On a call each value is evaluated, converted to its type and written into the statements as a quoted value, so a value is never read as SQL.",
          },
          {
            name: "Statements",
            body: "Up to 50, separated by ; (a ; inside quotes or a comment does not count), 20,000 characters in all. Each must be a statement the Query tab runs. A procedure cannot CALL another yet, and cannot call ai_* functions.",
          },
          {
            name: "Description",
            body: "Optional, up to 500 characters, shown in the list.",
          },
        ]}
      />
      <Steps
        items={[
          {
            title: "Write it",
            body: (
              <>
                <strong>Functions</strong> at the top of the Lakehouse page, then the{" "}
                <strong>Procedures</strong> tab and <strong>New procedure</strong>. Give its
                parameters and statements; <strong>Save procedure</strong> refuses a statement the
                Query tab could not run.
              </>
            ),
          },
          {
            title: "Run it",
            body: (
              <>
                <strong>Run</strong> beside it takes a value for each parameter, written as SQL
                (12.5, &apos;text&apos;, DATE &apos;2026-01-31&apos;, NULL), and shows what each
                statement did, as in <em>1. DELETE 0 · 2. INSERT 4</em>; a procedure with no
                parameters runs at once. <C>CALL</C> in the Query tab shows the rows of the last
                statement, and the same line after the timing. A workflow SQL step that calls it
                records the procedure and that line in its run.
              </>
            ),
          },
        ]}
      />
      <Callout kind="info" title="Things to know">
        Every statement gets the checks a statement typed in the Query tab gets, every time the
        procedure runs: the schemas you may write to, read-only mounts, security policies, and what
        a write reads. A statement that reads a change feed moves the feed in the procedure&apos;s
        transaction, so landing a feed&apos;s changes and applying them can be one procedure. If
        another write reaches a table first, the whole procedure is run again, up to three times. A
        failure says which statement failed and that nothing was applied. Each statement is in the
        query history, and each call leaves one <C>lakehouse.procedure</C> audit event; saving or
        deleting a procedure is audited too. They need migration <C>20261228000000</C>.
      </Callout>

      <H2 id="sql-remote-functions">Remote functions: answered by your endpoint</H2>
      <P>
        A remote function is a function your statements call by name, answered by an HTTPS endpoint
        you name: a scoring model, a lookup service, a rules engine. The lakehouse sends the rows it
        is asked about in batches and puts each answer back in its row. Make them under{" "}
        <strong>Lakehouse → Functions → Remote</strong>.
      </P>
      <Code lang="sql">{`-- score_lead(company VARCHAR, employees INTEGER) → DOUBLE,
-- answered by https://scoring.example.com/lead
SELECT company, score_lead(company, employees) AS score
FROM crm.leads
WHERE region = 'EMEA'
ORDER BY score DESC`}</Code>

      <H3 id="sql-remote-before">Before you begin</H3>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>
          An admin lists the hosts remote functions may call under{" "}
          <strong>Admin → Developer runtime → Data platform → Remote function hosts</strong> (or{" "}
          <C>REMOTE_FUNCTION_HOSTS</C>). With none listed, remote functions are off and the Remote
          tab says so.
        </li>
        <li>
          If the endpoint checks a credential, save it under <strong>Secrets</strong> first. A
          secret shared with you is sent only to hosts its owner allowed.
        </li>
        <li>
          The values leave this platform. Send only what that endpoint may see: a column a security
          policy masks for you is sent masked.
        </li>
        <li>
          They need migration <C>20261229000000</C>.
        </li>
      </ul>

      <H3 id="sql-remote-contract">What the endpoint receives and answers</H3>
      <P>
        One POST per batch, with <C>Content-Type: application/json</C> and your header. Each row is
        an array of the arguments, converted to the parameter types first: numbers stay numbers,
        dates and times are text such as <C>&quot;2026-01-31&quot;</C>. The answer is one value per
        row, in the same order.
      </P>
      <Code lang="json">{`POST https://scoring.example.com/lead
{"function": "score_lead", "rows": [["Acme", 120], ["Initech", 40]]}

200 OK
{"results": [0.82, 0.31]}`}</Code>
      <P>An endpoint can be a few lines. This one runs on any Python web host:</P>
      <Code lang="python">{`from flask import Flask, request, abort

app = Flask(__name__)

@app.post("/lead")
def lead():
    if request.headers.get("Authorization") != "Bearer " + KEY:
        abort(401)
    rows = request.get_json()["rows"]
    return {"results": [min(1.0, employees / 100) for company, employees in rows]}`}</Code>

      <H3 id="sql-remote-fields">Fields</H3>
      <FieldList
        items={[
          {
            name: "Name",
            body: "Lower-case letters, digits and underscores, starting with a letter, up to 63 characters. Not a built-in function's name, not a word SQL keeps for itself (values, using, …), not one of your SQL functions, and not starting ai_.",
          },
          {
            name: "Parameters",
            body: "1 to 16, each with a name and a type. A call converts each argument to its type before it is sent, so a wrong argument fails in the statement, before any request.",
          },
          {
            name: "Returns",
            body: "The type each answer is converted to. A number answered for a VARCHAR is taken as text; text that is not a number, for a DOUBLE, fails the statement and names the function.",
          },
          {
            name: "URL",
            body: "The HTTPS address that answers, on one of the allowed hosts, with no user name or password in it. It must answer itself: a redirect is refused, so the rows never reach another host.",
          },
          {
            name: "Header and Header value",
            body: "The header the endpoint checks, such as Authorization or X-Api-Key, and a saved secret for its value (with Bearer before it, or not). The value is stored as the secret's name, never the credential, and resolved on the server for each statement. Leave both empty for an endpoint that needs none.",
            default: "Authorization",
          },
          {
            name: "Rows per request",
            body: "How many rows one request carries, 1 to 1,000. Four requests are in flight at once.",
            default: "100",
          },
          {
            name: "Wait for an answer (seconds)",
            body: "How long one request may take, 1 to 120. A request that takes longer fails the statement, and nothing of it is applied.",
            default: "15",
          },
          {
            name: "Keep answers (hours)",
            body: "How long an answer is reused for the same row, 0 to 720. 0 asks the endpoint every time. Changing the URL, the types or the header starts afresh.",
            default: "24",
          },
          {
            name: "Description",
            body: "Optional, up to 500 characters, shown in the list.",
          },
        ]}
      />

      <H3 id="sql-remote-steps">Add one and call it</H3>
      <Steps
        items={[
          {
            title: "Write it",
            body: (
              <>
                <strong>Functions</strong> at the top of the Lakehouse page, the{" "}
                <strong>Remote</strong> tab, then <strong>New remote function</strong>. Give its
                parameters, result type, URL and header. <strong>Save remote function</strong>{" "}
                checks the host against the admin&apos;s list and that the secret can be sent there.
              </>
            ),
          },
          {
            title: "Test it",
            body: (
              <>
                <strong>Test</strong> beside it takes a value for each parameter, written as SQL
                (&apos;Acme&apos;, 120, DATE &apos;2026-01-31&apos;), and <strong>Call it</strong>{" "}
                sends that one row to the endpoint the way a statement would, so a wrong URL or
                credential shows here in the endpoint&apos;s own words.
              </>
            ),
          },
          {
            title: "Call it",
            body: (
              <>
                In the Query tab or a workflow SQL step, like any function. The result line shows
                the requests made and the answers reused (<em>2 remote calls · 40 kept</em>); a
                workflow run records them on the step.
              </>
            ),
          },
        ]}
      />

      <H3 id="sql-remote-errors">When the endpoint refuses</H3>
      <P>
        Nothing is applied when a request fails. The message names the function and the host, and
        quotes a short part of what the endpoint said, with the header&apos;s secret blanked out.
      </P>
      <Table
        headers={["The endpoint", "What to change"]}
        rows={[
          ["Answers 401 or 403", "The header or its secret (Edit), or the header name it expects."],
          ["Answers 404", "The URL's path."],
          [
            "Answers 413 or 429",
            "Lower Rows per request; for 429, keep answers longer or try later.",
          ],
          [
            "Answers 500 or above",
            "Nothing here: the endpoint failed. Try later, or ask whoever runs it.",
          ],
          [
            "Answers with a redirect",
            "Put the address it sends you to in the URL: a remote function follows no redirect.",
          ],
          [
            "Answers a different number of results",
            <>
              Answer one value per row sent, in order, as a list:{" "}
              <C>{`{"results": [0.82, 0.31]}`}</C>, not a single value.
            </>,
          ],
          [
            "Answers a value that is not the result type",
            "Change the result type, or have the endpoint answer that type (numbers may come as text).",
          ],
        ]}
      />

      <H3 id="sql-remote-know">Things to know</H3>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>
          A row with a NULL argument is answered NULL without being sent. Each distinct row is sent
          once per statement, however many times it appears.
        </li>
        <li>
          A statement may send at most <strong>Values per statement</strong> values (1,000 unless an
          admin changes it); a statement over it is refused before any request. Answers already kept
          do not count.
        </li>
        <li>
          The statement runs twice: once to collect the rows to send, once with the answers. A write
          is applied once, with every answer; if a request fails, nothing is applied.
        </li>
        <li>
          Not in a view (<C>CREATE VIEW</C>), a procedure, one of your functions, a statement that
          reads a change feed, Explain, a materialized view, a SQL model or a sandbox&apos;s read:
          each says so. A materialized view, procedure or function that calls one is refused when
          you save it, not at its first build or call. To keep answers in a table, write them with{" "}
          <C>CREATE TABLE … AS</C> or <C>INSERT … SELECT</C>, in the Query tab or a scheduled
          workflow step.
        </li>
        <li>
          Every statement that calls one leaves a <C>lakehouse.remote_functions</C> audit event with
          the functions, hosts, requests and values (never the values themselves); saving, changing
          or deleting one is audited too.
        </li>
      </ul>

      <H2 id="sql-not-available">Not available in the Query tab</H2>
      <Table
        headers={["Statement", "Instead"]}
        rows={[
          [
            "Several statements in one run",
            <>
              Save them as a{" "}
              <DocLink key="p" to="/docs/lakehouse/sql" hash="sql-procedures">
                procedure
              </DocLink>{" "}
              and <C key="c">CALL</C> it, or run them one after another.
            </>,
          ],
          [
            <>
              <C key="a">CREATE FUNCTION</C>, <C key="b">CREATE MACRO</C>,{" "}
              <C key="c">CREATE PROCEDURE</C>
            </>,
            <>
              Save the expression as one of{" "}
              <DocLink key="d" to="/docs/lakehouse/sql" hash="sql-functions">
                your own functions
              </DocLink>
              , or several statements as a{" "}
              <DocLink key="e" to="/docs/lakehouse/sql" hash="sql-procedures">
                procedure
              </DocLink>
              .
            </>,
          ],
          [
            "Calling a web address from SQL",
            <>
              Register the endpoint as a{" "}
              <DocLink key="r" to="/docs/lakehouse/sql" hash="sql-remote-functions">
                remote function
              </DocLink>{" "}
              on a host the admin allows.
            </>,
          ],
          [
            <>
              <C key="a">SET</C>, temporary tables, <C key="b">ATTACH</C>, <C key="c">COPY</C>
            </>,
            "Choose the time zone with the Time zone control; write to a table in a schema of yours.",
          ],
          [
            <>
              Reading files directly (<C key="a">read_csv</C>, <C key="b">read_parquet</C>,{" "}
              <C key="c">glob</C>)
            </>,
            <>
              Mount the folder as a data lake and query its views; see{" "}
              <DocLink key="d" to="/docs/lakehouse/querying">
                Querying the lakehouse
              </DocLink>
              .
            </>,
          ],
        ]}
      />

      <NextPrev current="/docs/lakehouse/sql" />
    </>
  );
}
