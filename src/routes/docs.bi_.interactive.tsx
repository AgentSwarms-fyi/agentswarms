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
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/bi_/interactive")({
  head: () => ({
    meta: [
      { title: "Making a dashboard interactive — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Filters and drill, parameters people pick, clicks that open a page, and AI insights whose every figure is checked.",
      },
      {
        property: "og:title",
        content: "Making a dashboard interactive — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "Filters, parameters, click actions and checked insights.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/bi/interactive" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/bi/interactive" }],
  }),
  component: BiInteractivePage,
});

function BiInteractivePage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Making a dashboard interactive"
        description="Filters and drill, parameters people pick, clicks that open a page, and AI insights whose every figure is checked."
      />
      <P>
        Part of the <DocLink to="/docs/bi">BI Workspace</DocLink> guide. What a reader can change,
        and what the dashboard tells them.
      </P>

      <H2 id="interactive-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A dashboard you created, with a widget or two on it (
            <DocLink to="/docs/bi/building" hash="build">
              Building a dashboard
            </DocLink>
            ). Filters, parameters, click actions and drill levels are set in the builder, which
            only the dashboard&apos;s creator sees.
          </>,
          <>
            For a parameter, a widget whose SQL you write: the value goes into the query as{" "}
            <C>{"{{name}}"}</C>.
          </>,
          <>
            For people the dashboard is shared with to change a parameter themselves, a widget over
            a <DocLink to="/docs/data/connections">warehouse connection</DocLink> set to direct
            query. Every other widget shows them its saved snapshot.
          </>,
          <>
            For AI insights, a model you can use, set up under{" "}
            <DocLink to="/docs/models">Models &amp; providers</DocLink>.
          </>,
        ]}
      />

      <H2 id="interactive">Making it interactive</H2>
      <FieldList
        items={[
          {
            name: "Global filters",
            body: "Dashboard-level controls — value pickers, numeric ranges and relative-date presets (last 7 days, this quarter). Save defaults so the dashboard opens on the right view. A filter narrows only the charts whose data has its column, and says which: see Which charts a filter narrows below.",
          },
          {
            name: "Parameters",
            body: "Values people pick — a radio list, a dropdown, a date, a number box or a slider — that widget SQL reads as {{name}}, so the query itself changes: see Parameters below.",
          },
          {
            name: "Click actions",
            body: "What clicking a mark does: filter the page it is on (the default), open another page filtered to what was clicked — a station's own page — or open a link built from it. See Clicks that open a page below.",
          },
          {
            name: "Titles that follow the picks",
            body: "{{rider}} in a title or text widget shows the parameter's picked value, and {{selected|every station}} what the page is filtered to by a click.",
          },
          {
            name: "Cross-filtering",
            body: 'Click a bar and every other chart that has the same column filters to it. The fastest way to answer "what\'s driving that spike" without building anything.',
          },
          {
            name: "Drill hierarchies",
            body: "Define year → quarter → month, or region → country → city, and let readers descend a level at a time.",
          },
          {
            name: "Drill-through",
            body: "Open the underlying rows behind any data point — the answer to \"is this number real?\" and the fastest way to spot a broken join. Everything narrowing the view goes into the query: the widget's own filters, the drill level you clicked into, the active cross-filter. The 1,000-row cap applies after that, so the count is the real number of matching rows and the cap is disclosed when it bites. A category computed in the widget's SELECT list (DATE_TRUNC(…) AS month) has no column to trace back to, and that is refused rather than answered with the whole table.",
          },
          {
            name: "Ask AI (embeds)",
            body: "On an EMBEDDED dashboard, readers can ask a follow-up question of its data in natural language, including a drill-down on what they clicked. Inside the app this is not a separate control — the AI analyst in the builder answers the same questions with more of the model behind it.",
          },
        ]}
      />

      <Shot
        src="/docs-shots/bi/filtered.png"
        alt="Two widgets of the Global Health Outcomes sample with its Country filter set to Brazil and China: the life expectancy line chart now draws only those two countries, and the spending against longevity scatter shows two points"
        width={762}
        height={402}
        caption="The Country filter set to Brazil and China. Both widgets still have a country column, so both narrow. A widget whose result has no country column, such as a total, is left as it was."
      />

      <H3 id="filter-reach">Which charts a filter narrows</H3>
      <P>
        A filter narrows the charts whose data has a column of its name, and leaves the others as
        they are: a Region filter cannot narrow a chart of spending by country, because that
        chart&apos;s rows have no region. Text, images and Controls hold no rows and are not
        counted. The dashboard says which charts are which, in the editor, on a shared link and in
        an embed:
      </P>

      <Shot
        src="/docs-shots/bi/filter-reach.png"
        alt="The Global Health Outcomes sample with Region set to Europe. The filter's popover says it narrows 3 of the 11 charts and lists the others; the KPI tiles show a small filter icon and the Life expectancy chart reads Not filtered by Region."
        width={792}
        height={572}
        caption="Region = Europe on the Global Health Outcomes sample: the filter lists the charts it skips, and each of them says so, as an icon on a narrow tile and in words on a wider chart."
      />
      <UL>
        <li>
          <strong>On the filter.</strong> Open its chip: under the values, a line says how many of
          the charts on this page it narrows and names the ones it does not, for example{" "}
          <em>Narrows 2 of the 5 charts on this page. Not these, which have no Region column:</em>{" "}
          followed by their titles. Hovering over the chip says the same.
        </li>
        <li>
          <strong>On each chart it skips.</strong> While something is picked in the filter, the
          chart&apos;s header reads <em>Not filtered by Region</em>, and hovering over it gives the
          reason. A click in one chart that filters the others does the same on a chart without that
          column. A chart skipped by more than one filter reads <em>Not filtered by 2 filters</em>.
          On a chart too narrow for the words, such as a KPI tile, the note is a small filter icon
          with a cross; hover over it for the same text.
        </li>
        <li>
          <strong>On a chart it empties.</strong> When the picks leave a chart no rows, it reads{" "}
          <em>No rows match the filters picked</em>. Clear a filter or pick more values.
        </li>
      </UL>
      <P>
        To make a filter reach a chart, give the chart&apos;s query that column: add it to the{" "}
        <C>SELECT</C> and the <C>GROUP BY</C>, or as a field in the builder, and refresh the widget.
        A snapshot matches the column name exactly; a live widget (direct query) matches it in any
        case, as the warehouse does.
      </P>

      <H2 id="parameters">Parameters: values people pick that the query reads</H2>
      <P>
        A filter narrows a widget&apos;s rows <em>after</em> its query, by a column the result still
        has. A map of stations grouped by station has no date column left to narrow, and its rows
        are already totals — the date has to go <em>into</em> the query, before it groups. A{" "}
        <strong>parameter</strong> does that. The widget&apos;s SQL names it, and the query runs
        again when the value changes:
      </P>
      <Code lang="sql">{`SELECT s.station_name, s.latitude, s.longitude, s.area,
  SUM(CASE WHEN {{location}} = 'start' THEN d.started_electric + d.started_classic
           ELSE d.ended_electric + d.ended_classic END) AS rides
FROM bikeshare.bike_station_days d
JOIN bikeshare.bike_stations s ON s.station_id = d.station_id
WHERE d.ride_date BETWEEN {{date_from}} AND {{date_to}}
  AND ({{rider}} = 'all' OR d.rider_type = {{rider}})
GROUP BY s.station_name, s.latitude, s.longitude, s.area`}</Code>
      <Steps
        items={[
          {
            title: "Add the parameter",
            body: "Add parameter in the filter bar: its name in SQL, a label, how it is picked (a radio list, a dropdown, a date, a number box or a slider), its choices as value | label lines or its lowest and highest values and step, and its default. Shown says whether it sits in the filter bar or only in a Controls visual on the canvas.",
          },
          {
            title: "Write {{name}} in the query",
            body: "Bare, not quoted: a choice goes in as a quoted literal ('member'), a date as DATE '2026-03-01' and a number as a number (10, or (-5) in brackets when negative). The builder's Run uses the defaults, so the preview is what a viewer first sees.",
          },
          {
            title: "Put the controls where people look",
            body: "The Controls visual shows the parameters you tick, under a line of your own; or leave them in the filter bar.",
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "What a value can be",
            body: "Only one of the owner's choices, a real calendar date, or a number between the parameter's lowest and highest values on its steps, written as plain digits. Anything else — a value typed into a request, a 30 February, 1e3, 7 on a slider stepping by 5 — is replaced by the default before the query is built, so a parameter cannot carry SQL.",
          },
          {
            name: "Refreshes and alerts",
            body: "Run at the defaults: the saved snapshot is what a viewer sees before picking anything, and what the controls say on open.",
          },
          {
            name: "Who can change them",
            body: "The owner, for every widget: picking a value re-runs the widgets that read it. For people a dashboard is shared with, a picked value reaches only widgets over a warehouse connection set to direct query (Use direct query (live) in the widget's menu, offered on warehouse widgets only), which the server re-runs as the owner with the picked values; every other widget keeps its saved snapshot. A public link or embed shows the saved snapshot. A viewer whose access masks columns gets the defaults: the server cannot tell which columns the SQL compares a parameter with.",
          },
        ]}
      />

      <H3 id="top-n">Top N with a slider</H3>
      <P>
        A number box or a slider puts a number into the query, so a chart can show as many rows as
        the reader asks for. A number box applies on Enter or when the reader leaves it; a slider
        applies when it is let go, so dragging it does not run every widget at each step.
      </P>
      <Code lang="sql">{`-- top_n: a slider from 5 to 50 in steps of 5, default 10
SELECT s.station_name, SUM(d.started_electric + d.started_classic) AS rides
FROM bikeshare.bike_station_days d
JOIN bikeshare.bike_stations s ON s.station_id = d.station_id
GROUP BY s.station_name
ORDER BY rides DESC
LIMIT {{top_n}}`}</Code>
      <P>
        Title the widget <C>{"Top {{top_n}} stations by rides"}</C> and the title follows the
        slider.
      </P>

      <H3 id="pointmap-tiles">Streets under a point map</H3>
      <P>
        By default a point map draws its points on a plain grid and no viewer&apos;s browser asks
        anyone for anything, like the country maps. The dashboard&apos;s owner sees{" "}
        <em>No street map: how to add one</em> in the map&apos;s corner, linking here; readers of a
        shared link or an embed see nothing. To draw streets, name a tile server — a URL template
        with <C>{"{z}"}</C>, <C>{"{x}"}</C> and <C>{"{y}"}</C> — and the credit it requires, in the
        server&apos;s <C>.env</C>:
      </P>
      <Code lang="bash">{`PUBLIC_MAP_TILES_URL="https://tiles.example.com/{z}/{x}/{y}.png"
PUBLIC_MAP_TILES_ATTRIBUTION="© OpenStreetMap contributors"`}</Code>
      <P>
        The server reads them when it starts, so restart it; nothing is rebuilt. With Docker
        Compose: <C>docker compose up -d agentswarms</C>. Under <C>npm run dev</C>, use the{" "}
        <C>VITE_MAP_TILES_URL</C> and <C>VITE_MAP_TILES_ATTRIBUTION</C> names and restart it. The
        credit then takes the note&apos;s place.
      </P>
      <Callout kind="warn" title="Every tile is a request from the viewer's browser">
        The tile server learns which part of the map each viewer looks at, and the site the map is
        on: tiles send the site&apos;s address as their Referer, never the page&apos;s path, so no
        dashboard or share link is named. Use a server whose terms allow your use. The OpenStreetMap
        Foundation&apos;s own (<C>{"https://tile.openstreetmap.org/{z}/{x}/{y}.png"}</C>) is for
        light use with its credit shown, and blocks heavy use without notice. With many viewers, run
        your own or use a tile provider.
      </Callout>

      <H3 id="bike-share">Walkthrough: bike share rides from the lakehouse</H3>
      <P>
        The dashboard rebuilt for R501, on generated rides of a made-up bike-share over New
        York&apos;s geography — 480 stations, a year of daily totals per station and rider group.
        Its tables live in the lakehouse and every widget reads them there.
      </P>
      <Steps
        items={[
          {
            title: "Make the data",
            body: "node scripts/buildBikeShareSample.mjs writes bike_stations.csv (480 rows) and bike_station_days.csv (350,400 rows), the same rows every run. Upload both in Data & SQL, then Lakehouse → Import dataset into a schema of your own (bikeshare here).",
          },
          {
            title: "Connect the dashboard to the lakehouse",
            body: "Add the built-in Lakehouse connection under Integrations → Warehouses if you have none; the builder's Data source then offers it, and widgets query schema.table names.",
          },
          {
            title: "Add the parameters",
            body: "rider (radio: all | Select all, member | Member, casual | Casual), location (dropdown: start | Start, end | End), date_from and date_to (dates), each shown only in a Controls visual.",
          },
          {
            title: "Build the four visuals",
            body: "Pins on a road from rides per weekday (ORDER BY the weekday number, Sunday first); a point map of the stations, coloured by area and sized by rides; a figures sentence, set to Whole numbers with green figures; and Controls with all four parameters. Theme: white canvas, a grey Fine grid, the Handwritten font; every widget without a card.",
          },
        ]}
      />
      <Code lang="sql">{`-- Pins on a road: rides per weekday, Sunday first
SELECT dayname(ride_date) AS weekday, SUM(started_electric + started_classic) AS rides
FROM bikeshare.bike_station_days
WHERE ride_date BETWEEN {{date_from}} AND {{date_to}}
  AND ({{rider}} = 'all' OR rider_type = {{rider}})
GROUP BY dayofweek(ride_date), dayname(ride_date)
ORDER BY dayofweek(ride_date)`}</Code>
      <P>
        With every rider and the whole year the sentence reads &ldquo;About 25,207,936 rides were
        taken on the shared bikes in this period: 16,105,496 of them on electric bikes and 9,102,440
        on classic bikes&rdquo;; picking Member makes it 19,915,795.
      </P>

      <H2 id="click-actions">Clicks that open a page, and titles that say what is picked</H2>
      <P>
        A click on a bar, a slice, a point on a map or a text cell in a table filters the page it is
        on. <strong>Click action…</strong> in a widget&apos;s menu changes what that widget&apos;s
        clicks do:
      </P>
      <Table
        headers={["Action", "What a click does"]}
        rows={[
          [
            "Filter this page",
            "The default. The other widgets narrow to the clicked value; a second click clears it.",
          ],
          [
            "Open another page, filtered to it",
            "Shows the page you pick, its widgets narrowed to the clicked value: a station's own page from a chart of every station. The filter shows in the filter bar and clears from there.",
          ],
          [
            "Open a link",
            <>
              Opens a link in a new tab, with <C>{"{{value}}"}</C> replaced by the clicked value,
              URL-encoded. Only an <C>https://</C> or <C>http://</C> address is opened.
            </>,
          ],
        ]}
      />
      <Steps
        items={[
          {
            title: "Add the detail page",
            body: "A page called Station detail, say, with widgets whose rows have the clicked column — station_name for a chart of stations.",
          },
          {
            title: "Point a chart at it",
            body: "On the overview, Click action… in the chart's menu → Open another page, filtered to it → Station detail.",
          },
          {
            title: "Title it from the click",
            body: "A title or text widget reading Rides at {{selected|every station}} names the clicked station, and says every station when the page is opened from its tab.",
          },
          {
            title: "Link back",
            body: "A text widget with [Back to the overview](#page=Overview) goes to that page. #page= takes a page's name (%20 for a space) or its number counting from 1; it works on an image's link too.",
          },
        ]}
      />
      <Callout kind="warn" title="Use Direct query on a detail page">
        A widget&apos;s saved snapshot holds at most 500 rows by default (
        <C>PUBLIC_BI_SNAPSHOT_ROWS_CAP</C>), and an Import widget narrows that snapshot in the
        browser. A row per station per day is far more than 500 rows, so the station you click may
        not be in it. A Direct-query widget is narrowed in the query, before the cap, and always has
        the whole of the clicked station. It keeps its query&apos;s order when the <C>ORDER BY</C>{" "}
        names columns the query returns or their positions (<C>ORDER BY ride_date</C>,{" "}
        <C>ORDER BY 1</C>); an order on an expression, such as <C>ORDER BY dayofweek(ride_date)</C>,
        can be lost, so return the expression as a column and order by that.
      </Callout>
      <Table
        headers={["In a title or text", "Shows"]}
        rows={[
          [<C key="a">{"{{rider}}"}</C>, "The parameter's picked value, as its label."],
          [
            <C key="b">{"{{selected}}"}</C>,
            "What the page is filtered to by a click; nothing when it is not.",
          ],
          [
            <C key="c">{"{{selected|every station}}"}</C>,
            "The same, or these words when nothing is clicked.",
          ],
        ]}
      />
      <P>
        A name that is neither stays as written, and a value filled into a text widget is escaped,
        so a station called <C>*Main St*</C> is not set in italics and a value cannot add a link. A
        slide deck takes the titles as they read on screen; scheduled e-mails, the &ldquo;what
        changed&rdquo; note and alerts read them at the parameters&apos; defaults. Shared links and
        embeds follow click actions and page links too, with the parameters at their defaults.
      </P>

      <H2 id="insights">AI insights</H2>
      <P>
        Each visual can generate a written reading of what it shows — the notable movement, the
        outlier, the thing a person would say out loud. There is also a dashboard-level digest
        summarising the whole page.
      </P>
      <Callout kind="warn">
        The <em>numbers</em> in an insight are checked (below); the <em>judgement</em> is still
        model output. &ldquo;Revenue fell 12%&rdquo; is verified against the data.
        &ldquo;…indicating a demand problem&rdquo; is a colleague&rsquo;s first impression, and
        should be read as one.
      </Callout>

      <H3 id="verified-figures">Every figure is checked before you see it</H3>
      <P>
        This applies to the insight card and to the answer the AI analyst writes under a chart — the
        two places the product puts numbers into prose.
      </P>
      <P>
        A card that reports a number nobody can check is worse than a card that says nothing. So
        every numeral written into an insight is matched back against what the query actually
        returned — a value in a row, a computed total, minimum, maximum or mean, or a
        category&rsquo;s share. Anything matching nothing is sent back once, with the offending
        figures named, and whatever survives that is disclosed to you rather than shown quietly.
      </P>
      <P>
        Rounding is allowed for readability, and the tolerance comes from the precision written.{" "}
        <C>$1.0M</C> is a claim that the value rounds to 1.0M, so it admits fifty thousand either
        way; <C>410,379.26</C> is held to half a cent. This is why a card will say <C>$837.9k</C>{" "}
        where you might have written <C>$837k</C> — the underlying value is 837,900, and $837k is a
        claim it does not meet.
      </P>
      <Callout kind="why" title="Where this came from">
        An insight card once reported regional shares of 48%, 39% and 19%. They sum to 106%, so no
        denominator makes them true — the model had the rows and did the division itself. The
        arithmetic is now done before the model writes, and checked after.
      </Callout>

      <P>
        Figures the writer was <em>given</em> count as checkable too. An analyst answer is handed a
        prepared block of computed facts — totals, ranges, how many rows of how many the engine
        returned — and told to use them. A check that did not admit those would flag the model for
        doing as it was told, which is the fastest way to make a warning worth ignoring.
      </P>

      <H3 id="partial-results">A result that is only part of the data says so</H3>
      <P>
        If a visual&rsquo;s SQL ends in <C>LIMIT 5</C>, its rows are the top five and not the whole
        picture. An insight over them is told exactly that, and is barred from stating shares of a
        total, calling anything 100%, or saying that other categories are absent — because none of
        those is knowable from a result that was cut short.
      </P>
      <P>
        This is the one failure a check on the wording cannot catch. A card reading &ldquo;AMER
        accounts for 100% of revenue&rdquo; over a <C>LIMIT 1</C> query is <em>true of its data</em>{" "}
        and false about the business, and every figure in it verifies.
      </P>

      <P>
        There are two ways a result can be part of the data, and only one of them is visible in the
        SQL. The first is a query that caps <em>itself</em> with a trailing <C>LIMIT</C>. The second
        is the <strong>snapshot</strong> hitting its row cap while the query had more to give — the
        query asked for everything and the cap took the tail, so nothing in the SQL says a word
        about it. On a large table that is the ordinary case rather than an exotic one.
      </P>
      <P>
        Both now reach the insight. Totals are still stated, because they are true of the rows that
        are there; the shares are withheld, because shares of a fragment are not shares; and the
        caveat rules out the superlatives a prefix cannot support — <em>the largest region</em>,{" "}
        <em>no other category</em> — since the rows that would contradict them were never fetched.
      </P>
      <P>
        This one matters more than it looks. The figures in a prefix are real: they are genuinely
        derivable from the rows the card was given, so the numeric check <em>passes</em> them. A
        verifier can only compare prose against the data it holds — it cannot know the data is a
        fragment unless the widget says so, which is why the widget now does.
      </P>

      <H3 id="title-claims">A title is a claim, and it is checked too</H3>
      <P>
        The AI names a visual before it knows what the query will return, and the two drift apart in
        both directions: a chart called <C>Top 5 Products</C> drawing fourteen bars, or one called{" "}
        <C>Revenue by Region</C> whose query kept a single row. Both are now reconciled when the
        visual is generated:
      </P>
      <UL>
        <li>
          A title promising <strong>top N</strong> over a query that returned more takes the N it
          promised — but only when the query sorted its rows, since the first five of an unordered
          result are an arbitrary five.
        </li>
        <li>
          A query that <strong>capped itself</strong> below what its title shows is run again for
          the number the title names. <C>Top 5 Months by Revenue</C> over a query ending{" "}
          <C>LIMIT 1</C> is one row of a table that has thirty-six. A category chart narrowed to a
          single row is re-run without the limit at all — a one-bar bar chart is not a chart, and
          the title never asked for one.
        </li>
        <li>
          A title promising more rows than exist <strong>says so</strong> — rows cannot be invented.
          Which sentence you get matters: <em>the data has 3 rows, not 5</em> is written only once
          the limit that might have been hiding the rest is gone. Until then the note says the{" "}
          <em>query</em> stopped short, because that is the part that is known to be true.
        </li>
      </UL>

      <P>
        <strong>And the note is re-checked every refresh.</strong> A sentence like{" "}
        <C>Showing the top 5 of 36.</C> is a claim about one query result, and a refresh replaces
        that result. Left alone it goes on being displayed — a chart drawing five bars under a title
        still insisting the data has three rows, which is worse than the silence it replaced,
        because a reader who checks the caveat against the chart finds the product contradicting
        itself. So each refresh re-derives the count and rewrites the note, or takes it away when
        the data has caught up with the title.
      </P>
      <P>
        Three things stop it. A snapshot that hit the row cap has no count to speak of, so the note
        stands and the <strong>Partial</strong> badge explains the widget instead. A title you have
        renamed is yours — if the note is no longer the last thing in it, nothing is edited. And a
        note that is still exactly right is left exactly as it is, so a refresh that changes nothing
        writes nothing.
      </P>
      <P>
        A widget set to <strong>direct query</strong> draws a live result rather than its stored
        snapshot, so both sentences are derived per view instead — from the rows actually on screen,
        including whatever the dashboard's filters narrowed them to. The same card can therefore say
        different things to two people looking at it through different filters, which is the only
        honest answer when they are looking at different rows. Nothing is written back: a live
        result belongs to one view, and persisting it would make one viewer's filter everybody's
        snapshot.
      </P>

      <H3 id="chart-fields">A chart names its columns, and those are checked too</H3>
      <P>
        A chart says which column is its category and which is its measure. The query that feeds it
        does not always return them. The clearest case: a query that ends{" "}
        <C>ORDER BY revenue DESC</C> and never puts <C>revenue</C> in its SELECT list — so the chart
        drew month labels, no axis, no bars, and no explanation. It looks like a widget still
        loading, and it never will.
      </P>
      <P>
        The title check cannot see this. It compares a title against a <em>row count</em>, and five
        rows under a title promising five agree perfectly. Only reading the chart's fields against
        the query's columns finds it. Three outcomes, in order of confidence:
      </P>
      <UL>
        <li>
          A missing <strong>series split</strong> is dropped without comment. A chart that cannot
          find the column it was going to split by is not broken; it is a chart with one series.
        </li>
        <li>
          A missing <strong>measure or category</strong> is re-pointed when exactly one unused
          column of the right kind could have been meant — a number for a measure, a label for a
          category, and never a column another field is already drawing. Two candidates is a guess,
          and a guess drawn as a chart is worse than no chart.
        </li>
        <li>
          Otherwise the widget <strong>shows its rows as a table</strong> and the title says which
          column is missing. The rows are real and the reader can see them; an empty frame tells
          them nothing.
        </li>
        <li>
          A field the chart <strong>left out entirely</strong> is treated the same way: a pareto
          that names no category takes the one label column there is, and with two to choose from
          the rows are shown and the title says the chart did not say which.
        </li>
        <li>
          Measures named in a list rather than a field decorate the chart: extra measures, the lines
          among a combo&apos;s measures and a treemap&apos;s colour measure. One the query did not
          return, or one another field already draws, is dropped.
        </li>
      </UL>
      <P>
        The same check runs wherever a model chooses a chart: generated dashboards and reports, each
        step of the AI Analyst, Visual BI in chat and an embedded agent&apos;s chart.
      </P>
      <P>
        Which field has to be a number depends on the chart, not on the field's name: a bar chart's{" "}
        <C>yField</C> is its measure, a sankey's is a node label, and a heatmap's axes are both
        categorical with the measure in <C>valueField</C>. Getting that backwards would move a
        repair onto the wrong column, which is worse than the blank chart it set out to fix.
      </P>

      <H3 id="stale-prose">Written insight is withdrawn when its figures stop holding</H3>
      <P>
        A widget keeps the sentence the AI wrote about it —{" "}
        <em>"The top region, AMER, generated $25.9k in revenue"</em> — and shows it when you hover
        the title. A refresh replaces the rows underneath that sentence, which is how prose ends up
        describing data the widget no longer has, with the figures still in it.
      </P>
      <P>
        Every refresh re-checks those figures against the rows the widget now holds, using the same
        verifier that checked them when they were written, and no model call. Prose whose numbers
        still ground is left exactly as it is — which is almost always, because most refreshes
        return the same rows. Prose that states a figure the data no longer supports is{" "}
        <strong>withdrawn</strong> rather than corrected: nothing here can rewrite an English
        sentence truthfully, and no tooltip is better than a confidently wrong one.
      </P>
      <P>
        Two limits, stated rather than hidden. A snapshot that hit the row cap is not checked — the
        figure may be true of the table and simply not derivable from the part of it kept here, and
        deleting correct prose on that evidence would be the worse error. And a numeric check has
        nothing to say about <em>"AMER leads the regions"</em>, which survives AMER falling to
        third; sentences with no figures in them are left alone rather than deleted on suspicion.
      </P>

      <H3 id="one-of-many">A single-value card says which row it is showing</H3>
      <P>
        A KPI draws the first row of its result and nothing else. When the query returned one row
        that is the whole truth. When it returned three, the card is showing a third of a breakdown
        in the type size reserved for a headline — <C>Revenue by Region</C> displaying one region's
        25,874.92 out of a 51,749.84 total, with nothing on the card saying so.
      </P>
      <P>
        Single-value charts now carry <strong>1 of N rows</strong> under the number whenever their
        query returned more rows than they draw. A KPI with a date is exempt: it shows the latest
        period of a series on purpose, and says which period that is. It appears only when the value
        is a <em>measure</em>: <C>Best Month by Revenue</C> is a KPI over thirty-six ordered rows
        whose value is a month name, and there row one is the answer. A caveat on that would be
        noise, and noise is what teaches people to ignore the caveats that matter.
      </P>
      <P>
        It is computed where the number is drawn rather than stored with the widget. A count of rows
        is exactly the kind of sentence that goes stale when the data changes — this one cannot,
        because nothing keeps it.
      </P>

      <H3 id="scan">Scan — computed, not generated</H3>
      <P>
        <strong>Scan</strong> in the toolbar is the opposite kind of thing: it runs the obvious
        checks across every widget's snapshot using arithmetic, not a model. No call, no cost, no
        wait, and the same answer twice. It looks for three things and states the bar for each:
      </P>
      <UL>
        <li>
          <strong>Trends</strong> — a least-squares slope of at least 2% per period, over at least
          five points.
        </li>
        <li>
          <strong>Outliers</strong> — 3 or more MAD from the median. Median and MAD, not mean and
          standard deviation, because an outlier inflates the very standard deviation a naive check
          would judge it by.
        </li>
        <li>
          <strong>Concentration</strong> — one member holding 60% or more of a total, across at
          least four members. (With two, one is always over half.)
        </li>
      </UL>
      <P>
        Findings are ranked by how far each cleared <em>its own</em> threshold — shown as{" "}
        <C>2.6×</C> — which is what makes an outlier and a trend comparable at all.
      </P>
      <Callout kind="warn" title="Finding nothing is not an all-clear">
        A scan that returns nothing says so precisely: how many widgets it examined, how many it
        could <em>not</em> and why, and the exact thresholds it applied. Widgets get skipped for
        real reasons — a snapshot that hit its row cap holds an arbitrary subset, so every total or
        share over it would be computed from part of the data; a share of a measure with negative
        values can exceed 100% or flip sign. In both cases the scan refuses and names the reason
        rather than printing a confident number.
      </Callout>

      <NextPrev current="/docs/bi/interactive" />
    </>
  );
}
