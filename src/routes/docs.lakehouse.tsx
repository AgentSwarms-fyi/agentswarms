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
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/lakehouse")({
  head: () => ({
    meta: [
      { title: "Lakehouse — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "The built-in columnar warehouse: DuckDB over Parquet in your own object storage, with a transactional catalog, governed SQL, snapshots and NL→SQL.",
      },
      { property: "og:title", content: "Lakehouse — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Your local data warehouse — columnar SQL over Parquet in your own storage.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/lakehouse" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/lakehouse" }],
  }),
  component: LakehouseDocsPage,
});

function LakehouseDocsPage() {
  return (
    <>
      <DocsHeader
        title="Lakehouse"
        description="The built-in columnar warehouse — DuckDB attached to a DuckLake catalog. Use it wherever you'd reach for a data warehouse: fast analytical SQL over tables you own, with open Parquet in your own object storage, a transactional catalog, and stateless compute on every app replica."
      />

      <H2 id="guide">What you can do here</H2>
      <GuideMap
        groups={[
          {
            title: "Query it",
            body: "SQL over its tables and over files already in your object store.",
            links: [
              { to: "/docs/lakehouse", hash: "use", label: "Work in the Lakehouse" },
              {
                to: "/docs/lakehouse/querying",
                hash: "lake",
                label: "Query your data lake in place",
              },
              { to: "/docs/lakehouse/querying", hash: "fast", label: "Make queries fast" },
              { to: "/docs/lakehouse/querying", hash: "spark", label: "Run a query on Spark" },
            ],
          },
          {
            title: "Look after its tables",
            body: "History, views, concurrent writes and housekeeping.",
            links: [
              {
                to: "/docs/lakehouse/tables",
                hash: "history",
                label: "See a table's history and query the past",
              },
              { to: "/docs/lakehouse/tables", hash: "matviews", label: "Keep a materialized view" },
              {
                to: "/docs/lakehouse/tables",
                hash: "concurrency",
                label: "Write from several places at once",
              },
              {
                to: "/docs/lakehouse/tables",
                hash: "maintenance",
                label: "Compact and maintain tables",
              },
              {
                to: "/docs/lakehouse/tables",
                hash: "integrity",
                label: "Fix a table whose files are gone",
              },
            ],
          },
          {
            title: "Secure it",
            body: "Who sees which rows and columns, and whose key the files are under.",
            links: [
              {
                to: "/docs/lakehouse/security",
                hash: "policies",
                label: "Set row and column security",
              },
              {
                to: "/docs/lakehouse/security",
                hash: "tag-policies",
                label: "Apply policies by tag",
              },
              { to: "/docs/lakehouse/security", hash: "governance", label: "Govern access" },
              {
                to: "/docs/lakehouse/security",
                hash: "customer-keys",
                label: "Keep files under a customer's key",
              },
            ],
          },
          {
            title: "Share it",
            body: "With other tools and other organisations, in open formats.",
            links: [
              {
                to: "/docs/lakehouse/sharing",
                hash: "sharing",
                label: "Share a table outside the platform",
              },
              {
                to: "/docs/lakehouse/sharing",
                hash: "iceberg",
                label: "Read and publish Iceberg tables",
              },
              {
                to: "/docs/lakehouse/sharing",
                hash: "ecosystem",
                label: "Use it from other tools",
              },
              { to: "/docs/lakehouse", hash: "scaling", label: "Know its scale and limits" },
            ],
          },
        ]}
      />

      <H2 id="what">What it is</H2>
      <P>
        The lakehouse stores table data as zstd-compressed Parquet in your object storage and keeps
        the transactional catalog — schemas, table manifests, snapshots — in a Postgres the
        deployment provides. Storage and compute are separate: each app worker keeps one DuckDB
        engine with that catalog and storage attached, and every query takes its own connection on
        it. No table lives on a machine&apos;s disk, so the data grows without touching the app, and
        adding or removing app replicas adds or removes query capacity without moving any data.
      </P>
      <UL>
        <li>
          <strong>Warehouse SQL</strong> — full DuckDB: joins, window functions, CTEs,{" "}
          <C>SUMMARIZE</C>, vectorised columnar execution.
        </li>
        <li>
          <strong>ACID rows</strong> — <C>INSERT</C>/<C>UPDATE</C>/<C>DELETE</C>/<C>MERGE</C> commit
          through the catalog; every commit is a snapshot you can time-travel-query.
        </li>
        <li>
          <strong>NL→SQL</strong> — ask in plain language; the draft is shown for review and runs
          through the same governed path as typed SQL.
        </li>
        <li>
          <strong>Imports</strong> — any platform dataset becomes a lakehouse table with inferred
          types.
        </li>
      </UL>

      <H2 id="use">Working in the Lakehouse</H2>
      <Steps
        items={[
          {
            title: "Create a schema",
            body: "Schemas are the unit of ownership and sharing. New schema in the sidebar; share it from Admin → IAM.",
          },
          {
            title: "Add tables",
            body: "Define columns, or import a platform dataset (uploads, prep outputs, connector-synced tables, samples).",
          },
          {
            title: "Query",
            body: "Type SQL (Ctrl+Enter runs) or ask in plain language. One statement runs at a time: a second Ctrl+Enter or click while one is running is ignored, so an INSERT never lands twice. Results are a virtualized grid with CSV export.",
          },
          {
            title: "Inspect and time-travel",
            body: "The table view shows columns, a live preview, and the snapshot history — click a version to query the table as it was.",
          },
        ]}
      />

      <H2 id="scaling">Scaling and limits</H2>
      <P>
        Stateless by construction: replicas need no coordination, and writes serialise through the
        catalog&apos;s ACID commits — a conflicting commit fails cleanly and is retried for you (see
        Concurrent writes). All replicas share the same <C>LAKEHOUSE_*</C> config and can reach the
        catalog Postgres and object store. The ceilings are the same single-node honesty as ETL —
        one query&apos;s working set lives on one replica (vectorised execution and file pruning are
        the speed story, not a cluster) unless it is sent to Spark, and cold reads pay
        object-storage latency. Small inserts are held inlined in the catalog until flushed, so a
        fresh table can show real row counts with little Parquet yet written.
      </P>
      <Table
        headers={["One query on DuckDB", "Default", "Where to change it"]}
        rows={[
          [
            "Memory before it spills to disk",
            "2GB",
            "Admin → Developer runtime → Data platform, or LAKEHOUSE_MEMORY_LIMIT",
          ],
          ["Threads", "4", "Admin → Developer runtime → Data platform, or LAKEHOUSE_THREADS"],
          ["Disk it may spill to", "20GB", "LAKEHOUSE_SPILL_LIMIT"],
          ["Time before it is stopped", "60 seconds", "Fixed for the Query tab"],
          ["Rows shown in the grid", "10,000", "Fixed; the query itself reads everything it needs"],
        ]}
      />
      <P>
        The engine is shared by the worker&apos;s other requests, so these are the size of one
        query, not a reserved machine. What makes a large table fast on one node is reading less:
        only the columns a query names, only the files its filter can match (partitioning and
        clustering, under{" "}
        <DocLink to="/docs/lakehouse/querying" hash="fast">
          Making queries fast
        </DocLink>
        ), and the Parquet footers already cached. When a query still needs more than one machine,
        run it on{" "}
        <DocLink to="/docs/lakehouse/querying" hash="spark">
          Spark
        </DocLink>
        , which reads the same snapshot&apos;s files across a cluster, or build a materialized view
        so the heavy work happens once.
      </P>
      <Callout>
        Configure the engine with <C>LAKEHOUSE_CATALOG_URL</C> and the <C>LAKEHOUSE_*</C> storage
        variables (see <C>docs/LAKEHOUSE.md</C> and <C>.env.example</C>). Unconfigured, the page
        says so instead of half-working.
      </Callout>

      <Callout kind="warn" title="Keep the catalog off the kernel network">
        Only the app talks to the catalog. A pipeline run or a model job holds no lakehouse
        credential: it asks the app for what it declared, and the app reads and loads on its behalf.
        So the catalog belongs on the app&apos;s network and nowhere a notebook kernel can reach.
        Compose has kept it off the kernels&apos; network since R412. An external catalog should be
        reachable from the app, not attached to the kernels&apos; network as earlier versions of
        this page advised. If you attached one there, move it as <C>docs/LAKEHOUSE.md</C> shows.
      </Callout>

      <Callout kind="why" title="The bundled object store is SILO">
        Compose and the Kubernetes manifests ship SILO (<C>pgsty/silo</C>), a maintained fork of the
        MinIO server, since R418. MinIO stopped publishing images anyone can pull, so a fresh
        install failed at the object store and the old build could never be patched. SILO keeps the
        S3 API, the <C>MINIO_*</C> settings, the health paths and the on-disk format, so the service
        is still <C>minio</C>, <C>minio:9000</C> still reaches it, and <C>docker compose up -d</C>{" "}
        replaces the container in place on the same volume. On a volume MinIO wrote, SILO read back
        every object, version, tag, policy, user and service account identically, answered the
        lakehouse&apos;s own signed, presigned, scoped-credential and DuckDB calls, and MinIO could
        still open the volume afterwards. Your own MinIO, if you run one, is unaffected: point{" "}
        <C>LAKEHOUSE_S3_*</C> at it as before.
      </Callout>

      <Callout kind="warn" title="Replace the published default credentials">
        The example settings ship <C>agentswarms-lake-dev</C> as the object store&apos;s secret,
        which is the bundled store&apos;s root password, and <C>change-me</C> as the catalog&apos;s.
        Both services share a network with the Spark cluster, where pipelines&apos; Python code
        runs, so on either default one pipeline author can read and rewrite every table outside
        every policy. The installers replace the object store&apos;s secret, on an existing install
        too; the store keeps its data across the change. Admin → Monitoring marks a lake service
        degraded while the app runs on one. To change the catalog&apos;s, change it inside Postgres
        first, as <C>docs/LAKEHOUSE.md</C> shows: Postgres keeps the password it was created with.
        The installers generate it only for a catalog with no data yet, and print those steps for
        one that already holds data.
      </Callout>

      <H2 id="use-cases">Use cases</H2>
      <H3 id="use-case-plain-language">A plain-language question, with the SQL kept</H3>
      <Steps
        items={[
          {
            title: "Pick the table, open Query",
            body: "The search box filters schemas and tables. Type the question in the ask-in-plain-language box — total amount by customer, largest first — and the generated SQL is shown and run. Edit it like any statement.",
          },
          {
            title: "Read the plan when something is slow",
            body: "Show the plan the engine chose and what it actually cost. Results served from the result cache are marked, and the cache is invalidated by any write, so a cached answer is never stale.",
          },
        ]}
      />
      <H3 id="use-case-missing-files">A table whose files are gone</H3>
      <Steps
        items={[
          {
            title: "The schema list marks it: Missing data files",
            body: "Integrity, above, explains what the marker means and what can still be recovered.",
          },
          {
            title: "Open the table tab and choose Drop",
            body: "A dialog asks to confirm the drop of that exact table. It proceeds through the catalog even though the files cannot be read — the catalog is what says a table exists. Rows that are still needed come back from a backup, not from the catalog.",
          },
        ]}
      />
      <H3 id="use-case-as-of">Answer as of last week</H3>
      <Steps
        items={[
          {
            title: "Open the trace of the original answer under Traces",
            body: "Its Provenance section names the lakehouse snapshot that was current when the answer was given.",
          },
          {
            title: "Use the Replay control",
            body: "The recorded reads run again as of that snapshot — the result must match the recorded fingerprint — and against today, where a difference means the data moved on. The History tab lists the snapshots a table has been through.",
          },
        ]}
      />
      <H3 id="use-case-backup">Back it up and prove the backup</H3>
      <P>
        The catalog and the Parquet are two things; a backup of one without the other is a lakehouse
        that cannot be read. <C>npm run backup</C> captures both plus the application database, and{" "}
        <C>npm run restore -- backups/&lt;timestamp&gt; --drill</C> restores them into scratch
        targets, compares, cleans up and prints DRILL PASSED. The full runbook is in the
        self-hosting guide.
      </P>

      <NextPrev current="/docs/lakehouse" />
    </>
  );
}
