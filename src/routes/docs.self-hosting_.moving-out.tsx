import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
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

export const Route = createFileRoute("/docs/self-hosting_/moving-out")({
  head: () => ({
    meta: [
      { title: "Moving out of AgentSwarms — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Take every piece of your data and configuration out of AgentSwarms, step by step: what you own and where it is, how encryption affects each part, the backup, the lakehouse in open formats, datasets, definitions, conversations, checking the copy, and deleting what is left.",
      },
      { property: "og:title", content: "Moving out of AgentSwarms — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Every piece of your data, out, step by step, with the keys explained.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/self-hosting/moving-out" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/self-hosting/moving-out" }],
  }),
  component: MovingOutPage,
});

function MovingOutPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Self-hosting"
        title="Moving out of AgentSwarms"
        description="Take every piece of your data and configuration out of AgentSwarms, step by step: what you own and where it is, how encryption affects each part, the backup, the lakehouse in open formats, datasets, definitions, conversations, checking the copy, and deleting what is left."
      />
      <P>
        Part of the <DocLink to="/docs/self-hosting">Install &amp; deploy</DocLink> guide.
        AgentSwarms runs on infrastructure you control and keeps your data there in standard
        formats: Postgres for the application, Parquet files in your own bucket for the lakehouse.
        Moving out is copying them, plus the keys that open what the app encrypted. This page goes
        through every part, says where in the app to find each detail, and is plain about what does
        not come out on its own today.
      </P>
      <Callout kind="info" title="Moving to another server, not away">
        To move AgentSwarms itself to another machine, region or cloud, follow the same backup (step
        3), bring the same secrets (step 1), and restore on the new install with{" "}
        <C>npm run restore</C>. Everything opens there, encrypted parts included.
      </Callout>

      <H2 id="prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            The server&apos;s operator: access to the machine or cluster, and to where its secrets
            are kept (<C>.env</C>, the Kubernetes Secret, or your secret manager).
          </>,
          <>
            Credentials for the application database (a Postgres connection string, or the hosted
            project&apos;s database password) and for the lakehouse bucket and catalog.
          </>,
          <>A superadmin account in the app, for the settings and exports below.</>,
          <>
            Room for the copy: the backup holds every lakehouse file, so plan for the size of your
            lake bucket.
          </>,
        ]}
      />

      <H2 id="what-you-own">What you own, and where it is</H2>
      <Table
        headers={["What", "Where it is", "Format", "How it comes out"]}
        rows={[
          [
            "The application: agents, swarms, dashboards, pipelines, semantic models, notebooks, settings, every dataset's rows, knowledge-base text, histories",
            "Your Postgres (the self-hosted database, or the hosted project you own)",
            "Postgres tables",
            "npm run backup (pg_dump); definitions also through the exports in step 6",
          ],
          [
            "Lakehouse tables",
            "Parquet files in your bucket, and a DuckLake catalog in a Postgres you run",
            "Parquet; DuckLake catalog",
            "npm run backup; or read in place with DuckDB, published to Iceberg, or shared with Delta Sharing (step 4)",
          ],
          [
            "Files: documents chat generated, Parquet copies of datasets, profile pictures",
            "The file storage service (its volume, or its S3 bucket on AWS and Kubernetes)",
            "Files; documents and dataset copies encrypted by the app",
            "npm run backup copies every bucket, file by file (step 3)",
          ],
          [
            "ML model artifacts",
            "The lake bucket, under ml-artifacts/",
            "Files",
            "With the lake in npm run backup; one model at a time as an MLflow model (step 6)",
          ],
          [
            "Search vectors for knowledge bases",
            "The vector store",
            "Vectors",
            "Not moved: they are rebuilt from the knowledge-base text",
          ],
          [
            "Secrets: the encryption secret, signing secret, service keys",
            "Your .env, Kubernetes Secret or secret manager",
            "Values only you hold",
            "You copy them; the backup lists their names and never their values",
          ],
        ]}
      />

      <H2 id="encryption">How encryption affects moving</H2>
      <P>
        Two kinds of encryption protect your data, and they behave differently when you move.{" "}
        <DocLink to="/docs/keys">Keys &amp; encryption</DocLink> explains both from the beginning.
      </P>
      <H3 id="storage-encryption">Encryption by the storage</H3>
      <P>
        Dataset rows, knowledge-base text, notebooks and lakehouse files are protected by the
        storage that holds them: the database&apos;s disk encryption, and the bucket&apos;s own
        encryption (AWS S3 and Cloud Storage encrypt every object; the bundled SeaweedFS and MinIO
        do not unless you configure them). It is transparent: anyone you give the database or the
        bucket to reads them with ordinary tools. Nothing extra is needed to take them with you.
      </P>
      <P>
        One thing to know: when lakehouse files are encrypted in the bucket with a key in your KMS,
        the store decrypts them as they are read, so{" "}
        <strong>the files in a backup are plain Parquet</strong>. Keep the backup somewhere as safe
        as the bucket. Restored files take the new bucket&apos;s own default encryption.
      </P>
      <H3 id="app-encryption">Encryption by the app</H3>
      <P>
        Some things are encrypted by AgentSwarms itself (AES-256-GCM) before they are stored, each
        user&apos;s under that user&apos;s own key: credentials and connections, Agent Chat history,
        swarm chats, AI Analyst threads, what agents remember, model-call and swarm-run traces,
        approval and notification text, documents chat generated and the Parquet copies of datasets.
        Every user key is locked by the <strong>deployment key</strong>, which comes from{" "}
        <C>PROVIDER_CREDS_SECRET</C>, or from a data key in your KMS; a{" "}
        <strong>customer key</strong>, if you made one, sits in between.
      </P>
      <Shot
        src="/docs-shots/self-hosting/encryption-key-card.png"
        alt="Admin, IAM, Settings, the Credential encryption key card: AES-256-GCM under each user's own key, wrapped by the deployment key; Key provider env (PROVIDER_CREDS_SECRET), keyring loaded; how to use an external key provider instead; the deployment key's fingerprint (masked here); 24 encrypted values, 24 on the current key; Re-encrypt to current key and Refresh"
        width={696}
        height={608}
        caption="Admin → IAM → Settings → Credential encryption key: which key protects what the app encrypted, and how many values it holds. The fingerprint is masked here."
      />
      <Table
        headers={["You are", "What the app-encrypted parts need"]}
        rows={[
          [
            "Moving AgentSwarms to a new server or cloud",
            "The same PROVIDER_CREDS_SECRET (and PROVIDER_CREDS_SECRET_OLD if a rotation is half done), or access to the same KMS key; customer keys' KMS grants still in place. Then everything opens as it was",
          ],
          [
            "Leaving AgentSwarms",
            "They open only in an AgentSwarms install with that key. Take out what you need while yours still runs (step 7). Credentials you enter again wherever you go",
          ],
          [
            "Making data unreadable on purpose",
            "Erase a user's key, or destroy a customer key, under Admin → IAM → Settings → Customer keys: what it locked is unreadable at once. A copy of the database made before still opens with the key it was made under, unless the key is deleted in the customer's own KMS",
          ],
        ]}
      />
      <Callout kind="warn" title="Lose the secret, lose the encrypted parts">
        Without <C>PROVIDER_CREDS_SECRET</C> (or the KMS key), nothing the app encrypted can be read
        again, by anyone, and no copy of the key exists anywhere else. Copy it to your secret
        manager before you start, and keep it apart from the backup.{" "}
        <C>PROVENANCE_SIGNING_SECRET</C> is the other one to keep: it proves that every Answer
        Passport is genuine.
      </Callout>

      <H2 id="steps">Step by step</H2>

      <H3 id="step-secrets">1. Copy the secrets, and see what protects what</H3>
      <Steps
        items={[
          {
            title: "Open Admin → IAM → Settings → Credential encryption key",
            body: "Key provider says whether the deployment key comes from PROVIDER_CREDS_SECRET or a KMS. The counts say how many values are encrypted and whether all are on the current key; if not, Re-encrypt to current key first, so you carry one key, not two.",
          },
          {
            title: "Look at Customer keys, just below",
            body: "Any customer key held in a customer's own KMS keeps that customer's data readable only while the app may use it. Agree with them how it moves.",
          },
          {
            title: "Copy the secrets the backup will name",
            body: "From .env (on Kubernetes, the agentswarms-bootstrap Secret) into your secret manager: PROVIDER_CREDS_SECRET, PROVIDER_CREDS_SECRET_OLD if set, PROVENANCE_SIGNING_SECRET, and the lakehouse catalog URL and bucket keys. Never into chat, tickets or git.",
          },
        ]}
      />

      <H3 id="step-retention">2. Keep history from expiring while you move</H3>
      <P>
        Traces and runs, query history and Agent Chat history are kept 7 days unless chosen
        otherwise, and the audit log 30. Under{" "}
        <strong>Admin → IAM → Settings → Data retention</strong>, lengthen what you mean to take,
        and on each agent its chat history, before you start. Shortening a window deletes what falls
        outside it, and it asks first.
      </P>

      <H3 id="step-backup">3. Take the full backup</H3>
      <P>On the server, from the AgentSwarms folder:</P>
      <Code>{`npm run backup -- --dry-run          # what it will copy, and from where
npm run backup -- --db-url "postgresql://…"   # self-hosted database
# a hosted project: set SUPABASE_DB_PASSWORD instead of --db-url`}</Code>
      <Table
        headers={["In backups/<timestamp>/", "What it is"]}
        rows={[
          [
            "supabase.dump (or supabase-schema.sql and supabase-data.sql)",
            "The application database",
          ],
          [
            "lakehouse-catalog.dump",
            "The lakehouse catalog, which knows which files make up each table",
          ],
          ["lake/ and lake-objects.json", "Every lakehouse file, byte for byte"],
          [
            "storage/ and storage-objects.json",
            "Every file in file storage, bucket by bucket: the documents chat generated, the copies of uploaded datasets, profile pictures",
          ],
          ["SECRETS-REQUIRED.txt", "The names of the secrets to bring, never their values"],
          ["manifest.json", "What was taken, and what was skipped and why"],
        ]}
      />
      <P>
        Read <C>manifest.json</C>: with no database credential the database step is skipped, said
        there, and the run still succeeds. The backup checks that every file the catalog names is in
        the bucket. <C>--lake-mirror</C> copies only new files into one standing mirror, for a large
        lake.
      </P>
      <P>
        File storage is copied through the storage service itself, with the <C>SUPABASE_URL</C> and{" "}
        <C>SUPABASE_SERVICE_ROLE_KEY</C> the app already has, so it works the same on a self-hosted
        install, on AWS and Kubernetes, and on a hosted project. Each file is copied as it is
        stored: the documents and dataset copies the app encrypted stay encrypted, for an install
        with the same deployment key (see above). A file whose name would land outside the backup
        folder is not written, and the backup says it is incomplete. For a very large store,{" "}
        <C>--skip-storage</C> leaves it out and you copy the storage volume or bucket with your own
        tools instead.
      </P>
      <Code>{`npm run restore -- backups/<timestamp> --drill            # every file there, at its size
npm run restore -- backups/<timestamp> --storage --yes    # put the files back`}</Code>
      <P>
        <C>--storage</C> creates any bucket the target lacks, with the same settings, and puts each
        file back, replacing one of the same name. Run the drill first: a restore never uploads from
        a copy the drill would fail.
      </P>

      <H3 id="step-lakehouse">4. Take the lakehouse in an open format</H3>
      <P>
        The backup already holds every Parquet file and the catalog. To use the tables elsewhere,
        pick what suits where you are going:
      </P>
      <Table
        headers={["Route", "Where", "What you get"]}
        rows={[
          [
            "Read it in place with DuckDB",
            "Any machine with DuckDB 1.5 and the catalog and bucket credentials",
            "Every table, at any snapshot, as the app sees them (below)",
          ],
          [
            "Publish to Iceberg",
            "Lakehouse → Iceberg: register your Iceberg REST catalog; then on a table, Publish to Iceberg",
            "A copy as an Iceberg table (format v2 or v3) that Spark, Trino and other engines read",
          ],
          [
            "Share over Delta Sharing",
            "Lakehouse → Shares → New share; add tables; mint a recipient token; Copy profile or Download .share",
            "A recipient reads a governed snapshot with any Delta Sharing client",
          ],
          [
            "Download a query's result",
            "Lakehouse → Query → run it → CSV",
            "The rows that came back: 10,000 by default, at most 100,000",
          ],
        ]}
      />
      <P>
        DuckDB reads the lakehouse with the same statement the app runs (see{" "}
        <C>src/utils/lakehouse/core.server.ts</C>), using the catalog connection and bucket keys you
        copied in step 1. Attach it read-only, and try it on a copy first:
      </P>
      <Code>{`INSTALL ducklake; INSTALL postgres; INSTALL httpfs;
-- the bucket keys; ENDPOINT and URL_STYLE only for a store other than AWS S3
CREATE SECRET lake_s3 (TYPE s3, KEY_ID '…', SECRET '…', REGION '…');
-- the catalog connection (LAKEHOUSE_CATALOG_URL) and the files (LAKEHOUSE_DATA_URL)
ATTACH 'ducklake:postgres:host=… dbname=… user=… password=…' AS lake
  (DATA_PATH 's3://…/', READ_ONLY);
SHOW ALL TABLES;
COPY lake.sales.orders TO 'orders.parquet' (FORMAT parquet);`}</Code>
      <P>
        Read this way, tables bypass the app&apos;s row filters and masks: it is the operator&apos;s
        route, with the operator&apos;s credentials.
      </P>
      <Shot
        src="/docs-shots/self-hosting/lakehouse-shares.png"
        alt="Lakehouse, Shares: hand tables to people outside the platform over the Delta Sharing protocol; a New share form with a name and a description and Create share; No shares yet"
        width={664}
        height={292}
        caption="Lakehouse → Shares: tables for any Delta Sharing client."
      />

      <H3 id="step-datasets">5. Take the uploaded datasets</H3>
      <P>
        Every uploaded dataset&apos;s rows are in the application database (step 3), as rows you can
        query with SQL. To take one as a file, query it in the workbench and download the result:
        local datasets are run again without the display cap, up to 100,000 rows. For a larger one,
        import it into the lakehouse and take it with step 4.
      </P>
      <Shot
        src="/docs-shots/self-hosting/workbench-export.png"
        alt="Data Catalog, Workbench: a query over saas_sales grouping sales by region, its 3 rows, and the CSV and Excel buttons above the results"
        width={530}
        height={480}
        caption="Data Catalog → Workbench: CSV or Excel of a query's result."
      />

      <H3 id="step-definitions">6. Take the definitions</H3>
      <Table
        headers={["What", "Where", "What you get"]}
        rows={[
          [
            "Agents",
            "Agents → ⋯ on an agent → Export code",
            "Universal Agent.json, a Dockerfile bundle, or code for LangChain, LangGraph, Strands, CrewAI or AutoGen. Credentials are left out",
          ],
          [
            "Swarms",
            "Swarms → Export swarm (in the gallery, and in the builder's menu)",
            "JSON (.swarm.json), or LangGraph, CrewAI, OpenAI Agents SDK or Strands code",
          ],
          [
            "Dashboards, semantic models, published notebooks",
            "BI Workspace → Git sync → Export now (superadmin)",
            "One commit to GitHub or GitLab: each dashboard and model as JSON, each notebook as .py and .json",
          ],
          [
            "A notebook",
            "Its toolbar → Version → Commit",
            "A .py file (or .ipynb if it came from one) in your repository",
          ],
          [
            "ML models and pipelines",
            "A model's Versions tab → Export as an MLflow model; ML → Pipelines → Repository → Save to repo",
            "A zip MLflow loads; pipelines and model settings as JSON in your repository",
          ],
          ["Ontology", "Ontology → Export", "YAML, OWL (.ttl) and JSON"],
          [
            "Sheets",
            "File → Download as Excel (.xlsx), or Download this sheet as CSV",
            "The workbook, up to 100,000 rows a table sheet",
          ],
          [
            "Prompts, skills, ETL pipelines, SQL models, data prep flows, data monitors, BI reports",
            "No export of their own",
            "Rows in the application database (step 3): their definitions are readable with SQL",
          ],
        ]}
      />
      <Shot
        src="/docs-shots/self-hosting/agent-export.png"
        alt="An agent's Export dialog: CrewAI YAML config and AutoGen Python script under Other frameworks; Universal Agent.json and Standalone Dockerfile under Portable; and Download"
        width={576}
        height={378}
        caption="Agents → ⋯ → Export code: Universal Agent.json is the portable definition."
      />

      <H3 id="step-conversations">7. Take what was said and done</H3>
      <P>
        Each person downloads their own:{" "}
        <strong>Settings → Account → Your data → Download my data</strong>. It is one ZIP, opened
        with that person&apos;s own key, so it reads as plain text and JSON anywhere, without
        AgentSwarms and without the deployment key.
      </P>
      <Shot
        src="/docs-shots/self-hosting/download-my-data.png"
        alt="Settings, Account: Your data, which downloads one ZIP of your conversations, AI Analyst threads, documents, memory, inbox and newest runs, listing connections by name and never including passwords, keys or tokens, with Download my data"
        width={298}
        height={176}
        caption="Settings → Account → Your data: a ZIP of what is yours, readable anywhere."
      />
      <Table
        headers={["In the ZIP", "What it holds"]}
        rows={[
          [
            <C key="a">agent-chats/</C>,
            "One Markdown file per Agent Chat conversation, who said what and when, and agent-chats.json with the same in JSON",
          ],
          [<C key="b">documents/</C>, "The Word, PowerPoint and Excel files your agents made"],
          [<C key="c">swarm-chats/</C>, "One JSON file per swarm conversation"],
          [<C key="d">analyst-threads/</C>, "One JSON file per AI Analyst thread"],
          [
            <C key="e">memory/</C>,
            "What your agents remember, and each conversation's summary and notes",
          ],
          [<C key="f">inbox/</C>, "Your notifications and approval requests"],
          [
            <C key="g">activity/</C>,
            "Your newest 1,000 swarm runs and 1,000 model calls, with their prompts and outputs",
          ],
          [
            <C key="h">connections.json</C>,
            "Your secrets, connections, model providers, MCP servers and other links, by name, type and provider only",
          ],
          [
            <C key="i">unreadable.json</C>,
            "Anything that could not be opened, with the reason; usually its key was erased",
          ],
          [<C key="j">README.txt</C>, "How many of each, and what is not in it"],
        ]}
      />
      <Callout kind="warn" title="Secret values are never in it">
        Passwords, keys and tokens stay behind: <C>connections.json</C> names each one so you know
        what to set again where you move. Datasets and lakehouse tables are not in the ZIP either;
        they come out as steps 4 and 5 say.
      </Callout>
      <P>Beyond the ZIP:</P>
      <UL>
        <li>
          <strong>Agent Chat:</strong> each message also has Copy, and each generated document has
          Download.
        </li>
        <li>
          <strong>AI Analyst:</strong> on an analysis, <strong>Export data</strong> gives an Excel
          workbook of every step&apos;s result and <strong>Save as PDF</strong> the write-up.
        </li>
        <li>
          <strong>Audit log, traces and runs, for everyone:</strong> a superadmin can stream them as
          NDJSON from <C>/api/audit/export?stream=audit</C> (or <C>traces</C>, <C>runs</C>) with
          their bearer token. What the app encrypted in a trace or run stays encrypted in that file;
          each person&apos;s own come out readable in their ZIP.
        </li>
        <li>
          <strong>Answer Passports:</strong> Traces → a decision → download its JSON.
        </li>
      </UL>

      <H3 id="step-check">8. Check the copy before you rely on it</H3>
      <Code>{`npm run restore -- backups/<timestamp> --drill`}</Code>
      <P>
        The drill restores into scratch targets and touches nothing live. Then compare a few
        tables&apos; counts with <C>SELECT count(*)</C> in the Lakehouse, and run{" "}
        <strong>Verify integrity</strong> under Audit. Restoring for real takes <C>--catalog</C>,{" "}
        <C>--lake</C> and <C>--supabase</C>, each with <C>--yes</C>, in that order after the
        secrets: secrets, database, catalog, lake.
      </P>

      <H3 id="step-delete">9. Delete what is left, when you are sure</H3>
      <Shot
        src="/docs-shots/self-hosting/delete-account.png"
        alt="Settings, Account: Session, with Sign out and Sign out of all devices; and Delete account, which permanently deletes the account and its agents, swarms, knowledge bases, chats, traces and credentials, with Delete my account"
        width={492}
        height={260}
        caption="Settings → Account → Delete account: permanent, after typing DELETE."
      />
      <UL>
        <li>
          Each person can delete their own account (above); an administrator can delete users under
          Admin → IAM → Users. Rows they owned go with them.
        </li>
        <li>
          Lakehouse tables and their files are in your bucket and catalog: drop them from the
          Lakehouse first, then delete the bucket and the databases you no longer need.
        </li>
        <li>
          To make encrypted data unreadable at once, everywhere including older copies made under
          that key, destroy a customer key held in the customer&apos;s KMS, or delete the KMS key
          itself.
        </li>
        <li>
          Deleted items wait 30 days in Trash; <strong>Empty trash</strong> removes them now.
        </li>
      </UL>

      <H2 id="gaps">What does not come out on its own today</H2>
      <UL>
        <li>
          <strong>Decrypted exports are one person at a time:</strong> each person downloads their
          own data in step 7. An administrator cannot download everyone&apos;s decrypted at once;
          the backup keeps it encrypted, for an install with the same deployment key.
        </li>
        <li>
          <strong>No whole-table download:</strong> a CSV or Excel file holds at most 100,000 rows;
          larger tables come out through the backup, DuckDB, Iceberg or Delta Sharing.
        </li>
        <li>
          <strong>No export for some definitions:</strong> prompts, skills, ETL pipelines, SQL
          models, data prep flows, data monitors and BI reports are rows in the database dump.
        </li>
        <li>
          <strong>Knowledge bases:</strong> a document&apos;s Download gives the text taken from it,
          not the original file.
        </li>
      </UL>

      <H2 id="checklist">Checklist</H2>
      <Table
        headers={["", "Done when"]}
        rows={[
          [
            "Secrets",
            "PROVIDER_CREDS_SECRET, PROVENANCE_SIGNING_SECRET and the lake credentials are in your secret manager, apart from the backup",
          ],
          ["Retention", "Windows lengthened for what you mean to take"],
          ["Backup", "manifest.json lists the database, the catalog and the lake, none skipped"],
          ["File storage", "storage-objects.json lists every bucket; the drill found every file"],
          ["Lakehouse", "Read back from the copy, or published where it is going"],
          ["Definitions", "Agents, swarms, dashboards and notebooks exported or committed"],
          ["Conversations", "Each person's Download my data saved while the install still runs"],
          ["Checked", "npm run restore --drill passed; counts match"],
          ["Deleted", "Only after all of the above"],
        ]}
      />

      <NextPrev current="/docs/self-hosting/moving-out" />
    </>
  );
}
