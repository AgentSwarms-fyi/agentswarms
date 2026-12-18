import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  DocLink,
  DocsHeader,
  GuideMap,
  H2,
  H3,
  NextPrev,
  P,
  Shot,
  Steps,
  Table,
} from "@/components/docs/DocsShell";
import { Connector } from "@/components/docs/Connector";

export const Route = createFileRoute("/docs/data")({
  head: () => ({
    meta: [
      { title: "Data Catalog & SQL — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Upload tables and connect warehouses — the exact configuration fields for every connector, the catalog, and the SQL workbench.",
      },
      { property: "og:title", content: "Data Catalog & SQL — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Every connector field, and how agents query your tables.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/data" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/data" }],
  }),
  component: DataPage,
});

function DataPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Data Catalog & SQL"
        description="Everything tabular: uploaded files, 22 databases and warehouses, 18 app sources, the catalog that describes them, and the workbench that queries them."
      />

      <P>
        Open <strong>Data engineering → Data Catalog</strong>.
      </P>

      <Shot
        src="/docs-shots/data/catalog.png"
        alt="The Data Catalog: sources on the left (all assets, local tables, connected sources and the lakehouse catalog), and the asset list with search, a type filter, PII, Certified and Glossary, and each table's source, type and column count; PII badges mark tables holding personal data"
        width={800}
        height={607}
        caption="Data → Data Catalog. Every table from every source in one list. A PII badge means the values were judged to hold personal data."
      />

      <H2 id="guide">What you can do here</H2>
      <GuideMap
        groups={[
          {
            title: "Bring data in",
            body: "Upload a file, connect a database or warehouse, or follow an app.",
            links: [
              { to: "/docs/data", hash: "choosing", label: "Choose the kind of source" },
              { to: "/docs/data", hash: "local-tables", label: "Upload a file as a table" },
              {
                to: "/docs/data/connections",
                hash: "connectors",
                label: "Connect a database or warehouse",
              },
              { to: "/docs/data/connections", hash: "apps", label: "Connect an app" },
              { to: "/docs/data/connections", hash: "apps-rest", label: "Read any REST API" },
            ],
          },
          {
            title: "Keep it flowing",
            body: "Share a connection, follow a source as it changes, and keep it connected.",
            links: [
              {
                to: "/docs/data/connections",
                hash: "sharing",
                label: "Share a connection with your team",
              },
              {
                to: "/docs/data/connections",
                hash: "apps-incremental",
                label: "Follow a source instead of re-reading it",
              },
              {
                to: "/docs/data/connections",
                hash: "reliability",
                label: "Keep a connection working",
              },
            ],
          },
          {
            title: "Find and understand data",
            body: "Every table you can read, described, with who owns it and what it holds.",
            links: [
              { to: "/docs/data/catalog", hash: "catalog", label: "Browse the catalog" },
              { to: "/docs/data/catalog", hash: "dataset-page", label: "Read a dataset's page" },
              {
                to: "/docs/data/catalog",
                hash: "personal-data",
                label: "See which columns hold personal data",
              },
              { to: "/docs/data/catalog", hash: "agent-access", label: "Give an agent access" },
            ],
          },
          {
            title: "Query it",
            body: "SQL in the browser or on the server, every query kept, and the slow ones made faster.",
            links: [
              {
                to: "/docs/data/workbench",
                hash: "workbench",
                label: "Write SQL in the workbench",
              },
              {
                to: "/docs/data/workbench",
                hash: "workbench-engine",
                label: "Know which engine runs it",
              },
              { to: "/docs/data/workbench", hash: "query-history", label: "Find a query you ran" },
              {
                to: "/docs/data/query-performance",
                hash: "find",
                label: "Find and speed up slow or costly queries",
              },
              { to: "/docs/data", hash: "troubleshooting", label: "Fix a problem" },
            ],
          },
        ]}
      />

      <H2 id="choosing">Which kind of source do you want?</H2>
      <P>
        There are four ways to get data in here and they are not interchangeable. Picking the wrong
        one is recoverable but tedious — a CSV uploaded monthly by hand is a warehouse connection
        nobody made, and a warehouse connected for a one-off question is a credential you now have
        to look after.
      </P>
      <Table
        headers={["", "Where the data lives", "Freshness", "Reach for it when"]}
        rows={[
          [
            <strong key="a">Upload a file</strong>,
            "Copied in, as a local dataset",
            "Frozen at upload — re-upload to update",
            "A one-off analysis, a hand-maintained list, or anything that has no system behind it. Fastest path from nothing to a chart.",
          ],
          [
            <strong key="b">Connect a database</strong>,
            "Stays where it is; queried in place",
            "Live — every query hits the source",
            "The data already lives in a system of record and must not go stale. This is the default for anything a business actually runs on.",
          ],
          [
            <strong key="c">Connect an app</strong>,
            "Pulled into local datasets on a schedule",
            "As fresh as the sync interval",
            "Stripe, Shopify, HubSpot, Salesforce, Jira, Zendesk, Google Sheets — SaaS tools with no query language of their own.",
          ],
          [
            <strong key="d">Crawl a bucket</strong>,
            "Stays in object storage; read per query",
            "Live, per file",
            "Files someone else drops into S3-compatible storage — exports, logs, partitioned Parquet.",
          ],
        ]}
      />
      <Callout kind="why" title="Queried in place versus pulled in is the real distinction">
        A database connection sends your question to the database. An app source cannot — SaaS APIs
        have no query language — so those rows are copied here on a schedule and behave exactly like
        an uploaded file afterwards. That is why apps have a sync interval and databases do not, and
        why a question about "right now" is answered honestly by one and approximately by the other.
      </Callout>
      <Table
        headers={["Also worth knowing", ""]}
        rows={[
          [
            "Uploads have a ceiling",
            <>
              500,000 rows per dataset (<C key="u">UPLOAD_MAX_ROWS</C>). Past that you want a
              database connection rather than a bigger file.
            </>,
          ],
          [
            "Connections are read-only",
            "The drivers accept a single SELECT-shaped statement and reject writes and DDL before execution. Still connect with a read-only account — the warehouse's own permissions are the real boundary, and this is the belt to that braces.",
          ],
          [
            "Bucket queries are not pushed down",
            <>
              Files are read up to 50,000 rows each and the query runs here, so a filter does not
              reduce what is fetched. Fine for exports; not a substitute for a warehouse.
            </>,
          ],
          [
            "You can mix them",
            "The catalog describes all four the same way, and the SQL workbench and agents treat a synced app table exactly like an uploaded one. Start with an upload to prove the question is worth answering, then connect the real source.",
          ],
        ]}
      />

      {/* ── LOCAL ── */}
      <H2 id="local-tables">Local tables</H2>
      <Steps
        items={[
          {
            title: "Upload",
            body: (
              <>
                Drag in a <C>.csv</C> or <C>.xlsx</C>, or paste rows. The first row is treated as
                headers.
              </>
            ),
          },
          {
            title: "Check the inferred column types",
            body: (
              <>
                A column of <C>2024-03-01</C> must be <strong>date</strong>, not text, or date
                filters and time-series charts will not work on it later. Fix it now — it is far
                more annoying after dashboards are built.
              </>
            ),
          },
          {
            title: "Name it for the model",
            body: (
              <>
                <C>monthly_revenue</C> is chosen correctly by agents far more often than{" "}
                <C>sheet1</C>. Lower case, underscores, no spaces.
              </>
            ),
          },
        ]}
      />
      <Callout kind="why">
        Table and column names are part of your prompt. When an agent has several tables attached,
        the schema is the only thing it has to go on — so naming is a functional improvement, not
        cosmetics.
      </Callout>

      {/* ── TROUBLESHOOTING ── */}
      <H2 id="troubleshooting">Troubleshooting</H2>
      <Table
        headers={["Symptom", "Cause", "Fix"]}
        rows={[
          [
            '"Table does not exist"',
            "Not in Allowed tables, or the agent guessed a name",
            "Add it to Allowed tables; rename cryptic tables; add AI descriptions.",
          ],
          [
            "It queried the wrong table",
            "Two similar names, no descriptions",
            "Generate AI descriptions — they are what the model disambiguates on.",
          ],
          [
            "Date filters do nothing",
            "Column imported as text",
            "Change the column type on the table to date.",
          ],
          [
            "Athena connection fails",
            "No query result location",
            <>
              Set <C key="o">output_location</C> to an S3 prefix, or configure one on the workgroup.
            </>,
          ],
          [
            "Managed Postgres refuses to connect",
            "TLS not enabled",
            <>
              Set <C key="s">ssl</C> to <C key="r">require</C>.
            </>,
          ],
          [
            "Snowflake auth fails",
            "Using a password",
            "This connector expects a programmatic access token (PAT), not your account password.",
          ],
          [
            "Connector test fails on a private host",
            "Outbound guard",
            <>
              Requests to private and link-local addresses are refused. The database must be
              reachable from wherever the app runs — see{" "}
              <DocLink key="s" to="/docs/self-hosting">
                Install &amp; deploy
              </DocLink>
              .
            </>,
          ],
          [
            "Agent totals are wrong",
            "It did arithmetic itself",
            "Enable the calculator tool and set temperature to 0.",
          ],
        ]}
      />

      <H2 id="use-cases">Use cases</H2>
      <H3 id="use-case-warehouse">The production warehouse, handed to the team</H3>
      <Steps
        items={[
          {
            title: "Integrations → Data sources → new connection",
            body: (
              <>
                Name it, pick the provider, enter a read-only login, test. The credential is
                encrypted at rest under <C>PROVIDER_CREDS_SECRET</C> and never shown again.
              </>
            ),
          },
          {
            title: "Admin → IAM → Access → share it with a group",
            body: "The connection runs as its owner; grantees query without ever holding the credential. Rows returned to an agent are capped, so a runaway SELECT * cannot flood a context window.",
          },
        ]}
      />
      <H3 id="use-case-azure">Catalog an Azure container</H3>
      <Steps
        items={[
          {
            title: "Data catalog → add a source → Azure Blob Storage / ADLS Gen2",
            body: "Container, storage account name, and an account key or SAS token.",
          },
          {
            title: "Read in place, or mount",
            body: (
              <>
                Files are read with DuckDB over <C>az://</C>; mount the container into the lakehouse
                as a read-only source when agents should query it with SQL.
              </>
            ),
          },
        ]}
      />
      <H3 id="use-case-jira">Ask an agent about Jira, or Zendesk</H3>
      <Steps
        items={[
          {
            title: "Integrations → Apps → Jira",
            body: (
              <>
                Site URL, account email, API token, optional project keys. Each project becomes a
                stream (<C>issues:KEY</C>) that syncs into a local table on a schedule. Zendesk
                works the same way and exposes tickets, users and organizations.
              </>
            ),
          },
          {
            title: "Give an agent the synced tables as a source",
            body: "Which open bugs in PROJ are older than thirty days? The answer comes from your copy of the data, on your schedule, with the same provenance as any other read.",
          },
        ]}
      />

      <NextPrev current="/docs/data" />
    </>
  );
}
