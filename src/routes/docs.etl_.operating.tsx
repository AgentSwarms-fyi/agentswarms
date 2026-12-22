import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/etl_/operating")({
  head: () => ({
    meta: [
      { title: "Operating pipelines — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Observability, logs, audit and access control for pipelines; data-size limits and machine sizing; and scaling pipelines across machines.",
      },
      { property: "og:title", content: "Operating pipelines — AgentSwarms Documentation" },
      { property: "og:description", content: "Logs, audit, sizing and scaling." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/etl/operating" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/etl/operating" }],
  }),
  component: EtlOperatingPage,
});

function EtlOperatingPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Operating pipelines"
        description="Observability, logs, audit and access control for pipelines; data-size limits and machine sizing; and scaling pipelines across machines."
      />
      <P>
        Part of the <DocLink to="/docs/etl">ETL Pipelines</DocLink> guide. Watching pipelines run,
        and sizing what they run on.
      </P>

      <H2 id="operating-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A pipeline that has run at least once, so its Runs tab has something to read (
            <DocLink to="/docs/etl/running">Running and scheduling a pipeline</DocLink>).
          </>,
          <>
            Nothing for alerts in the app: a failed run is announced there by default. To hear of it
            elsewhere, connect a notification channel under <strong>Integrations</strong>, and the
            Alerts card sends to it too.
          </>,
          <>
            The <strong>Monitoring → Audit log</strong> tab shows your own pipelines&apos; events;
            an administrator sees everyone&apos;s.
          </>,
          <>
            The memory a run gets and the runtime backend it runs on are a superadmin&apos;s to
            change, under <strong>Admin → Developer runtime</strong>.
          </>,
        ]}
      />

      <H2 id="observability">Observability, logs, audit and IAM</H2>
      <P>
        The Runs tab is the record: status, trigger, attempt count, pinned parameters, duration, the
        rows each target got, and the sandbox&apos;s output with secret values scrubbed —{" "}
        <strong>streamed live</strong> while the run executes, so a long job narrates itself instead
        of going dark until the end. A failed run also sends an alert, on by default (see the Alerts
        card under <DocLink to="/docs/etl/running#pipeline-settings">Settings fields</DocLink>) — a
        pipeline that fails silently at 3am is the failure mode the runs table exists to prevent.
        Pipeline creation, edits, deletion, run starts and outcomes are written to the{" "}
        <DocLink to="/docs/analytics">audit log</DocLink>; runs are server-written rows a client
        cannot forge or edit. Connections honour <DocLink to="/docs/iam">IAM</DocLink>: a connection
        shared with you works in a pipeline exactly as it does in BI, and the AI assist obeys your
        model allow-lists.
      </P>
      <P>
        A pipeline&apos;s <strong>Last run</strong> is its last finished run&apos;s outcome. When
        the program a run started now would execute differs from what that run ran (an edit, an
        engine switch, or a newer compiler building the graph differently), the row says{" "}
        <strong>changed since this run</strong> under the chip, and the next run clears it.
      </P>

      <H3 id="runs-tab">Reading the Runs tab</H3>
      <P>
        Open a pipeline and choose <strong>Runs</strong>. Each row is one run, newest first, and the
        list refreshes every five seconds while a run is queued, running or retrying. With no runs
        yet it reads &ldquo;No runs yet&rdquo;: <strong>Run now</strong> starts one, and a schedule
        or the trigger endpoint starts the rest.
      </P>

      <Shot
        src="/docs-shots/etl/runs-tab.png"
        alt="The Runs tab of the orders_incremental pipeline: six runs, all Succeeded and Manual, newest first, each with its start time, duration and rows — 0, 0, 1, 0, 0 and, the first, 308 rows — and a Logs button on each"
        width={768}
        height={404}
        caption="The pipeline from the ETL tutorial. The first run loaded 308 rows; later runs found only what was new, often nothing. Logs opens one run's log."
      />
      <Table
        headers={["On the row", "What it says"]}
        rows={[
          [
            "Status chip",
            "queued, running, retrying, succeeded, failed or cancelled. A retrying run adds when its next try is.",
          ],
          ["Time", "When the run was created."],
          [
            "Trigger",
            "What started it: Manual (Run now), Schedule, Chain (the pipeline it runs after) or Trigger (the external trigger endpoint).",
          ],
          ["attempt N", "Shown from the second attempt, after a failure was retried."],
          ["params", "Shown when the run had parameters; point at it to see them as JSON."],
          ["Duration", "From start to finish, or so far."],
          [
            "Rows",
            "Rows loaded and the number of ticks for a streaming run. With one target, its name; with several, how many rows each one got (three on the row, all of them when you point at it).",
          ],
          ["Error", "The last line of the error, in red, when the run failed."],
          [
            "Cancel",
            "On a queued, running or retrying run. A cancel that could not be made says so, and the run keeps going.",
          ],
          [
            "Logs",
            "Run logs: the sandbox's output with secret values scrubbed, refreshed every few seconds while the run is live, then the error under it. Before the first line it says what the run waits for: a free place, another try, or its sandbox starting, with the seconds so far.",
          ],
        ]}
      />

      <H3 id="quarantine-tab">The Quarantine tab</H3>
      <P>
        A pipeline that reads a stream has a <strong>Quarantine</strong> tab: the messages its runs
        could not read and set aside, newest first. Each row says when, the topic or stream it came
        from and where in it (<C>p0@1042</C> is partition 0, offset 1042), and why, such as{" "}
        <em>schema id 999999 is not in the registry</em> or{" "}
        <em>does not match JSON schema 7: qty fails minimum 1</em>. The reason names a rule and a
        schema, never a value from the message.
      </P>
      <Shot
        src="/docs-shots/etl/quarantine-tab.png"
        alt="The Quarantine tab of shop_orders_stream: two messages from shop-orders, at p0@3, not in the schema registry format (no magic byte and schema id), 51 B, and at p0@4, schema id 424242 is not in the registry, 8 B; each with Download and Delete, and Refresh, Download all and Delete all above"
        width={714}
        height={314}
        caption="Two messages a run set aside while it loaded the rest: one sent as plain JSON, one naming a schema the registry does not have."
      />
      <Table
        headers={["Action", "What it does"]}
        rows={[
          [
            "Download, Download all",
            "The messages as JSON lines: where each came from, why, its key, and its bytes in base64 (the first 16 KB, with the full size). Fix them and send them again.",
          ],
          ["Delete, Delete all", "Removes them, after asking. The stream may no longer hold them."],
          ["Refresh", "Reloads the list."],
        ]}
      />
      <P>
        Messages are kept 30 days, sealed under your key like your inbox; a run keeps up to 1,000
        and counts the rest. The first run that sets any aside sends an alert, as does a stream that
        starts using a new schema version, or a target set to warn that sees its data change shape.
        Turn these off with <strong>Data issues</strong> on the Alerts card.
      </P>

      <H2 id="sizing">Data-size limits and machine sizing</H2>
      <P>
        Each run executes in <strong>one sandbox container</strong> as an in-memory process — there
        is no distributed engine, so a single run never spans machines and its working set must fit
        in the container&apos;s RAM. Rule of thumb: transforms need 3–5× the raw data size in memory
        (joins, wide aggregations and SCD comparisons sit at the high end). The per-kernel ceiling
        is the batch memory limit under Admin → Developer runtime (default 4&nbsp;GB, 2 CPUs).
      </P>
      <Table
        headers={["Data per run", "Transforms", "Kernel memory", "Host machine"]}
        rows={[
          ["≤ 100 MB", "anything", "2 GB (under the 4 GB default)", "4 GB / 2 vCPU"],
          ["100 MB – 1 GB", "filters, derives, dedupe", "4 GB", "8 GB / 4 vCPU"],
          ["100 MB – 1 GB", "joins, aggregations, SCD", "8 GB", "16 GB / 4 vCPU"],
          ["1 – 5 GB", "simple linear transforms", "16 GB", "32 GB / 8 vCPU"],
          ["1 – 5 GB", "joins / wide reshapes", "24–32 GB", "64 GB / 8+ vCPU"],
          ["> 5–10 GB", "any", "— not this tool", "load raw, transform in the warehouse"],
        ]}
      />
      <P>
        The host figures cover kernels plus the app; multiply the kernel column by how many runs you
        allow at once. Past a few GB per run, change the shape of the work instead of the machine:
        narrow reads with incremental cursors or CDC, load raw into Snowflake / BigQuery /
        Databricks and transform there (ELT), or split into chained pipelines with bounded working
        sets. A run that outgrows its kernel dies as a failed run whose logs end abruptly — that is
        the container OOM.
      </P>

      <H2 id="scaling">Horizontal scaling</H2>
      <P>
        Two layers scale independently. <strong>Run execution scales out</strong> through the
        runtime backend: <C>docker</C> runs kernels on one host (scale that host up), <C>k8s</C>{" "}
        schedules every run as its own pod across the cluster (the horizontal path), <C>ecs</C>{" "}
        starts each run as its own Fargate task on AWS, and <C>e2b</C> rents externally hosted
        sandboxes. The unit of parallelism is the run: ten pipelines can execute on ten nodes, but
        one run&apos;s dataframe lives on one machine — unless the pipeline is on the Spark engine,
        where the data is spread across the cluster&apos;s executors (see{" "}
        <DocLink to="/docs/etl/running#engines">Engines</DocLink>).
      </P>
      <P>
        <strong>The app tier is safe behind a load balancer.</strong> Replicas are stateless (all
        state is in the database) and every scheduler decision is an atomic claim: a due
        pipeline&apos;s clock advance is a compare-and-set one replica wins, a due retry claims
        retrying→queued with one winner, and finalisation claims the terminal status exactly once —
        so chains, alerts, lineage and crawls cannot double-fire even when replicas race. No sticky
        sessions needed; trigger, ingest and result callbacks work on any replica. The one per-host
        concern is the egress allowlist, which each Docker host&apos;s proxy reads locally.
      </P>

      <NextPrev current="/docs/etl/operating" />
    </>
  );
}
