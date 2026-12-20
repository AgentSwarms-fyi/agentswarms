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
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/etl_/delivering")({
  head: () => ({
    meta: [
      { title: "Delivering a pipeline's data — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Writing a pipeline's results back into a SaaS tool, and where its data goes next: the lakehouse, dashboards, agents and other systems.",
      },
      { property: "og:title", content: "Delivering a pipeline's data — AgentSwarms Documentation" },
      { property: "og:description", content: "Reverse ETL and where the data goes next." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/etl/delivering" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/etl/delivering" }],
  }),
  component: EtlDeliveringPage,
});

function EtlDeliveringPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Delivering a pipeline's data"
        description="Writing a pipeline's results back into a SaaS tool, and where its data goes next: the lakehouse, dashboards, agents and other systems."
      />
      <P>
        Part of the <DocLink to="/docs/etl">ETL Pipelines</DocLink> guide. Where a pipeline's output
        can go once it has run.
      </P>

      <H2 id="reverse-etl-saas">Reverse ETL into a SaaS tool</H2>
      <P>
        The <strong>SaaS tool</strong> target pushes rows back into HubSpot or Salesforce through a
        connection you have already made — the same one that syncs contacts <em>in</em> syncs them
        back <em>out</em>, so there is no second copy of the CRM&apos;s credential to manage. Pick
        the connection, the object, and the column that identifies a record: a HubSpot unique
        property such as <C>email</C>, or a Salesforce External ID field. Every other column is sent
        as a field, and it is an upsert — the same row twice updates rather than duplicates.
      </P>
      <H3 id="saas-target-prereqs">Before you begin</H3>
      <Prereqs
        items={[
          <>
            Your own HubSpot or Salesforce connection, made under{" "}
            <strong>Integrations → Apps</strong> (see{" "}
            <DocLink to="/docs/data/connections#apps">Apps — SaaS sources</DocLink>). A connection
            shared with you can feed a source but not this target.
          </>,
          <>
            A field in the CRM that identifies a record: a HubSpot property marked unique (
            <C>email</C> for contacts, <C>domain</C> for companies), or a Salesforce field marked
            External ID. Your rows need a column of the same name.
          </>,
          <>The CRM&apos;s host on the egress allow-list, as described under this section.</>,
        ]}
      />
      <H3 id="saas-target-fields">The target&apos;s fields</H3>
      <P>
        Add a target node, choose <strong>SaaS tool (HubSpot, Salesforce)</strong>, and fill in its
        panel:
      </P>

      <Shot
        src="/docs-shots/etl/saas-target.png"
        alt="A SaaS tool target in the pipeline inspector: Connection sftest · Salesforce, Object not yet picked, Rows per request 200, an empty External ID field, and the notes on upserting and on 200-record batches."
        width={324}
        height={586}
        caption="A SaaS target with a Salesforce connection picked. Rows per request starts at Salesforce's cap of 200; the External ID field is the column that identifies a record."
      />
      <FieldList
        items={[
          {
            name: "Connection",
            body: "Your connected tools that can be written to, listed as name · HubSpot or name · Salesforce. With none connected, the panel says to connect one under Integrations → Apps; when none of yours can be written to, it says HubSpot and Salesforce are the writable ones and the rest are read-only sources.",
            required: true,
          },
          {
            name: "Object",
            body: "HubSpot: Contacts, Companies, Deals, Tickets or Products. Salesforce: Accounts, Contacts, Leads, Opportunities, Cases or Campaigns. Choosing another connection clears it.",
            required: true,
          },
          {
            name: "Rows per request",
            body: "How many records go in one request. A larger number is held to the API's cap, because the API rejects an oversized batch whole.",
            default: "The cap: 100 for HubSpot, 200 for Salesforce",
          },
          {
            name: "Unique property (HubSpot) or External ID field (Salesforce)",
            body: "The column that identifies a record, typed rather than picked, because an upstream node's columns are often unknown until it runs; known columns are offered as suggestions. A run whose rows lack the column stops before the first request and lists the columns it has.",
            required: true,
            example: "email",
          },
        ]}
      />
      <Callout title="Why not just the HTTP API target">
        These APIs answer <C>200</C> and report per-record failures inside the body. The HTTP target
        checks the status code, sees 200, and records every row as loaded — so a run that pushed
        5,000 contacts and had 4,000 rejected shows as a complete success, and nobody finds out
        until somebody asks the CRM why the numbers are wrong. This target reads HubSpot&apos;s{" "}
        <C>numErrors</C> and Salesforce&apos;s per-record <C>success</C> flag and fails the run,
        naming what was rejected.
      </Callout>
      <UL>
        <li>
          <strong>The batch cap is applied for you.</strong> HubSpot takes 100 records per request
          and Salesforce 200; exceeding it rejects the whole batch, not one record.
        </li>
        <li>
          <strong>The id column is checked before the first request</strong>, because otherwise
          every record is rejected one batch at a time.
        </li>
        <li>
          <strong>Only HubSpot and Salesforce can be written to.</strong> Stripe, Shopify, Jira,
          Zendesk and Google Sheets are read-only here — creating a charge or an issue from a
          nightly pipeline is a different kind of decision.
        </li>
        <li>
          <strong>A shared connection can be read from but not written to.</strong> Pushing records
          into somebody else&apos;s CRM is a bigger step than reading rows out of it, so reverse-ETL
          targets resolve owner-only.
        </li>
        <li>
          <strong>Partial batches are not rolled back.</strong> One bad record does not block the
          rest; the run fails with the rejections named, and re-running is safe because an upsert on
          the same key updates rather than duplicates.
        </li>
      </UL>
      <P>
        The CRM&apos;s host must be on the egress allow-list (<C>api.hubapi.com</C>, or your
        Salesforce My Domain) under <strong>Admin → Developer runtime</strong>. A run blocked by the
        proxy says so by name rather than leaving you with a bare 403.
      </P>

      <H2 id="ecosystem">Where the data goes next</H2>
      <Steps
        items={[
          {
            title: "The run loads tables into your destination",
            body: "Files under dataset/table folders in a bucket, or rows in a database table. Every target reports the schema it loaded in the run's metrics.",
          },
          {
            title: "The destination is re-crawled automatically",
            body: "After every successful run the linked catalog source is crawled, so new tables appear as assets without waiting for a crawl schedule.",
          },
          {
            title: "Streaming sources: Kafka, Kinesis, Pub/Sub",
            body: "A Kafka / Redpanda topic, a Kinesis stream or a Pub/Sub subscription is a source node read in micro-batches on the schedule: each run continues from where the last one durably loaded (offsets per partition, sequence numbers per shard, kept as the engine cursor and persisted only when the load committed - at-least-once, never lost), up to a message cap or until the stream goes quiet. Rows carry the payload's fields plus _stream_* metadata; credentials are secrets by name; the broker host must be on the sandbox egress allow-list.",
          },
          {
            title: "Streamed rows and reverse ETL",
            body: "Push JSON rows to /api/etl/ingest under the pipeline's trigger token and an ingest source drains them exactly once per run. On the way out, an HTTP API target sends rows to any external endpoint in authenticated JSON batches.",
          },
          {
            title: "Change data capture from any database",
            body: "A source in change data capture mode reads inserts, updates and deletes from the source's own log (PostgreSQL, MySQL, MariaDB, SQL Server, Oracle, Snowflake, BigQuery, Databricks and the Lakehouse), or by a column that moves forward on every other one. The events pass through row-wise steps; a merge target applies them, the latest per key winning, as a mirror, with flagged deletes, or as a history of every version.",
          },
          {
            title: "Failures reach you where you work",
            body: "Per-pipeline alerts on failure, recovery, or every success — delivered in-app and mirrored to the Slack, Teams, Discord or webhook channels connected on the Integrations page.",
          },
          {
            title: "Preview any node on sampled data",
            body: "Select a node and Preview data runs its upstream steps in the sandbox on sampled sources, showing the rows and column types that node produces — before anything is loaded anywhere.",
          },
          {
            title: "Every meaningful save is a version",
            body: "The Settings tab keeps a version history of the pipeline's graph and code. Restore any version with one click — the restore itself becomes the newest version, so nothing is ever lost.",
          },
          {
            title: "Schema drift is caught before the load",
            body: "Targets can evolve silently (default), warn, or fail on drift. Strict targets compare the incoming frame against last run's stored shape and abort before writing — the error names exactly which columns were added, removed or retyped. Under evolve and warn, a new column reaches a lakehouse table: it is added, nullable, in the same transaction as the rows, and the rows already there read NULL in it.",
          },
          {
            title: "Quality gates keep bad rows out",
            body: "A Quality gate transform checks columns mid-pipeline — not null, unique, in range, regex, allowed values, minimum row count. Per rule, a violation fails the run, warns, or drops the offending rows; every outcome lands in the run's quality metrics and [quality] log lines.",
          },
          {
            title: "Lineage is registered in the catalog",
            body: "Each run records which sources fed which produced assets. Open an asset in the Data Catalog and the drawer shows its upstream edges — a storage path, a database table, an API URL, or a Python script.",
          },
          {
            title: "Everything downstream can use it",
            body: "Catalog assets back BI dashboards, AI Analyst questions, agent SQL tools and swarm retrieve nodes — loaded data is queryable the moment the crawl lands.",
          },
        ]}
      />

      <NextPrev current="/docs/etl/delivering" />
    </>
  );
}
