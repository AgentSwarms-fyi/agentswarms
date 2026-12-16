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
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/notebooks_/data")({
  head: () => ({
    meta: [
      { title: "Developer workspace · SQL cells and data — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "SQL cells on the lakehouse, a connection or the notebook's own frames, and reading and writing the lakehouse and your connections from Python, as you.",
      },
      {
        property: "og:title",
        content: "Developer workspace · SQL cells and data — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "SQL cells, and the lakehouse and your connections from a notebook.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/notebooks/data" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/notebooks/data" }],
  }),
  component: NotebooksDataPage,
});

function NotebooksDataPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Developer workspace · SQL cells and data"
        description="SQL cells on the lakehouse, a connection or the notebook's own frames, and reading and writing the lakehouse and your connections from Python, as you."
      />
      <P>
        Part of the <DocLink to="/docs/notebooks">Developer workspace</DocLink> guide. A notebook
        reaches your data the way you do in the Lakehouse editor and the SQL workbench: as you, with
        your grants and the owners&apos; policies. The kernel holds no lakehouse or connection
        credential; it asks the app for each read and write.
      </P>

      <H2 id="data-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            The runtime on (see{" "}
            <DocLink to="/docs/notebooks/running" hash="runtimes">
              Running code
            </DocLink>
            ).
          </>,
          <>
            For the lakehouse: the lakehouse set up on this deployment, and the schemas you mean to
            read or write granted to you (see <DocLink to="/docs/lakehouse">Lakehouse</DocLink>).
          </>,
          <>
            For a connection: a connection under <strong>Data Catalog &amp; SQL</strong>, yours or
            shared with you.
          </>,
        ]}
      />

      <H2 id="sql-cells">SQL cells</H2>
      <P>
        Add one with <strong>SQL</strong> under any cell, or <strong>SQL cell</strong> at the
        bottom. A new notebook has one already. Write the SQL, and run it like any cell
        (Shift+Enter). Its result is a pandas frame under the cell&apos;s name, shown as a table,
        for the cells after it.
      </P>
      <FieldList
        items={[
          {
            name: "Result",
            body: (
              <>
                The name the result takes: <C>df1</C> by default, any Python name you choose (
                <C>orders</C>, <C>daily_sales</C>). Names Python or the notebook&apos;s libraries
                use, such as <C>pd</C> or <C>class</C>, are refused as you type.
              </>
            ),
          },
          {
            name: "Runs on",
            body: (
              <>
                <strong>Lakehouse</strong> (the default): your lakehouse, as you.{" "}
                <strong>Notebook data</strong>: DuckDB over this notebook&apos;s own frames, each by
                its name, so <C>SELECT region, sum(sales) FROM orders GROUP BY 1</C> works on a
                frame called <C>orders</C>. Or one of your <strong>connections</strong>, read-only.
              </>
            ),
          },
          {
            name: "Python values",
            body: (
              <>
                <C>{"{{name}}"}</C> puts a Python variable in as a value: text quoted and escaped,
                numbers and dates as they are, a list as <C>(a, b, c)</C> for an IN, None as NULL.
                <C>{" {{name | ident}}"}</C> puts it in as a quoted name, such as a table chosen in
                code. A value can never become SQL of its own.
              </>
            ),
          },
          {
            name: "Statements",
            body: (
              <>
                On the lakehouse a SQL cell runs anything the Lakehouse editor runs: a SELECT, and
                CREATE TABLE … AS, INSERT, MERGE, UPDATE, DELETE, DESCRIBE, under the editor&apos;s
                read and write time limits. A write&apos;s result is its count. On a connection,
                reads only.
              </>
            ),
          },
          {
            name: "Rows",
            body: (
              <>
                A lakehouse read brings at most 1,000,000 rows into the kernel, and says so when it
                stops there. In Python, <C>lake.sql(..., max_rows=None)</C> reads them all. A
                connection read stops at the connection&apos;s row cap, as in the workbench.
              </>
            ),
          },
        ]}
      />
      <Code lang="sql">{`-- Result: top_regions   Runs on: Lakehouse
SELECT region, sum(amount) AS sales
FROM sales.orders
WHERE order_date >= {{since}}
GROUP BY region
ORDER BY sales DESC
LIMIT {{top_n}}`}</Code>
      <P>
        A SQL cell runs in the kernel as Python, so it runs the same way on the page, in a workflow
        step and in a published call, and a committed <C>.py</C> or a <C>.ipynb</C> holds it as
        code. The cell above runs as:
      </P>
      <Code lang="python">{`import agentswarms as _agentswarms
top_regions = _agentswarms.sql("""SELECT region, … LIMIT {{top_n}}""", source="lakehouse")
top_regions`}</Code>

      <H2 id="reading">Reading from Python</H2>
      <P>
        With <strong>AgentSwarms</strong> picked in the Libraries cell (it is, in a new notebook):
      </P>
      <Code lang="python">{`from agentswarms import lake, connection, connections, sql

lake.tables()                              # the tables you may read, with their columns
orders = lake.table("sales.orders")        # a whole table (up to 1,000,000 rows)
big = lake.sql("SELECT * FROM sales.events", max_rows=None)   # all of it
recent = lake.sql("SELECT * FROM sales.orders WHERE order_date > current_date - 7")
apj = lake.sql("SELECT * FROM sales.orders WHERE region = {{region}}")   # region, quoted

connections()                              # your connections, and those shared with you
crm = connection("CRM Postgres").sql("SELECT id, name FROM customers LIMIT 100")

sql("SELECT * FROM orders WHERE amount > {{threshold}}", source="notebook")`}</Code>
      <P>
        <C>{"{{name}}"}</C> works in each of these as it does in a SQL cell, with the calling
        cell&apos;s variables, quoted. Prefer it to an f-string: a value with a quote in it
        (&ldquo;O&apos;Brien&rdquo;) cannot end the string early. <C>lake.sql</C> reads the
        lakehouse only; the notebook&apos;s own frames are read with{" "}
        <C>sql(..., source=&quot;notebook&quot;)</C> or a SQL cell on Notebook data.
      </P>

      <H2 id="writing">Writing</H2>
      <Code lang="python">{`daily = recent.groupby("order_date", as_index=False)["amount"].sum()

lake.write(daily, "analytics.daily_sales")                     # append (makes the table if new)
lake.write(daily, "analytics.daily_sales", mode="replace")     # exactly these rows
lake.write(daily, "analytics.daily_sales", mode="upsert", key=["order_date"])

connection("CRM Postgres").write(daily, "reporting.daily_sales", mode="replace")`}</Code>
      <UL>
        <li>
          <strong>The lakehouse:</strong> the frame goes up as Parquet and the app loads it in one
          transaction: <C>append</C> adds rows, <C>replace</C> makes the table exactly these rows,
          and <C>upsert</C> replaces the rows whose <C>key</C> columns match and adds the rest.
        </li>
        <li>
          <strong>A connection:</strong> Postgres, MySQL and SQL Server families, with <C>append</C>{" "}
          or <C>replace</C>, and only a connection you own. Its credential comes into your kernel
          for the write, as it does for an ETL target you own, and the write is in the audit log;
          the driver installs from PyPI the first time. A connection shared with you can be queried,
          never written from a notebook. For a warehouse such as BigQuery or Databricks, load it
          with an <DocLink to="/docs/etl">ETL pipeline</DocLink>.
        </li>
      </UL>

      <H2 id="rules">What a notebook may reach</H2>
      <Table
        headers={["", "Read", "Write"]}
        rows={[
          [
            "Lakehouse",
            "The schemas granted to you, with the owners' row and column policies applied, as in the Lakehouse editor",
            "Schemas you may write; never a mounted lake or catalog, a table under another owner's policy, or a table a Sheets workbook holds. Checked again as the load lands",
          ],
          [
            "Your connections",
            "Read-only queries, through the app; the credential stays on the server",
            "Postgres, MySQL and SQL Server families, the credential in your kernel for the write",
          ],
          ["Connections shared with you", "Read-only queries, through the app", "Refused"],
          ["The notebook's own frames", "SQL cells on Notebook data, with DuckDB", "Python"],
        ]}
      />
      <Callout kind="info" title="Recorded like the editor's">
        Every lakehouse read and write from a notebook is in the audit log, and its queries are in{" "}
        <strong>Query history</strong> under <em>Notebook</em>. A write fails with the same message
        it would in the Lakehouse editor, in the cell that made it.
      </Callout>

      <H2 id="assistant">The notebook assistant</H2>
      <P>
        <strong>Ask AI</strong>, in the notebook&apos;s toolbar, opens a panel beside the cells (the
        top bar&apos;s Assistant is the app-wide one; this one knows the notebook). On a wide screen
        the cells move left to keep clear of it. Ask for what the next cells should do
        (&ldquo;monthly revenue by region as a line chart&rdquo;, &ldquo;clean df1 and write it to a
        lakehouse table&rdquo;) and it answers with the cells: SQL cells with a result name and
        where they run, Python cells, notes.
      </P>
      <FieldList
        items={[
          {
            name: "What it knows",
            body: (
              <>
                The lakehouse tables you may read, with their columns; your connections; this
                notebook&apos;s cells, the libraries it picks and each cell&apos;s last error; and,
                with the kernel running, the frames in it with their columns. It is told to use only
                those names and to say when something it needs is not there. It may look at your
                data with read-only queries, as an agent can.
              </>
            ),
          },
          {
            name: "What it does",
            body: (
              <>
                Each proposed cell has <strong>Insert</strong> and <strong>Insert and run</strong>;{" "}
                <strong>Insert all</strong> adds every cell of an answer. Nothing it writes runs
                until you click.
              </>
            ),
          },
          {
            name: "Fix with AI",
            body: (
              <>
                Under a cell that failed, <strong>Fix with AI</strong> sends it the cell and its
                error; its answer offers <strong>Replace and run</strong>.
              </>
            ),
          },
          {
            name: "Which model",
            body: (
              <>
                The instance&apos;s default model, under your model rules and budget, and every call
                is in Traces like any agent&apos;s.
              </>
            ),
          },
        ]}
      />

      <H2 id="in-workflows">In workflows and published calls</H2>
      <P>
        A workflow step or a published call runs the notebook the same way, as its owner: the
        Libraries cell first, then its SQL cells, its reads and writes and its Streamlit cells (each
        widget at its default). That is how a notebook does ETL: read raw tables, shape them in
        pandas, write the result with <C>lake.write</C>, on a schedule (see{" "}
        <DocLink to="/docs/workflows">Workflows</DocLink>).
      </P>
      <FieldList
        items={[
          {
            name: "Parameters",
            body: (
              <>
                A Python cell that begins <C># parameters</C> holds the notebook&apos;s parameters
                with their defaults, and is marked <strong>Parameters</strong>. In a workflow step
                the workflow&apos;s parameters replace them, right after that cell runs; in a
                published call, the call&apos;s <C>inputs</C>. A value that arrives as text becomes
                the type of the default it replaces (<C>&quot;10&quot;</C> for a number,{" "}
                <C>&quot;true&quot;</C> for True). A name the cell does not define is left out, and
                the run&apos;s log says so. On the page the defaults stay.
              </>
            ),
          },
          {
            name: "Outputs",
            body: (
              <>
                <C>agentswarms.output(rows=1200, table=&quot;analytics.daily&quot;)</C> records the
                run&apos;s outputs: they are the step&apos;s output in the workflow&apos;s run view,
                and a published call&apos;s result when the notebook has no entrypoint. Values are
                JSON: numbers, text, lists and dicts.
              </>
            ),
          },
          {
            name: "Logs",
            body: (
              <>
                <strong>Logs</strong>, under the step in the workflow&apos;s run view, opens the
                run&apos;s logs. What the cells print goes there, and so does what <C>display()</C>{" "}
                shows, as text: a table prints as its rows, and a chart, with no page to draw on, as
                its description. <C>!pip install</C> and <C>%pip</C> lines run as they do on the
                page. <C>%matplotlib</C>, <C>%config</C>, <C>%load_ext</C> and <C>%autoreload</C> do
                nothing in a run; any other <C>%</C> command stops the run and says which one, since
                it only means something on the page.
              </>
            ),
          },
        ]}
      />
      <Code lang="python">{`# parameters
source_table = "raw.orders"
target_table = "analytics.daily_sales"
since = "2026-01-01"`}</Code>
      <Code lang="python">{`raw = agentswarms.lake.sql(f"SELECT * FROM {source_table} WHERE order_date >= '{since}'")
daily = raw.groupby("order_date", as_index=False)["amount"].sum()
rows = agentswarms.lake.write(daily, target_table, mode="upsert", key=["order_date"])
agentswarms.output(rows=rows, table=target_table)`}</Code>

      <H2 id="tour">The data notebook tour</H2>
      <P>
        <strong>Data notebook tour</strong>, first among the samples, is all of this in one
        notebook: picked libraries, SQL cells over the notebook&apos;s frames and the lakehouse with{" "}
        <C>{"{{name}}"}</C> values, tables, a matplotlib figure, altair and plotly charts, polars, a
        lakehouse write and read-back, a Streamlit cell, and a parameters cell with outputs. Run it,
        or fork it to change it. It is <C>examples/notebooks/data-notebook-tour.ipynb</C> in the
        repository, the notebook this work was tested with, and it opens in Jupyter too.
      </P>

      <NextPrev current="/docs/notebooks/data" />
    </>
  );
}
