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

export const Route = createFileRoute("/docs/semantics_/modelling")({
  head: () => ({
    meta: [
      { title: "Building a semantic model — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "The pieces of a semantic model and their exact fields, where its table comes from, defining a metric, and joins across a star schema.",
      },
      { property: "og:title", content: "Building a semantic model — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "The pieces, their fields, sources, metrics and joins.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/semantics/modelling" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/semantics/modelling" }],
  }),
  component: SemanticsModellingPage,
});

function SemanticsModellingPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Building a semantic model"
        description="The pieces of a semantic model and their exact fields, where its table comes from, defining a metric, and joins across a star schema."
      />
      <P>
        Part of the <DocLink to="/docs/semantics">Semantic Layer</DocLink> guide. Everything a model
        is made of, field by field.
      </P>

      <H2 id="modelling-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            The table the model will describe, already there: an uploaded or prepared dataset, or a
            table in a connected warehouse or your lakehouse (see{" "}
            <a href="#source">Where a model&apos;s table comes from</a>).
          </>,
          <>
            For a warehouse or lakehouse table, a connection under{" "}
            <strong>Integrations → Data sources</strong>; the editor lists only connections you
            have.
          </>,
          <>
            Someone you trust to write SQL against that source: a metric&apos;s and a
            dimension&apos;s SQL go into every compiled query as written.
          </>,
        ]}
      />

      <H2 id="create-model">Create a model</H2>
      <Steps
        items={[
          {
            title: "Start one",
            body: (
              <>
                On the <strong>Semantic Layer</strong> page, press <strong>New model</strong>, or
                follow <strong>Define metrics on this</strong> from a SQL model or a lakehouse
                table, which fills the source in.
              </>
            ),
          },
          {
            title: "Name it and bind its table",
            body: "Fill in the model's fields below. The editor then lists the table's columns for dimensions and metrics.",
          },
          {
            title: "Add dimensions and metrics",
            body: (
              <>
                Each has the fields in <a href="#model">The pieces</a> below. The compiled SQL and a
                sample result preview as you go.
              </>
            ),
          },
          {
            title: "Validate, then save",
            body: (
              <>
                <strong>Validate</strong> runs every field against the real source (see{" "}
                <a href="#define">Defining a metric</a>); <strong>Save model</strong> keeps it.
              </>
            ),
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "Name (id)",
            required: true,
            limits: "1–64 characters",
            example: <C>orders</C>,
            body: "How agents, dashboards and the API refer to the model.",
          },
          {
            name: "Label",
            required: false,
            example: "Orders",
            body: "The name people see.",
          },
          {
            name: "Description",
            required: false,
            body: "What the model represents. Agents read it when choosing a model to answer from.",
          },
          {
            name: "Source kind",
            required: true,
            default: "Local dataset",
            body: (
              <>
                <strong>Local dataset</strong> (then <strong>Source dataset</strong>) or{" "}
                <strong>Warehouse table</strong> (then <strong>Connection</strong> and{" "}
                <strong>Table</strong>, which the editor lists from the connection).
              </>
            ),
          },
          {
            name: "Primary key — the model's grain",
            required: false,
            limits: "At most 200 characters",
            example: <C>order_id</C>,
            body: "The column that identifies one row of the source. Validate measures that it is unique, and a dimension from a fanning join needs it (see Joins below).",
          },
          {
            name: "Fiscal year starts in",
            required: false,
            default: "January (calendar year)",
            body: (
              <>
                The month the fiscal year begins, for the <C>fiscal_year</C> and{" "}
                <C>fiscal_quarter</C> grains; a fiscal calendar table can be mapped instead.
              </>
            ),
          },
        ]}
      />

      <H2 id="model">The pieces — exact fields</H2>

      <H3 id="metric">Metric</H3>
      <Table
        headers={["Field", "Required", "Values / notes"]}
        rows={[
          [
            <C key="a">name</C>,
            "Yes",
            <>
              Stable id matching <C key="p">^[a-zA-Z_][a-zA-Z0-9_]*$</C> — it becomes the SQL alias,
              so no spaces or hyphens.
            </>,
          ],
          [<C key="b">label</C>, "No", "Human-readable display name"],
          [
            <C key="c">description</C>,
            "No",
            "What it means and what it excludes. Agents read this too.",
          ],
          [
            <C key="d">agg</C>,
            "Yes",
            <>
              <C key="1">sum</C>, <C key="2">avg</C>, <C key="3">count</C>,{" "}
              <C key="4">count_distinct</C>, <C key="5">min</C>, <C key="6">max</C>,{" "}
              <C key="7">custom</C>, <C key="8">derived</C>
            </>,
          ],
          [
            <C key="e">sql</C>,
            "Depends",
            <>
              The column or expression to aggregate. Optional for <C key="c2">count</C>; REQUIRED
              for <C key="c3">custom</C>, where it is the full aggregate expression, e.g.{" "}
              <C key="c4">SUM(revenue) - SUM(cost)</C>. For <C key="c5">derived</C> it is a formula
              over OTHER metrics referenced as <C key="c6">{"{metric_name}"}</C>, e.g.{" "}
              <C key="c7">{"{revenue} / NULLIF({orders}, 0)"}</C> — each token is replaced with that
              metric's own expression, so a ratio always tracks its parts' current definitions.
              Derived metrics may reference other derived metrics; circular or unknown references
              are refused at compile time.
            </>,
          ],
          [
            <C key="f">filters</C>,
            "No",
            <>
              Boolean SQL fragments ANDed INSIDE the aggregate — a filtered measure, e.g.{" "}
              <C key="f2">status = 'paid'</C>. Ignored when agg is <C key="f3">custom</C>.
            </>,
          ],
          [<C key="g">format</C>, "No", <>number | currency | percent</>],
          [<C key="h">currency</C>, "No", "ISO 4217 code when format is currency"],
        ]}
      />
      <Callout kind="why">
        <C>filters</C> lands inside the aggregate rather than in the query's WHERE clause. That
        distinction is the whole point: <C>net_revenue</C> can exclude refunds while sitting on the
        same row set as <C>gross_revenue</C>, so both can appear in one result without one of them
        quietly filtering the other.
      </Callout>

      <H3 id="dimension">Dimension</H3>
      <Table
        headers={["Field", "Required", "Values / notes"]}
        rows={[
          [<C key="a">name</C>, "Yes", "Same identifier rule as a metric — it is the SQL alias."],
          [<C key="b">label</C>, "No", "Display name"],
          [<C key="c">description</C>, "No", "What this slice means"],
          [
            <C key="d">sql</C>,
            "Yes",
            <>
              A column, or an expression such as <C key="e2">DATE_TRUNC('month', created_at)</C>.
            </>,
          ],
          [
            <C key="e">type</C>,
            "No",
            <>
              Field type. A <C key="t2">time</C> dimension can be rolled up to a{" "}
              <strong>grain</strong> at query time — <C key="g1">day</C>, <C key="g2">week</C>,{" "}
              <C key="g3">month</C>, <C key="g4">quarter</C>, <C key="g5">year</C>, plus{" "}
              <C key="g6">fiscal_year</C> and <C key="g7">fiscal_quarter</C>, and — on a model with
              a fiscal calendar table — <C key="g8">fiscal_period</C> and{" "}
              <C key="g9">fiscal_week</C> (see{" "}
              <DocLink to="/docs/semantics/trust" hash="fiscal">
                fiscal calendars
              </DocLink>
              ) — the compiler emits the right truncation per warehouse dialect, so you write the
              raw column once and get monthly or quarterly buckets on demand. Local datasets support
              every grain on DuckDB, the default engine; on the <C key="t3">LOCAL_ENGINE=alasql</C>{" "}
              escape hatch, every grain except week and the fiscal ones.
            </>,
          ],
        ]}
      />
      <Callout kind="warn" title="These SQL fields are trusted">
        Both <C>sql</C> fields are inserted into the compiled query as written. Only people you
        trust to write SQL against your warehouse should be defining metrics — this is an authoring
        surface, not a user input.
      </Callout>

      <Shot
        src="/docs-shots/semantics/dimensions.png"
        alt="The SaaS Sales model's Fields tab: 13 dimensions, each with a field name, a SQL expression with an Insert button and a type — order_id, order_date as a TRY_CAST of the order date with type time, contact_name, country, city, region, subregion and customer as categorical — and the Metrics card below with 10 metrics"
        width={752}
        height={624}
        caption="Fields, on the SaaS Sales sample model. Each dimension is a name, the SQL that computes it and its type; order_date turns the text column into a time. Metrics follow in a card of their own."
      />

      <H2 id="source">Where a model&apos;s table comes from</H2>
      <P>
        A semantic model never creates data. It binds a table that already exists and says what its
        columns mean, so the table has to come from somewhere first.
      </P>
      <Table
        headers={["Source", "Pick it as", "Typically produced by"]}
        rows={[
          ["An uploaded or prepared dataset", "Local dataset", "An upload, or a Data Prep flow."],
          [
            "A table in your own lakehouse",
            "Warehouse → your lakehouse connection",
            "A SQL model, an ETL pipeline, or a materialized view.",
          ],
          [
            "A table in an external warehouse",
            "Warehouse → that connection",
            "Whatever builds it over there, dbt included.",
          ],
        ]}
      />
      <P>
        The lakehouse is a <strong>first-class warehouse provider</strong>, not a separate kind of
        source, so a table a <DocLink to="/docs/sql-models">SQL model</DocLink> built is reached
        exactly like a Snowflake table. It needs a connection row once, under{" "}
        <strong>Integrations → Data sources → AgentSwarms Lakehouse (built-in)</strong>, which asks
        only for a name because the deployment already holds the credentials. Following{" "}
        <strong>Define metrics on this</strong> from a built model or a lakehouse table offers to
        create it for you and then opens the editor on that table.
      </P>
      <Callout title="Which layer does a given change belong in?">
        <strong>SQL models decide which tables exist.</strong> They write rows, in dependency order,
        on a schedule; joining, filtering, casting and deduplicating belong there, done once.{" "}
        <strong>The semantic layer decides what the columns mean.</strong> It writes nothing and
        compiles at query time; an aggregation, a ratio, a fiscal calendar or a per-role row filter
        belongs here. If it changes the shape of the data it is a model, and if it changes what a
        number means it is a semantic definition. Writing the same WHERE clause into five dashboards
        is the signal you wanted a dimension.
      </Callout>

      <H2 id="define">Defining a metric</H2>
      <P>
        Pick a source — a <strong>local dataset</strong> or a <strong>warehouse table</strong> (any
        connected Snowflake / BigQuery / Postgres / … connection; the editor browses its tables) —
        name the metric, choose the aggregation and expression, add the filters that belong to the
        definition, and declare which dimensions it may be sliced by. The editor previews the
        compiled SQL and a sample result before you save — read the SQL, it is the definition.
      </P>
      <P>
        <strong>Validate</strong> compiles every dimension and metric and runs each one against the
        real source, reporting failures per field — and then goes further: it measures each join's
        real cardinality, checks the primary key's uniqueness, and re-computes every pinned
        assertion (see{" "}
        <DocLink to="/docs/semantics/trust" hash="trust">
          Trust checks
        </DocLink>
        ). Use it before saving: a typo'd column otherwise surfaces as an engine error much later,
        on a dashboard refresh. The <strong>query runner</strong> below the editor picks metrics and
        dimensions, adds filters (dimension filters become <C>WHERE</C>, metric filters{" "}
        <C>HAVING</C>) and time rollups, and the result can be sent straight to a dashboard as a
        governed widget. Every governed query fetches one row past its cap, so a result that stopped
        at the cap is known to be partial and said to be: the preview says &ldquo;first 100 rows of
        a larger result&rdquo;, a widget wears the Partial badge, and the AI Analyst notes it on the
        step &mdash; never presented as the whole.
      </P>
      <Code lang="Compiled preview">{`SELECT date_trunc('month', o.created_at) AS month,
       o.region                          AS region,
       SUM(o.amount)                     AS net_revenue
FROM   orders o
WHERE  o.status = 'settled'
  AND  o.is_refund = false
GROUP BY 1, 2`}</Code>
      <Shot
        src="/docs-shots/semantics/query-runner.png"
        alt="The Query tab of the SaaS Sales model: total_sales and avg_profit picked under Metrics, region under Dimensions, the compiled SELECT, and three rows, EMEA 1043887.015, AMER 837850.6045 and APJ 415464.2408, with Add to dashboard"
        width={752}
        height={512}
        caption="The query runner on the SaaS Sales sample: two metrics by region. The compiled SQL sits over the result, and Add to dashboard sends it on as a governed widget."
      />

      <H3 id="joins">Joins — spanning a star schema</H3>
      <P>
        A model can declare up to eight <C>LEFT</C>/<C>INNER</C> joins from its source table, so
        dimensions and metrics can reference related tables (<C>customers.segment</C> on an{" "}
        <C>orders</C> fact) without pre-joining in a view or prep flow — the metric definition stays
        the whole story. Table names and aliases are validated as strict identifiers; the <C>ON</C>{" "}
        condition is authored by the model owner, the same trust as a dimension's SQL. Once a join
        exists, qualify column names in your fragments.
      </P>
      <P>
        Each join declares its <strong>cardinality</strong> — how many joined rows one source row
        matches. A lookup (<C>many_to_one</C>, <C>one_to_one</C>) is safe; a fanning join (
        <C>one_to_many</C>, <C>many_to_many</C>) repeats each source row per match, which silently
        inflates any <C>sum</C>/<C>avg</C>/<C>count</C> over source columns. With the cardinality
        declared, the compiler builds a <strong>multi-fact plan</strong> instead of that wrong
        number: each metric aggregates in its own branch — the source plus only the fanning join its
        columns reference — at the requested dimension grain, and the branches are stitched on a
        dimension spine. Base metrics and fact metrics come back correct <em>side by side</em>, two
        fanning facts (the classic chasm: orders → items, orders → shipments) each aggregate at
        their own grain, and a group missing from one fact shows blank for that fact rather than
        vanishing. <strong>Period-over-period composes with the plan</strong> — the comparison
        builds the whole plan twice, current and shifted, and stitches them with the same{" "}
        <C>_prev</C>/<C>_change</C>/<C>_pct_change</C> columns as a single-pass comparison. And a{" "}
        <strong>dimension from a fanning table</strong> groups base metrics too, when the model
        declares a primary key: the base branch deduplicates by the key — each source row counts
        once per distinct dimension combination it relates to, the standard related-table
        attribution. An <C>INNER</C> fanning join resolves too: INNER both multiplies and{" "}
        <em>filters</em> (a source row with no match vanishes), so the branch that reads the fanning
        table keeps the real join while every other branch — and the spine — keeps the filter as a
        correlated <C>EXISTS</C> instead. The scope holds everywhere; the multiplication stays
        contained. What the plan cannot prove still <strong>refuses</strong> with the reason: an
        unqualified column (no branch may guess its table), a bare <C>count</C>, a metric reading
        two facts at once, dimensions from two different fanning tables, a fanning-table dimension
        without a declared primary key, a duplicate-sensitive metric reading a different fact than
        the dimensions group by, and a lookup chained through a fanning join. Models saved before
        cardinality existed keep compiling unchanged — Validate measures them instead.
      </P>
      <Callout kind="why">
        Measured on a two-order fixture: orders A (100) and B (50), where A has three line items.
        Joined to the items table, <C>SUM(orders.amount)</C> returns 350 against a truth of 150 — no
        error, no caveat. Once the join declares <C>one_to_many</C>, the same query compiles to a
        per-fact plan and returns 150 — with the line-item metrics right beside it, also correct.
      </Callout>

      <NextPrev current="/docs/semantics/modelling" />
    </>
  );
}
