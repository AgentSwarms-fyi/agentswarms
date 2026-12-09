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
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/bi_/sharing")({
  head: () => ({
    meta: [
      { title: "Sharing, alerts and publishing — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Keeping a dashboard current, alerts and scheduled reports, sharing, export and embedding, versioning and promotion, and what to do when a dashboard is slow.",
      },
      {
        property: "og:title",
        content: "Sharing, alerts and publishing — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "Refresh, alerts, schedules, sharing, promotion and speed.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/bi/sharing" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/bi/sharing" }],
  }),
  component: BiSharingPage,
});

function BiSharingPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Sharing, alerts and publishing"
        description="Keeping a dashboard current, alerts and scheduled reports, sharing, export and embedding, versioning and promotion, and what to do when a dashboard is slow."
      />
      <P>
        Part of the <DocLink to="/docs/bi">BI Workspace</DocLink> guide. Getting a dashboard to the
        people who need it, and keeping it right.
      </P>

      <H2 id="sharing-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A saved dashboard you own. Schedule, History and <strong>Publish &amp; share</strong>{" "}
            are in the owner&apos;s toolbar only; someone it is shared with sees it read-only.
          </>,
          <>
            On a self-hosted deployment, the scheduler running: refreshes, alerts and emails come
            from it (<DocLink to="/docs/self-hosting">Install &amp; deploy</DocLink>).
          </>,
          <>
            For anything sent by email, mail set up on the server (
            <DocLink to="/docs/self-hosting/configuration" hash="env-email">
              Email delivery
            </DocLink>
            ).
          </>,
          <>To share with groups: IAM groups, which a superadmin creates under Admin → IAM.</>,
        ]}
      />

      <H2 id="alerts">Alerts and scheduled reports</H2>
      <UL>
        <li>
          <strong>Alerts</strong> — watch a metric against a threshold and notify when it crosses.
          Delivered in-app, and by email to you when you turn on the alert&apos;s envelope.
        </li>
        <li>
          <strong>Scheduled refresh</strong> — rebuild imported data on a cadence, from every 5
          minutes to weekly, so the dashboard isn&apos;t stale. It refreshes the widgets on every
          page, and checks their alerts. See{" "}
          <DocLink to="/docs/bi/sharing#keep-current">keeping a dashboard current</DocLink>.
        </li>
        <li>
          <strong>Incremental refresh</strong> — re-query only a recent window instead of the whole
          table. Covered in{" "}
          <DocLink to="/docs/bi/building#incremental">how a widget gets its data</DocLink>, along
          with the assumption it commits you to.
        </li>
        <li>
          <strong>Scheduled reports</strong> — email yourself a digest of the dashboard after each
          scheduled refresh. To send the dashboard itself to other people as a PDF, see{" "}
          <DocLink to="/docs/bi/sharing#dashboard-schedule">
            sending a dashboard on a schedule
          </DocLink>
          ; for a paginated report, see{" "}
          <DocLink to="/docs/bi/reports#report-schedule">sending a report on a schedule</DocLink>.
        </li>
      </UL>
      <H3 id="keep-current">Keeping a dashboard current</H3>
      <P>
        <strong>Schedule</strong>, in the dashboard&apos;s toolbar, refreshes its data on the server
        every 5, 15 or 30 minutes, hourly, daily or weekly, with the dashboard open or not. A
        schedule every few minutes refreshes the data and checks alerts; the &ldquo;what
        changed&rdquo; note and the e-mailed report come with hourly, daily or weekly refreshes,
        where one per run is worth reading.
      </P>
      <P>
        An open dashboard takes new data by itself. The editor, a viewer, a shared link and an
        embedded dashboard ask when the data last changed as they open, then once a minute while on
        screen, and take the new rows when it has: within a minute of a refresh, without a reload,
        with filters, the page you are on and any unsaved edit left as they were. A tab in the
        background asks again when you come back to it. If a shared link is switched off, or an
        embed&apos;s key is disabled or expires, while it is open, it keeps what it shows and says
        it is no longer updating.
        <strong> Refresh</strong> in the toolbar runs the queries of the page in front of you now,
        and <strong>Refresh</strong> in a widget&apos;s menu runs just that one.
      </P>
      <P>
        The toolbar, and the header of a shared link, say how old the data is, as it ages:{" "}
        <em>Data as of 3m ago · every 5 min</em>. The oldest widget decides, since a dashboard is
        only as current as its stalest tile; the tooltip gives that widget&apos;s time and the next
        refresh. A refresh that lands while someone is editing keeps both: their edit, and the new
        rows.
      </P>
      <P>
        A refresh reads the built-in lakehouse at one moment. Rows keep landing while it runs, so
        every widget over lakehouse tables reads the snapshot that was current when the first of
        them asked, on a schedule and from the toolbar alike: a row count and a breakdown of the
        same rows agree. A governed metric over the lakehouse reads it too. Alerts checked after a
        scheduled refresh read that moment, and the refresh&apos;s record names it, so a replay
        reads what the refresh read. Other databases keep no snapshots and are read widget by
        widget, as is a query that names the lake&apos;s catalog (<C>lake.sales.orders</C>); write
        it <C>sales.orders</C> to read the moment.
      </P>
      <P>
        A widget built from a governed metric runs the metric&apos;s query again on every refresh,
        against the model as it is now, from the toolbar as on a schedule. A metric whose definition
        was corrected shows the corrected numbers at the next refresh, whichever button ran it.
      </P>
      <H3 id="schedule-alert-fields">Schedule &amp; alerts fields</H3>
      <P>
        Select <strong>Schedule</strong> in the dashboard&apos;s toolbar. Each change saves as you
        make it; there is no Save button. The first refresh is the first time the schedule names,
        and changing the time moves it.
      </P>

      <Shot
        src="/docs-shots/bi/schedule-alerts.png"
        alt="The Schedule & alerts dialog: Scheduled refresh switched off, with a note to use Export then Email on a schedule to send a PDF, and Data alerts with Widget, first, Column, latest values, greater than and Threshold boxes and an Add alert button"
        width={512}
        height={482}
        caption="Schedule, in the dashboard toolbar. Scheduled refresh is off here; Data alerts are checked after each scheduled refresh. Everything saves as you change it."
      />
      <FieldList
        items={[
          {
            name: "Scheduled refresh",
            body: "Switches the schedule on. Switching it off removes the schedule, after asking: its settings are not kept.",
            default: "Off",
          },
          {
            name: "How often",
            body: "Every few minutes refreshes the data and checks alerts only; the emailed report and the what-changed note come with hourly, daily and weekly.",
            default: "Daily",
            limits: "Every 5, 15 or 30 minutes, Hourly, Daily or Weekly",
          },
          {
            name: "Day",
            body: "The day of a weekly refresh. Shown for weekly only.",
            default: "Monday",
          },
          {
            name: "Hour",
            body: "The hour of a daily or weekly refresh, in UTC.",
            default: "06:00 UTC",
            limits: "00:00 to 23:00 UTC, on the hour",
          },
          {
            name: "Email me a report after each refresh (KPIs + refresh summary)",
            body: "Emails you the dashboard's KPIs and a summary of the refresh. Not offered for a refresh every few minutes.",
            default: "Off",
          },
        ]}
      />
      <P>
        Under <strong>Data alerts</strong>, build a rule from left to right and select{" "}
        <strong>Add alert</strong>. Alerts are checked after each scheduled refresh: without a
        schedule they are never checked, and the dialog says so. A rule notifies once when it trips
        and again only after the condition has cleared.
      </P>
      <FieldList
        items={[
          {
            name: "Widget",
            required: true,
            body: "A chart widget with a query, named as it reads at the parameters' defaults; the alert checks it at those defaults.",
          },
          {
            name: "Aggregation",
            body: "How the widget's rows become one number: first, sum, avg, min, max or row count.",
            default: "first",
          },
          {
            name: "Column",
            body: "The widget's column to aggregate. Not asked for row count.",
          },
          {
            name: "Basis",
            body: "latest values reads the refreshed rows; forecast (next periods) reads the projected periods of a single-series line or area widget.",
            default: "latest values",
          },
          {
            name: "Periods ahead",
            body: "How many projected periods a forecast rule adds up. Shown for a forecast basis.",
            default: "3",
            limits: "At least 1",
          },
          {
            name: "Operator",
            body: "> greater than, ≥ at least, < less than, ≤ at most, = equals or ≠ not equal.",
            default: "> greater than",
          },
          {
            name: "Threshold",
            required: true,
            body: "The number the result is compared with.",
            example: "50000",
          },
        ]}
      />
      <P>
        Each rule is listed with a switch to turn it off and on, an envelope that also emails you
        when it trips (off at first), and a bin that deletes it after asking. A rule that has
        tripped shows <strong>triggered</strong> with the value it read.
      </P>
      <H3 id="dashboard-schedule">Sending a dashboard on a schedule</H3>
      <P>
        <strong>Export</strong>, then <strong>Email on a schedule</strong>, sends the saved
        dashboard as a PDF attachment to the people you name, with the same timing, recipient rules,
        Preview PDF, Send to me, Send now and delivery log as{" "}
        <DocLink to="/docs/bi/reports#report-schedule">a report&apos;s schedule</DocLink>. Only the
        dashboard&apos;s owner sees it. You choose when it is sent (every day, on weekdays, every
        week on a day such as Monday, or every month on a day), the hour in a time zone, and the
        people to email; each recipient gets an email of their own with the dashboard attached.
      </P>
      <UL>
        <li>
          <strong>Pages.</strong> Send every page, or tick the ones to send. Each page prints on A4
          landscape sheets with the cards where they are on the screen. A sheet breaks only between
          cards, never through one, and a page longer than a sheet goes on as many sheets as it
          needs. Rather than leave a sheet nearly blank, cards a little taller than a sheet are
          shrunk onto it, by at most a fifth of their height; the charts are drawn again at that
          size, not squashed.
        </li>
        <li>
          <strong>Fresh numbers.</strong> Every widget&apos;s query runs again as you, at the
          parameter values the schedule names. That run is the copy&apos;s alone: it does not change
          what the dashboard shows anyone else.
        </li>
        <li>
          <strong>What prints.</strong> Charts, KPIs and tables are drawn as on the card, text
          widgets as their text, and pictures as themselves (an SVG picture as sharp lines and
          text). A table shows the rows that fit, then how many more there are, then its total. A
          Controls visual prints the values the copy ran with, and a zoom slider is left off: the
          chart shows its whole range. A widget whose query failed says so in its card, and the
          delivery names it.
        </li>
        <li>
          <strong>White paper.</strong> The PDF is printed on white, whatever the dashboard&apos;s
          background. A colour you chose for a dark canvas that would not read on white, such as
          white text, prints in the standard ink; colours that do read, such as a red heading, are
          kept. A styled text widget keeps its sizes, alignment and line breaks.
        </li>
      </UL>
      <Callout kind="why" title="Aggregate in SQL — complete totals on any table size">
        A chart widget stores a capped snapshot (500 rows). On a large table, summing a capped
        snapshot in the browser is a <em>partial</em> total — the number looks confident and is
        quietly wrong. New widgets therefore aggregate in the database by default (a validated{" "}
        <C>GROUP BY</C> compiled from the chart), so the warehouse returns complete grouped rows
        instead of raw ones. Existing widgets are not switched automatically — turning it on can
        change the number they display, which is the owner's call — they show a{" "}
        <strong>Partial</strong> badge when their snapshot hit the cap, with an "Aggregate in SQL"
        toggle in the widget menu.
      </Callout>
      <P>
        On a self-hosted deployment these need the scheduler running — see{" "}
        <DocLink to="/docs/self-hosting">Install &amp; deploy</DocLink>.
      </P>
      <P>
        A rule&apos;s <strong>basis</strong> is either the latest refreshed values (the default) or
        the <strong>forecast</strong>: the aggregate over the next N projected periods of a
        single-series line or area widget, from the built-in forecaster or from the registry model
        attached to the chart. &ldquo;Notify me when projected revenue for the next three months
        falls below target&rdquo; is a rule, not a glance.
      </P>

      <H2 id="sharing">Sharing, export and embedding</H2>
      <Steps
        items={[
          {
            title: "Select Publish & share in the dashboard's toolbar",
            body: "Viewers see the saved data snapshots, never your connections or credentials.",
          },
          {
            title: "To publish a public link, switch on Public link",
            body: "Anyone with the link can view the dashboard, read-only, without signing in. Copy copies the link; Copy embed code copies an iframe of it without the app around it, for a page of your own. Switching it off disables the link.",
          },
          {
            title: "Choose a Reader AI model",
            body: "The text model signed-in viewers ask questions about the dashboard's data with. Groups you share with must be allowed it under IAM. The public link shows data only.",
          },
          {
            title: "Tick groups under Share with groups, then Save group access",
            body: "Members see the dashboard read-only in their BI Workspace. Unticking a group and saving removes its access. Access for one person is granted under Admin → IAM, and the dialog counts those grants.",
          },
        ]}
      />
      <Table
        headers={["Method", "Who can see it", "Notes"]}
        rows={[
          [
            "Group share",
            "Named users or IAM groups",
            "Read-only; respects the underlying data grants",
          ],
          [
            "Public link",
            "Anyone with the URL",
            "No sign-in — treat the URL as the secret. Its embed code works on any site, unless the server's EMBED_FRAME_ANCESTORS names the sites",
          ],
          ["Embed key", "Any site you allow", "Domain-restricted; see Web embedding"],
          [
            "Export",
            "Whoever you send the file to",
            "PDF or PowerPoint for the page, Excel/CSV for the data",
          ],
        ]}
      />

      <H3 id="deck">Export as a PowerPoint deck</H3>
      <P>
        <strong>Export → Export to PowerPoint</strong> builds a branded deck. You choose which
        visuals to include (grouped by page), a model to write the prose, and optionally an
        instruction for tone, audience or emphasis. Every exportable visual starts ticked when the
        dialog opens, and what you untick stays unticked until you export or close it.
      </P>
      <P>
        <strong>The figures are the dashboard&apos;s figures.</strong> Every slide is filled from
        the same saved snapshot the card on screen renders — never re-queried while the deck is
        built. A deck that disagrees with the dashboard it came from is two sources of truth, and
        the one in the meeting room is the one people act on.
      </P>
      <P>
        <strong>The model writes sentences and is not allowed to calculate.</strong> It receives the
        computed values as text it may quote, so it can write &ldquo;revenue peaked in March&rdquo;
        but not &ldquo;revenue grew 12%&rdquo; — the second is arithmetic, and arithmetic is done in
        code or not at all. Any figure in its prose that did not come from the data is stripped
        before it reaches a slide. That holds even if you explicitly ask for growth percentages in
        the instruction box.
      </P>
      <P>
        A widget with no saved snapshot cannot become a slide and is listed with the reason (refresh
        the dashboard first) rather than quietly missing from a deck you believe is complete.
        Visuals PowerPoint cannot draw — sankey, geo map, bar race — become a table of the same data
        with the substitution printed on the slide, and category or row caps are disclosed on the
        slide itself.
      </P>

      <Callout kind="warn" title="Check before publishing">
        A public link removes every access check. Widgets on shared and embedded dashboards are
        sanitised so their underlying queries aren't exposed, but the data on the page is visible to
        anyone holding the URL. Publish deliberately.
      </Callout>

      <H3 id="restricted-shares">Row filters and hidden columns on shares</H3>
      <P>
        A dashboard grant (Admin → IAM → Access) can carry a <strong>row filter</strong> (the
        grantee only sees rows where a column matches allowed values) and{" "}
        <strong>hidden columns</strong> (columns removed entirely). Both are enforced{" "}
        <em>server-side</em>: a grantee whose grant carries any restriction never reads stored
        widget data directly — the server applies the filter and drops masked columns before
        anything leaves it, on snapshots and on live direct queries alike. Semantics follow the rest
        of IAM: one unrestricted grant (directly or via any group) makes the whole dashboard
        visible, and a column is hidden only when <em>every</em> applicable grant hides it.
      </P>

      <H2 id="lifecycle">Versioning and promotion</H2>
      <UL>
        <li>
          <strong>Version history</strong> — dashboards keep prior versions you can compare and
          restore.
        </li>
        <li>
          <strong>Dev → prod promotion</strong> — build in a development folder and promote a
          reviewed version into production, instead of editing what people are watching.
        </li>
        <li>
          <strong>Git export</strong> — export dashboard and model definitions as files for review
          in your own repository.
        </li>
      </UL>

      <H3 id="performance">If a dashboard is slow</H3>
      <UL>
        <li>
          Switch heavy widgets from{" "}
          <DocLink to="/docs/bi/building#data-mode">direct query to imported snapshots</DocLink>{" "}
          with a refresh schedule. This is usually the whole fix.
        </li>
        <li>
          Turn on <DocLink to="/docs/bi/building#pushdown">Aggregate in SQL</DocLink>. It returns
          one row per category instead of thousands, so it makes the dashboard faster and the totals
          correct at the same time.
        </li>
        <li>
          Use <DocLink to="/docs/bi/building#incremental">incremental refresh</DocLink> if the
          refresh itself is what's slow rather than the view.
        </li>
        <li>
          Aggregate in a <DocLink to="/docs/data-prep">prepared table</DocLink> rather than charting
          millions of raw rows.
        </li>
        <li>Reduce the number of widgets on one page — each is a query.</li>
        <li>Apply a default date filter so the dashboard doesn't open on all history.</li>
      </UL>

      <NextPrev current="/docs/bi/sharing" />
    </>
  );
}
