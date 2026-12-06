import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  DocLink,
  DocsHeader,
  FieldList,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Steps,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/bi_/reports")({
  head: () => ({
    meta: [
      { title: "Paginated reports — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Paginated reports: blocks, reusing a dashboard's widgets, parameters, a block's own query, pictures and barcodes, page setup, long tables, AI generation, export and schedules.",
      },
      { property: "og:title", content: "Paginated reports — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Blocks, parameters, page setup, export and schedules.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/bi/reports" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/bi/reports" }],
  }),
  component: BiReportsPage,
});

function BiReportsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Paginated reports"
        description="Paginated reports: blocks, reusing a dashboard's widgets, parameters, a block's own query, pictures and barcodes, page setup, long tables, AI generation, export and schedules."
      />
      <P>
        Part of the <DocLink to="/docs/bi">BI Workspace</DocLink> guide. Documents laid out for a
        page, with the same data as the dashboards.
      </P>

      <H2 id="paginated">Paginated reports</H2>
      <P>
        A dashboard is a grid you scroll and resize. A <strong>paginated report</strong> is the
        other shape: a fixed page, a flow of blocks down it, and content that continues onto the
        next page when the room runs out — the thing a month-end pack, an invoice or a regulatory
        return has to be, because somebody prints it and the page count matters. Open{" "}
        <strong>Analysis → BI Workspace → Reports</strong>.
      </P>
      <P>
        Reports and dashboards share everything below the layout. A report&apos;s chart block{" "}
        <em>is</em> a dashboard widget — the same query, the same cached rows, the same chart spec
        and the same renderer — so nothing about a number changes when it moves from a tile to a
        page.
      </P>

      <H3 id="report-prereqs">Before you begin</H3>
      <Prereqs
        items={[
          <>
            Rows to put on the page: a table in{" "}
            <DocLink to="/docs/data">Data Catalog &amp; SQL</DocLink> (an upload, or a sample such
            as <C>saas_sales</C>, which is enough for every example on this page), a{" "}
            <DocLink to="/docs/data/connections">warehouse connection</DocLink>, or a dashboard
            whose widgets have been refreshed, so each holds its rows.
          </>,
          <>
            A block keeps at most 500 rows, as a dashboard widget does: a query over your local
            datasets runs in your browser and stops there, and a warehouse query runs in the
            warehouse and returns that many. An administrator raises the limit with{" "}
            <C>PUBLIC_BI_SNAPSHOT_ROWS_CAP</C>, up to 100,000.
          </>,
          <>
            For <strong>Generate with AI</strong>, a model you can use, set up under{" "}
            <DocLink to="/docs/models">Models &amp; providers</DocLink>.
          </>,
          <>
            For <strong>Schedule</strong>, the scheduler running and a mail transport, as for a
            dashboard&apos;s schedules (
            <DocLink to="/docs/bi/sharing" hash="alerts">
              Alerts and scheduled reports
            </DocLink>
            ).
          </>,
        ]}
      />

      <H2 id="first-report">Tutorial: one report for any region</H2>
      <P>
        A sales pack a regional manager can run for their own region: a list parameter, a heading
        that names the region, totals from one query, and a customer table that runs onto more pages
        and redraws its header on each. It uses the bundled <C>saas_sales</C> sample (9,994 order
        lines) through your local datasets, so every query runs in your browser. What follows is
        what one run on 6 December 2026 showed.
      </P>
      <Steps
        items={[
          {
            title: "Create the report",
            body: (
              <>
                In <strong>Analysis → BI Workspace</strong>, open <strong>Reports</strong> and
                select <strong>New report</strong>. Name it <C>Regional sales pack</C> and select{" "}
                <strong>Create report</strong>. It opens on an empty A4 portrait page with 40-point
                margins: the header carries <C>{"{{date}}"}</C> on the right, and the footer the
                report&apos;s <C>{"{{title}}"}</C> on the left and{" "}
                <C>{"Page {{page}} of {{pages}}"}</C> on the right. The blocks column says{" "}
                <em>No blocks yet.</em>
              </>
            ),
          },
          {
            title: "Add a region parameter",
            body: (
              <>
                Under <strong>Parameters</strong> in the right-hand column, select{" "}
                <strong>Add</strong>. A bar appears above the page holding the new parameter and{" "}
                <strong>Run report</strong>. Rename <C>param_1</C> to <C>region</C>, set its label
                to <C>Region</C> and its kind to <strong>List</strong>. The options box shows its
                example; type one option per line, the value a query receives first and the label a
                reader sees after a bar:
                <br />
                <C>EMEA | Europe, Middle East and Africa</C>
                <br />
                <C>AMER | Americas</C>
                <br />
                <C>APJ | Asia Pacific</C>
                <br />
                The first option becomes the default, and the bar now offers <strong>
                  Region
                </strong>{" "}
                set to <em>Europe, Middle East and Africa</em>.
              </>
            ),
          },
          {
            title: "Name the region in a heading",
            body: (
              <>
                Select <strong>Heading</strong> under Blocks and replace its text with{" "}
                <C>{"Sales in {{region}}"}</C>. The page reads{" "}
                <em>Sales in Europe, Middle East and Africa</em>: text prints the option&apos;s
                label, not <C>EMEA</C>.
              </>
            ),
          },
          {
            title: "Total the region",
            body: (
              <>
                Select <strong>Fields</strong>, set its title to <C>Totals</C>, leave{" "}
                <strong>Local datasets</strong>, and write
                <br />
                <C>
                  {`SELECT COUNT(DISTINCT "Order ID") AS orders, SUM("Quantity") AS units, ROUND(SUM("Sales"), 2) AS sales FROM saas_sales WHERE "Region" = {{region}}`}
                </C>
                <br />
                then select <strong>Run</strong>. No quotes around <C>{"{{region}}"}</C>: the report
                quotes the value itself. Under the query: <em>1 row(s), 3 column(s)</em>, and on the
                page <strong>Orders</strong> 2,098, <strong>Units</strong> 16,033,{" "}
                <strong>Sales</strong> 1,043,887.01.
              </>
            ),
          },
          {
            title: "List the region's customers",
            body: (
              <>
                Select <strong>Table</strong>, title it <C>Customers</C>, and write
                <br />
                <C>
                  {`SELECT "Customer", COUNT(DISTINCT "Order ID") AS orders, ROUND(SUM("Sales"), 2) AS sales FROM saas_sales WHERE "Region" = {{region}} GROUP BY 1 ORDER BY 3 DESC`}
                </C>
                <br />
                then select <strong>Run report</strong> in the bar, which runs every block with the
                bar&apos;s values. The block says{" "}
                <em>
                  99 row(s) available. The table continues across pages, with its header on each.
                </em>{" "}
                The preview grows to three pages: 44 customers on the first under the totals, 50 on
                the second and 5 on the third, each page starting with{" "}
                <em>Customer, orders, sales</em>, and the footer counting <em>Page 1 of 3</em>. Set{" "}
                <strong>Max rows</strong> to <C>10</C> and it is one page again: the top ten, led by
                Example Corp Life Sciences with 27 orders and 44,302.76.
              </>
            ),
          },
          {
            title: "Put the region in the header",
            body: (
              <>
                Select <strong>Token</strong> beside <strong>Header left</strong>. The menu lists
                what the report fills itself (<C>page</C>, <C>pages</C>, <C>title</C>, <C>date</C>,{" "}
                <C>time</C>) and, under Parameters, <C>region</C>; choose it. Every page now names
                the region at its top left.
              </>
            ),
          },
          {
            title: "Run it for another region",
            body: (
              <>
                In the bar, choose <strong>Americas</strong>. The heading and the header change at
                once to <em>Sales in Americas</em>, but the totals still read 1,043,887.01, and the
                bar says <em>Values changed: run the report to update its blocks</em>. Text follows
                the choice; numbers wait for a run. Select <strong>Run report</strong>: Orders
                1,842, Units 13,879, Sales 837,850.6, and the top customer is AnyCompany CPG with
                23,277.92.
              </>
            ),
          },
          {
            title: "Save it",
            body: (
              <>
                Select <strong>Save</strong>; it says <em>Saved</em>. A saved report keeps the rows
                of its last run and opens on each parameter&apos;s default: reopened, this one read{" "}
                <em>Sales in Europe, Middle East and Africa</em> over the Americas totals, with the
                bar asking for a run. <strong>Export PDF</strong> runs the report first whenever the
                bar asks, so a PDF never prints one region&apos;s numbers under another&apos;s name.
              </>
            ),
          },
        ]}
      />
      <Callout kind="why" title="What the run showed">
        A list parameter has two halves: the value a query receives (<C>EMEA</C>) and the label a
        reader sees (<em>Europe, Middle East and Africa</em>). Text fills in as soon as you choose;
        rows change only when the report runs, and the bar says when they are behind. A long table
        breaks across pages and redraws its header on each, exactly where the PDF will, because the
        preview and the PDF lay out the page with the same function.
      </Callout>

      <H2 id="report-reference">How a report is built</H2>
      <H3 id="report-blocks">Blocks</H3>
      <FieldList
        items={[
          {
            name: "Heading",
            body: "Title, section or sub-section. The first two rule off underneath.",
          },
          { name: "Text", body: "A paragraph. Wraps to the content width and flows across pages." },
          { name: "Spacer", body: "Vertical room, in points. 72 points is an inch." },
          {
            name: "Page break",
            body: "Starts the next page. Ignored when the current page is still empty, so a break at the top does not print a blank sheet.",
          },
          {
            name: "Chart",
            body: "A widget's chart at a height you set. Exported as an image drawn from the same rows the preview shows.",
          },
          {
            name: "Table",
            body: "A widget's rows, printed, or the rows of a query of its own. This is the block that continues onto the next page and redraws its header row when it does.",
          },
          {
            name: "Fields",
            body: "Label and value pairs from the first row of a query: the order number, customer, date and total at the top of an order. One, two or three pairs across.",
          },
          {
            name: "Picture",
            body: "A PNG, JPEG or SVG you choose (kept in the report, up to about 1 MB) or an https address: a logo, a signature, a stamp. Set its height; the width follows. An SVG prints as sharp lines and text.",
          },
          {
            name: "Barcode",
            body: "A Code 128 barcode or a QR code of a value, usually a parameter such as {{order_id}}. Drawn as shapes, so it prints as sharp as the text.",
          },
        ]}
      />

      <Callout kind="why" title="Why the preview is the layout, not a picture of one">
        The designer&apos;s preview and the PDF renderer call the <em>same</em> pagination function,
        in the same units, from the same row and header heights. A preview that flowed differently
        would be a picture of a document nobody receives. A test builds a real PDF and asserts the
        two agree on the page count for tables of 5, 60 and 200 rows.
      </Callout>

      <H3 id="report-reuse">Reusing a dashboard&apos;s widgets</H3>
      <P>
        <strong>Add from a dashboard</strong> puts a widget you already built onto a page. It comes
        across whole — its query, its saved rows and its chart spec — so the page cannot disagree
        with the tile it came from, and you choose whether the page shows the visual or the rows
        behind it. Widgets from <em>every</em> page of a multi-page dashboard are offered. A widget
        with no saved snapshot is not offered at all, because it would print an empty box; refresh
        the dashboard first.
      </P>

      <H3 id="report-params">Parameters: one report, any order or month</H3>
      <P>
        A report can take <strong>parameters</strong>, values chosen when it runs: an order number,
        a month, a region. Define them under <strong>Parameters</strong> in the right-hand column.
        Each has a name (what the report writes as <C>{"{{name}}"}</C>), a label, a kind and a
        default. A parameter is <strong>Text</strong> (anything typed, up to 200 characters),{" "}
        <strong>Date</strong>, <strong>Number</strong> or a <strong>List</strong> of values you
        type, one per line, as <C>value | Label</C>. A name cannot be one of the tokens the report
        fills itself, such as <C>page</C> or <C>date</C>.
      </P>
      <P>
        The values sit in a bar above the pages. <strong>Run report</strong> runs every block that
        has a query with them. Each block remembers the values its rows came from, and saves them
        with the report, so the bar asks for a run only while a block that reads a parameter shows
        rows for other values; changing a parameter no block reads asks for nothing. Export runs the
        report first when one does, so a PDF never prints one order&apos;s lines under
        another&apos;s number. A report without parameters has the bar too, holding just{" "}
        <strong>Run report</strong>, so its blocks can be brought up to date together rather than
        one by one. A run reads the built-in lakehouse at one moment, as{" "}
        <DocLink to="/docs/bi/sharing#keep-current">a dashboard&apos;s refresh</DocLink> does: a
        total on the first page and the rows behind it on the third agree, while rows keep landing.
        A parameter also fills text, headings, the header and footer (from the{" "}
        <strong>Parameter</strong> part of the Token menu) and barcodes. In text, a List parameter
        prints its label; a barcode always encodes the value itself, because that is what gets
        scanned.
      </P>
      <Callout kind="info" title="How a value reaches SQL">
        As a literal, never as SQL: text is quoted with its quotes doubled (<C>{"O'Brien"}</C>{" "}
        becomes <C>{"'O''Brien'"}</C>), a date as <C>{"DATE '2026-03-01'"}</C>, a number as written.
        So write <C>{"WHERE order_id = {{order_id}}"}</C>, without quotes of your own. Text
        parameters are for reports only: a report is run by its owner, who can already query the
        same tables. Dashboards, which viewers drive, take only values from a list, a date or a
        number.
      </Callout>

      <H3 id="report-queries">A block&apos;s own query</H3>
      <P>
        <strong>Fields</strong> and <strong>Table</strong> blocks added in the designer carry a
        query of their own. Select the block, choose where it runs (your local datasets or a
        connected warehouse), write the SQL with any <C>{"{{parameter}}"}</C> from the{" "}
        <strong>Parameter</strong> menu, and press <strong>Run</strong>. A chart or table brought
        from a dashboard or built with AI shows its query the same way, so its SQL can read the
        report&apos;s parameters too. A table the values leave empty prints <C>[no rows: Lines]</C>{" "}
        (its title, or &ldquo;table&rdquo;) in the preview and the PDF alike, rather than a header
        over nothing.
      </P>
      <P>
        An order document, for example: a text parameter <C>order_id</C>; a Fields block over{" "}
        <C>
          SELECT &quot;Order ID&quot;, &quot;Customer&quot;, &quot;Contact Name&quot;,
          &quot;City&quot;, MIN(&quot;Order Date&quot;) …
        </C>{" "}
        grouped by the order; a Table block of its lines; and a Barcode of <C>{"{{order_id}}"}</C>.
        In the bundled <C>saas_sales</C> data, order <C>EMEA-2025-100111</C> has 14 lines, 52 units
        and 7,359.918 in sales, for Irene Walsh in London.
      </P>

      <H3 id="report-fields">Fields from one record</H3>
      <P>
        A Fields block prints its query&apos;s <strong>first row</strong> as label and value pairs,
        one, two or three across. Each label is the column name tidied (<C>ship_mode</C> reads
        &ldquo;Ship mode&rdquo;) unless you write your own, and you can leave columns out. A query
        that returns several rows still prints the first, and the block says &ldquo;The first of 12
        rows&rdquo; under it, because a reader takes a set of fields for the only record there is.
        With no row, it says so instead of printing empty labels.
      </P>

      <H3 id="report-pictures">Pictures and barcodes</H3>
      <P>
        A <strong>Picture</strong> you choose is kept in the report, so it prints wherever the
        report is opened. One given by https address is fetched when you export, which works only
        where that server allows it; when it does not, the PDF prints <C>[picture unavailable]</C>{" "}
        rather than a gap.
      </P>
      <P>
        A <strong>Barcode</strong> is a Code 128 barcode (letters, digits and ASCII punctuation, up
        to 48 characters, printed under the bars unless you turn that off) or a QR code (any text up
        to 600 characters, with 15% error correction). Code 128 is drawn one point per bar module,
        about 0.35 mm, with a quiet margin each side, and narrowed when the page is too narrow; runs
        of four or more digits are packed two to a symbol to keep an order number short. A value the
        format cannot hold prints the reason in place of the code. QR codes are made with
        qrcode-generator (MIT). &ldquo;QR Code&rdquo; is a registered trademark of DENSO WAVE.
      </P>

      <H3 id="report-page">Page setup, header and footer</H3>
      <P>
        Choose A4, Letter, Legal or A3, portrait or landscape, and a uniform margin. The running{" "}
        <strong>header</strong> and <strong>footer</strong> each have a left, centre and right slot
        that accept tokens: <C>{"{{page}}"}</C>, <C>{"{{pages}}"}</C>, <C>{"{{title}}"}</C>,{" "}
        <C>{"{{date}}"}</C> and <C>{"{{time}}"}</C>, and the report&apos;s{" "}
        <DocLink to="/docs/bi/reports#report-params">parameters</DocLink>. Each slot&apos;s{" "}
        <strong>Token</strong> menu lists them and puts the one you pick at the cursor. A new report
        opens with{" "}
        <C>
          Page {"{{page}}"} of {"{{pages}}"}
        </C>{" "}
        in the footer, because the first thing anybody misses on a printed report is which page they
        are holding.
      </P>
      <P>
        <strong>The bands are stamped after the layout, not during it.</strong> The total page count
        is not knowable until the last block has been placed, and a footer that says &ldquo;of
        3&rdquo; on a four-page report is worse than no footer at all. The date and time are fixed
        once per export so every page of one file agrees.
      </P>

      <H3 id="report-tables">How a long table breaks</H3>
      <P>
        A table taller than the space left is not clipped and not shunted whole onto the next page.
        It fills what is there, breaks, and <strong>continues</strong> — with its header row drawn
        again on every page, because a column of numbers with no heading on page four is unreadable.
        A table that cannot fit its header plus at least one row starts on the next page instead of
        stranding a header at the bottom of this one. <strong>Max rows</strong> caps what the block
        prints; leave it blank to print every row the query returned.
      </P>

      <H3 id="report-ai">Generating a report with AI</H3>
      <P>
        <strong>Generate with AI</strong> runs the dashboard generator&apos;s machinery with one
        difference of shape. Pick a table, optionally say what the report is for, and the planner
        returns an ordered <strong>outline</strong> of sections rather than a set of tiles: each
        section is a heading, the question behind it, whether the answer belongs in a chart or in a
        table somebody will check a row of, and whether it should start a new page.
      </P>
      <Steps
        items={[
          {
            title: "Pick the table",
            body: "Optionally say what the report is for — the planner writes a different outline for a board pack than for an operations check.",
          },
          {
            title: "Review the planned sections",
            body: "Each shows its question, whether it will be a chart or a table, and whether it starts a new page. Untick any you don't want.",
          },
          {
            title: "Build",
            body: "Every section runs the same BI turn a dashboard widget does, and becomes a heading plus a chart or table block.",
          },
          {
            title: "Edit and save",
            body: "Reorder, retitle, change the page setup and the bands in the designer.",
          },
          { title: "Export PDF" },
        ]}
      />
      <P>
        A section whose query fails or returns no rows is reported with its reason and skipped; the
        rest of the report is still built. If nothing could be built the dialog stays open with the
        reasons, rather than handing back an empty document. The planner runs through the same
        IAM-gated server route as every other BI generation and is traced as{" "}
        <C>BI Agent: Report outline</C>.
      </P>

      <H3 id="report-export">Export</H3>
      <P>
        <strong>Export PDF</strong> builds a real vector-text PDF: headings, paragraphs and table
        cells are selectable text, not a screenshot. Only charts and pictures are images, charts
        rasterised from the nodes the preview is already showing, so the exported chart is the chart
        you were looking at. Fields are text and barcodes are filled shapes. A chart with no rows
        prints a visible <C>[chart unavailable]</C> marker rather than a silent gap. The preview and
        the PDF give fields, pictures and barcodes the same height, so they break across pages in
        the same places.
      </P>

      <H3 id="report-schedule">Sending a report on a schedule</H3>
      <P>
        <strong>Schedule</strong>, beside Export PDF, sends the saved report as a PDF attachment:
        every day, on weekdays, weekly on a day, or monthly on a day from 1 to 28 or on the
        month&apos;s last day, at an hour in a time zone. The hour is local, so 08:00 in
        Europe/London stays 08:00 when the clocks change. Each recipient gets an email of their own,
        and a reply comes to you.
      </P>
      <P>
        A scheduled run is you running the report. Every block&apos;s query runs again on the server
        with your access, so recipients get the numbers you can see, and every block over the
        lakehouse reads the same moment of it. A date parameter can hold a relative date, worked out
        on the day it runs in the schedule&apos;s time zone: the day it runs or the day before,
        Monday or Sunday of last week, or the first or last day of this or last month, quarter or
        year. A saved value the report no longer accepts runs at its default, and the delivery says
        so. In the subject, <C>{"{{date}}"}</C> is the day it runs and a parameter&apos;s{" "}
        <C>{"{{name}}"}</C> prints the value it ran with. The PDF&apos;s header and footer print{" "}
        <C>{"{{date}}"}</C> and <C>{"{{time}}"}</C> as the schedule&apos;s time zone reads them,
        such as 2026-11-18 and 08:00, so the subject, the file name and the page agree on the day.
        Numbers in the PDF are grouped the way the server&apos;s locale groups them (its <C>LANG</C>
        ), since a scheduled run has no viewer: Export PDF in the designer uses yours.
      </P>
      <UL>
        <li>
          <strong>Preview PDF</strong> renders on the server exactly what a run would send, and
          downloads it without sending anything.
        </li>
        <li>
          <strong>Send to me</strong> sends one copy to your own address. <strong>Send now</strong>{" "}
          sends to every recipient.
        </li>
        <li>
          <strong>Skip when every query is empty</strong> sends nothing on a day when every block
          that runs a query came back empty.
        </li>
        <li>
          <strong>Recent deliveries</strong> lists each send as sent, partial, skipped or failed,
          with its pages, its size and the reason. A scheduled send that fails also notifies you.
        </li>
      </UL>
      <P>
        There is no browser on the server, so charts are drawn as vectors from the same chart
        component the app uses: 24 visual types as charts with their legends, KPIs from the same
        figures as the card, heatmaps and pivots as grids, and narratives as text. The seven the
        browser lays out itself (cards, range, word cloud, pictogram, small multiples, bar race and
        point map) are laid out again for paper from the same rows. A card&apos;s pictures are
        fetched and printed, a bar race prints its last frame and says so, and a point map has
        street tiles under it when the install names a tile server. Every visual a query can make is
        in the PDF; only the ontology map is drawn in the app only, with a note where it would be.
        In a narrow grid, numbers are set smaller rather than cut short, so a printed figure is
        always the whole figure; a name that does not fit ends in &ldquo;…&rdquo;.
      </P>
      <Callout kind="info" title="Who a report can be sent to">
        People with an account on this install, always. An administrator allows other addresses with{" "}
        <C>REPORT_EMAIL_DOMAINS</C>: <C>client.com</C> allows that domain, <C>.client.com</C> also
        its subdomains, and <C>*</C> any address. The list is checked when a schedule is saved and
        again every time it sends. Sending needs a mail transport (<C>SMTP_HOST</C> or{" "}
        <C>RESEND_API_KEY</C>). A report has at most 10 schedules, each with up to 25 recipients,
        and a PDF over 10 MB is not sent. The same holds for a dashboard&apos;s schedules.
      </Callout>

      <Callout kind="info" title="Reports are owner-only">
        A report belongs to the account that created it. Unlike dashboards, there is no group share,
        public link or embed key: send the exported PDF, or schedule it. Name and page setup
        changes, and every change to who a schedule sends to, are written to the audit log.
      </Callout>

      <NextPrev current="/docs/bi/reports" />
    </>
  );
}
