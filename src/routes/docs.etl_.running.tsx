import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  FieldList,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/etl_/running")({
  head: () => ({
    meta: [
      { title: "Running and scheduling a pipeline — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "How a pipeline run executes, the sandbox and Spark engines, and schedules, triggers, chaining, retries, parameters, backfills and incremental loads.",
      },
      {
        property: "og:title",
        content: "Running and scheduling a pipeline — AgentSwarms Documentation",
      },
      { property: "og:description", content: "How runs execute, engines, and schedules." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/etl/running" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/etl/running" }],
  }),
  component: EtlRunningPage,
});

function EtlRunningPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Running and scheduling a pipeline"
        description="How a pipeline run executes, the sandbox and Spark engines, and schedules, triggers, chaining, retries, parameters, backfills and incremental loads."
      />
      <P>
        Part of the <DocLink to="/docs/etl">ETL Pipelines</DocLink> guide. What happens when a
        pipeline runs, and how to make it run on its own.
      </P>

      <H2 id="running-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A saved pipeline, built on the canvas or started from a sample (
            <DocLink to="/docs/etl/building">Building a pipeline</DocLink>).
          </>,
          <>
            The Developer-workspace runtime switched on by an administrator, under{" "}
            <strong>Admin → Developer runtime</strong> (on a self-hosted install, with the{" "}
            <C>notebooks</C> Compose profile). Every run executes there; without it a run fails at
            once and says so.
          </>,
          <>
            For a schedule, <em>Run after</em> or a continuous run, nothing more: the app&apos;s
            scheduler makes one pass a minute. A deployment that sets{" "}
            <C>DISABLE_INPROCESS_SCHEDULER</C> hands that pass to an external cron instead, which
            must then be running.
          </>,
          <>
            For the Spark engine, a Spark Connect endpoint, set under{" "}
            <strong>Admin → Developer runtime → Spark engine</strong> or as <C>SPARK_CONNECT_URL</C>
            . <C>docker compose up -d</C> starts one locally; until one is set, the engine picker
            says so.
          </>,
        ]}
      />

      <H2 id="how-it-runs">How a run executes</H2>
      <P>
        Every run is a <strong>batch kernel on the sandboxed runtime</strong> — the same hardened
        containers, egress allow-list and reaper as the{" "}
        <DocLink to="/docs/notebooks">Developer workspace</DocLink>. Nothing runs in the app
        process. The run installs the pipeline&apos;s requirements, fetches its resolved credentials
        over HTTPS into process memory (never container environment variables, never the code text),
        executes <C>entrypoint(inputs)</C>, and reports metrics, logs and status back to the Runs
        tab. Secret values are scrubbed from captured logs before they are stored, first by the
        sandbox itself with the values it was handed, so a secret replaced or deleted while the run
        is going stays scrubbed. A node preview&apos;s output is scrubbed the same way.
      </P>
      <Callout kind="warn" title="The runtime must be enabled">
        Pipelines execute on the Developer-workspace runtime. If an administrator has not enabled it
        (Admin → Developer runtime, or the <C>notebooks</C> Compose profile on a self-hosted
        install), runs fail immediately with a message saying exactly that. See{" "}
        <DocLink to="/docs/self-hosting">Install &amp; deploy</DocLink>.
      </Callout>
      <Callout kind="info" title="A lakehouse node gets the SQL editor's checks">
        A pipeline runs as its owner. Every schema a lakehouse source&apos;s query reads must be the
        owner&apos;s or shared with them, whatever schema the node itself names; table functions
        such as <C>read_parquet()</C> are refused. A shared table under its owner&apos;s row filter
        or column masks is read through the policy, as the SQL editor reads it, and cannot be
        written by anyone but its owner.
      </Callout>
      <Callout kind="info" title="The sandbox holds no lakehouse credential">
        The app reads a pipeline&apos;s lakehouse sources and loads its lakehouse targets for it:
        rows travel as Parquet behind short-lived presigned URLs under the run&apos;s own staging
        prefix, and the app serves only the sources and targets the run declared. Code in the
        sandbox, a Custom Python node included, has no catalog connection and no storage key. The
        Spark engine&apos;s lakehouse target is the exception for now: the cluster writes its own
        Parquet.
      </Callout>
      <Callout kind="info" title="Iceberg mounts and VARIANT columns">
        A mounted Iceberg table is a Lakehouse table source like any other: the app reads its live
        rows, deletion vectors applied. A VARIANT column reaches Python as dicts and lists and goes
        back to a lakehouse target as a VARIANT, each row keeping its own shape (or as the type the
        target column already has); a NULL stays a NULL. A column the pipeline renames, or builds
        from dicts itself, is staged as before. See{" "}
        <DocLink to="/docs/lakehouse">Lakehouse</DocLink>.
      </Callout>
      <Callout kind="warn" title="Spark lakehouse targets need the catalog on the kernel's network">
        On the Spark engine, a pipeline whose target is a lakehouse table attaches the catalog from
        the kernel — and kernels sit on an <C>internal</C> network whose only way out is the HTTP
        egress proxy. Parquet is HTTP and travels through it; the catalog is a raw Postgres
        connection and cannot. Name the catalog by service (<C>lakehouse-catalog:5432</C>), not by a
        host IP or published port. The symptom otherwise is <C>Network is unreachable</C> in the run
        log, and it shows up only once the app runs in a container — under <C>npm run dev</C>{" "}
        kernels get a routable network instead. See{" "}
        <DocLink to="/docs/lakehouse">Lakehouse</DocLink>.
      </Callout>

      <H2 id="engines">Engines: the sandbox, or a Spark cluster</H2>
      <P>
        Every pipeline runs on the <strong>pandas engine</strong> unless it says otherwise: one
        sandbox, an in-memory pandas program, the sizing table below. That is right for most
        pipelines, and nothing about it changed. A pipeline whose data does not fit one box picks
        the <strong>Spark engine</strong> in Settings → Engine. The graph, the canvas, the run log
        and the metrics are the same; what changes is where the program executes: the compiler emits
        PySpark instead of pandas, and the sandbox drives a cluster over{" "}
        <strong>Spark Connect</strong> — it holds only the pure-Python client, no JVM, so every
        hardening decision made for it stands. Previews always sample in the sandbox.
      </P>
      <P>
        The cluster is shared, so storage credentials reach it per read and per write, and each call
        is served with its own. A SQL step on Spark is one <C>SELECT</C> over its input, the table{" "}
        <C>t</C>: reading a file in place of a table, or running a statement, is refused when the
        pipeline is saved. Read storage with a source node.
      </P>
      <P>
        A <strong>lakehouse target</strong> on this engine is written by the executors and loaded by
        the app. The cluster is given a credential the object store limits to that run&apos;s own
        staging prefix, and which expires; no catalog connection reaches the cluster or the sandbox.
        A store without this capability keeps the lakehouse&apos;s own credentials and records that
        it did.
      </P>
      <Table
        headers={["On the cluster", "In the sandbox, then lifted into Spark"]}
        rows={[
          [
            "Object-storage reads and writes (CSV, TSV, JSON, JSONL, Parquet; Delta and Iceberg, including merge)",
            "Spreadsheets, HTTP API fetches, platform datasets",
          ],
          [
            "Database reads and writes over JDBC (PostgreSQL, MySQL, SQL Server families)",
            "CDC, webhook ingest, stream drains",
          ],
          [
            "Every transform, SQL steps (as Spark SQL), quality gates",
            "Custom Python, the lakehouse, HTTP API and SaaS targets",
          ],
        ]}
      />
      <P>
        Where pandas differs from SQL the pandas behaviour is reproduced on purpose — a null group
        key forms a group, nulls sort last either way, a join suffixes shared columns <C>_x</C>/
        <C>_y</C>, a null fails a range or regex check — so a pipeline gives the same answer on
        either engine. Filter and derive expressions keep their pandas spelling and are translated
        to Spark SQL at save time; a construct Spark cannot express is refused at save, naming it
        and the fix. The engine also refuses, at save: merge into plain files (merge needs a Delta
        or an Iceberg table), merge into a database, and a SQL step calling <C>regexp_extract</C>{" "}
        without its third argument — DuckDB returns the whole match there while Spark reads the
        missing argument as capture group 1, so the step is asked which it means rather than left to
        fail minutes into a cluster run.
      </P>
      <P>
        <strong>Where the cluster comes from</strong> is one choice for the deployment, in Admin →
        Developer runtime → Spark engine. <strong>An endpoint you run</strong> is the default: one
        Spark Connect endpoint shared by every run, set there or as <C>SPARK_CONNECT_URL</C> — and
        until it is set the engine picker says so. Locally, <C>docker compose up -d</C> gives you
        one at <C>sc://spark-connect:15002</C> with the S3A, Delta, Iceberg and JDBC connectors
        already on it.
      </P>
      <P>
        <strong>One version set.</strong> Spark 4.1.4, Delta 4.4.1, Iceberg 1.12.0,{" "}
        <C>hadoop-aws</C> 3.4.2 and the sandbox image&apos;s <C>pyspark-client</C> 4.1.4: the newest
        Spark that every one of them is built for. Spark 4.2 is newer, but Iceberg publishes no
        runtime for it. An <strong>Iceberg target</strong> on Spark writes the same table the pandas
        engine writes at <C>dataset/table</C> in the bucket: the run registers its latest metadata
        file (the one dlt itself would pick) in a catalog that lives in the run&apos;s own Spark
        session, commits, and the next file is where either engine finds it, so a pipeline can move
        between engines and both read what the other wrote. A new table is created as format v2.
        Like the pandas engine&apos;s, the commit has no catalog to lock it against a second writer
        at the same moment: one pipeline per table.
      </P>
      <P>
        The Compose endpoint runs its driver as a non-root user and requires a pre-shared{" "}
        <strong>token</strong>: <C>setup.sh</C> generates <C>SPARK_CONNECT_TOKEN</C>, the server
        enforces it, and the platform sends it to every run — so a notebook kernel on the same
        internal network cannot drive the Spark driver unauthenticated. A managed or remote endpoint
        carries the token in the URL instead (<C>sc://host:15002;token=…</C>, or{" "}
        <C>;use_ssl=true;token=…</C> over TLS); either way it never reaches a run log. Leave{" "}
        <C>SPARK_CONNECT_TOKEN</C> empty only for an endpoint that authenticates its callers itself.
      </P>
      <P>
        <strong>One cluster per run, on Kubernetes</strong> is the other, available when the app
        runs in a cluster. Each run gets its own driver — which is also its Spark Connect endpoint —
        and the executors it asks for, sized in the admin form; both are deleted when the run ends,
        so a run&apos;s size is the node pool rather than one box and nothing is paid for between
        runs. Apply <C>deploy/k8s/spark/spark-runtime.yaml</C> first for the namespace, the service
        account, the quota and the network policy. Because provisioning takes minutes on a stock
        image, a run stays <em>queued</em> while its cluster comes up; bake the connector jars into
        your own image and set <C>SPARK_PACKAGES=</C> to make that fast.
      </P>
      <P>
        <strong>The page or the server&apos;s environment.</strong> Each Spark setting can also be
        set as a variable: <C>SPARK_PROVIDER</C> (<C>static</C> or <C>k8s</C>; an install from{" "}
        <C>scripts/setup-k8s.sh</C> sets <C>k8s</C>), <C>SPARK_CONNECT_URL</C>, <C>SPARK_IMAGE</C>,
        and the four sizes <C>SPARK_EXECUTORS</C>, <C>SPARK_EXECUTOR_CORES</C>,{" "}
        <C>SPARK_EXECUTOR_MEM_MB</C> and <C>SPARK_DRIVER_MEM_MB</C>. A value saved on the page wins;
        until one is, the variable decides, and the page says so under the field, with the value in
        force. A size saved on the page has a <strong>Reset</strong> link that hands it back to the
        variable or the built-in default. Clearing the Spark Connect URL or the image does the same
        for those two. The choice of where clusters come from has no Reset: once saved, it stays
        until it is changed here.
      </P>
      <Shot
        src="/docs-shots/operations/spark-engine.png"
        alt="Admin → Developer runtime → Data platform, Spark engine: Clusters come from set to Kubernetes — one cluster per run, the Spark image apache/spark:4.1.4-python3, Executors per run 2, Cores per executor 1, Executor and Driver memory 2048 MB each with a Reset link, and an orange line saying the backend in force is docker"
        width={760}
        height={578}
        caption="Kubernetes chosen on a Docker Compose install, before saving. Each size says where its value comes from and offers a Reset. The orange line warns that the backend in force is docker, so the engine picker would show Spark as unavailable."
      />
      <Callout kind="info" title="What keeps a per-run cluster from outliving its run">
        Executors are owned by the driver pod, so deleting the driver removes them. The driver
        carries a deadline past the run&apos;s own timeout, so the kubelet ends it even if the app
        never comes back. Every object is labelled with the run id, so the ETL sweep can delete a
        cluster whose run is over even when nothing points at it any more. Spark Connect is gRPC and
        cannot go through the egress proxy, so the endpoint is reached directly; a token in a URL is
        kept out of every run log, and storage credentials travel as per-call options, never on the
        cluster&apos;s shared configuration.
      </Callout>

      <H2 id="scheduling">Schedules, triggers and chaining</H2>
      <UL>
        <li>
          <strong>Manual</strong> — the Run now button, or <strong>Run with parameters</strong>{" "}
          beside it (see below).
        </li>
        <li>
          <strong>Hourly / daily / weekly</strong> — every 1, 24 or 168 hours, counted from when the
          schedule was saved and then from each scheduled start, not at a time of day; for a time of
          day, use Cron. Swept by the same scheduler that drives BI refreshes and catalog crawls. A
          pipeline that overruns its interval skips a beat rather than queueing a backlog behind
          itself.
        </li>
        <li>
          <strong>Cron</strong> — a five-field expression evaluated in an IANA timezone:{" "}
          <C>0 6 * * 1-5</C> with <C>Europe/Berlin</C> runs weekdays at 06:00 Berlin time, DST
          handled. Supported syntax: <C>*</C>, numbers, ranges, lists and steps (<C>*/15</C>); typos
          are refused at save with the reason.
        </li>
        <li>
          <strong>Continuous</strong> — one long-running run drains a stream source (Kafka, Kinesis,
          Pub/Sub), webhook ingest, CDC or an incremental cursor every few seconds, persisting its
          position after every committed load, and the sweep restarts it whenever none is live. Stop
          it with the row&apos;s <strong>Stop</strong>. When every target is a lakehouse table the
          Schedule column says <strong>exactly-once</strong>: a tick&apos;s loads and its positions
          commit in one lakehouse transaction and the next run resumes from what committed with the
          rows, so a crash cannot replay a batch. Rollover and restart backoff:{" "}
          <C>ETL_CONTINUOUS_ROLLOVER_MINUTES</C>, <C>ETL_CONTINUOUS_RESTART_BACKOFF_SECONDS</C>.
        </li>
        <li>
          <strong>External trigger</strong> — on the Settings tab&apos;s External trigger card,
          select <strong>Mint / rotate token</strong> and <C>POST /api/etl/run</C> with it as a
          bearer plus <C>{'{"pipeline_id": "…"}'}</C> (optionally <C>{'"params"'}</C>). This is how
          a swarm&apos;s http node, an n8n workflow or CI starts a load. Tokens are shown once and
          stored only as a hash; triggering is rate-limited (<C>ETL_TRIGGER_PER_MIN</C>, default
          6/min per pipeline).
        </li>
        <li>
          <strong>Chaining</strong> — set <em>Run after</em> in Settings and this pipeline starts
          when the selected one succeeds (medallion layers, staging → merge). Cycles are refused at
          save time.
        </li>
      </UL>

      <H3 id="pipeline-settings">Settings fields</H3>
      <P>
        Open the pipeline and its <strong>Settings</strong> tab; changes are kept when you select{" "}
        <strong>Save</strong>. The Run configuration card holds these:
      </P>

      <Shot
        src="/docs-shots/etl/settings.png"
        alt="The Settings tab of the orders_incremental pipeline, Run configuration card: a Description, Engine Sandbox (pandas) — the default, Schedule Manual only, Timeout 30 minutes, Retries on failure None (fail fast), Run after (chaining) none, and an After it succeeds, also card with Build SQL models"
        width={768}
        height={512}
        caption="The tutorial pipeline's Run configuration, on the defaults: the sandbox engine, no schedule, no retries, a 30-minute timeout. Save at the top keeps a change."
      />
      <FieldList
        items={[
          {
            name: "Engine",
            body: "Sandbox (pandas) runs one container with an in-memory program. Spark cluster runs transforms and table loads on the cluster; it is offered only when one is configured, and says why when it is not.",
            default: "Sandbox (pandas)",
          },
          {
            name: "Schedule",
            body: "Manual only, Hourly, Daily, Weekly, Cron expression or Continuous (stream). Hourly, daily and weekly count from when the schedule was saved. Changing the schedule restarts that count; other edits leave a due run due.",
            default: "Manual only",
          },
          {
            name: "Timeout (minutes)",
            body: "How long one run may take before it is stopped.",
            default: "30",
            limits: "1 to 240",
          },
          {
            name: "Poll every (seconds)",
            body: "Continuous only: the pause before the next tick when one found nothing.",
            default: "5",
            limits: "1 to 3,600",
          },
          {
            name: "Cron (min hour day month weekday)",
            body: "Cron only: five fields of numbers, ranges, lists and steps. Names such as MON are refused with the number to write.",
            example: "0 6 * * 1-5",
          },
          {
            name: "Timezone (IANA)",
            body: "Cron only: the zone the expression is read in.",
            default: "UTC",
            example: "Europe/Berlin",
          },
          {
            name: "Retries on failure",
            body: "None (fail fast), or 1 to 5 attempts with a backoff that doubles from 1 minute.",
            default: "None (fail fast)",
          },
          {
            name: "Run after (chaining)",
            body: "Another of your pipelines; this one starts when that one succeeds. A cycle is refused when you save.",
            default: "— none —",
          },
          {
            name: "Build SQL models",
            body: "After a successful run: Every active model, or Only these models (with their ancestors), picked below.",
            default: "— none —",
          },
          {
            name: "Run ML schedules",
            body: "After a successful run: the retrain and batch-predict schedules you tick. They are created on a model's Operations tab.",
          },
          {
            name: "Allow concurrent runs",
            body: "Off refuses a new start while a run is queued, running or waiting on a retry, because an append target loads twice under overlap.",
            default: "Off",
          },
          {
            name: "Default parameters (JSON, sent to entrypoint)",
            body: "A JSON object every run receives; Run with parameters overrides it for one run.",
            example: '{"lookback_days": 7}',
          },
          {
            name: "Active",
            body: "Off pauses the pipeline: it skips its schedule and the trigger endpoint refuses it.",
            default: "On",
          },
          {
            name: "Default destination (storage source)",
            body: "The bucket storage targets use when they do not pick one, and the one code-mode pipelines are given. It is crawled again after each successful run.",
            default: "— none —",
          },
        ]}
      />
      <P>
        Beside it, the <strong>Alerts</strong> card chooses what is announced in-app and to every
        notification channel connected under Integrations: <strong>Run fails</strong> (after the
        last retry) and <strong>Run recovers</strong> (the first success after a failure), both on
        at first, and <strong>Every success</strong>, off at first because it is noisy on a tight
        schedule.
      </P>

      <H3 id="chain-beyond">Beyond pipelines: SQL models and ML schedules</H3>
      <P>
        <strong>Run after</strong> chains a pipeline to another pipeline. A pipeline can also say
        what to start <em>when a run succeeds</em>, in Settings → &ldquo;After it succeeds,
        also…&rdquo;: <strong>build SQL models</strong> — every active model you own in dependency
        order, or the ones you pick with everything they depend on built first — and{" "}
        <strong>run ML schedules</strong>, any retrain or batch-predict schedule you own. Both run
        as the pipeline&apos;s owner, and both are their own runs on their own pages (the build
        carries the trigger <C>chain</C>), so a failure there never changes the pipeline&apos;s
        outcome. The save path refuses a model or schedule that is not yours, by name.
      </P>
      <H3 id="retries">Retries and overlap</H3>
      <P>
        A pipeline can retry up to five times with exponential backoff (1, 2, 4, 8, 16 minutes).
        Retries reuse the same run, so the Runs tab shows one logical run whose logs carry every
        attempt&apos;s story; a runtime that was briefly unavailable counts as a retryable failure,
        and the failure notification fires only when the ladder is exhausted. Overlap is refused by
        default — a second start (manual, webhook, chain or schedule) is rejected while a run is
        queued, running or waiting out a backoff, because append-mode targets double-load under
        overlap. Flip <em>Allow concurrent runs</em> when a pipeline is genuinely idempotent.
      </P>

      <H3 id="parameters">Parameters and backfills</H3>
      <P>
        Every run delivers a JSON object to <C>entrypoint(inputs)</C>: the pipeline&apos;s default
        parameters merged under any per-run values from the <strong>Run with parameters</strong>{" "}
        dialog or the trigger body. The object is pinned on the run row, so “re-run July 3–9” is one
        dialog away and forever attributable:
      </P>
      <Code lang="python">{`def entrypoint(inputs=None):
    inputs = inputs or {}
    start = inputs.get('start_date', '2026-08-01')
    end = inputs.get('end_date', '2026-08-07')
    # query/filter the window, load as usual`}</Code>
      <P>
        On the canvas, four node fields read a parameter by name: a storage source&apos;s path, an
        HTTP source&apos;s URL, a filter&apos;s condition and a SQL step&apos;s query. Write{" "}
        <C>{"{{params.name}}"}</C> where the value goes, or <C>{"{{params.name|value}}"}</C> to give
        it a fallback. Each of those fields has a <strong>Parameter</strong> (or{" "}
        <strong>Insert</strong>) menu listing the pipeline&apos;s default parameters and any name
        its nodes already read, so the name is picked rather than typed. A run&apos;s value wins,
        then the default parameter, then the fallback, then the empty string. The value goes in as
        text, so a condition or a query quotes it where it needs a string:
      </P>
      <Code lang="Filter condition">{`order_date >= '{{params.start_date}}' and order_date <= '{{params.end_date}}'`}</Code>
      <P>
        Other fields keep the characters as written. <strong>Run with parameters</strong> opens on
        the names the nodes read, so the keys to change for a backfill are already there.
      </P>

      <H3 id="incremental">Engine-managed incremental loads</H3>
      <P>
        Database and object-storage source nodes take an optional <em>incremental cursor column</em>
        . The engine stores the highest value each successful run loaded and hands it back to the
        next run; database sources push the filter down as SQL, storage sources filter rows after
        reading. The watermark advances only after a durable load — a crash between load and
        bookkeeping re-reads rows rather than skipping them — and an empty read keeps the previous
        cursor. State is server-held per node and never client-writable.
      </P>
      <P>
        An object-storage source can also be a <strong>landing zone</strong>: turn on{" "}
        <em>Only files not loaded before</em> and every run lists the prefix and reads only the
        files the engine has not loaded, keeping a small ledger on the cursor (the newest
        modification time loaded and the keys at that time). <em>Files per run</em> bounds a
        backlog; a re-uploaded file loads again as a new version, so pair it with a merge target
        when that matters. The source becomes drainable, which is what lets the pipeline run
        continuous — exactly-once into the lakehouse. Sandbox engine only; the Spark engine reads a
        prefix whole and refuses the setting at save.
      </P>

      <H3 id="spark-writes">What the cluster writes, and what it does not</H3>
      <P>
        On the Spark engine every target is written by the <strong>executors</strong> — object
        storage, warehouses over JDBC, and the lakehouse. That last one was the exception until
        recently: DuckLake has no Spark connector, so a lakehouse target collected the result to the
        driver and loaded it from there, which meant a pipeline sized for a cluster still had to fit
        its <em>result</em> in one process.
      </P>
      <Callout kind="why" title="No connector, and no longer any need for one">
        The executors write ordinary Parquet into the lake&apos;s own bucket, and the driver then
        runs one statement that streams those files into the table. The frame never exists in the
        driver — only the statement does. Staged files are cleared once the load commits, and a
        failure to clear them does not fail a run whose rows are already committed: it says where
        they were left.
      </Callout>
      <P>
        Two targets still take the collected result, and deliberately: <strong>HTTP</strong> and{" "}
        <strong>SaaS</strong>. Each posts a few hundred records at a time to an API, so there is
        nothing for a cluster to parallelise and the row counts that reach them are small by nature.
      </P>

      <NextPrev current="/docs/etl/running" />
    </>
  );
}
