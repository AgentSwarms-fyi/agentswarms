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
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/bi_/visuals")({
  head: () => ({
    meta: [
      { title: "Choosing and styling visuals — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "All 38 chart types with the fields each needs, designing a dashboard around its subject, number formatting, and analytics options such as reference lines and conditional formatting.",
      },
      { property: "og:title", content: "Choosing and styling visuals — AgentSwarms Documentation" },
      { property: "og:description", content: "Chart types, design, formatting and analytics." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/bi/visuals" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/bi/visuals" }],
  }),
  component: BiVisualsPage,
});

function BiVisualsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Choosing and styling visuals"
        description="All 38 chart types with the fields each needs, designing a dashboard around its subject, number formatting, and analytics options such as reference lines and conditional formatting."
      />
      <P>
        Part of the <DocLink to="/docs/bi">BI Workspace</DocLink> guide. Which visual answers which
        question, and how it looks.
      </P>

      <H2 id="visuals-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A dashboard with a widget open in the builder (
            <DocLink to="/docs/bi/building">Building a dashboard</DocLink>), over rows a chart can
            draw. The <C>saas_sales</C> sample is enough to try the comparison and part-of-whole
            charts; the others say below which fields they need.
          </>,
          <>
            Nothing more for most visuals. Country and US state shapes are bundled with the app, a
            narrative is arithmetic over the widget&apos;s rows, and the forecast line is computed
            here. Streets under a point map need a tile server (
            <DocLink to="/docs/bi/interactive" hash="pointmap-tiles">
              Streets under a point map
            </DocLink>
            ); an <strong>AI insight</strong> needs a model you can use.
          </>,
          <>
            A widget keeps at most 500 rows unless an administrator raises{" "}
            <C>PUBLIC_BI_SNAPSHOT_ROWS_CAP</C> (
            <DocLink to="/docs/bi/building" hash="row-cap">
              The row cap
            </DocLink>
            ). A chart over raw rows past that adds up only the first 500 and is badged{" "}
            <strong>Partial</strong>; turn on <strong>Aggregate in SQL</strong> so the database does
            the adding.
          </>,
        ]}
      />

      <H2 id="charts">Chart types — all 38, with required fields</H2>
      <P>
        Each chart declares which fields it needs. The builder offers every type; hover one to see
        what it needs and how to use it. A chart whose columns are not chosen yet cannot be added:{" "}
        <strong>Add to dashboard</strong> stays off, and the line under it says what is missing.
      </P>

      <Shot
        src="/docs-shots/bi/chart-types.png"
        alt="The Build a chart panel beside a dashboard: the Visualisation grid with Column selected, then Bar, Stacked column, Stacked bar, Bar race, Line, Area, Combo, Scatter, Pie, Nightingale, Radar, Rank over time, Start → finish, Radial bars, Point map, Pins on a road and Controls; Add to dashboard is off with Pick a table, then click the fields to group by and add up under it"
        width={418}
        height={586}
        caption="+ Chart opens this panel beside the dashboard. Every type is offered; Add to dashboard stays off until a table and fields are picked, and the line under it says what comes next."
      />

      <H3 id="ch-basic">Comparison and trend</H3>
      <Table
        headers={["Type", "Required fields", "Optional", "Use for"]}
        rows={[
          [
            <C key="a">bar</C>,
            "xField, yField",
            "seriesField, stacked, extraMeasures",
            "Vertical columns; ranking and comparison",
          ],
          [<C key="b">hbar</C>, "xField, yField", "—", "Horizontal bars; long category names"],
          [
            <C key="c">line</C>,
            "xField, yField",
            "seriesField, extraMeasures, colorField, endLabels, xBands",
            "Change over time. colorField takes each line's colour from a #rrggbb column; endLabels names every line at its end; xBands shades spans of the x axis",
          ],
          [
            <C key="d">area</C>,
            "xField, yField",
            "seriesField, extraMeasures",
            "Trend with volume emphasis",
          ],
          [<C key="e">scolumn</C>, "xField, yField, seriesField", "—", "Stacked vertical columns"],
          [<C key="f">shbar</C>, "xField, yField, seriesField", "—", "Stacked horizontal bars"],
          [
            <C key="g">combo</C>,
            "xField, barField, lineField",
            "extraMeasures, extraLines, stackBars, lineAxis",
            "Measures at different scales: bars for volumes, lines for rates, each line on its own axis or the bars'",
          ],
          [
            <C key="h">waterfall</C>,
            "xField, yField",
            "—",
            "How a total is built up from contributions",
          ],
        ]}
      />

      <H3 id="ch-part">Part of a whole</H3>
      <Table
        headers={["Type", "Required fields", "Use for"]}
        rows={[
          [
            <C key="a">pie</C>,
            "nameField, valueField",
            "Few slices — beyond ~6 it stops being readable",
          ],
          [<C key="b">treemap</C>, "nameField, valueField", "Many parts, nested by size"],
          [<C key="c">funnel</C>, "nameField, valueField", "Stage-to-stage drop-off"],
          [<C key="d">nightingale</C>, "nameField, valueField", "Polar rose — cyclical categories"],
          [
            <C key="e">sankey</C>,
            "xField (source), yField (target), valueField",
            "Flow between nodes",
          ],
        ]}
      />

      <H3 id="treemap-colour">A treemap coloured by a second measure</H3>
      <P>
        A treemap sizes each tile by its value. <strong>Colour tiles by</strong> adds a second
        measure for the colour, so one picture answers two questions: stations sized by rides and
        coloured by the average ride&apos;s length, or products sized by sales and coloured by
        margin. <strong>Low to high</strong> runs from pale to deep across the values there are;{" "}
        <strong>Split at zero</strong> colours one side green and the other red, deeper further from
        zero, which suits a margin or a change. Tick <strong>Below zero is good</strong> when lower
        is better, as with a delay. A key under the treemap names the measure and gives its lowest
        and highest values, and the tooltip gives a tile&apos;s colour value beside its size. The
        query should return one row per name: when a name repeats, its sizes and its colour values
        are each added up, as on every other chart. Without a colour measure, a{" "}
        <strong>Colour from column</strong> holding <C>#rrggbb</C> gives each tile its own colour,
        such as a team&apos;s.
      </P>

      <H3 id="combo-measures">Combos with several measures</H3>
      <P>
        A combo draws bars and lines over one x axis. <strong>More values</strong> adds measures:
        each is drawn as bars, and <strong>Draw each value as</strong> in the options turns any of
        them into a line, so sales and cost can stand side by side with margin and a target drawn as
        lines. <strong>Stack the bars</strong> stacks them instead, for parts of a whole. Lines read
        the right-hand axis, which suits a rate beside an amount; tick{" "}
        <strong>Lines use the bars&apos; axis</strong> when they are in the same units, such as a
        target beside sales, and the right-hand axis goes. The first bar keeps the theme colour and
        the first line amber, as a combo always drew them, and each further measure takes its own
        colour. In Fields mode the first value is the bars, the second the line, and each further
        value joins the bars.
      </P>

      <H3 id="us-state-maps">Maps of US states</H3>
      <P>
        A filled map or a bubble map draws countries or US states. A state can be written as its
        name (<C>New York</C>), its postal code (<C>NY</C>), its ISO code (<C>US-NY</C>) or its FIPS
        code (<C>36</C>). The 50 states and Washington DC are on the map, with Alaska and Hawaii
        inset; a territory such as Puerto Rico has no shape, so its rows are counted as not matched.{" "}
        <strong>Map of</strong> picks <strong>Countries</strong> or <strong>US states</strong>. Left
        on <strong>Chosen from the values</strong>, the map draws states when at least four in five
        of the values are states and more of them are states than countries; when as many are both,
        a column whose name contains <em>state</em> is drawn as states, and anything else as
        countries, as maps were drawn before. The state shapes are the US Census Bureau&apos;s,
        bundled with the app, so like the world map it needs no tile server.
      </P>
      <Callout kind="why" title="Why the map is chosen from all the values">
        Postal codes are also country codes. The claims sample&apos;s <C>state</C> column holds 12
        of them, and 7 — AZ, CA, CO, GA, IL, MA and NC — are countries too. On the world map its
        claims landed in Azerbaijan, Gabon and Israel, and Florida, New York, Ohio, Texas and
        Washington — 62 of its 150 claims — were not matched at all. Looking at one value cannot
        tell the two apart; looking at all twelve can.
      </Callout>

      <H3 id="pivot-measures">Pivots with several measures</H3>
      <P>
        Give a pivot more values and every column heading spans one column per value, with the
        values&apos; names in a second header row: rides, average minutes and e-bike share under
        each rider type, and again under <strong>Total</strong>. <strong>Value formats</strong> sets
        each value&apos;s title, number format, colours and icons with the same brush as a table
        column, so one value can be a colour scale while another carries ▲ and ▼. A value with no
        colours of its own takes the pivot&apos;s conditional formatting, and a colour scale runs
        across that value&apos;s own cells, never across all of them.
      </P>
      <P>
        Sums and counts are totalled. Lowest and highest values (<C>min_</C> and <C>max_</C> in
        Fields mode) total as the lowest and the highest. Averages, rates, percentages and distinct
        counts are not totalled at all, because adding them up gives a number that means nothing:
        the cell is left empty and says why when you point at it. The same goes for a group&apos;s
        row when its children are averages. A pivot with one value follows the same rule. A value
        whose name can mean a rate or an amount, such as discount or tax, counts as a rate when
        every value is a fraction from -1 to 1, as in the table&apos;s totals row, and one that can
        mean a rating, such as engagement or performance, counts as a rating when every value is
        from 0 to 10: a matrix of average engagement by department and level totals no department. A
        level counted at each date, such as headcount by month, adds up within one date and not
        across dates: with months as the columns, each month&apos;s column total is the
        company&apos;s headcount and a department&apos;s row total is left empty. The widget&apos;s
        own query decides first: a value it computes with AVG, a percentile, a distinct count or a
        ratio of two totals is not totalled whatever its name, and one it computes with MIN or MAX
        totals as the lowest or the highest.
      </P>

      <H3 id="ch-single">Single value</H3>
      <Table
        headers={["Type", "Required fields", "Optional", "Use for"]}
        rows={[
          [
            <C key="a">kpi</C>,
            "valueField",
            "label, targetField, dateField, compareTo, sparkline, lowerIsBetter",
            "One headline number. With dateField: the latest period, its change and a trend line",
          ],
          [
            <C key="b">gauge</C>,
            "valueField",
            "label, targetField, max",
            "Progress toward a ceiling",
          ],
        ]}
      />

      <H3 id="kpi-periods">KPIs that compare periods</H3>
      <P>
        Give a KPI a <strong>date</strong> in the builder and its rows become a series: the tile
        shows the <strong>latest period</strong>, the change against{" "}
        <strong>the period before</strong> or <strong>the same period last year</strong> (▲ 4.2%
        (+$1.2M) vs Oct 2026) and, with <strong>Trend line</strong> on, the periods behind it. A
        target column adds a progress bar. <strong>Lower is better</strong> turns a fall green for
        costs, churn and defects.
      </P>
      <P>
        <strong>Period</strong> decides what one period is. <em>As the rows are</em> keeps each date
        as its own period; picking a month, week, quarter or year puts the rows inside each one
        together. Rows that share a period combine as the column says (see{" "}
        <DocLink to="/docs/bi/building" hash="combine-rows">
          Rows that share a bar or a period
        </DocLink>
        ): an average per region and month is averaged across the regions, a headcount by quarter is
        the quarter&apos;s last month, and an amount is added up. Quarter labels such as{" "}
        <C>2026-Q3</C> and week labels such as <C>2026-W05</C> are read as dates.
      </P>
      <Callout kind="warn" title="A missing month is said, not skipped">
        When the period being compared with has no row — November against an October the query did
        not return — the tile says <em>No data for Oct 2026 to compare with</em>. It never compares
        with the nearest month that does have data, which would call August &ldquo;last
        month&rdquo;.
      </Callout>

      <H3 id="ch-narrative">Narratives</H3>
      <P>
        A <strong>Narrative</strong> widget is a sentence computed from its own rows — the kind
        every good dashboard leads with. It is arithmetic, not prose from a model, so it is
        recomputed whenever a filter or a cross-filter changes those rows, and it cannot state a
        number the data does not contain.
      </P>
      <Table
        headers={["Narrative", "Needs", "Says"]}
        rows={[
          [
            "Top ranked / Bottom ranked",
            "A category and a measure",
            "The top (or bottom) N members with their values and share of the total",
          ],
          [
            "Period over period",
            "A date and a measure",
            "Revenue for Nov 2026 increased by 44.4% (+$34.5M) from $77.8M to $112.3M.",
          ],
          [
            "Forecast",
            "A date and a measure, 8+ periods",
            "The next period's forecast with its likely range and method",
          ],
          [
            "Anomaly",
            "A date and a measure, 5+ periods",
            "The most recent period 3+ deviations from the median, or that none is",
          ],
          [
            "Growth rate",
            "A date and a measure",
            "The compounded growth rate per period over the last N periods",
          ],
          [
            "Top movers",
            "A category, a date and a measure",
            "The members that changed most between the latest two periods",
          ],
          [
            "Figures in a sentence",
            "One or more numeric columns",
            "Your own sentence with each column's total in it: About {{rides}} rides, {{electric}} on electric bikes",
          ],
        ]}
      />
      <P>
        <strong>Your own sentence</strong> replaces the standard wording. Its <strong>Value</strong>{" "}
        menu lists what the kind computes — <C>{"{{period}}"}</C>, <C>{"{{change_pct}}"}</C>,{" "}
        <C>{"{{list}}"}</C> and so on — and each fills in from the data. A token the kind does not
        have stays visible as written, so a typo shows rather than vanishing. Too little history is
        answered with the reason (&ldquo;A forecast needs at least 8 periods; this has 5&rdquo;),
        never with a weaker sentence.
      </P>
      <P>
        <strong>Figures in a sentence</strong> offers every numeric column the query returns as a
        value, by name, plus <C>{"{{rows}}"}</C>. Each is that column&apos;s total over the rows, so
        a query that returns one row of totals reads exactly as written. For the whole number rather
        than 25.2M, set <strong>Value format</strong> to <em>Whole — 25,207,936</em>. A narrative
        can also set its figures in a colour of your choice (good and bad news keep their green and
        red) and leave out the lightbulb, when the sentence is part of a design.
      </P>
      <P>
        <strong>Top</strong> and <strong>bottom</strong> add their measure up per item. A running
        total, or a level counted at each date such as headcount by month, is ranked by each
        item&apos;s latest value, and an average, rate or rating by its average, with no share of a
        total. These are read from the widget&apos;s query first, so a column it computes with AVG,
        MEDIAN, MIN, MAX or a distinct count is ranked by its average whatever it is called, and
        otherwise from the column: its name, for a word that can mean a rate or an amount, such as
        discount, its values (fractions from -1 to 1 are a rate), for a word that can mean a rating,
        such as engagement, its values (0 to 10), and for a level, whether the same department or
        account appears at more than one date. <strong>The measure is</strong> says which when the
        column does not.
      </P>
      <P>
        <strong>Change</strong>, <strong>growth</strong>, <strong>forecast</strong>,{" "}
        <strong>anomaly</strong> and <strong>movers</strong> read the same way where several rows
        share a period. Infant mortality per region and year, compared year on year, is each
        year&apos;s average across the regions, and headcount by department, compared quarter on
        quarter, is each quarter&apos;s last month.
      </P>
      <Callout kind="why" title="Narrative or AI insight?">
        <strong>AI insight</strong> writes a paragraph about one snapshot, the way a person would;
        it does not change when the filters do. A narrative is one sentence a dashboard must never
        get wrong, so it is computed every time it is drawn. Use the narrative for the headline
        facts and the insight for the reading of them.
      </Callout>

      <H3 id="ch-dist">Distribution and relationship</H3>
      <Table
        headers={["Type", "Required fields", "Optional", "Use for"]}
        rows={[
          [
            <C key="a">scatter</C>,
            "xField, yField",
            "sizeField",
            "Correlation between two measures",
          ],
          [
            <C key="b">heatmap</C>,
            "xField, yField, valueField",
            "scale",
            "Density across two dimensions. scale: diverging (Green below zero, red above) for a value measured against a baseline where less is better, such as seconds against a median lap",
          ],
          [<C key="c">boxplot</C>, "xField, yField", "—", "Spread and outliers per category"],
          [
            <C key="d">radar</C>,
            "xField, yField",
            "seriesField, extraMeasures",
            "Several measures compared across entities: with extraMeasures each measure is a spoke and each xField value a polygon",
          ],
        ]}
      />

      <H3 id="ch-detail">Tables and geography</H3>
      <Table
        headers={["Type", "Required fields", "Optional", "Use for"]}
        rows={[
          [
            <C key="a">table</C>,
            "—",
            "columnFormats, totals, striped",
            "Exact figures read row by row; cells can be data bars, pictures, links, coloured and given icons, with text before and after the value; columns can be retitled, alternate rows shaded and the totals row turned off",
          ],
          [
            <C key="b">matrix</C>,
            "rowField, colField, valueField",
            "rowSubField, extraMeasures, columnFormats, condFormat",
            "Pivot. rowSubField makes rows expandable groups with subtotals; extraMeasures puts several values under each column, each formatted, coloured and given icons through columnFormats; condFormat colours the rest.",
          ],
          [
            <C key="c">map</C>,
            "locationField, valueField",
            "region",
            "Countries or US states shaded by value; region is chosen from the values when unset",
          ],
          [
            <C key="d">bubblemap</C>,
            "locationField, valueField",
            "region",
            "A circle sized by value on each country or US state",
          ],
        ]}
      />

      <H3 id="ch-special">Specialised</H3>
      <Table
        headers={["Type", "Required fields", "Optional", "Use for"]}
        rows={[
          [<C key="a">barrace</C>, "xField, yField, timeField", "—", "Animated ranking over time"],
          [
            <C key="e">bump</C>,
            "xField, yField, seriesField",
            "colorField, xBands",
            "Rank over time: 1 at the top, every line named at the start and the end — positions lap by lap, standings round by round",
          ],
          [
            <C key="f">range</C>,
            "categoryField, startField, endField",
            "labelField, higherIsBetter",
            "Where each row started and finished: green where it gained, red where it lost, a dot where it held",
          ],
          [
            <C key="g">radialbar</C>,
            "nameField, valueField",
            "colorField",
            "Concentric arcs, the leader outermost — a standings table drawn as a ring",
          ],
          [
            <C key="h">cards</C>,
            "title (a template)",
            "layout, imageField, iconFields, heading, body, lead, value, max",
            "One card per row from templates: a podium, a fastest lap, a top three, the races left",
          ],
          [
            <C key="i">pointmap</C>,
            "latField, lngField",
            "colorField, sizeField, labelField",
            <>
              Points at a latitude and longitude — stations, stores, sensors — coloured by a
              category (or a #rrggbb column), sized by a measure, with zoom and pan. Streets appear
              only if the deployment names a tile server (
              <DocLink to="/docs/bi/interactive" hash="pointmap-tiles">
                Streets under a point map
              </DocLink>
              )
            </>,
          ],
          [
            <C key="j">journey</C>,
            "categoryField, valueField",
            "colorField",
            "One pin per row along a winding road, in the order the query returns them: the days of a week, the stages of a trip",
          ],
          [
            <C key="k">controls</C>,
            "params",
            "intro",
            "The dashboard's parameters as controls on the canvas — no query of its own. See Parameters",
          ],
          [
            <C key="p1">pareto</C>,
            "categoryField, valueField",
            "—",
            "Bars largest first with the running share of the total on a 0–100% axis and a line at 80%, under a sentence naming how many rows make up 80%. At most 40 bars are drawn; the share and the sentence count every row",
          ],
          [
            <C key="p2">calendar</C>,
            "dateField, valueField",
            "—",
            "One square per day, a column per week, shaded by the day's total (rows on the same day are added). The latest 400 days are drawn",
          ],
          [
            <C key="p3">smallmultiples</C>,
            "xField, yField, splitField",
            "kind (line | bar)",
            "The same small chart once per value of splitField, all on one value scale so the panels compare by eye; panels ordered by their total, at most 12",
          ],
          [
            <C key="p4">pictogram</C>,
            "categoryField, valueField",
            "icon (person, bike, car, house, coin, box), unit",
            "A row of pictures per category, each worth unit (a round unit is picked when none is set), with the last picture cut to the remainder",
          ],
          [
            <C key="b">wordcloud</C>,
            "textField",
            "valueField",
            "Term frequency; weight by valueField when you have one",
          ],
          [
            <C key="d">insight</C>,
            "kind, valueField",
            "categoryField, dateField, topN, periods, label, template, lowerIsBetter",
            "A narrative sentence computed from the rows — see Narratives above",
          ],
          [
            <C key="c">ontology</C>,
            "spec",
            "—",
            "AI-built knowledge graph: subject–predicate–object triples across datasets, warehouses and KB knowledge graphs; nodes and edges are clickable",
          ],
        ]}
      />
      <P>
        A bar race starts playing when it is drawn and can be paused. Pausing it, and where it has
        got to, survive whatever the dashboard does around it — a filter changed on another widget,
        a refresh after a write, a session renewed in the background. It restarts only when the
        periods it is animating actually change.
      </P>

      <Callout kind="why">
        Pick the chart from the question, not the other way round. "Which region is biggest" is a
        bar; "is it growing" is a line; "what share" is a pie with few slices. If you cannot state
        the question a visual answers in one sentence, it is decoration — and decoration is what
        makes a dashboard stop being read.
      </Callout>

      <H3 id="non-chart-widgets">Two widgets that plot nothing</H3>
      <P>
        Not everything on a dashboard is a chart. Two widget types take no data at all, and they are
        what turns a wall of numbers into something a reader can follow without being told what it
        means.
      </P>
      <Table
        headers={["Widget", "Takes", "Use it for"]}
        rows={[
          [
            <C key="a">text</C>,
            "A title and Markdown content — no fields, no query.",
            "The executive summary at the top, a definition of a metric people keep misreading, a note on why last month looks odd.",
          ],
          [
            <C key="b">image</C>,
            "An uploaded image or an image URL.",
            "A logo, an architecture diagram, a photograph — anything the numbers are about but cannot show.",
          ],
        ]}
      />
      <Callout kind="why" title="A dashboard nobody can read is a dashboard nobody uses">
        These two cost nothing to add and are the difference between a page that answers a question
        and a page that presents evidence and leaves the reader to infer the question. A text widget
        stating what the dashboard is for, and one sentence per section saying what good looks like,
        does more for adoption than another chart.
      </Callout>

      <H2 id="design">Designing a dashboard that looks like its subject</H2>
      <P>
        A race result reads best on black with the winner&apos;s name in large type; a board pack
        reads best on white with nothing competing for attention. Everything below is set from the
        editor, is saved with the dashboard, and looks the same on a shared view, a public link, an
        embed and a PDF. The <strong>Grand Prix Results · Sample</strong> dashboard uses all of it;
        its walkthrough is at the end of this section.
      </P>

      <H3 id="design-canvas">The canvas: always dark, a colour, a pattern</H3>
      <P>
        <strong>Theme</strong> in the editor toolbar opens three tabs, Tiles, Charts and Canvas,
        beside a preview that redraws as you change them. <strong>Canvas</strong> sets the page
        behind the widgets:
      </P>
      <FieldList
        items={[
          {
            name: "Canvas",
            body: (
              <>
                <strong>Follow the app</strong> (light or dark, as each viewer has it) or{" "}
                <strong>Always dark</strong>. Always dark keeps the dashboard dark for every viewer,
                with its widgets in dark colours too — the reader of a black race page should not
                get a white one because their app is light.
              </>
            ),
          },
          {
            name: "Canvas colour",
            body: "A colour behind everything: Black, White, Racing red, Gold, Grey, Charcoal, or any colour from the picker. Theme colour clears it.",
          },
          {
            name: "Pattern",
            body: "Grid, Fine grid or Diagonal, drawn as faint lines in the colour beside them and tiled behind the widgets. A pattern replaces a background image, and an image replaces a pattern.",
          },
          {
            name: "Background image and font",
            body: "As before: an image (compressed to 0.9 MB and kept with the dashboard) with fit and darken, and a dashboard font — now including Handwritten, from the handwriting fonts viewers' systems already have (nothing is downloaded).",
          },
        ]}
      />

      <H3 id="design-tiles">Tiles and charts: one look for every widget</H3>
      <P>
        The <strong>Tiles</strong> and <strong>Charts</strong> tabs set how every widget on the
        dashboard looks, so a house style is one choice rather than one per widget. A widget&apos;s
        own Appearance (below) still wins where it sets something.{" "}
        <strong>Reset tiles and charts</strong> goes back to the defaults.
      </P>
      <FieldList
        items={[
          {
            name: "Tile style",
            body: "Flat (a hairline and the faintest shadow, the default), Raised (a soft shadow and no line), Outlined (a line and no shadow) or Borderless (the tile colour alone).",
          },
          {
            name: "Corners and spacing",
            body: "Square, Soft or Round corners, and Tight, Even or Airy space between tiles.",
          },
          {
            name: "Tile colour",
            body: "A fill for every tile. Text on it turns light or dark to suit, so a navy tile reads on a light page.",
          },
          {
            name: "Titles",
            body: "Size (S, M, L), weight, left or centred, a colour, and an optional line under each title.",
          },
          {
            name: "Accent colour",
            body: "The colour single-measure charts, sparklines and highlights draw in.",
          },
          {
            name: "Palette",
            body: "The colours of charts with several series: Classic, Colour-blind safe, Vivid or Ocean. All but Classic are checked so that neighbouring series stay apart for colour-blind readers.",
          },
          {
            name: "Gridlines and KPI figures",
            body: "Turn chart gridlines off for a cleaner page, and set KPI figures centred or left-aligned.",
          },
        ]}
      />
      <Shot
        src="/docs-shots/bi/theme.png"
        alt="The Dashboard theme dialog on its Tiles tab: Tile style Flat, Raised, Outlined or Borderless; Corners Square, Soft or Round; Spacing Tight, Even or Airy; Tile colour swatches; Title size, weight, alignment and colour; Line under each title. Beside it a preview of four tiles, Revenue $2.3M, Orders 5.0k, Sales by region and Channel mix, on the dashboard's canvas; Reset tiles and charts, Cancel and Save theme at the foot"
        width={800}
        height={636}
        caption="Theme → Tiles on the Global Health Outcomes sample. The preview redraws as you choose; nothing changes on the dashboard until Save theme."
      />
      <P>
        These apply on screen: the editor, shared views, public links and embeds. A PDF keeps the
        standard tiles and the Classic palette.
      </P>

      <H3 id="design-cards">A widget&apos;s appearance</H3>
      <P>
        Each widget&apos;s menu has <strong>Appearance</strong>:
      </P>
      <UL>
        <li>
          <strong>Accent colour</strong> — eight preset colours, six swatches and any colour from
          the picker. It colours the chart&apos;s primary series and its highlights, over the
          dashboard&apos;s accent.
        </li>
        <li>
          <strong>Card style</strong> — Default, Accent tint, Glass (over an image) or{" "}
          <strong>No card — sits on the canvas</strong>, which drops the frame so a title or a row
          of cards sits directly on the page. The frame shows faintly on hover, so the widget can
          still be found and moved.
        </li>
        <li>
          <strong>Hide the title</strong> — for a text block that is its own title. The menu stays
          reachable on hover, and a chart still shows its <em>Partial</em> badge, and an amber dot
          once its data is stale.
        </li>
        <li>
          <strong>Title size</strong> (S, M, L, XL) and <strong>title colour</strong>.
        </li>
      </UL>
      <P>
        Editing a widget keeps all of this. Saving an edit used to reset it, because the editor
        rebuilt the widget from the fields it shows; the appearance and the Import/Direct choice are
        now carried over.
      </P>

      <H3 id="design-text">Text blocks set like a title page</H3>
      <P>
        <strong>Text</strong> takes Markdown and, below it, a size (Small to Headline), an
        alignment, a text colour, a heading colour and italic, with a preview on a dark ground. A
        line break you type is a line break on the dashboard; a blank line starts a new paragraph.
        The race title in the sample is:
      </P>
      <Code lang="markdown">{`# Brazilian Grand Prix
*8 November 2026 · Round 20 of 23*`}</Code>
      <P>
        set at Display size, centred, white text, Racing red headings, italic, with no card and the
        title hidden.
      </P>

      <H3 id="design-card-templates">Cards from templates</H3>
      <P>
        The <C>cards</C> visual draws one card per row, and each line of a card is a template over
        the row&apos;s columns:
      </P>
      <Table
        headers={["Write", "Gets", "Example"]}
        rows={[
          [<C key="a">{"{{column}}"}</C>, "The value, in the visual's number format", "Norris"],
          [
            <C key="b">{"{{column|ordinal}}"}</C>,
            "A whole number as 1st, 2nd, 3rd, 11th, 22nd",
            "1st",
          ],
          [<C key="c">**bold**</C>, "Bold text — around a value or plain words", "**Norris**"],
          [
            <C key="d">a new line</C>,
            "Another line (in the lines under the title)",
            "1:35:23.504 / 25 points",
          ],
        ]}
      />
      <P>
        A value is always text: a column holding markup prints the markup. Two layouts:{" "}
        <strong>Side by side (a podium)</strong> shows a heading, a picture, a title and lines under
        it; <strong>One row each (a list)</strong> shows a number at the start, a picture, a title,
        lines under it and a value at the end. <strong>Picture</strong> takes a column holding an
        image address or an image data URI; <strong>Small pictures</strong> adds more, such as a
        flag. Lists size themselves to the card they are in, so a narrow card drops the small
        pictures and steps the text down rather than cutting a name to one letter.
      </P>

      <H3 id="design-rank">Rank, range and radial visuals</H3>
      <FieldList
        items={[
          {
            name: "Rank over time (bump)",
            body: (
              <>
                One line per series (<C>seriesField</C>) along <C>xField</C>, with rank 1 at the top
                and each line named at its start and end. The chart holds a rank until it changes,
                so the query only needs the points where a rank changes: the sample&apos;s 1,435 lap
                rows become 343, under the snapshot cap, and draw the same chart. <C>xBands</C>{" "}
                shades spans such as pit-stop laps.
              </>
            ),
          },
          {
            name: "Start → finish (range)",
            body: "A bar from startField to endField for each category: green where the value improved, red where it got worse, a dot where it held. Set higherIsBetter for values where bigger is better (lower is better by default, as for positions). labelField prints a sentence beside each bar.",
          },
          {
            name: "Radial bars",
            body: "Concentric arcs, the largest outermost and sweeping three quarters of a turn, so every name fits in the clear quarter at the top left.",
          },
        ]}
      />

      <H3 id="design-colours">Colours from the data, names at line ends</H3>
      <P>
        <strong>Colour from column</strong> (line, rank and radial visuals) takes each series&apos;
        colour from a <C>#rrggbb</C> column in the rows — a team&apos;s colour, a product
        line&apos;s brand colour. Anything that is not a six-digit colour is ignored and the series
        keeps its default. <strong>Name each line at its end</strong> prints the series and its last
        value at the end of each line, spaced apart when lines finish close together, so a chart
        with ten lines can be read without the legend. In table conditional formatting, Gold, Silver
        and Bronze sit beside the other rule colours.
      </P>

      <H3 id="design-cap">Fitting under the snapshot cap</H3>
      <P>
        A widget keeps at most 500 rows (see{" "}
        <DocLink to="/docs/bi/building" hash="row-cap">
          the row cap
        </DocLink>
        ). Detail-level data — every lap of every car — is past that, so write the query at the
        level the chart draws:
      </P>
      <UL>
        <li>
          A rank chart needs only the rows where a rank changes, plus each series&apos; first and
          last.
        </li>
        <li>
          A heatmap over time can group the time axis into blocks: three-lap blocks give 487 cells
          for 22 drivers over 71 laps.
        </li>
        <li>
          A running total per series is one row per series per step (200 rows for 10 drivers over 20
          rounds).
        </li>
      </UL>

      <H3 id="design-sample">Walkthrough: the Grand Prix Results sample</H3>
      <P>
        Two pages over the <C>gp_*</C> sample tables: the 2026 Brazilian Grand Prix, and the
        championships after it. The canvas is Always dark on black with a red Grid pattern. The
        first page&apos;s visuals sit on the canvas with no card; the second page&apos;s keep their
        cards, with Racing red titles at size L (M on the two radial charts, whose cards are
        narrow).
      </P>
      <Table
        headers={["Widget", "Visual", "Set up"]}
        rows={[
          [
            "Wordmark, race title, circuit",
            "Text",
            "No card, title hidden; Larger or Display, white text, Racing red headings, italic",
          ],
          [
            "Podium",
            "Cards, side by side",
            <>
              Heading <C>{"**{{finish_position|ordinal}}** Place"}</C>, title{" "}
              <C>{"{{given_name}} **{{family_name}}**"}</C>, picture <C>badge</C>, small picture{" "}
              <C>flag</C>
            </>,
          ],
          [
            "Lap by lap",
            "Rank over time",
            "Along lap, rank position, one line per code, colour team_color, band laps 14–17",
          ],
          [
            "Final result",
            "Table",
            'badge as a picture with a blank title, points after the value " pts", pos rules = 1 Gold, = 2 Silver, = 3 Bronze colouring the whole row, totals off',
          ],
          [
            "Lap times",
            "Heatmap, diverging",
            "Seconds against each driver's median lap, capped at ±1.5 s",
          ],
          [
            "Starting grid vs final position",
            "Start → finish",
            "From grid to finish, label a sentence per driver",
          ],
          [
            "Driver and constructor leaders",
            "Cards, one row each",
            <>
              Number <C>{"{{position}}"}</C>, picture <C>badge</C>, title{" "}
              <C>{"**{{family_name}}**"}</C>, line <C>{"{{team}} · {{wins}} wins"}</C>, value{" "}
              <C>{"**{{points}}** pts"}</C>
            </>,
          ],
          ["Top drivers, Constructors", "Radial bars", "Colour from team_color"],
          [
            "Points races",
            "Line",
            "x round, one line per driver or team, colour team_color, names at the ends",
          ],
        ]}
      />
      <P>The rank chart&apos;s query keeps only the laps where a position changed:</P>
      <Code lang="sql">{`WITH p AS (
  SELECT 0 AS lap, code, grid AS position, team_color FROM gp_race_results
  UNION ALL
  SELECT lap, code, position, team_color FROM gp_race_laps
), k AS (
  SELECT *, LAG(position) OVER (PARTITION BY code ORDER BY lap) AS prev,
    LEAD(position) OVER (PARTITION BY code ORDER BY lap) AS nxt
  FROM p
)
SELECT lap, code, position, team_color
FROM k
WHERE prev IS NULL OR nxt IS NULL OR position <> prev
ORDER BY lap, position`}</Code>
      <P>The heatmap compares each driver with their own median lap, in three-lap blocks:</P>
      <Code lang="sql">{`WITH med AS (
  SELECT code, MEDIAN(lap_seconds) AS m FROM gp_race_laps GROUP BY code
)
SELECT
  CAST(FLOOR((l.lap - 1) / 3) AS INTEGER) * 3 + 1 AS lap,
  CAST(l.final_position AS INTEGER) || '. ' || l.family_name AS driver,
  ROUND(LEAST(GREATEST(AVG(l.lap_seconds) - MAX(med.m), -1.5), 1.5), 2) AS vs_median
FROM gp_race_laps l JOIN med USING (code)
GROUP BY 1, 2, l.final_position
ORDER BY l.final_position, lap`}</Code>
      <P>
        The points race fills every round for every driver, so a driver who missed races keeps an
        unbroken line:
      </P>
      <Code lang="sql">{`SELECT r.round, d.family_name, d.team_color, SUM(p.points) AS total_points
FROM (SELECT DISTINCT round FROM gp_season_points) r
CROSS JOIN gp_driver_standings d
JOIN gp_season_points p ON p.code = d.code AND p.round <= r.round
WHERE d.position <= 10
GROUP BY r.round, d.family_name, d.team_color
ORDER BY r.round, total_points DESC`}</Code>
      <Callout kind="info" title="The data">
        The <C>gp_*</C> tables come from the Jolpica F1 API (CC BY-NC-SA 4.0, free for
        non-commercial use) and are rebuilt for any race with{" "}
        <C>node scripts/buildGrandPrixSample.mjs [season] [round]</C>. Badges and flags are drawn
        shapes, not photographs or logos.
      </Callout>

      <H2 id="formatting">Number formatting</H2>
      <Table
        headers={["Option", "Values", "Notes"]}
        rows={[
          [<C key="a">format</C>, <>currency | percent</>, "Omit for a plain number"],
          [<C key="b">currency</C>, "ISO 4217 code", "Defaults to USD when format is currency"],
          [
            <C key="c">decimals</C>,
            "0 – 4",
            "Fixed fraction digits. Leave undefined for automatic/compact (1.24M). In the builder, Value format → Whole gives 25,207,936 for a plain number.",
          ],
          [
            <C key="d">columnFormats</C>,
            "per column",
            "Table widgets only — format each column independently (number | currency | percent, with its own currency and decimals), and style its cells: label (the column's title), prefix and suffix (text before and after each value, as in 390 pts), display (bar | image | link), cond (colours and icons) and rowHighlight.",
          ],
        ]}
      />

      <H2 id="analytics">Analytics options</H2>
      <P>
        Available on every chart spec; each renderer applies the ones it supports. This is where
        most of the analytical value lives, and it is the part people miss.
      </P>
      <Table
        headers={["Option", "Values", "Applies to", "Effect"]}
        rows={[
          [
            <C key="a">drillFields</C>,
            "string[]",
            "bar, hbar, pie",
            "Drill hierarchy; level 0 is the configured field. Readers descend one level per click.",
          ],
          [
            <C key="b">dateGrain</C>,
            "auto | day | week | month | quarter | year",
            "line, area, period KPIs, narratives",
            "Default bucketing; viewers can toggle it. Buckets are UTC, the zone the SQL engines run in: a timestamp written without an offset is read as UTC, so a viewer in any time zone sees the months and days the query returned. Left on auto, and on every other chart, raw timestamps on the axis are labelled at the finest grain that fits, but never finer than the values themselves: twelve first-of-month timestamps read 2025-11 to 2026-10, not by the week each month starts in.",
          ],
          [
            <C key="c">compare</C>,
            "prior_period | prior_year",
            "line, area (single series)",
            "Overlays the previous bucket or the same bucket last year.",
          ],
          [
            <C key="d">running</C>,
            "boolean",
            "line, area (single series)",
            "Cumulative running total.",
          ],
          [<C key="e">trend</C>, "boolean", "line (single series)", "Linear trend line."],
          [
            <C key="f">forecast</C>,
            "number of buckets, or a registry model",
            "line (single series)",
            "Projects ahead — seasonal exponential smoothing when the history shows a season that beats a straight line, else a linear trend — with a residual band that widens with distance. Or draws a registry forecast model's projection.",
          ],
          [
            <C key="g">movingAverage</C>,
            "2–365 points",
            "line (single series)",
            "Draws the average of the last N points beside the line, starting once N points are in. Missing points are skipped, not counted as zero.",
          ],
          [
            <C key="h">logScale</C>,
            "boolean",
            "line, bar",
            "Logarithmic value axis, so a series in the hundreds and one in the millions both read. Zero and negative values cannot sit on a log axis and are left out.",
          ],
          [
            <C key="i">zoomBar</C>,
            "boolean",
            "line, bar",
            "A slider under the chart; drag its ends to look at part of the range. The data is not refetched.",
          ],
          [
            <C key="j">percentStack</C>,
            "boolean",
            "stacked column and bar, column split and stacked, stacked area",
            "Each column, bar or x value is 100%, split into its parts' shares. See below.",
          ],
          [
            <C key="k">legend</C>,
            "bottom | top | right | none",
            "column, bar, line, area, pie, combo, radar",
            "Where the legend sits; none hides it. Unset is under the chart.",
          ],
          [
            <C key="l">annotations</C>,
            "up to 10 of { x, text }",
            "column, line, area",
            "Notes pinned to x values, drawn above the highest mark there. See below.",
          ],
        ]}
      />
      <Callout kind="warn" title="A projection is not a plan">
        The built-in forecaster fits the history it is given: exponential smoothing of level, trend
        and season when at least two full cycles are visible and that fit beats a straight line on
        the past, a straight line otherwise. Its band is the spread of its own one-step errors,
        widened with distance. It knows nothing about launches, pricing or anything that has not
        already happened. The same module projects for the AI Analyst and for forecast alerts, so a
        chart, its write-up and its alert cannot disagree; a model trained on the ML Models page can
        be attached instead, in which case the chart draws that model&apos;s projection from the
        registry. Use any of them to frame a conversation, never to commit to a number.
      </Callout>

      <H3 id="condformat">Conditional formatting (matrix and table)</H3>
      <Table
        headers={["Mode", "Configuration"]}
        rows={[
          [
            <C key="a">scale</C>,
            "Continuous colour scale across the values, with an optional base colour.",
          ],
          [
            <C key="b">rules</C>,
            <>
              An ordered list — <strong>first match wins</strong>. Each rule is an operator (
              <C key="o">gt</C>, <C key="g">gte</C>, <C key="l">lt</C>, <C key="le">lte</C>,{" "}
              <C key="e">eq</C>, <C key="n">neq</C>, <C key="b2">between</C>), a value (plus{" "}
              <C key="v2">value2</C> for between, inclusive) and a colour.
            </>,
          ],
        ]}
      />
      <P>
        A <strong>table</strong> column takes the same two modes from the brush button beside it in{" "}
        <strong>Column formats</strong> (a pivot&apos;s values from <strong>Value formats</strong>,
        with icons; see <a href="#pivot-measures">pivots with several measures</a>), plus three
        things only a table has room for: text rules (<C>is</C> and <C>contains</C>, ignoring case,
        so a sentiment column can read NEGATIVE in red), an <strong>icon</strong> per rule (▲ ▼ ● ⚑
        ✓ ⚠), and <strong>Colour the whole row</strong> — a results table can paint first place gold
        and a did-not-finish row grey. The same button draws a column as a <strong>data bar</strong>{" "}
        sized against its largest value, a <strong>picture</strong> or a <strong>link</strong>.
        Pictures and links are drawn only from absolute <C>https://</C> and <C>http://</C> addresses
        (and image data or <C>mailto:</C>); anything else shows as text.
      </P>

      <H3 id="refline">Reference lines</H3>
      <P>
        A horizontal reference line on cartesian charts, in one of two modes: <C>avg</C> draws the
        series average, or <C>value</C> draws a fixed number you supply. Both take an optional label
        — use it, because an unlabelled line invites the reader to guess what it means.
      </P>

      <H3 id="percent-stack">Parts as shares of 100%</H3>
      <P>
        Tick <strong>Show as 100%</strong> on a stacked column or bar, a column chart split by a
        series with <strong>Stacked bars</strong> ticked, or an area with more than one part. Every
        column then reaches the top, and each part is its share of that column, so the mix compares
        across months or stations of very different sizes. The axis reads 0% to 100%, and the
        tooltip gives each part&apos;s share with its value beside it, such as <C>62% (4,180)</C>. A
        part below zero has no share of a whole and is not drawn; a column with nothing in it is
        left empty. The box is offered only where the parts stack, so a column chart that is not
        stacked never shows it.
      </P>

      <H3 id="legend-placement">Moving or hiding the legend</H3>
      <P>
        Charts that draw a legend (column, bar and their stacked forms, line, area, pie, combo and
        radar) take a <strong>Legend</strong> setting: below the chart, which is the default, above
        it, to the right, or hidden. To the right suits a long list of series beside a wide chart;
        the list takes at most a third of the width and scrolls past that. Hide it only when the
        title or the colours already say what each series is, such as a chart whose title names the
        one series it shows.
      </P>

      <H3 id="chart-notes">Notes pinned to a point</H3>
      <P>
        Column, line and area charts take up to ten <strong>Notes on the chart</strong>. Each is an
        x value and a line of text of up to 80 characters: <C>34</C> and <C>Safety car</C> on a lap
        chart, <C>2026-07</C> and <C>Heatwave</C> on a monthly one. The note is drawn above the
        highest mark at that x (the top of the stack where the series stack) with a dot and a short
        stem, and notes side by side take separate rows rather than printing over each other. Type
        the x value as the chart shows it on its axis: a line bucketed by month shows <C>2026-07</C>
        , not a date inside July. A note whose value is not on the chart, because a filter left it
        out or the value was mistyped, is not drawn rather than drawn somewhere else.
      </P>

      <NextPrev current="/docs/bi/visuals" />
    </>
  );
}
