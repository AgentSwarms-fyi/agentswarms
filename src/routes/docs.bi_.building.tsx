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

export const Route = createFileRoute("/docs/bi_/building")({
  head: () => ({
    meta: [
      { title: "Building a dashboard — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Building a dashboard: generating one, generating from a governed model, building a visual from fields with filters and calculated fields, how a widget gets its data, and what its query takes.",
      },
      { property: "og:title", content: "Building a dashboard — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Generate, build from fields, and how widgets get data.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/bi/building" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/bi/building" }],
  }),
  component: BiBuildingPage,
});

function BiBuildingPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Building a dashboard"
        description="Building a dashboard: generating one, generating from a governed model, building a visual from fields with filters and calculated fields, how a widget gets its data, and what its query takes."
      />
      <P>
        Part of the <DocLink to="/docs/bi">BI Workspace</DocLink> guide. From an empty dashboard to
        widgets on real data.
      </P>

      <H2 id="building-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            Data to chart: a table in <DocLink to="/docs/data">Data Catalog &amp; SQL</DocLink> (an
            upload, or a sample such as <C>saas_sales</C>), a{" "}
            <DocLink to="/docs/data/connections">warehouse connection</DocLink>, or a published{" "}
            <DocLink to="/docs/semantics">semantic model</DocLink> for governed metrics.
          </>,
          <>
            For the AI analyst and <strong>Generate entire dashboard</strong>, a model you can use,
            set up under <DocLink to="/docs/models">Models &amp; providers</DocLink>.
          </>,
          <>
            Only the person who created a dashboard edits it. Anyone it is shared with sees it
            read-only, without the editing toolbar.
          </>,
        ]}
      />

      <H2 id="build">Building a dashboard</H2>
      <Steps
        items={[
          {
            title: "Create the project",
            body: "On BI Workspace, Projects tab, select New BI project. Enter a Name (required, such as Q3 Revenue Overview) and, if you like, a Description of what it tracks and who it is for, then Create project. The editor opens on an empty first page. A new project is yours alone and in no folder: the card's Move button puts it in a workspace or a folder, and, once your organisation has workspaces, Promote publishes a governed copy into one, which promoting again brings up to date (see Versioning and promotion on the Sharing and publishing page).",
          },
          {
            title: "Add a chart",
            body: "Select + Chart. The pane on the right opens on Build a chart: pick the visual, then the Data source (Local datasets (Data Catalog), Governed metrics (Semantic Layer), or one of your warehouse connections), and click fields to group and add up — it writes the query, picks the chart and names it (see Build a visual from fields below). Or switch to SQL and write the query yourself. Until the visual can be added, the line under Add to dashboard says what is still missing: a query to run, the columns to chart, or the title.",
          },
          {
            title: "Or ask for one",
            body: "Select AI analyst, in the toolbar or as the pane's second tab, and ask a business question. It writes and runs the SQL, picks a chart and explains the result; Insert into dashboard puts the answer on the page. Read the SQL it wrote before trusting the chart.",
          },
          {
            title: "Or generate the whole dashboard",
            body: "Generate entire dashboard reads one table, or a governed model, and proposes a set of visuals with an executive summary. You pick which to build (see the fields below).",
          },
          {
            title: "Add text and pictures",
            body: "Text adds a heading or a note; Image adds a logo or a picture.",
          },
          {
            title: "Arrange it, then share it",
            body: "Drag a widget by its title strip to move it, and by its bottom-right corner to resize it, on a 12-column grid; the others make room as you drag. Changes save as you go, and the dot beside Saved turns amber while a save is under way. Then Publish & share: Public link lets anyone with the link view it read-only, and Share with groups gives signed-in people access (see Sharing, alerts and publishing).",
          },
        ]}
      />
      <P>
        On a phone the dashboard is one column in reading order, and widgets cannot be dragged. You
        can also send a chart straight from the SQL workbench with <strong>Add to dashboard</strong>{" "}
        once a query returns something worth keeping.
      </P>

      <H3 id="ai-analyst-pane">The AI analyst pane</H3>
      <FieldList
        items={[
          {
            name: "Data source",
            body: "Where the questions are answered: Local datasets (Data Catalog) or one of your warehouse connections. Governed metrics are offered on Build a chart only.",
            default: "Local datasets (Data Catalog)",
          },
          {
            name: "AI model",
            body: "The model that writes the SQL and the explanation. Shown when the dashboard lets you choose one.",
          },
          {
            name: "Tables to analyse",
            body: "Limits which tables the analyst may read. Leave it empty to let it use every table in the source.",
            default: "All tables",
          },
          {
            name: "Knowledge documents",
            body: "Documents from your knowledge bases to read beside the data, so an answer can cite a policy or a contract as well as the numbers. Only documents with text content are listed.",
            default: "None — structured data only",
            limits: "Up to 6 per question",
          },
        ]}
      />

      <H3 id="generate-fields">Generate entire dashboard</H3>
      <FieldList
        items={[
          {
            name: "Source",
            body: "Table, or Governed metrics when a semantic model is available. A governed source builds every widget from the model's certified metrics; the AI chooses which to show, never how they are calculated (see Generate a dashboard from a governed model below).",
            default: "Table",
          },
          {
            name: "The table, or the model",
            body: "With Table: the connection (shown when you have warehouses as well as local datasets), then the table, listed with its row count when that is known. A warehouse table is queried live; nothing is copied into the app. With Governed metrics: the model, listed with its number of metrics.",
            required: true,
          },
          {
            name: "Focus (optional)",
            body: "Steers the suggestions. Leave it blank to cover the whole table.",
            example: "revenue and retention by plan",
          },
          {
            name: "AI model",
            body: "The model that reads the table and plans the visuals. Shown when the dashboard lets you choose one.",
          },
        ]}
      />
      <P>
        <strong>Analyze &amp; suggest widgets</strong> reads the table&apos;s structure (or the
        model&apos;s metrics) and returns an executive summary and a list of proposed visuals, each
        with its chart type and the reason it was chosen. Untick any you do not want, or use{" "}
        <strong>Select all</strong> and <strong>Clear all</strong>, then{" "}
        <strong>Generate N widgets</strong>. Each one shows a tick when it is built, or a cross with
        the reason it could not be. <strong>Back</strong> returns to the fields without losing them.
      </P>

      <P>
        Generated from a table with a date, the headline KPIs compare periods — the latest month
        against the one before, with a trend line — and the plan can include narratives: the top
        regions, the change since last month, the next month&apos;s forecast. Each is shaped from
        the columns the query actually returned, so a plan the data cannot carry falls back to the
        chart the model picked rather than an empty frame.
      </P>

      <Shot
        src="/docs-shots/bi/generate.png"
        alt="The Generate dashboard with AI dialog: Source set to Table, Local & prepared datasets, the table world_health_indicators, a Focus of life expectancy against health spending, by region, the AI model pickers and an Analyze & suggest widgets button"
        width={512}
        height={478}
        caption="Generate entire dashboard on the Global Health Outcomes sample. The focus is optional; Analyze & suggest widgets returns visuals to choose from, and nothing is added until you pick them."
      />

      <H3 id="generate-every-visual">Which visuals the AI can choose</H3>
      <P>
        Four things ask a model for a chart: <strong>Generate entire dashboard</strong>, the{" "}
        <DocLink to="/docs/bi/analyst#ai-analyst">AI Analyst</DocLink>,{" "}
        <DocLink to="/docs/playground">Visual BI in chat</DocLink> and the chat of an embedded
        agent. All four choose from the same list: every visual in the builder&apos;s picker except
        Controls and Ontology, which draw the dashboard&apos;s parameters and the ontology rather
        than a query&apos;s rows. That includes pareto, calendar, small multiples, pictogram, radial
        bars, start → finish, rank over time, point maps, pins on a road, cards, maps of countries
        and US states, combos and pivots with several measures, KPIs that compare periods and
        narratives. The options come with them: parts as shares of 100%, a moving average, a zoom
        bar, a log scale, names at line ends, a treemap coloured by a second measure and the
        legend&apos;s place.
      </P>
      <P>
        The dashboard planner names each visual before any SQL exists, so it is told the shape of
        result each one needs and phrases the question to match: a calendar asks for the measure per
        day over the last year at most, small multiples for the measure for each value of a second
        category, a combo for two or more measures, rank over time for each item&apos;s rank. A
        point map is proposed only when the table has latitude and longitude, and a map only when a
        column holds countries or US states. The review list shows each planned visual under the
        picker&apos;s own name and icon.
      </P>
      <P>
        Every query is asked to return <strong>long</strong> rows, one per group with each measure
        in its own column. A result too tall to keep is bucketed into coarser groups (weeks or
        months instead of days), never spread across columns: a year of days once came back as 31
        day columns per month, which no chart can draw. The AI Analyst keeps 50 rows of a step shown
        as a table and up to 400 of a step drawn as a chart, so a calendar it was asked for covers a
        year of days. Its checks and findings are worked out from the whole result, up to 5,000
        rows, and print figures as people read them (474,150.48 rather than 474150.4844).
      </P>
      <P>
        The AI Analyst is told today&apos;s date and, for local datasets, the earliest and latest
        value of each date column, so &ldquo;the latest year&rdquo; means the newest year the data
        holds and &ldquo;this year&rdquo; counts back from today. Each visual a question names is
        given its own step and lands on the step that computes it, matched by what the visual is of
        rather than by position, and the findings name any visual no step was drawn as. The
        self-check never rewrites a step for a LIMIT that cut nothing: when fewer rows came back
        than the LIMIT allows, the original result, its order and its governed status stand. When a
        correction does run, the step&apos;s note ends with what the corrected query returned, so a
        cut the correction cured is no longer reported as one.
      </P>
      <P>
        What a model returns is read before anything is drawn. Its word for a visual is mapped onto
        the one that draws it (&ldquo;donut&rdquo; is a pie, &ldquo;choropleth&rdquo; a map,
        &ldquo;pivot table&rdquo; a matrix). A setting whose value the chart does not read is
        dropped, and a type no chart draws becomes a line over a date or bars by a category. When
        the chart step draws something other than the planned visual and the columns that came back
        can carry the plan, the dashboard builds the planned one. And the columns every chart names
        are checked against the rows, as described in{" "}
        <DocLink to="/docs/bi/interactive#chart-fields">A chart names its columns</DocLink>.
      </P>

      <H3 id="generate-governed">Generate a dashboard from a governed model</H3>
      <P>
        <strong>Generate dashboard with AI</strong> offers two sources: your <strong>tables</strong>
        , or a <DocLink to="/docs/semantics">semantic model</DocLink>. Choosing a model governs the
        whole dashboard.
      </P>
      <P>
        On the governed path the planner is shown the model&apos;s <em>declared</em> metrics and
        dimensions — deliberately not the physical tables or columns, because showing it the schema
        invites it to reach past the layer this path exists to enforce. It picks names from that
        vocabulary and the compiler turns each choice into SQL. So the worst a bad suggestion can do
        is ask a well-formed question nobody wanted, rather than compute a number nobody defined.
      </P>
      <P>
        Everything it returns is checked before it reaches the compiler: an undeclared metric or
        dimension, a time grain on something that is not a time, a rollup the compiler does not
        know, a chart shape that cannot render what it was given, or a duplicate query wearing a
        second name. Each is <strong>refused with a reason naming the offending item</strong>, and
        the rejections are shown in the dialog rather than swallowed — a generate that proposed
        twelve and built nine has to say which three it lost.
      </P>
      <P>
        A governed widget can be any visual that a query of metrics by dimensions fills: KPIs (a
        lone time dimension makes one that compares periods), gauges, narratives, bars, lines,
        areas, stacked bars, combos, scatters, pies, roses, funnels, radial bars, treemaps (a second
        metric colours the tiles), paretos, pictograms, waterfalls, word clouds, maps, calendars
        (always rolled up by the day), radars, heatmaps, sankeys, small multiples, pivots with up to
        three dimensions and four metrics, and tables. Each is held to the dimensions and metrics it
        draws, so a pie with two metrics or a calendar over a region is refused with the reason. A
        time axis is asked for oldest first, and keeps that order when the widget refreshes (a
        governed query has no order of its own); a calendar takes the latest 400 days. Box plots,
        bar races, rank over time, start → finish, point maps, pins on a road and cards need columns
        a governed query does not return. The builder&apos;s governed metric source takes the same
        visuals.
      </P>
      <Callout kind="info" title="Metrics only, chosen once">
        The source is picked at the dialog, not per widget. Mixing governed and ungoverned visuals
        would let an ungoverned chart hide among certified ones on a dashboard whose whole claim is
        that its numbers are defined. Questions the semantic model cannot express are simply not
        asked.
      </Callout>

      <H2 id="fields">Build a visual from fields</H2>
      <P>
        The builder opens in <strong>Fields</strong> mode. Pick a table and click the fields you
        want; it writes the query for you — the grouping, the aggregation, the date period, the sort
        and the limit — runs it over the <strong>whole table</strong> as you click, picks the chart
        that reads best and names it. The query it wrote is always one click away, and{" "}
        <strong>Edit as SQL</strong> carries it into the SQL editor when you need something fields
        cannot say. <strong>SQL</strong> mode, beside Fields at the top of the pane, is the
        hand-written path it has always been.
      </P>
      <Steps
        items={[
          {
            title: "Pick a table",
            body: "The field list shows each column with its kind: a number, a date or text. Kinds come from the column's declared type and a 50-row sample, so a text column of dates such as 11/9/2024 is a date, and a numeric id such as Customer ID, order_id or zip_code is text — it labels rows, it is not something to add up, even where the table stores it as a number. The table picker searches as you type, on any part of the name, and shows each table's column count; Search fields narrows a long field list.",
          },
          {
            title: "Click fields",
            body: "Clicking a field puts it where it usually belongs: text and dates go to Group by (dates by month), numbers go to Values as a Sum. The small Group and Value buttons on each row put it in the other place. Number of rows, at the top of the list, counts the rows in each group.",
          },
          {
            title: "Adjust each chip",
            body: "A value's menu sets its aggregation — Sum, Average, Min, Max, Count or Count distinct; a number starts as Sum, and text and dates, which can only be counted, start as Count distinct. A date's menu sets its period — Year, Quarter, Month, Week or Day. × removes the chip.",
          },
          {
            title: "Filter, sort, keep the top",
            body: "A filter is a field, a condition and a value. Sort orders the groups by their first value, largest first, or by their label. Show top keeps the first N groups after sorting. A grouped date runs in time order instead, and Show top becomes Show latest: 12 means the latest 12 periods, still drawn oldest first.",
          },
          {
            title: "Check it and add it",
            body: "The preview, the chart and the title follow every click. Change the chart type or the title and your choice sticks. Add to dashboard saves the visual with its fields, so editing it later opens Fields mode with the same picks.",
          },
        ]}
      />
      <Table
        headers={["Your fields", "The chart it starts as"]}
        rows={[
          ["Values only, nothing grouped", "KPI — one number"],
          ["A date grouped by a period, with values", "Line"],
          ["One text field, with values", "Bar"],
          ["Two text fields and one value", "Stacked column — the second field is the series"],
          ["Groups only, no values", "Table"],
        ]}
      />
      <P>
        Picking another type keeps the fields and reassigns them: the bar&apos;s category becomes
        the pie&apos;s slices, a KPI takes the grouped date as its period, a narrative ranks by the
        first value, a combo draws the second value as its line and each further value as bars, and
        a pivot nests every value under each column. On bar, line, area and radar charts, every
        further value becomes its own series (see <a href="#fields-more">More values</a>).
      </P>
      <Callout kind="why" title="Why not just pick a table and chart its rows?">
        Picking a table used to write <C>SELECT * … LIMIT 50</C> and leave the grouping to you. A
        chart over that sums fifty arbitrary rows: Sales by Region drew the first fifty orders, not
        each region&apos;s total, and nothing on the chart said so. Fields write the aggregation
        into the query, so the engine adds up every row and the chart receives one row per group.
      </Callout>

      <H3 id="fields-filters">Filter conditions</H3>
      <Table
        headers={["Condition", "Value", "Example"]}
        rows={[
          [
            "is one of / is not one of",
            "One or more values, comma-separated",
            "Region · is one of · EMEA, AMER",
          ],
          ["= ≠ > ≥ < ≤", "One value", "Discount · > · 0"],
          [
            "between",
            "Two values, comma-separated; both ends included",
            "Sales · between · 10, 500",
          ],
          [
            "contains",
            "Text found anywhere in the value, ignoring case",
            "Customer · contains · energy",
          ],
          ["is not empty", "None — drops NULLs, and empty text too", "Industry · is not empty"],
        ]}
      />
      <P>
        A number field takes numbers only. A date field takes an ISO date (<C>2025-01-31</C>, with
        an optional time) or a date written the way the column writes it (<C>1/31/2025</C> for a
        column of <C>m/d/yyyy</C> text), and compares dates as dates — so 11/30/2024 is before
        1/2/2025 even though, as text, it sorts after it.
      </P>

      <H3 id="fields-calc">Calculated fields</H3>
      <P>
        <strong>Calculated field</strong>, above the field list, adds a field of your own: a name
        and an expression over the table&apos;s columns, in the source&apos;s own SQL. Quote column
        names that have spaces. Leave <em>It aggregates by itself</em> ticked when the expression
        contains its own <C>SUM</C>, <C>AVG</C> or <C>COUNT</C> — it is then used as a value exactly
        as written, and cannot be grouped by. Untick it for a per-row expression, such as{" "}
        <C>{`"Sales" - "Profit"`}</C>, which then behaves like any other column: summed and averaged
        if it is a number, grouped by if it is text. A calculated field lives with the visual; it
        runs inside the same read-only query, and an expression containing <C>;</C> is refused.
      </P>

      <H3 id="fields-more">More values, column titles and totals</H3>
      <FieldList
        items={[
          {
            name: "More values (each its own series)",
            body: "Bar, line, area and radar charts without a Series field draw each further value as its own series — Sales and Profit by month as two lines. A combo draws each as bars or a line (see Combos with several measures), and a pivot gives each its own column under every column heading (see Pivots with several measures). Fields mode fills it from Values; in SQL mode you pick the extra number columns here. On a radar each value is a spoke and each category a polygon, and each spoke is on its own scale: its largest value reaches the rim, so sales in millions and quantity in units share one chart, and the tooltip gives the actual figures. A negative value sits at the centre. Stacked columns and bars stack a Series field instead, because values that overlap — profit is part of sales — would stack into a total that means nothing.",
          },
          {
            name: "Column title",
            body: "Each table column's style button in Column formats sets the heading the table shows, so distinct_customer can read Customers. The column keeps its name in the query, in filters and in exports of the data.",
          },
          {
            name: "Totals row",
            body: "On by default. Turn it off where adding the column up means nothing, such as distinct counts. Columns formatted as Percent, and columns whose names mark them as averages, rates or margins (avg_profit, margin, conversion_rate, Attrition Pct, onTimePct, Win %, credit_rating), are never totalled either way. Nor is a column the widget's own query computes with AVG, MEDIAN, MIN, MAX, a distinct count or a ratio of two totals, whatever it is called: ROUND(AVG(infant_mortality_per_1k), 1) AS \"Infant Mortality\" gets no total. A column the query only renames keeps what its old name says, so physicians_per_1k AS \"Physicians/1k\" is a rate. A shared or embedded dashboard reads these the same way without receiving the query. Some words name a rate as often as an amount (discount, tax, commission, churn, yield, growth, return): such a column is left out when every value is a fraction from -1 to 1, so discounts of 0.2 off each line get no total and a discount of $20 an order does. Likewise a word that can mean a rating or an amount (performance, engagement, satisfaction, quality, grade) is left out when every value is from 0 to 10, so performance scores of 2 to 4 out of 5 get no total and a post's 1,200 engagements do. Nor is a level counted at each date (headcount, balance, inventory, population, open tickets) when the same department or account appears at more than one date: one month's departments add up to the company's headcount, but a department's months count the same people again. Hires and exits happen within the month and are totalled. Nor are numbers that name or order things rather than measure them, judged by the column name's last word: ids, keys and codes (order_id, zip_code), positions, ranks, rounds, laps and grid slots (finish_position, fastest_lap), and the parts of a date (month, quarter, season). The plural is a count and is totalled: laps, days, hours. Years are recognised by their values too: a column named as one (year, season, order_year, fy, year_built) whose values are all whole numbers from 1000 to 9999. All of these print whole, 2026 and 12345 rather than 2.0k and 12.3k, unless you give the column a currency, percent or decimals format.",
          },
        ]}
      />

      <H3 id="fields-narratives">Suggested narratives</H3>
      <P>
        Under the preview, <strong>Suggested narratives</strong> lists the sentences the
        visual&apos;s rows support, already computed: with a date, the change since the period
        before, the next period&apos;s forecast (8 or more periods) and the latest anomaly (5 or
        more); with a category, the top and the bottom members. A sentence the data cannot carry is
        not offered. <strong>Add</strong> puts it on the dashboard as its own{" "}
        <DocLink to="/docs/bi/visuals" hash="ch-narrative">
          narrative
        </DocLink>{" "}
        visual over the same query, so it follows filters and refreshes like the chart beside it.
      </P>
      <P>
        The sentences are about the visual&apos;s own measure and category when it has them — a
        points chart gets sentences about points. A rank, a round, a sequence number or an id is
        never summed as if it were an amount, and a column of pictures, links or colours never names
        a row. A running total named as one (running, cumulative, ytd) is ranked by each item&apos;s
        latest value, and an average or rate by its average. For a running total whose name does not
        say so, such as <C>total_points</C>, set <strong>The measure is</strong> in the
        narrative&apos;s options.
      </P>

      <H3 id="fields-examples">Worked examples</H3>
      <P>
        Each example uses the sample table <C>saas_sales</C> — 9,994 orders of a software company
        from 99 customers, with Order Date, Region, Customer, Industry, Segment, Product, Sales,
        Quantity, Discount and Profit. The SQL shown is exactly what Fields mode writes for a local
        dataset.
      </P>
      <P>
        <strong>1. Sales by region.</strong> Click <strong>Region</strong>, then{" "}
        <strong>Sales</strong>. It becomes a bar chart titled <em>Sales by Region</em>, largest
        first.
      </P>
      <Code lang="sql">{`SELECT "Region" AS "region",
       SUM("Sales") AS "sales"
FROM "saas_sales"
GROUP BY "Region"
ORDER BY "sales" DESC
LIMIT 1000`}</Code>
      <P>
        <strong>2. Sales and profit by month.</strong> Click <strong>Order Date</strong> (grouped by
        month), <strong>Sales</strong> and <strong>Profit</strong>. It becomes a line chart with two
        lines, <em>Sales and Profit by month</em>. The sample stores its dates as text such as
        11/9/2024, so the query reads them in that format before bucketing; the months come back as{" "}
        <C>2024-11</C>, <C>2024-12</C> and so on, the labels KPIs and narratives read as periods.
        Set the chip to <strong>Quarter</strong> and they become <C>2024-Q4</C>; to{" "}
        <strong>Week</strong>, <C>2024-W45</C>.
      </P>
      <Code lang="sql">{`SELECT STRFTIME(TRY_STRPTIME(CAST("Order Date" AS VARCHAR), '%m/%d/%Y'), '%Y-%m') AS "order_date_month",
       SUM("Sales") AS "sales",
       SUM("Profit") AS "profit"
FROM "saas_sales"
GROUP BY STRFTIME(TRY_STRPTIME(CAST("Order Date" AS VARCHAR), '%m/%d/%Y'), '%Y-%m')
ORDER BY "order_date_month" ASC
LIMIT 1000`}</Code>
      <P>
        <strong>3. This month against last month.</strong> Build example 2 with Sales alone and pick{" "}
        <strong>KPI</strong>. The grouped month becomes the KPI&apos;s date: the tile shows the
        latest month, its change against the month before and a trend line of the months behind it
        (see{" "}
        <DocLink to="/docs/bi/visuals" hash="kpi-periods">
          KPIs that compare periods
        </DocLink>
        ). Set <strong>Compare with</strong> to the same period last year for a year-on-year tile,
        and tick <strong>Lower is better</strong> for a cost.
      </P>
      <P>
        <strong>4. Top 10 customers in EMEA by profit.</strong> Click <strong>Customer</strong> and{" "}
        <strong>Profit</strong>, add the filter <em>Region · is one of · EMEA</em>, and set{" "}
        <strong>Show top</strong> to 10.
      </P>
      <Code lang="sql">{`SELECT "Customer" AS "customer",
       SUM("Profit") AS "profit"
FROM "saas_sales"
WHERE "Region" IN ('EMEA')
GROUP BY "Customer"
ORDER BY "profit" DESC
LIMIT 10`}</Code>
      <P>
        <strong>5. Margin by industry.</strong> Add the calculated field <C>Margin %</C> with the
        expression <C>{`100 * SUM("Profit") / SUM("Sales")`}</C>, leaving{" "}
        <em>It aggregates by itself</em> ticked. Click <strong>Industry</strong> and{" "}
        <strong>Margin %</strong>, then set the value format to <strong>Percent</strong>, which adds
        the % sign — the expression already multiplies by 100. Each industry&apos;s margin is its
        total profit over its total sales, not an average of each order&apos;s margin, which would
        weigh a $5 order the same as a $5,000 one. A margin returned as a ratio (0.14) prints as 14%
        under Percent too: the format reads the scale from the values, and the picker beside it says
        which (<em>0.14 → 14%</em> or <em>14 → 14%</em>) when the values cannot.
      </P>
      <Code lang="sql">{`SELECT "Industry" AS "industry",
       (100 * SUM("Profit") / SUM("Sales")) AS "margin"
FROM "saas_sales"
GROUP BY "Industry"
ORDER BY "margin" DESC
LIMIT 1000`}</Code>
      <P>
        <strong>6. A product table.</strong> Click <strong>Product</strong>, <strong>Sales</strong>,
        then <strong>Customer</strong> as a value — text is counted distinct — and{" "}
        <strong>Number of rows</strong>; pick <strong>Table</strong>. In Column formats, title the
        columns <em>Sales</em>, <em>Customers</em> and <em>Orders</em> (they arrive as Sales (Sum),
        Customer (Count distinct) and Number of rows), and turn <strong>Totals row</strong> off: a
        customer who bought several products is counted under each, so the Customers column adds up
        to 1,260 while the table has 99 customers.
      </P>
      <Code lang="sql">{`SELECT "Product" AS "product",
       SUM("Sales") AS "sales",
       COUNT(DISTINCT "Customer") AS "distinct_customer",
       COUNT(*) AS "rows"
FROM "saas_sales"
GROUP BY "Product"
ORDER BY "sales" DESC
LIMIT 1000`}</Code>
      <P>
        <strong>7. A headline sentence.</strong> With example 2 built,{" "}
        <strong>Suggested narratives</strong> offers the change in the latest month, the next
        month&apos;s forecast and the latest anomaly, each already written from the data. On the
        sample the change reads{" "}
        <em>Sales for Dec 2025 decreased by 19.5% (−21.9k) from 112.3k to 90.5k.</em> and the
        anomaly{" "}
        <em>
          The most recent anomaly was Nov 2025: sales was 112.3k, higher than the typical 39.8k.
        </em>{" "}
        Add one and it is recomputed whenever the dashboard&apos;s filters change its rows.
      </P>
      <Callout kind="warn" title="Refused, not guessed">
        Fields mode writes a query only when it can say what it means. Summing a text field (
        <em>Region is not a number — count it instead</em>), grouping by a calculated field that
        aggregates, a number field filtered by something that is not a number, a date filter that is
        not a date, and a filter or field the table no longer has are each refused with that reason
        under the fields, and nothing runs until it is fixed.
      </Callout>
      <Callout kind="info" title="Warehouses write their own SQL">
        On a warehouse the same picks write that warehouse&apos;s SQL — its identifier quoting
        (backticks on BigQuery, MySQL and Databricks), its string escapes and its own date
        truncation, so a month is the month&apos;s first day rather than a <C>2026-07</C> label.
        Local datasets run on DuckDB, in the browser for the preview and on the server for scheduled
        refreshes. A server set to <C>LOCAL_ENGINE=alasql</C> cannot run DuckDB&apos;s date
        functions; build those visuals in SQL mode.
      </Callout>

      <H2 id="data-mode">How a widget gets its data</H2>
      <P>
        Every chart widget stores the SQL it ran and a <strong>snapshot</strong> of the rows that
        came back. Which of those a viewer sees depends on the widget's data mode, and the
        difference decides freshness, cost, and — in one case worth reading carefully — whether the
        number is right.
      </P>
      <Table
        headers={["Mode", "What happens at view time", "Use it when"]}
        rows={[
          [
            <>
              <strong key="i">Import</strong> (default)
            </>,
            "The stored snapshot renders. No query runs, nothing touches your warehouse, load is instant.",
            "Almost always. Pair it with a refresh schedule.",
          ],
          [
            <strong key="d">Direct</strong>,
            "The widget's SQL re-runs against the warehouse on every view, for the current truth.",
            "A number that must be live, on a dashboard few people open.",
          ],
        ]}
      />
      <Callout kind="info" title="Published and embedded dashboards always render the snapshot">
        Direct mode applies to the editor and to signed-in viewers. A{" "}
        <DocLink to="/docs/embedding">public share or embed</DocLink> renders the stored snapshot
        whatever the widget's mode says — otherwise every anonymous visitor would be a live query
        against your warehouse. So on a published dashboard, the refresh schedule <em>is</em> the
        freshness, and each widget shows when it was last computed.
      </Callout>

      <H3 id="combine-rows">Rows that share a bar or a period</H3>
      <P>
        A chart draws one bar, slice or point per category, and a KPI tile or a period narrative one
        value per period. When the rows hold more than one value for a category or a period, they
        are combined the way the column says. The column is read as a table&apos;s totals row reads
        it: the widget&apos;s own query first, then the column&apos;s name, then its values.
      </P>
      <Table
        headers={["The column holds", "Its rows are", "For example"]}
        rows={[
          ["An amount or a count", "Added up", "Hires by department: every month's hires together"],
          [
            "An average, a rate or a rating: AVG, MEDIAN, a percentile or a distinct count in the query, or a name such as avg_, _pct, per_1k, margin or score",
            "Averaged",
            "Infant mortality by region: the average over the years, not the years added together",
          ],
          [
            "MIN or MAX in the query",
            "The lowest or the highest",
            "The fastest lap by driver over several races",
          ],
          [
            "A level at each date, such as headcount, balance, inventory or population, or a running total",
            "The latest date's rows, added up",
            "Headcount by department: June's, not eighteen months of the same people",
          ],
        ]}
      />
      <P>
        Pointing at a value made from several such rows says how: <em>48.57 (average of 6)</em>,{" "}
        <em>135 (latest, 2026-06)</em>. A query that already returns one row per bar shows exactly
        its own numbers. A Pareto chart and a pictogram keep adding up, because both show parts of a
        whole. Heatmaps, filled and bubble maps, bar races and rose charts combine their own rows by
        the same rule.
      </P>
      <P>
        To choose for yourself, set <strong>Combine rows</strong> in the builder: <em>Add up</em>,{" "}
        <em>Average</em>, <em>Lowest</em>, <em>Highest</em> or <em>Latest date</em>.{" "}
        <em>Automatic</em>, the default, names what it reads the column as (&ldquo;Automatic ·
        average&rdquo;). Your choice outranks the query, the name and the values, and{" "}
        <a href="#pushdown">Aggregate in SQL</a> follows it. Use it for what Automatic cannot see,
        such as a file of averages uploaded under a plain name and charted with a plain{" "}
        <C>SELECT</C>. A chart that draws several measures, such as a combo&apos;s bars and line,
        has a menu for each, so hires can add up beside an average headcount. A measure&apos;s own
        choice outranks the chart&apos;s.
      </P>

      <H3 id="row-cap">The row cap, and the totals it can quietly break</H3>
      <P>
        A snapshot holds at most <strong>500 rows</strong>. That is fine for a chart of twelve
        months or twenty regions, and it is a problem for a chart built over raw rows — because the
        browser is what sums duplicate categories together.
      </P>
      <Callout kind="warn" title="A capped snapshot sums a subset and calls it the total">
        Chart <C>sum(amount)</C> by region over a 50,000-row table and the snapshot keeps the first
        500. The renderer then adds up the regions <em>it can see</em>, and draws a bar chart that
        looks entirely normal and is wrong — no error, just a smaller number. Widgets in this state
        carry a <strong>Partial</strong> badge, and the fix is the next section.
      </Callout>

      <H3 id="pushdown">Aggregate in SQL</H3>
      <P>
        Turning on <strong>Aggregate in SQL</strong> compiles the chart into a <C>GROUP BY</C> and
        makes the database do the adding. One row comes back per category instead of thousands of
        raw rows, so the totals are complete and the cap stops mattering:
      </P>
      <Code lang="sql">{`-- what the widget stores
SELECT region, amount FROM sales

-- what actually runs with "Aggregate in SQL" on
SELECT region, SUM(amount) AS amount
FROM (SELECT region, amount FROM sales) AS _dq
GROUP BY region`}</Code>
      <P>
        Supported aggregates are <C>sum</C> (the default), <C>avg</C>, <C>min</C>, <C>max</C>,{" "}
        <C>count</C> and <C>count_distinct</C>. Wrapping SQL that already aggregates is harmless —
        grouping rows whose key is already unique returns them unchanged.
      </P>
      <P>
        Each measure takes the aggregate the chart would combine its rows with (see{" "}
        <a href="#combine-rows">Rows that share a bar or a period</a>): <C>AVG</C> for an average or
        a rate, <C>MIN</C> or <C>MAX</C> where the query uses them, <C>SUM</C> for the rest. A level
        such as headcount goes to the database only when its date is on the chart, where each group
        has one date to add up. Otherwise the chart combines the rows itself.
      </P>
      <P>
        It applies to the charts that add up rows sharing a key: columns, bars and their stacks,
        lines, areas, radars, pies, funnels, waterfalls, treemaps (with the measure that colours
        them), combos (with every measure they draw), paretos, calendars, pictograms and small
        multiples, whose panels each add up the rows that share an x value. A generated widget whose
        query hit the snapshot cap is aggregated this way before it is first shown, so a dashboard
        built from rows of orders opens with complete totals rather than a Partial badge.
      </P>
      <Callout kind="why" title="Why it isn't just switched on everywhere">
        New widgets get it by default. Existing ones deliberately do <strong>not</strong>, because
        switching it on can change a number someone is already reporting — the old number was a
        partial sum, and correcting it silently would be its own kind of dishonesty. They surface
        the <strong>Partial</strong> badge instead, so the owner sees the problem and makes the
        change themselves.
      </Callout>
      <Callout kind="warn" title="Aggregating in SQL fixes the values, not the row count">
        Pushdown makes each row&rsquo;s number complete. It does not shorten the result: a daily
        series over a year still returns 365 rows, and if that exceeds the snapshot cap the tail of
        the chart is simply absent. A cumulative line measured this way ended its year twelve times
        short while every visible point was individually correct. So the <strong>Partial</strong>{" "}
        badge appears whenever a snapshot hit the cap — <em>including</em> aggregated widgets, where
        it means &ldquo;rows are missing from this chart&rdquo; rather than &ldquo;this total is a
        subset&rdquo;. Narrow the query, or raise <C>PUBLIC_BI_SNAPSHOT_ROWS_CAP</C> (read at
        startup) or <C>VITE_BI_SNAPSHOT_ROWS_CAP</C> (baked in at build).
      </Callout>

      <H3 id="incremental">Incremental refresh</H3>
      <P>
        For a large table where only recent rows change, a widget can re-query just a recent window
        on a chosen date column and keep the previous snapshot's older rows. A refresh then reads a
        week instead of three years. Bind it in the builder: pick the date column, then{" "}
        <strong>Full re-query</strong> or a window of <strong>7</strong>, <strong>30</strong>,{" "}
        <strong>90</strong> or <strong>365</strong> days.
      </P>
      <Callout kind="warn" title="It assumes history does not change">
        Whole time buckets are recomputed rather than partial aggregates merged — which is what
        keeps <C>avg</C> and <C>count_distinct</C> correct, since those cannot be combined from
        partials. The trade you are accepting is the usual one:{" "}
        <strong>
          a late-arriving edit to a row outside the window will not appear until a full refresh.
        </strong>{" "}
        If your source back-dates corrections, either widen the window past your correction lag or
        leave incremental off.
      </Callout>

      <H2 id="query-performance">Query performance: what each widget&apos;s query takes</H2>
      <P>
        <strong>Performance</strong> in the dashboard&apos;s toolbar, or{" "}
        <strong>Query performance</strong> in a widget&apos;s menu, opens a panel of every widget
        that ran a query in the query history&apos;s window: 7 days unless an administrator chose
        another under Admin → IAM → Settings → Data retention. Each line gives the engine, how often
        it ran, its typical (median) and slowest time, what it read where the engine says, any
        failures and its number of tips, slowest first. Opening the panel runs nothing; it reads
        your own <DocLink to="/docs/data/workbench#query-history">Query history</DocLink>, and only
        the dashboard&apos;s owner has it.
      </P>
      <Shot
        src="/docs-shots/bi/query-performance-list.png"
        alt="A dashboard's Query performance panel: Where the rides are, Lakehouse, 3 runs, slowest 5.2 s, typical 1.2 s; Rides by day of the week, typical 634 ms; Every day, typical 558 ms; then the widgets not run in the last 7 days"
        width={767}
        height={396}
        caption="Performance on a dashboard: its widgets, slowest first."
      />
      <P>
        Every query a dashboard runs says which dashboard and widget it ran for: the scheduled
        refresh, a scheduled send, Refresh in the editor (in your browser, on a connection or a
        semantic model), a parameter picked in the editor, and a live direct-query widget, which is
        billed to the owner whoever is looking. An alert&apos;s check for its exact value runs for
        the dashboard as a whole and is counted on a line of its own.
      </P>
      <P>
        Open a widget for the tabs Query history has. <strong>Query</strong> is its latest query as
        it ran: for most widgets, the widget&apos;s SQL inside the dashboard&apos;s aggregation,
        filters and row cap. <strong>Plan</strong> asks the engine for that query&apos;s plan.{" "}
        <strong>Faster version</strong> lists the tips for the widget&apos;s own SQL and asks for a
        faster version of it.
      </P>

      <Shot
        src="/docs-shots/bi/query-performance.png"
        alt="The Query performance panel over a dashboard: the widget March rides by rider type on the Lakehouse, 2 runs, slowest 1.1 s, typical 659 ms, 1 tip. Opened on Faster version: the tip A filter wraps its column in a function, then a checked faster version that replaces year(ride_date) = 2026 AND month(ride_date) = 3 with ride_date >= '2026-03-01' AND ride_date < '2026-04-01'; both returned the same 2 rows, value for value, and rows read went from 350,400 to 29,760; buttons Use the faster version and Copy SQL"
        width={767}
        height={700}
        caption="A widget's faster version, checked row for row on the Lakehouse, ready to replace its SQL."
      />

      <H3 id="query-performance-faster">Using a faster version</H3>
      <P>
        The faster version is of the SQL the widget keeps, so it can replace it. Your default model
        is told the engine, the widget&apos;s plan and tips, and that a chart reads the result:
        every column, its name and its order stay as they are. Before you see the answer it is
        checked. It must keep the functions the answer depends on (lower(), upper(), trim(),
        coalesce()) and be a single read; the widget&apos;s engine plans it; then both statements
        run and every row is compared: the same columns in the same order, the same rows value for
        value (numbers to 12 significant digits, so a sum added up in another order still matches),
        and the same order of rows when the widget&apos;s SQL sorts them. A rewrite that answers
        differently is sent back to the model once with how it differed.
      </P>
      <P>
        Only a version that returned the same rows offers <strong>Use the faster version</strong>.
        It saves a version of the dashboard first, named &ldquo;Before the faster query
        for&hellip;&rdquo;, puts the SQL in the widget (opening its page if it is on another) and
        refreshes it. Undo in the message that follows, or the dashboard&apos;s{" "}
        <strong>History</strong>, brings the old SQL back. The checks run outside everyone&apos;s
        query history, as a plan does, and each request is in the audit log.
      </P>
      <Table
        headers={["The widget", "What you get"]}
        rows={[
          [
            "A metric widget",
            "Tips and the plan. Its SQL comes from the semantic model, so it is not rewritten here",
          ],
          [
            "SQL that reads {{parameters}}",
            "Tips and the plan. A faster version could only be checked at one value of them",
          ],
          [
            "10,000 rows or more (or above a warehouse's row ceiling)",
            "A faster version, checked but not compared row for row, so it is not offered for use",
          ],
          [
            "A faster version that answers differently",
            "What differs (a column, the number of rows, a row, their order), and no Use button",
          ],
        ]}
      />
      <P>
        Tips also show before a widget is saved: the builder lists them under its preview. And the
        BI agent writes a filter on a period as a range on the date column, not as year() or month()
        of it, which makes the engine read every row.
      </P>
      <Shot
        src="/docs-shots/bi/builder-query-tip.png"
        alt="The chart builder's preview of rides by rider type, and under it the tip A filter wraps its column in a function"
        width={416}
        height={296}
        caption="A tip under the builder's preview, before the widget is saved."
      />
      <P>
        <DocLink to="/docs/data/query-performance">Query monitoring and optimisation</DocLink> puts
        Query history and this panel together, from a total that looks too high to the widget that
        caused it.
      </P>
      <Callout kind="info" title="Upgrading">
        The panel needs migration <C>20261231020000_query_log_source.sql</C>, which records the
        dashboard and widget with each query. Until it is applied the panel says so, and dashboard
        queries are still in Query history under Dashboard, without their widget.
      </Callout>

      <NextPrev current="/docs/bi/building" />
    </>
  );
}
