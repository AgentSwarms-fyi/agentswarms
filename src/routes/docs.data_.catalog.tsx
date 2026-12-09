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
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/data_/catalog")({
  head: () => ({
    meta: [
      { title: "Finding and using data in the catalog — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "The catalog of every table you can read, a dataset's own page with its columns, owner, quality and personal data, and giving an agent access to a table.",
      },
      {
        property: "og:title",
        content: "Finding and using data in the catalog — AgentSwarms Documentation",
      },
      { property: "og:description", content: "The catalog, a dataset's page, and agent access." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/data/catalog" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/data/catalog" }],
  }),
  component: DataCatalogPage,
});

function DataCatalogPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Finding and using data in the catalog"
        description="The catalog of every table you can read, a dataset's own page with its columns, owner, quality and personal data, and giving an agent access to a table."
      />
      <P>
        Part of the <DocLink to="/docs/data">Data Catalog &amp; SQL</DocLink> guide. Where a table
        is described once, and what an agent may read of it.
      </P>

      {/* ── CATALOG ── */}
      <H2 id="catalog">The catalog</H2>
      <Table
        headers={["Feature", "What it gives you"]}
        rows={[
          [
            "Column profiles",
            "Row counts, null rates, distinct values, min/max per column — the fastest way to spot a column that is 90% empty before charting it.",
          ],
          [
            "AI descriptions",
            "Generated plain-English descriptions for tables and columns. Agents read these too, so a described catalog measurably improves tool choice. AI docs in the asset drawer writes the description and leaves the owner, status and tags you are editing as they are; Save keeps them.",
          ],
          [
            "Lineage",
            "What a dataset came from and what depends on it — prep flows, dashboards, metrics, and the ML models that train on a lakehouse table, score it or write predictions into it — down to the column: which source columns fed each column of a pipeline's target or a SQL model, with steps the tracer cannot read marked. Check before changing or deleting anything.",
          ],
          [
            "Business glossary",
            'Define terms once ("active customer") and attach them to columns so the definition travels with the data.',
          ],
          [
            "Column tags",
            "Tag a column pii or a table restricted in the asset drawer, and a lakehouse tag policy masks or filters it everywhere the tag appears — one rule, not one per table.",
          ],
          [
            "Change detection",
            "Scheduled crawls report new, changed and removed columns, so an altered upstream schema surfaces as a change rather than a broken dashboard.",
          ],
          ["Owner & status", "Who owns it and when it was last crawled."],
        ]}
      />
      <P>
        <strong>Query data</strong> on any dataset opens it in the workbench with the table loaded.
      </P>

      <H2 id="catalog-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            Nothing, for tables in this workspace: uploads and prepared datasets are cataloged as
            they are made.
          </>,
          <>
            For a warehouse or database, a connection under{" "}
            <DocLink to="/docs/data/connections">Integrations → Data sources</DocLink>; the crawler
            reads through it.
          </>,
          <>
            For a bucket, its name and a key that may list and read it, saved under{" "}
            <DocLink to="/docs/secrets">Secrets</DocLink> (the wizard can create one in place). For
            an Iceberg REST catalog, a Hive Metastore or the AWS Glue Data Catalog, its address and,
            where it needs one, a read-only credential.
          </>,
        ]}
      />

      <H2 id="add-source">Add a data source</H2>
      <Steps
        items={[
          {
            title: "Pick what to catalog",
            body: (
              <>
                In the Data Catalog, press <strong>Add data source</strong> and choose{" "}
                <strong>Warehouse / database</strong>, <strong>Object storage bucket</strong>,{" "}
                <strong>Iceberg REST catalog</strong>, <strong>Hive Metastore</strong> or{" "}
                <strong>AWS Glue Data Catalog</strong>, then <strong>Continue</strong>.
              </>
            ),
          },
          {
            title: "Describe where it is",
            body: "Name the source and fill in that kind's fields (a bucket's are below). Connection details are encrypted on the server and never sent back to the browser.",
          },
          {
            title: "Connect and crawl",
            body: (
              <>
                Press <strong>Connect &amp; crawl</strong>. The connection is tested first, then the
                crawler lists every table or object, infers each schema and flags columns that look
                like personal data. If something fails, fix it and use <strong>Re-crawl</strong> on
                the source.
              </>
            ),
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "Source name",
            required: true,
            limits: "At most 60 characters; letters, numbers, spaces, - _ and . only",
            example: "Data lake raw",
            body: "How the source is listed in the catalog and in pickers such as Mount data lake. A bucket's name fills it in when it is empty.",
          },
          {
            name: "Provider",
            required: true,
            default: "Amazon S3",
            body: "Amazon S3, Google Cloud Storage, Cloudflare R2, MinIO, DigitalOcean Spaces, Backblaze B2, a custom S3-compatible store, or Azure Blob Storage / ADLS Gen2.",
          },
          {
            name: "Region",
            required: false,
            default: "us-east-1",
            body: "The bucket's region.",
          },
          {
            name: "Endpoint URL",
            required: false,
            body: "Required for every provider but Amazon S3, where empty means the region's own endpoint; an S3 interface endpoint goes here too.",
          },
          {
            name: "Bucket (Container on Azure)",
            required: true,
            example: <C>my-data-lake</C>,
            body: "The bucket or container to catalog.",
          },
          {
            name: "Prefix",
            required: false,
            example: <C>raw/sales/</C>,
            body: (
              <>
                Only objects under this path are listed. Use it for a large bucket: a crawl lists at
                most 50,000 objects (<C>CATALOG_MAX_OBJECTS</C>) and says so when it stops.
              </>
            ),
          },
          {
            name: "Access key ID and Secret access key",
            required: true,
            body: "Picked by name from your secrets. On Azure, the storage account name and its account key or SAS token.",
          },
          {
            name: "Require a private network path",
            required: false,
            default: "Off: public is allowed",
            body: "Refuses every read, before it is sent, unless the store resolves to a private address. The connection test shows which path was used.",
          },
        ]}
      />

      <H2 id="dataset-page">A dataset&apos;s page</H2>
      <P>
        Every dataset stored here has a page of its own, at <C>/data-sql/&lt;id&gt;</C>: search, My
        work and a dataset&apos;s link all open it, and <strong>Open its page</strong> in the
        catalog&apos;s drawer does too. It starts with one plain verdict and the facts it rests on:
        how long ago its rows were last loaded (against its own freshness check when it has one,
        otherwise a day), whether its checks pass, where its rows come from, and how many things of
        yours are built on it. There is no score: the facts are short enough to read.
      </P>

      <Shot
        src="/docs-shots/data/asset-drawer.png"
        alt="The catalog drawer for gp_race_results: a PII badge, Open its page, source Local tables and type table · sample, a dashboard that uses it, quality checks not run, no previous versions, and its 29 columns with their types"
        width={512}
        height={800}
        caption="Clicking a row in the catalog opens this drawer, the quick look: what uses the dataset, its checks, its versions and its columns. Open its page goes to the full page described here."
      />
      <Table
        headers={["Tab", "What it shows", "Who sees it"]}
        rows={[
          [
            "Overview",
            "The verdict; which columns look personal and, for the owner, who else can read them; where its rows come from (an upload, a warehouse copy, a synced connection, or the data-prep flow that writes it and how often that flow refreshes it); and what uses it: dashboards, semantic models, AI analysts and agents that name it, data-prep flows, saved metrics, and how many analysts and agents read every dataset of yours.",
            "Everyone who can open it; the source is the owner's",
          ],
          ["Sample", "The first 100 rows, as the reader may see them.", "Everyone"],
          [
            "Columns",
            "What each column holds, read from the first 500 rows: numbers, dates, text or true/false, whether it looks personal, how many are empty, how many different values, the range, the most common values.",
            "Everyone",
          ],
          [
            "Checks and versions",
            "Its data-quality checks and freshness check, and the versions kept before each overwrite, with restore.",
            "Owner",
          ],
          [
            "Schema changes",
            "Columns added and removed between the kept versions and today.",
            "Owner",
          ],
          [
            "Access",
            "For the owner: every grant on it — the person or group (and how many are in the group), the rows it allows, the columns it hides, and who gave it when. For someone it is shared with: whether their access leaves out rows or columns, never which.",
            "Owner, and whoever it is shared with",
          ],
        ]}
      />
      <P>
        Grants are made by an administrator under Admin → IAM → Access; the page shows them, and the
        one change it makes to them is hiding personal columns (below). <strong>Query</strong> opens
        the workbench with a first query on the dataset written and run, and the owner&apos;s{" "}
        <strong>Delete</strong> lists what would break first, as everywhere else.
      </P>

      <H3 id="personal-data">Personal data</H3>
      <P>
        The page says which columns look personal, and how it knows. Where a column&apos;s values
        have a shape, the values decide: email addresses, phone numbers, payment card numbers (with
        their checksum), ID numbers, bank account numbers (IBAN, with its checksum), IP addresses
        and keys or tokens. A column named <C>contact</C> full of email addresses is found, and one
        named <C>email_campaign_id</C> full of numbers is not. Where values have no shape to check
        (people&apos;s names, postal addresses, dates and places of birth, pay, gender, passwords
        and their hashes), the column&apos;s name decides. A text column that only mentions an email
        address, a card number, an ID or a key now and then is found too. Each finding says what it
        rests on: &quot;48 of 50 values are email addresses&quot;, or &quot;Its name suggests
        people&apos;s names&quot;. The patterns are the ones the guardrails redact from chat with.
      </P>
      <P>
        A name&apos;s last word says what the column holds. A column named for something personal
        but ending in a key, a time or a description of it holds none of it: <C>address_id</C>,{" "}
        <C>email_confirmed_at</C>, <C>phone_type</C> and <C>is_email_verified</C> are not marked.
        Some keys are the data, and stay marked: a date key such as <C>birth_date_sk</C>, a key to a
        gender or a country of birth, and <C>email_id</C>, which in common usage is the address
        itself (ten values without an @ overrule it). A column whose values are all true or false
        holds no name, address or password, whatever it is called. The name check is held to the
        columns of public sample schemas, every column of each table.
      </P>
      <P>
        For the owner, each personal column also says how many of the dataset&apos;s grants can read
        it. <strong>Hide from shares…</strong> hides the columns you choose from every grant on the
        dataset: the people it is shared with stop seeing them wherever they read it, and you still
        see everything. It only ever takes something away, which is why the owner may do it to a
        grant an administrator made; an administrator can show a column again under Admin → IAM →
        Access. Every change is audited.
      </P>
      <Callout title="Asked in your approvals">
        A few times a day the scheduler looks at every shared dataset. When a personal column can be
        read through a grant, its owner gets a suggestion in the approvals inbox, and a
        notification, naming the columns and what they hold. Approving hides them from every grant
        on the dataset, through the same action as the button, checked against who owns the dataset
        rather than what the suggestion says. Rejecting leaves the shares as they are, and you are
        not asked about those columns again. Lakehouse tables shared outside the platform are
        checked the same way:{" "}
        <DocLink to="/docs/lakehouse/sharing#share-personal-data">personal data in a share</DocLink>
        .
      </Callout>

      {/* ── AGENTS ── */}
      <H2 id="agent-access">Giving an agent access</H2>
      <Steps
        items={[
          {
            title: "Open the agent → Tools",
            body: (
              <>
                Enable <C>sql_query</C>. Also enable <C>calculator</C> — see the warning below.
              </>
            ),
          },
          {
            title: "Set Allowed tables",
            body: "Tick the tables the agent may read; it sees only those. Leave every box empty, tables and connections alike, and it can read every table and every warehouse connection you can. Tick only tables, and it reaches no warehouse or lakehouse connection.",
          },
          {
            title: "Mention the data in the system prompt",
            body: (
              <>
                e.g.{" "}
                <em>
                  "Use sql_query for anything involving counts, totals or dates. Never estimate a
                  number you could compute."
                </em>
              </>
            ),
          },
          {
            title: "Test with a counting question",
            body: "Ask for a total. Check the sources under the answer name the table — if they name a document instead, it answered from prose.",
          },
        ]}
      />
      <P>
        At run time the agent sees each table's name, columns and a small sample of rows, writes a{" "}
        <C>SELECT</C>, and gets real rows back.
      </P>
      <Callout kind="warn" title="Read-only, and scoped to you">
        Only <C>SELECT</C> is accepted — writes and DDL are rejected before execution. Queries run
        under your identity and row-level security, so an agent cannot read a table you cannot. When
        an agent runs for an anonymous embed visitor it is explicitly scoped to the owner's data.
      </Callout>

      <NextPrev current="/docs/data/catalog" />
    </>
  );
}
