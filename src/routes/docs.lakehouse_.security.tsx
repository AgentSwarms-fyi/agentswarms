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
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/lakehouse_/security")({
  head: () => ({
    meta: [
      { title: "Securing lakehouse tables — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Row and column security, policies by tag, governance and access, and keeping a table's files under a customer's key.",
      },
      { property: "og:title", content: "Securing lakehouse tables — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Row and column security, tags, governance and customer keys.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/lakehouse/security" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/lakehouse/security" }],
  }),
  component: LakehouseSecurityPage,
});

function LakehouseSecurityPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Securing lakehouse tables"
        description="Row and column security, policies by tag, governance and access, and keeping a table's files under a customer's key."
      />
      <P>
        Part of the <DocLink to="/docs/lakehouse">Lakehouse</DocLink> guide. Who can read what,
        enforced on every query.
      </P>

      <H2 id="security-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A lakehouse schema you own. Only its owner sees a table&apos;s <strong>Security</strong>{" "}
            button, and a tag rule you write applies to tables in your own schemas.
          </>,
          <>
            Someone to read it: a policy narrows a grant, so a reader needs the schema shared with
            them first, which a superadmin does from <strong>Admin → IAM → Access</strong> (
            <DocLink to="/docs/lakehouse/security" hash="governance">
              Governance and access
            </DocLink>
            ).
          </>,
          <>
            For a rule by tag, the tags themselves, set on a table or a column in the{" "}
            <DocLink to="/docs/data/catalog">Data Catalog</DocLink>.
          </>,
          <>
            For files under a customer&apos;s key, S3 or Cloud Storage and a key in that
            cloud&apos;s KMS, assigned by a superadmin under{" "}
            <strong>Admin → IAM → Settings → Customer keys</strong>. Nothing here needs it.
          </>,
        ]}
      />

      <H2 id="policies">Row and column security</H2>
      <P>
        A grant gives someone a whole schema; a <strong>policy</strong> narrows what they see inside
        one table. The <strong>Security</strong> button on a table sets which rows a reader gets and
        which column values are hidden — blanked, or scrambled to a digest that stays groupable and
        joinable but unreadable. Two placeholders make one rule serve everyone:{" "}
        <code className="font-mono">@me</code> becomes the reader&apos;s email and{" "}
        <code className="font-mono">@user_id</code> their id, so <C>owner_email = @me</C> gives each
        person exactly their own rows.
      </P>
      <P>
        Only the schema owner sees the button or the rule — showing a reader the filter would tell
        them precisely what they are denied. The owner is never filtered themselves, because a rule
        its author can&apos;t see through would be impossible to check. And a policed table is
        read-only for everyone else: a reader who sees part of a table must not be able to update or
        delete the parts hidden from them.
      </P>
      <P>
        Enforcement rewrites the reader&apos;s SELECT before it runs, turning each reference to a
        policed table into a subquery that carries the filter and the masks. The rewrite is applied
        to the AST DuckDB itself produced, not to the SQL text — text rewriting can be defeated by
        comments, casing, aliases or a CTE, while the parser sees through all of them. If the
        rewrite can&apos;t be completed, the query is refused rather than run unfiltered. A
        reader&apos;s <C>SUMMARIZE</C> goes through the same rewrite, so its minimums, maximums and
        counts are over the rows and values they may see. Filters are checked against the real table
        when you save, so a typo surfaces then rather than by blocking every reader at once.
      </P>

      <H3 id="security-set">Set a table&apos;s security</H3>
      <Steps
        items={[
          {
            title: "Open the table's Security",
            body: (
              <>
                On the lakehouse page, select a table in a schema you own and press{" "}
                <strong>Security</strong>. The dialog is titled <em>Security for schema.table</em>.
                Securing a table of a mounted data lake or Iceberg catalog is refused with{" "}
                <em>Data-lake mounts are read-only — secure the source instead</em>: its rules
                belong to the source.
              </>
            ),
          },
          {
            title: "Say which rows and which columns",
            body: (
              <>
                Type a condition under <strong>Rows they can see</strong>, select the columns to
                hide under <strong>Columns they can&apos;t read</strong> (a selected column reads{" "}
                <em>hidden</em>), and choose <strong>Blank</strong> or <strong>Scramble</strong>.
              </>
            ),
          },
          {
            title: "Apply it",
            body: (
              <>
                Press <strong>Apply security</strong>; the toast says <em>Security applied</em>.
                With no condition and no column selected the button reads{" "}
                <strong>Remove security</strong>, and pressing it removes the policy (
                <em>Security removed</em>). Every change is in the audit trail as{" "}
                <C>lakehouse.policy</C>.
              </>
            ),
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "Rows they can see",
            required: false,
            body: (
              <>
                A condition over this table&apos;s own columns. <C>@me</C> becomes the reader&apos;s
                email and <C>@user_id</C> their id. It is run against the table before it is saved:
                a column that does not exist is refused as{" "}
                <em>That row filter is not valid on this table</em> with the engine&apos;s reason,
                and a subquery, another table or a table function is refused outright.
              </>
            ),
            default: "Empty: every row",
            limits: "Up to 4,000 characters",
            example: "owner_email = @me",
          },
          {
            name: "Columns they can't read",
            required: false,
            body: "Every column of the table, by its own name, including names with capitals or a leading underscore (before R677 such a column was listed and could not be hidden). Select to hide; select again to show.",
            limits: "Up to 64 columns",
          },
          {
            name: "How to hide them",
            required: false,
            body: "Shown once a column is selected. Blank: values come back empty, for every column type. Scramble: a text column comes back as its MD5 digest, still groupable and joinable but unreadable; a column of any other type is blanked.",
            default: "Blank",
          },
        ]}
      />

      <H3 id="tag-policies">Policies by tag</H3>
      <P>
        A policy names one table; a <strong>tag policy</strong> is one rule written once, applied
        wherever the tag is. Tag columns and tables in the Data Catalog (a column&apos;s tags sit in
        the asset drawer&apos;s Columns table and survive re-crawls), then under the lakehouse
        page&apos;s <em>Tag policies</em> button say that every column tagged <C>pii</C> is blanked
        or scrambled, or that every table tagged <C>restricted</C> shows only rows where a condition
        holds. At read time the rules are folded into the same per-table policy the rewrite enforces
        — masks union, filters AND, a blank beats a scramble — so a table with no policy of its own
        but a tagged column gets one. The owner is never filtered.
      </P>

      <Shot
        src="/docs-shots/lakehouse/tag-policies.png"
        alt="The Policies by tag dialog: No rules yet, and a new rule with Tag pii, Applies to Columns with the tag — mask, How Blank — empties the value, any type, and a Save rule button"
        width={512}
        height={366}
        caption="Tag policies, on the Lakehouse page. One rule per tag: here every column tagged pii would be blanked for the people a schema is shared with. You are never filtered."
      />
      <P>
        Press <strong>Tag policies</strong>, fill in a new rule and press <strong>Save rule</strong>
        ; the toast says <em>Rule saved for &quot;pii&quot;</em>. A tag holds one column rule and
        one table rule: saving the same tag and kind again replaces it. The bin on a rule&apos;s row
        removes it.
      </P>
      <FieldList
        items={[
          {
            name: "Tag",
            required: true,
            body: "The Data Catalog tag the rule follows. Saved in lower case and matched the way enforcement matches, so a table tagged Restricted is covered by a rule on restricted.",
            limits:
              "Letters, digits, _ : . and -, up to 64 characters, starting with a letter or digit",
            example: "pii",
          },
          {
            name: "Applies to",
            required: true,
            body: "Columns with the tag — mask them; or Tables with the tag — filter rows.",
            default: "Columns with the tag — mask them",
          },
          {
            name: "How",
            required: false,
            body: "For a column rule. Blank empties the value, for any type; Scramble hashes text so it stays groupable and joinable, and blanks other types.",
            default: "Blank",
          },
          {
            name: "Rows they can see",
            required: true,
            body: "For a table rule, which cannot be saved without one. Checked against every table of yours carrying the tag when you save; a table that would refuse it is named in the message.",
            limits: "Up to 4,000 characters",
            example: "region = 'east', or owner_email = @me",
          },
        ]}
      />

      <H2 id="governance">Governance and access</H2>
      <P>
        DuckDB has no per-user ACLs, so the server enforces everything before SQL reaches the
        engine, at one chokepoint. One statement per request, classified select / DML / DDL —
        anything else (<C>ATTACH</C>, <C>COPY</C>, <C>SET</C>, <C>INSTALL</C>, transactions) is
        refused. Every SELECT is parsed to an AST and each table it reads must resolve to a schema
        you own or hold a grant on; writes must be schema-qualified into an accessible schema. Table
        functions that read files or other systems (<C>read_parquet</C>, <C>read_text</C>,{" "}
        <C>glob</C>, …) are refused in a write as they are in a SELECT; the generators <C>range</C>{" "}
        and <C>generate_series</C> work in both. Every statement — refusals included — lands in your
        query history and the platform audit trail.
      </P>
      <Callout>
        Sharing a lakehouse schema from Admin → IAM grants query <em>and</em> write on its tables.
        The engine-side chokepoint enforces it on every statement, so a shared connection, dashboard
        or agent reads exactly what the schema&apos;s grants allow — never more.
      </Callout>

      <H3 id="customer-keys">Files under a customer&apos;s key</H3>
      <P>
        On S3, a schema whose owner is under a <strong>customer key</strong> in AWS KMS (Admin → IAM
        → Settings → Customer keys) has its files encrypted by the store under that key: every new
        file in the schema, whoever writes it, its small writes (written as files rather than kept
        in the catalog), and Delta Sharing snapshots of its tables. An assignment copies the files
        written before in place under the key, and <strong>Re-encrypt lakehouse files</strong> does
        it on demand. If the customer disables or revokes the key, queries on those schemas fail
        with an error that names the schema and the key; other schemas are unaffected. On Cloud
        Storage the key is in Cloud KMS instead, named the way Cloud Storage names a
        customer-managed key. <C>LAKEHOUSE_SSE_KMS</C> (<C>auto</C> by default, on for AWS S3 and
        Cloud Storage) decides whether the store is asked at all; a key held by the app, or in
        another provider, does not cover files, and the card says so. Destroying a customer key in
        the app leaves its members&apos; files under the customer&apos;s KMS key: for them to become
        unreadable, the customer disables or deletes it. The details are in{" "}
        <C>docs/KEY_MANAGEMENT.md</C>, under Lakehouse files. None of this is needed to use the
        lakehouse: with no customer key, or on the bundled store, files stay on the store&apos;s own
        encryption and the lakehouse does no key work (
        <DocLink to="/docs/keys">Keys &amp; encryption</DocLink> explains the keys from the
        beginning).
      </P>
      <P>
        The same key covers what its members keep beside the lake: their models&apos; artifacts,
        their notebook experiments&apos; saved files, and the rows their pipelines and ML runs stage
        on the way in and out. A sandbox uploads through a URL the app signs for the key, so the
        store refuses an upload that does not arrive under it; a Spark run&apos;s staged write
        carries the key too. A pipeline ejected to code before this release stages under the
        store&apos;s own encryption until it is ejected again.
      </P>

      <NextPrev current="/docs/lakehouse/security" />
    </>
  );
}
