import { createFileRoute } from "@tanstack/react-router";
import {
  C,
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

export const Route = createFileRoute("/docs/lakehouse_/sharing")({
  head: () => ({
    meta: [
      { title: "Sharing lakehouse tables — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Using lakehouse tables from other tools, sharing tables outside the platform with personal data handled, and reading and publishing Iceberg tables.",
      },
      { property: "og:title", content: "Sharing lakehouse tables — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Other tools, shares outside the platform, and Iceberg.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/lakehouse/sharing" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/lakehouse/sharing" }],
  }),
  component: LakehouseSharingPage,
});

function LakehouseSharingPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Sharing lakehouse tables"
        description="Using lakehouse tables from other tools, sharing tables outside the platform with personal data handled, and reading and publishing Iceberg tables."
      />
      <P>
        Part of the <DocLink to="/docs/lakehouse">Lakehouse</DocLink> guide. Getting tables to the
        people and tools outside it.
      </P>

      <H2 id="sharing-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            Tables you own: a share takes only those, and a connection, dashboard or agent reads
            what its owner&apos;s grants allow.
          </>,
          <>
            For a share, two addresses the recipient can reach. The profile they are given points at
            the address you opened the app at, followed by <C>/api/delta-sharing</C>, and the files
            arrive through links signed for <C>LAKEHOUSE_S3_PUBLIC_ENDPOINT</C>. On an install
            reached as <C>localhost</C>, both work only for someone on the same machine.
          </>,
          <>
            For Iceberg, a REST catalog&apos;s endpoint and the warehouse it serves, with its bearer
            token or OAuth2 client credentials saved first under{" "}
            <strong>Integrations → Secrets</strong>: the form takes their names, not their values.
          </>,
        ]}
      />

      <H2 id="ecosystem">Across the ecosystem</H2>
      <P>
        The lakehouse registers as a <strong>warehouse connection</strong> (Integrations → Data
        sources → AgentSwarms Lakehouse — no credentials, it runs under your schema grants). That
        one connection wires it into everything:
      </P>
      <Table
        headers={["Surface", "How it reaches the lakehouse"]}
        rows={[
          [
            "BI Workbench & dashboards",
            "Pick the Lakehouse connection as a query source, like any warehouse.",
          ],
          [
            "AI Analyst & agents",
            "The warehouse_query tool runs against it, as the connection's owner, for an agent with SQL query on whose picker allows the connection (or picks nothing).",
          ],
          [
            "Data Catalog",
            "Add a warehouse source over the connection — schemas and tables are crawled with row counts.",
          ],
          [
            "ETL Pipelines",
            "Dedicated Lakehouse table source and target nodes — replace, append or merge, checked against the pipeline owner's schema grants.",
          ],
        ]}
      />
      <P>
        A shared connection always runs as its <strong>owner</strong>: a dashboard or agent using it
        reads what the owner can read, never the viewer&apos;s own grants — the standard the rest of
        the platform&apos;s connections follow.
      </P>

      <H2 id="sharing">Sharing tables outside the platform</H2>
      <P>
        A grant shares a schema with someone who has an account here. <strong>Shares</strong> hand
        tables to people who do not, over the Delta Sharing protocol — the delta-sharing Python
        package, Spark or any other Delta Sharing client. On the lakehouse page,{" "}
        <strong>Shares</strong>: create a share, add the tables you own (each with an optional row
        filter and masked columns on top of the table&apos;s own policy), mint a recipient token and
        give them the profile it shows once.
      </P>

      <Shot
        src="/docs-shots/lakehouse/shares.png"
        alt="The Shares dialog: a short explanation of Delta Sharing, a New share form with Name (in the recipient's URL), Description and Create share, and No shares yet"
        width={672}
        height={324}
        caption="Lakehouse → Shares. The name becomes part of the recipient's URL; tables, row filters, masked columns and recipient tokens are added to the share once it exists."
      />
      <Steps
        items={[
          {
            title: "What a recipient receives is a governed snapshot, never your files",
            body: "The lakehouse's Parquet keeps deleted rows and a presigned URL bypasses every policy, so each read serves a SELECT through the same policy rewrite as any reader here, written to Parquet beside the lake with deletes applied. An unchanged table is written once; a change bumps the version the client sees.",
          },
          {
            title: "The recipient's side",
            body: (
              <>
                <C>
                  delta_sharing.load_as_pandas(&quot;finance.share#finance.analytics.revenue&quot;)
                </C>{" "}
                — files arrive through presigned URLs signed for <C>LAKEHOUSE_S3_PUBLIC_ENDPOINT</C>
                , valid for <C>SHARE_URL_EXPIRY_SECONDS</C>. Revoking a token stops the next
                request; every read is audited under the token&apos;s label.
              </>
            ),
          },
        ]}
      />

      <H3 id="share-create">Create a share and add tables</H3>
      <Steps
        items={[
          {
            title: "Name the share",
            body: (
              <>
                On the lakehouse page, select <strong>Shares</strong>. Under{" "}
                <strong>New share</strong>, type a name and press <strong>Create share</strong>. The
                name is turned into its URL form when it is saved: <C>Finance Q3</C> becomes{" "}
                <C>finance-q3</C>, and the toast says <em>Share &quot;finance-q3&quot; created</em>.
                Share names are in recipients&apos; URLs, so each is used once on the instance: a
                name already taken, by you or by anyone else, is refused with{" "}
                <em>A share named &quot;finance-q3&quot; already exists</em>.
              </>
            ),
          },
          {
            title: "Add a table you own",
            body: (
              <>
                Pick the table under <strong>Add a table you own</strong> (the list holds only
                tables in schemas you own), set the optional fields below, and press{" "}
                <strong>Add table</strong>. The row under <strong>Tables in</strong> shows the
                table, any <em>rows:</em> filter and <em>masked:</em> columns, and{" "}
                <em>not read yet</em> until a recipient&apos;s first read writes its snapshot; then{" "}
                <em>snapshot v… · N rows</em>.
              </>
            ),
          },
          {
            title: "Mint a token for each recipient",
            body: (
              <>
                Under <strong>Recipients of</strong>, give the token a label and press{" "}
                <strong>Mint recipient token</strong>. The profile appears once, with{" "}
                <strong>Copy profile</strong> and <strong>Download .share</strong>; the token in it
                is not shown again. The token&apos;s row then shows its first characters, how often
                and when it was last used, and its expiry. The bin revokes it: the recipient&apos;s
                next request is refused, and the row leaves the list.
              </>
            ),
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "Name (in the recipient's URL)",
            required: true,
            body: "The share's name in the recipient's URL and in what they load (finance-q3#schema.table). Saved in lower case; any other character becomes -.",
            limits: "Lower-case letters, digits, - and _; up to 63 characters",
            example: "finance-q3",
          },
          {
            name: "Description",
            required: false,
            body: "Shown to you only, in the share list.",
            limits: "Up to 400 characters",
          },
        ]}
      />
      <P>The fields for each table you add:</P>
      <FieldList
        items={[
          {
            name: "Add a table you own",
            required: true,
            body: "The table to share. Sharing is the schema owner's decision alone, so a table in a schema you were granted is not offered.",
          },
          {
            name: "Shared as",
            required: false,
            body: "The name the recipient sees for the table. A share holds a table once, and a name once: adding either again is refused with That table, or that name, is already in the share.",
            default: "The table's own name",
            limits: "Letters, digits, _ and -, up to 128 characters, not starting with -",
          },
          {
            name: "Rows they can see",
            required: false,
            body: (
              <>
                A condition on the table&apos;s own columns, applied on top of the table&apos;s own
                policy. It is tried against the table before it is saved: a column that does not
                exist is refused with the engine&apos;s message and its candidates, and a subquery,
                another table or a table function is refused outright. <C>@me</C> stands for the
                token&apos;s <strong>Recipient email</strong> (or <C>share:</C> and the token label,
                for a token with none) and <C>@user_id</C> for the token itself; a filter with
                either is written as a snapshot per token, so recipients never share one.
              </>
            ),
            limits: "Up to 2,000 characters",
            example: "region = 'EMEA', or owner_email = @me",
          },
          {
            name: "Masked columns",
            required: false,
            body: "Column names, comma-separated, masked for this share's recipients on top of the table's policy. A name the table does not have is refused. To mask more later, use the eye button on the table's row; masks only add there.",
            limits: "Up to 200 columns",
            example: "email, phone",
          },
          {
            name: "How masked",
            required: false,
            body: "Blank empties the value. Scramble replaces a text value with its MD5 hash, so the column still joins and counts distinct values without showing what it holds; a column that is not text is blanked either way.",
            default: "Blank",
          },
        ]}
      />
      <P>The fields for each recipient token:</P>
      <FieldList
        items={[
          {
            name: "Token label",
            required: true,
            body: "Who the token is for. Every read is audited under it, and the profile's download is named after the share.",
            limits: "Up to 80 characters",
            example: "Auditors",
          },
          {
            name: "Recipient email (binds @me)",
            required: false,
            body: "What @me means in a row filter, for this token. Without one, @me matches no real address, so a filter built on it hands this token no rows.",
          },
          {
            name: "Expires in days",
            required: false,
            body: "Days until the token stops working, counted from now. The token's row shows the date.",
            default: "Never",
            limits: "A whole number from 1 to 3,650",
          },
        ]}
      />
      <P>
        A field the server refuses is named in the toast with what it takes, for example{" "}
        <em>Shared as: letters, digits, _ and - only, up to 128 characters, not starting with -</em>{" "}
        (before R676, the toast showed the check&apos;s raw output). Deleting a share (the bin next
        to its name) stops every token it has and removes the snapshots written for them; your
        tables are untouched.
      </P>

      <H3 id="share-personal-data">Personal data in a share</H3>
      <P>
        A recipient reads what the table&apos;s policy and the share leave visible, so a column of
        email addresses named <C>contact</C> goes out as it is unless something masks it. A few
        times a day the scheduler reads up to 500 rows of every table in a share that has a live
        token (not revoked, not expired), as its owner, and looks at the values, not only the names,
        the same way a shared dataset is checked. When a personal column reaches the recipients, the
        share&apos;s owner gets a suggestion in the approvals inbox and a notification, naming the
        columns and what they hold. Approving masks them in that share from the recipients&apos;
        next read (blank, or scrambled if the table is shared that way); your own queries and the
        table are unchanged. Rejecting leaves the share as it is, and you are not asked about those
        columns again.
      </P>
      <P>
        You can mask more columns yourself too: in <strong>Shares</strong>, the eye button on a
        shared table takes the column names. Both ways go through one action, checked against who
        owns the share, and both are audited. Masks only add there; to show a column again, remove
        the table from the share and add it back.
      </P>

      <H2 id="iceberg">Iceberg interop</H2>
      <P>
        The lakehouse speaks Apache Iceberg in both directions through the engine&apos;s iceberg
        extension, so a table built here is readable by Spark, Trino, Flink, Snowflake or
        Databricks, and a table they own is queryable here without a copy.
      </P>
      <UL>
        <li>
          <strong>Register a catalog.</strong> Under Lakehouse → <strong>Iceberg</strong>, add an
          Iceberg REST catalog: its endpoint, the warehouse it serves, and how to authenticate
          (none, a bearer token, or OAuth2 client credentials) given as secret names from{" "}
          <strong>Integrations → Secrets</strong>. Lakekeeper, Apache Polaris, Nessie, Unity Catalog
          and Snowflake Open Catalog speak this protocol with those. OAuth2&apos;s server URI is
          optional: left empty, the token is asked for at the catalog&apos;s own{" "}
          <C>/v1/oauth/tokens</C> (before R458 an empty one failed every attach). Tested against
          Apache Polaris 1.8.0 with OAuth2 and credentials it vends; on a MinIO-style store Polaris
          needs <C>&quot;kmsUnavailable&quot;: true</C> in the catalog&apos;s storage config. AWS
          Glue&apos;s and S3 Tables&apos; REST endpoints need AWS SigV4 signing, which this form
          does not offer yet. <em>Table files are read with</em> decides where the file credentials
          come from: the catalog vends them, or the lakehouse&apos;s own storage credentials read
          them when both live in one store, and the catalog is then not asked to vend. The catalog
          is attached and asked for its namespaces before it is saved; registered catalogs attach
          when the engine boots, and one that fails is marked on its row and skipped, then tried
          again every five minutes, in the background: no page or query waits for a catalog that has
          stopped answering, and a query that reads one waits for that catalog alone. A namespace or
          table with a hyphen in its name mounts like any other; a nested namespace (
          <C>finance.eu</C>) is not listed by the engine on this DuckDB version.
        </li>
        <li>
          <strong>Over a private path.</strong> The engine calls the catalog itself, so a catalog on
          a private endpoint keeps its name and resolves privately; there is nothing else to enter.{" "}
          <em>Check network path</em> says where the endpoint and the OAuth2 server resolve, private
          or public. <em>Require a private network path</em>, per catalog, attaches it only when
          both resolve only to private addresses: checked at every attach and at every engine sync,
          which detaches a catalog whose name stops resolving privately and says why on its row; a
          query on one of its mounts then names the catalog and gives that reason. It attaches again
          at the first query after its name resolves privately again. A proxy does not count, since
          the engine reads the proxy settings itself. The table files are read where the catalog
          points; the rule does not reach them.
        </li>
        <li>
          <strong>Mount a namespace.</strong> A namespace becomes a lakehouse schema: one read-only
          view per table, owned by you, shareable through IAM, read through the per-user statement
          guard. Nothing is copied. <em>Refresh</em> brings the views level with the namespace. A
          statement can never name an attached catalog directly; the only way to an Iceberg table is
          a mount you can see.
        </li>
        <li>
          <strong>Read a mounted table.</strong> Its tab shows what the table is, from its own
          metadata: the format version and the v3 features in use (deletion vectors, row lineage,
          VARIANT, nanosecond timestamps, column defaults), the partition spec and whether it
          changed, the sort order, how the schema evolved (renames are told apart from a drop and an
          add), its branches, tags and snapshots with the rows each one left, and upkeep: delete
          files read on every scan, small files, a long history, each with the Spark procedure that
          deals with it.
        </li>
        <li>
          <strong>Maintain a mounted table.</strong> On a deployment with a Spark engine, the
          catalog&apos;s owner runs an upkeep item from the panel: <em>Compact on Spark</em> merges
          small files, <em>Rewrite on Spark</em> rewrites the files deletes apply to without the
          deleted rows, and <em>Expire on Spark</em> removes snapshots older than the days you set,
          keeping at least the newest you set (branches and tags stay; time travel to a removed
          snapshot does not, and that cannot be undone). Each asks first, runs as a Spark job (the
          catalog configured on that job&apos;s own session, its credentials from the job&apos;s
          environment), says what the procedure did, and reads the table again. The rows never
          change. Audited as <C>lakehouse.iceberg.maintain</C>. Spark has Iceberg since R459 moved
          it to 4.1: Iceberg publishes no runtime for Spark 4.2.
        </li>
        <li>
          <strong>Time travel on a mounted table.</strong> Click a snapshot, a branch or a tag to
          see the table as it was there, with that snapshot&apos;s columns. Only the owner of a
          table under a security policy can, since the policy cannot apply to the past.
        </li>
        <li>
          <strong>Publish a table.</strong> On a table tab, <em>Publish to Iceberg</em> writes a
          copy into a catalog namespace as an Iceberg table: the table from the source&apos;s own
          columns, then its rows, as format v2 (read by every engine) or v3, partitioned by up to
          four keys (<C>day(ts)</C>, <C>bucket(16, id)</C>, <C>truncate(2, code)</C> and the rest).
          A table with a VARIANT or nanosecond column is v3 only, and the dialog says so before
          anything is sent. <em>Upsert into it by key</em> updates the rows whose keys match and
          adds the rest, in one catalog commit (one snapshot when every row matched, two when it
          also added rows; on v3 the rewritten rows are marked with deletion vectors); a key that
          appears twice in the source is refused, since the merge could not tell which row to keep,
          and a VARIANT, nested or JSON column cannot be a key. A publish whose rows do not go in
          removes the empty table it made. Replace never leaves the name empty: over a table with
          the same columns it swaps the rows in one commit, so readers see the old rows or the new
          ones; otherwise it stages the new table and renames it into place (a reader can miss the
          table for the moment between the two renames, never find it empty), and a swap that fails
          puts the old table back. Refuse keeps an existing one. Only the owner can publish a table
          that has a security policy: a reader sees it through the owner&apos;s filter and masks,
          which an Iceberg copy cannot carry. Import is the reverse: an Iceberg table copied into a
          schema you created, as a real lakehouse table.
        </li>
        <li>
          <strong>Audited:</strong> catalog definitions through the <C>iceberg_catalog</C> row
          trigger; <C>lakehouse.iceberg.mount</C>, <C>lakehouse.iceberg.refresh</C>,{" "}
          <C>lakehouse.iceberg.publish</C> (with the format version, partition spec or upsert keys),{" "}
          <C>lakehouse.iceberg.import</C>, <C>lakehouse.iceberg.time_travel</C> and{" "}
          <C>lakehouse.iceberg.maintain</C> with the catalog, namespace, table and row counts;{" "}
          <C>lakehouse.changes</C> for a change feed read; <C>lakehouse.iceberg.network_rule</C> and{" "}
          <C>lakehouse.iceberg.private_path.refused</C> for the private-path rule.
        </li>
      </UL>

      <NextPrev current="/docs/lakehouse/sharing" />
    </>
  );
}
