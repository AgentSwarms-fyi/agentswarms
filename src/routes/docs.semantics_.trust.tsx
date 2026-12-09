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
  P,
  Prereqs,
  Shot,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/semantics_/trust")({
  head: () => ({
    meta: [
      { title: "Making metrics trustworthy — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Trust checks on grain, measurement and assertions; relative dates, period filters and fiscal calendars; rollups, parameters, hierarchies and period-over-period; and what an agent is shown of a model.",
      },
      { property: "og:title", content: "Making metrics trustworthy — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Trust checks, time, rollups, parameters and what agents see.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/semantics/trust" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/semantics/trust" }],
  }),
  component: SemanticsTrustPage,
});

function SemanticsTrustPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Making metrics trustworthy"
        description="Trust checks on grain, measurement and assertions; relative dates, period filters and fiscal calendars; rollups, parameters, hierarchies and period-over-period; and what an agent is shown of a model."
      />
      <P>
        Part of the <DocLink to="/docs/semantics">Semantic Layer</DocLink> guide. The checks and
        conventions that make one number the right number.
      </P>

      <H2 id="trust-checks-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A semantic model with a metric and a time dimension (
            <DocLink to="/docs/semantics/modelling">Modelling a source</DocLink>), over a source
            that still answers: <strong>Validate</strong> and every assertion run against the live
            table, not a saved copy.
          </>,
          <>
            For an assertion, a number you trust from somewhere else, such as last quarter&apos;s
            figure in the board pack. <strong>Pin current value</strong> records what the model says
            today, which is only as right as the model.
          </>,
          <>
            For a calendar month arithmetic cannot express (4-4-5, 13 periods, ISO weeks), a
            calendar table with one row per day, named on the model&apos;s <strong>Source</strong>{" "}
            tab. A fiscal year that starts in another month needs only that month.
          </>,
          <>
            For a rollup, the pre-aggregated table already built, by a pipeline, a SQL model or a
            materialized view: a model points at it and never fills it.
          </>,
        ]}
      />

      <H2 id="trust">Trust checks — grain, measurement, assertions</H2>
      <P>
        A model can declare its <strong>primary key</strong> — the column that identifies one row of
        the source, i.e. the model's grain. <strong>Validate</strong> doesn't trust any of these
        declarations: it <em>measures</em> them. It counts the source rows, re-counts after each
        join cumulatively, and compares the result to the declared cardinality — an undeclared join
        that fans out in the data, or a &ldquo;lookup&rdquo; that actually multiplies rows, is
        reported with the real row counts. The primary key is checked for uniqueness (
        <C>COUNT(*)</C> vs <C>COUNT(DISTINCT key)</C>), and with a key declared the join measurement
        also catches fan-out an <C>INNER</C> join's dropped rows would hide from a bare row count.
      </P>

      <Shot
        src="/docs-shots/semantics/validated.png"
        alt="The SaaS Sales model after Validate: a green Validated badge beside the Draft status in the model's header, over the Fields tab's dimensions with their SQL expressions and types"
        width={752}
        height={420}
        caption="The SaaS Sales sample after Validate. The message that came with it read: All 23 checks pass — fields run, joins and grain measure as declared. Sampled values for 2 dimension(s) — save to persist them for agents. A failed check is listed under the header instead."
      />
      <P>
        <strong>Assertions</strong> pin the numbers a model must keep producing: a metric, a set of
        absolute filters, and the expected value (with an optional tolerance). Every Validate
        re-computes each one against the live backend and fails if the number moved — the difference
        between &ldquo;the SQL still runs&rdquo; and &ldquo;revenue still means what the board was
        told&rdquo;. Relative date windows are refused in assertion filters, because a pin on
        &ldquo;ytd&rdquo; would go stale by itself; pin an explicit date range instead. The editor's{" "}
        <strong>Pin current value</strong> button records what the model computes today — confirm
        the number against a trusted reference before relying on it.
      </P>

      <H3 id="relative-dates">Relative date filters</H3>
      <P>
        Prefer these to hard-coded dates: they resolve against today every time the query runs, so a
        dashboard never needs editing as time passes. <C>last_n_days</C> (with the number of days as
        the value), <C>this_month</C>, <C>last_month</C>, <C>this_quarter</C>, <C>last_quarter</C>{" "}
        and <C>ytd</C>. They apply only to a <strong>time</strong> dimension, and compare the raw
        date rather than a rollup bucket — so &ldquo;last 30 days&rdquo; grouped by month still
        means 30 days. Windows are half-open and computed in UTC, and the runner shows the exact
        dates each one resolves to.
      </P>

      <H3 id="period-filters">Filtering a time dimension to a period</H3>
      <P>
        A <strong>time</strong> dimension filtered to a year, quarter or month (<C>2023</C>,{" "}
        <C>2023-Q2</C>, <C>2023-07</C>) means every day in that period, whatever grain the query
        groups by. It compiles to the same half-open range over the raw date: <C>=</C> keeps the
        period, <C>!=</C> drops it, <C>&gt;=</C> and <C>&lt;</C> start from its first day,{" "}
        <C>&gt;</C> and <C>&lt;=</C> from the day after it ends, and <C>in</C> takes a list of
        periods. A whole date compares as written, and under a <strong>fiscal</strong> grain the
        value is the fiscal year the query groups by.
      </P>

      <H3 id="fiscal">Fiscal calendars</H3>
      <P>
        A model can declare the month its <strong>fiscal year starts</strong> (Source tab). That
        unlocks two extra rollups — <C>fiscal_year</C> and <C>fiscal_quarter</C> — and five extra
        windows: <C>this_fiscal_year</C>, <C>last_fiscal_year</C>, <C>this_fiscal_quarter</C>,{" "}
        <C>last_fiscal_quarter</C> and <C>fiscal_ytd</C>. A fiscal year is named by the calendar
        year it <strong>ends</strong> in — with a July start, July 2025 opens FY&nbsp;2026 — and the
        buckets come back as sortable <em>numbers</em>: <C>2026</C> for a year, <C>20261</C> for
        FY2026&nbsp;Q1, so they order correctly in every engine and chart without per-dialect date
        formatting. With no fiscal start configured (or January), the fiscal vocabulary still works
        and simply equals its calendar counterparts.
      </P>
      <Callout kind="why">
        The windows are computed here and compiled as literal date ranges, so they run everywhere —
        but fiscal <em>rollups</em> need date arithmetic in SQL, which the AlaSQL escape hatch does
        not have. Fiscal grains refuse on <C>LOCAL_ENGINE=alasql</C> with that message rather than
        bucketing into the wrong year.
      </Callout>
      <P>
        Calendars month arithmetic cannot express — retail <strong>4-4-5</strong>, 13-period,
        ISO-week years — are declared as a <strong>fiscal calendar table</strong> instead (Source
        tab): one row per day, mapping the day to each grain&apos;s period via a{" "}
        <em>sequence number</em> (a dense integer that steps by one per period, across year
        boundaries) and the period&apos;s <em>start date</em>. That unlocks two further rollups —{" "}
        <C>fiscal_period</C> and <C>fiscal_week</C> — and two further windows,{" "}
        <C>this_fiscal_period</C> and <C>last_fiscal_period</C>; the year/quarter vocabulary now
        resolves against the table too, so a 53-week year is honoured exactly. Buckets come back as
        the period&apos;s <em>start date</em>, and comparisons step the <em>sequence</em> — which is
        what makes &ldquo;vs previous period&rdquo; exact when a 4-week period follows a 5-week one,
        across year boundaries included. <C>yoy</C> is allowed only where the step is provably
        constant (a year is one year back, a quarter four quarters); a fiscal year holds no fixed
        number of periods or weeks, so those refuse with the reason rather than guess. Declaring a
        calendar table replaces the start-month setting — two sources of truth for the same fiscal
        year would disagree quietly, so the model refuses both at once.
      </P>
      <Callout kind="why" title="A dirty calendar cannot multiply your numbers">
        The calendar joins as a grouped derived table — one row per day <em>by construction</em> —
        so duplicate day rows can mislabel those days but can never fan out a metric. Validate
        measures the rest: one row per day, no coverage gaps, coverage through today, and sequences
        whose start dates actually increase — each reported with counts, none of it trusted.
      </Callout>

      <H3 id="rollups">Rollups — aggregate awareness</H3>
      <P>
        A model can declare up to five <strong>rollups</strong>: pre-aggregated tables mapping its
        dimensions and metrics onto their columns (Source tab). A query is answered by the first
        rollup that can <em>provably</em> answer it — every requested metric mapped and
        re-aggregatable (<C>sum</C> of sums, <C>count</C> as a sum of pre-counts, <C>min</C>/
        <C>max</C> of themselves), every grouped <em>and filtered</em> dimension present, and time
        grains served by the stored grain (a <C>month</C> store answers month/quarter/year;{" "}
        <C>day</C> answers everything; nothing serves a finer grain). <C>avg</C> never routes — an
        avg of avgs answers a different question, so store sum and count and derive the ratio — and{" "}
        <C>count_distinct</C> never routes. Anything unprovable falls back to the source table, and
        a routed query <strong>says which table answered</strong>: a leading comment in its compiled
        SQL and a banner on the result. Validate measures every mapped metric&apos;s total on the
        rollup AND the source, so a stale rollup is a reported drift with both numbers, never a
        quietly different dashboard.
      </P>

      <H3 id="parameters">Parameters — governed what-ifs</H3>
      <P>
        A model can declare named <strong>parameters</strong> its SQL fragments reference as{" "}
        <C>{"{{name}}"}</C> tokens — a commission rate, a materiality floor, a status filter.
        Callers (the runner, agents via <C>metric_query</C>, dashboards) may override them per
        query; every parameter <strong>must carry a default</strong>, because Validate, assertions
        and scheduled refreshes compile without a caller and a parameter that breaks unattended
        compiles is a footgun, not a feature. Values substitute as <em>literals</em> — numbers must
        parse, strings are escaped like any other literal — and a query naming an undeclared
        parameter, or a fragment referencing one the model never declared, is refused with the
        declared list. Join <C>ON</C> conditions cannot use parameters: a parameterised join would
        change the query graph per caller, and every cardinality declaration and measured probe
        would be describing a different query. A dashboard widget <strong>pins</strong> the
        overrides it was built with: Add to dashboard stores the runner&apos;s values on the widget,
        the scheduled refresh re-runs with exactly those values rather than reverting to the
        defaults, and the widget&apos;s <strong>Parameters…</strong> menu edits the pinned values —
        saving re-runs the governed query immediately, so the stored SQL, rows and parameters always
        tell one story.
      </P>
      <Code lang="Metric SQL">{`-- metric big_sales, with parameter {{min_amount}} (number, default 100)
SUM(CASE WHEN amount >= {{min_amount}} THEN amount ELSE 0 END)`}</Code>
      <P>
        You don&apos;t have to type these names. Each dimension&apos;s and metric&apos;s SQL field
        on the Fields tab has an <strong>Insert</strong> menu that lists the source&apos;s columns
        and the declared parameters. In a derived metric&apos;s formula it lists the other metrics,
        as <C>{"{metric_name}"}</C>. Whatever you pick goes in at the cursor, spelled the way the
        compiler reads it.
      </P>

      <H3 id="hierarchies">Hierarchies — declared drill paths</H3>
      <P>
        A <strong>hierarchy</strong> is an ordered drill path over existing dimensions —{" "}
        <C>geo: region → subregion → city</C> — declared once on the model. Agents see it in the
        catalog, so &ldquo;break that down&rdquo; has a governed next level instead of a guess, and
        the answer to &ldquo;drill into EMEA&rdquo; is the same path everyone else drills. Levels
        must name real dimensions on the model (2–6 of them, broadest first); a level that is not a
        dimension, or appears twice, is refused at save with the list of what exists.
      </P>

      <H3 id="compare">Period-over-period</H3>
      <P>
        Set <C>compare</C> to <C>yoy</C>, <C>mom</C> or <C>prior_period</C> and every metric gains{" "}
        <C>_prev</C>, <C>_change</C> and <C>_pct_change</C> (a fraction — <C>0.25</C> is +25%). It
        needs exactly one time dimension with a grain: that is the axis being compared.{" "}
        <C>prior_period</C> steps back one unit of that grain, <C>mom</C> one month and <C>yoy</C>{" "}
        one year whatever the grain.
      </P>
      <P>
        Three behaviours worth knowing. A period with <strong>no predecessor</strong> — the first in
        the series, or a gap in the data — shows blank rather than being dropped from the result.{" "}
        <C>_pct_change</C> is <strong>blank when the earlier value was zero</strong>, because a
        change from nothing is not a percentage. And any date filter you set{" "}
        <strong>moves with the comparison</strong>, so filtering to this year still compares against
        last year rather than against nothing.
      </P>
      <P>
        Not available on the AlaSQL escape hatch (<C>LOCAL_ENGINE=alasql</C>), which has neither
        CTEs nor date arithmetic — the compiler refuses with that message rather than emitting SQL
        it cannot run.
      </P>
      <Code lang="Compiled preview">{`WITH semantic_cur AS (…), semantic_prev AS (… shifted one year …)
SELECT semantic_cur."month",
       semantic_cur."net_revenue",
       semantic_prev."net_revenue"                                    AS "net_revenue_prev",
       (semantic_cur."net_revenue" - semantic_prev."net_revenue")     AS "net_revenue_change",
       CASE WHEN semantic_prev."net_revenue" = 0 THEN NULL
            ELSE (semantic_cur."net_revenue" - semantic_prev."net_revenue")
                 * 1.0 / semantic_prev."net_revenue" END              AS "net_revenue_pct_change"
FROM   semantic_cur
LEFT JOIN semantic_prev ON semantic_cur."month" IS NOT DISTINCT FROM semantic_prev."month"`}</Code>

      <H3 id="agent-catalog">What the agent sees — synonyms, values, honest sizes</H3>
      <P>
        The catalog injected into <C>metric_query</C> carries each field&apos;s{" "}
        <strong>description</strong>, each metric&apos;s <strong>governed formula</strong> (
        <C>revenue = SUM(amount)</C>), its <strong>synonyms</strong> (add them per field in the
        editor — <C>aka: turnover, GMV</C>) and <strong>sampled values</strong> for low-cardinality
        categorical dimensions (<C>values: AMER|APAC|EMEA</C>, measured by Validate — a dimension
        with more than 8 distinct values lists none, because a partial list reads as a complete
        one). Synonyms are also <strong>resolved server-side</strong>: a query for
        &ldquo;turnover&rdquo; maps to <C>revenue</C> with a disclosed note, and an ambiguous
        synonym refuses rather than guessing. Unknown names refuse <em>listing what exists</em>, and
        a result larger than the tool&apos;s 50-row cap says{" "}
        <em>&ldquo;first 50 row(s) of a LARGER result&rdquo;</em> instead of a silent partial list.
      </P>

      <NextPrev current="/docs/semantics/trust" />
    </>
  );
}
