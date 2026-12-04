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
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/data-monitors")({
  head: () => ({
    meta: [
      { title: "Data monitors — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Standing checks on lakehouse and warehouse tables: freshness, volume against a learned baseline, schema drift, null rates, uniqueness and custom SQL, with incidents, notifications, audit and an agent tool.",
      },
      { property: "og:title", content: "Data monitors — AgentSwarms Documentation" },
      {
        property: "og:description",
        content:
          "Know a table went stale before a dashboard shows last week's number with today's date.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/data-monitors" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/data-monitors" }],
  }),
  component: DataMonitorsDocsPage,
});

function DataMonitorsDocsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Data monitors"
        description="Standing checks on your tables, run on the platform's own clock, with the history to know what normal looks like, an incident opened when a check fails and closed when it passes again, and a notification either way."
      />

      <H2 id="what">What it is</H2>
      <P>
        The catalog notices schema drift when it crawls and ETL gates quality on the way in. Nothing
        watched a table that was simply standing there: going stale, shrinking, filling with nulls,
        growing duplicates. That is how a dashboard shows last week&apos;s number with today&apos;s
        date on it. A monitor is the standing question; an incident is the open answer. Find them
        under <strong>Data engineering → Data monitors</strong>.
      </P>

      <H2 id="monitor-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            The table to watch: a <DocLink to="/docs/lakehouse">lakehouse</DocLink> table you can
            read, or a table in a warehouse reached through a{" "}
            <DocLink to="/docs/data/connections">connection</DocLink> you own.
          </>,
          <>
            For a freshness check, a column that holds a date or time, such as <C>updated_at</C>.
          </>,
          <>
            For notifications outside the app, a channel connected under{" "}
            <DocLink to="/docs/integrations">Integrations</DocLink>: Slack, Teams or a webhook.
          </>,
        ]}
      />

      <H2 id="checks">What a monitor checks</H2>
      <Table
        headers={["Check", "Asks", "Alerts when"]}
        rows={[
          [
            "Freshness",
            "The newest value of a timestamp column.",
            "It is older than the limit you set, or the column is empty.",
          ],
          [
            "Volume",
            "The row count, and the rows added since the last run.",
            "The total is outside your bounds, or the judged value is unusual against the last runs.",
          ],
          [
            "Schema",
            "The column names and types: the lakehouse catalog listing, or information_schema on a warehouse.",
            "A column was added, removed or retyped since the last run; the first run records the baseline.",
          ],
          ["Null rate", "The share of nulls in a column.", "It is above the limit you set."],
          [
            "Uniqueness",
            "Duplicate combinations of the columns you name.",
            "There is at least one.",
          ],
          [
            "Custom SQL",
            "A SELECT of your own returning one number: negative amounts, orphaned keys, a ratio.",
            "It is outside the minimum and maximum you set.",
          ],
        ]}
      />
      <P>
        Tables can live in the <DocLink to="/docs/lakehouse">lakehouse</DocLink> (pick a table;
        columns are offered) or in a connected warehouse you own (pick the connection, type the
        schema and table). A lakehouse check runs through the same governed chokepoint as every
        other lakehouse read, audited as a data read and stamped with the snapshot it saw.
      </P>

      <H2 id="create-monitor">Create a monitor</H2>
      <Steps
        items={[
          {
            title: "Start one",
            body: (
              <>
                In <strong>Data engineering → Data monitors</strong>, select{" "}
                <strong>New monitor</strong>.
              </>
            ),
          },
          {
            title: "Pick the table",
            body: "Lakehouse, then the table; or Connected warehouse, the connection, then the schema and table. These cannot be changed later.",
          },
          {
            title: "Pick the check and its rule",
            body: "The fields below the six checks change with the one you pick. The kind of check cannot be changed later; its rule can.",
          },
          {
            title: "Say how often and how loud",
            body: "Every, Severity and, if you like, a name.",
          },
          {
            title: "Create it",
            body: (
              <>
                Select <strong>Create monitor</strong>. With <strong>Run once now</strong> ticked,
                the first answer appears as a notice straight away, and the schedule takes over from
                there.
              </>
            ),
          },
        ]}
      />

      <H3 id="monitor-fields">Every field</H3>
      <FieldList
        items={[
          {
            name: "Where the table lives",
            required: true,
            body: "The lakehouse, or a connected warehouse you own.",
            default: "Lakehouse",
          },
          {
            name: "Table",
            required: true,
            body: "Lakehouse: picked from the tables you can read, with their columns offered below. Warehouse: a Schema and a Table typed by name.",
            limits: "Warehouse schema and table names up to 200 characters each.",
          },
          {
            name: "Check",
            required: true,
            body: "Freshness, Volume, Schema, Null rate, Uniqueness or Custom SQL. Schema has no rule to set: its first run records the columns.",
            default: "Freshness",
          },
          {
            name: "Column",
            required: true,
            body: "Freshness and Null rate. For freshness the list offers date and time columns.",
            limits: "Up to 200 characters.",
          },
          {
            name: "Newest row must be younger than (minutes)",
            required: true,
            body: "Freshness. The check alerts when the newest value is older, or the column is empty.",
            default: "1440 (a day)",
            limits: "More than 0, up to 525,600 (a year).",
          },
          {
            name: "Maximum null share (%)",
            required: true,
            body: "Null rate. The check alerts above it.",
            default: "5",
            limits: "0 to 100.",
          },
          {
            name: "Judge",
            body: "Volume. What the history is kept of: rows added since the last run, for a table that is appended to, or the total, for one that is replaced.",
            default: "rows added since the last run",
          },
          {
            name: "Minimum rows, Maximum rows (total)",
            body: "Volume. Bounds on the total row count, whichever Judge says; checked before the history.",
            default: "none",
            limits: "0 or more, the minimum not above the maximum.",
          },
          {
            name: "Alert when the value is unusual",
            body: "Volume. Compares the judged value with the history once there are five runs. A volume check needs this, a bound, or both.",
            default: "On",
          },
          {
            name: "Columns that must be unique together",
            required: true,
            body: "Uniqueness. Typed as a comma-separated list for a warehouse table.",
            limits: "1 to 20 columns.",
            example: <C>order_id, line_no</C>,
          },
          {
            name: "SELECT returning one number",
            required: true,
            body: "Custom SQL. One SELECT, or WITH … SELECT. The first column of its first row is the number judged; a query that returns no number alerts.",
            limits: "One statement, up to 20,000 characters, with a Minimum, a Maximum or both.",
            example: <C>SELECT count(*) FROM analytics.orders WHERE amount &lt; 0</C>,
          },
          {
            name: "Every",
            body: (
              <>
                How often it runs. Hourly, daily and weekly count from when it was created, then
                from each run. A cron expression is five fields, minute hour day-of-month month
                weekday, in numbers (<C>1</C> for Monday), read in UTC.
              </>
            ),
            default: "hourly",
            limits: "hourly, daily, weekly or cron expression.",
            example: <C>0 7 * * 1-5</C>,
          },
          {
            name: "Severity",
            body: "Critical marks the incident in red and starts its notification with Critical:.",
            default: "warning",
            limits: "warning or critical.",
          },
          {
            name: "Name",
            body: "Shown in the list, on the incident and in the notification.",
            default: (
              <>
                From the check, such as <C>orders · fresh within 24 h</C>
              </>
            ),
            limits: "Up to 120 characters.",
          },
          {
            name: "Run once now",
            body: "New monitors only. Runs the check as it is created and shows the answer.",
            default: "On",
          },
        ]}
      />

      <H2 id="baselines">Baselines</H2>
      <P>
        Volume is the check where &quot;normal&quot; is not a number you know in advance. A volume
        monitor keeps the value it judges from each run — rows added since the last run for an
        append-only table, the total for a table that is replaced — and, once it has five, alerts
        when a new value is further from the mean than three standard deviations. A history with no
        spread at all treats any change as unusual, because that is what the history says; a tiny
        spread is floored so one-row jitter never pages anyone. Bounds you set apply first and
        always.
      </P>

      <H2 id="incidents">Schedules and incidents</H2>
      <UL>
        <li>
          <strong>Schedules.</strong> Hourly, daily, weekly or a cron expression, on the scheduler
          sweep the ETL pipelines and ML schedules share, claimed by clock so several replicas never
          run one monitor twice. A cron expression is checked when the monitor is saved, and one
          that could never run is refused with the reason; a monitor saved before that check reads{" "}
          <strong>Never runs on its own</strong> under its schedule until it is edited.{" "}
          <strong>Run now</strong> runs a check on demand; creating a monitor runs it once by
          default. <strong>Edit</strong> (the pencil) changes what a check reads, its thresholds,
          schedule, severity and name; its table and kind stay, and a changed rule starts over on
          the next pass. A check that keeps failing the same way may also be fixed from the Runs
          page (Overview → Runs → Suggest a fix).
        </li>
        <li>
          <strong>Incidents.</strong> The first failing run opens one and notifies you, in-app and
          on any connected channel (Slack, Teams, a webhook). Further failing runs extend it and
          count occurrences without notifying again. The first passing run resolves it and notifies
          &quot;Recovered&quot;. <strong>Acknowledge</strong> marks it seen;{" "}
          <strong>Resolve</strong> closes it by hand.
        </li>
        <li>
          <strong>Errors are not findings.</strong> A check that cannot answer — a timeout, a
          dropped table, a query error — is recorded as an error and opens no incident.
        </li>
      </UL>

      <H2 id="agents">Agents</H2>
      <P>
        An agent with the <strong>Data health</strong> tool turned on can answer &quot;is the
        revenue table fresh?&quot; from the monitors and open incidents of the person it runs as, on
        scheduled and headless runs too, because the tool re-derives what it may read from the
        run&apos;s owner.
      </P>

      <H2 id="governance">Governance</H2>
      <UL>
        <li>
          <strong>Ownership.</strong> A monitor belongs to the person who created it and reads the
          table as that person; a warehouse monitor needs a connection you own.
        </li>
        <li>
          <strong>Audit.</strong> The table&apos;s trigger audits every change to a definition; the
          runner audits <C>data.monitor.alert</C> when an incident opens and{" "}
          <C>data.incident.resolved</C> when a run closes one; a person acknowledging or resolving
          audits <C>data.incident.acknowledged</C> / <C>data.incident.resolved</C>.
        </li>
        <li>
          <strong>Limits.</strong> <C>DATA_MONITORS_PER_SWEEP</C> (20) is how many due monitors one
          sweep runs and <C>DATA_MONITOR_ANOMALY_SIGMA</C> (3) the baseline threshold; both are
          editable under Admin → Developer runtime. A check must answer within 60 seconds.
        </li>
      </UL>

      <Callout title="What it covers">
        Freshness, volume, schema and custom checks with learned baselines and incidents, on the
        tables the platform already governs, alerting through the channels it already has, and
        readable by its agents. Not yet: column-level lineage from an incident to the dashboards it
        affects, and checks inside a pipeline before its load commits (the ETL quality gates cover
        that half).
      </Callout>

      <H3 id="troubleshooting">Troubleshooting</H3>
      <Table
        headers={["Symptom", "Cause and fix"]}
        rows={[
          [
            '"The check failed" with a column name',
            "The column was renamed or dropped; edit the monitor. A schema monitor on the same table would have said so.",
          ],
          [
            "Volume never alerts on anomaly",
            "It needs five runs of history first; set bounds for the meantime.",
          ],
          [
            "Freshness alerts on a table loaded nightly",
            "Set the limit above the load interval, or schedule the check after the load.",
          ],
          [
            "No notification arrived",
            "Incidents notify once when opened and once when resolved; a still-failing monitor extends the incident silently.",
          ],
        ]}
      />

      <NextPrev current="/docs/data-monitors" />
    </>
  );
}
