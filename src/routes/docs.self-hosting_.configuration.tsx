import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  H2,
  H3,
  H4,
  NextPrev,
  P,
  Shot,
  Steps,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/self-hosting_/configuration")({
  head: () => ({
    meta: [
      { title: "Install & deploy · Configuration — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Every environment variable, grouped by what it configures, and the settings that fit each way of running the platform — a laptop, one team, public embeds, a regulated network, a fleet behind a load balancer.",
      },
      {
        property: "og:title",
        content: "Install & deploy · Configuration — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "Every variable, and the settings for each way of running it.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/self-hosting/configuration" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/self-hosting/configuration" }],
  }),
  component: SelfHostingConfigurationPage,
});

/**
 * The Admin → Developer runtime fields outside the notebook tabs: the label on
 * the page, the variable that sets it until a value is saved there (null for
 * the three model fields, which have none), the built-in default, and what it
 * bounds. tests/unit/adminSettingsReference.test.ts holds this to the page and
 * to the resolver.
 */
type AdminSetting = [field: string, variable: string | null, builtIn: string, what: string];

const DATA_PLATFORM: AdminSetting[] = [
  [
    "Memory limit",
    "LAKEHOUSE_MEMORY_LIMIT",
    "2GB",
    "Memory one lakehouse query engine may use; a query past it spills to disk instead of failing. Each app worker has its own engine, and the page shows the limit times the workers.",
  ],
  [
    "Threads",
    "LAKEHOUSE_THREADS",
    "4",
    "Threads per lakehouse query engine. Above the host's CPUs is flagged, not refused.",
  ],
  [
    "Longest read (seconds)",
    "LAKEHOUSE_QUERY_TIMEOUT_SECONDS",
    "600",
    "How long a SELECT run from the Lakehouse Query editor may take before it is stopped. At most 86,400 (a day).",
  ],
  [
    "Longest write (seconds)",
    "LAKEHOUSE_WRITE_TIMEOUT_SECONDS",
    "7200",
    "How long an INSERT, CREATE TABLE … AS or other write run from the Query editor may take. A write that is stopped rolls back, so nothing of it is applied. At most 86,400.",
  ],
  [
    "Remote function hosts",
    "REMOTE_FUNCTION_HOSTS",
    "None (off)",
    "The only hosts a remote function may call, separated by commas; *.example.com stands for its subdomains. Checked when a function is saved and at every call. With none, remote functions are off.",
  ],
  [
    "Values per statement",
    "REMOTE_FUNCTION_MAX_ROWS_PER_STATEMENT",
    "1000",
    "Values one lakehouse statement may send to remote functions. Only distinct inputs count; answers already kept are free.",
  ],
  [
    "Concurrent runs / user",
    "ETL_MAX_CONCURRENT_RUNS_PER_USER",
    "3",
    "Runs of one owner's pipelines queued or running at once; the next is refused until one ends.",
  ],
  [
    "Pipelines started per sweep",
    "ETL_PIPELINES_PER_SWEEP",
    "3",
    "Due scheduled pipelines started in one pass of the scheduler, which runs once a minute. The rest start on later passes.",
  ],
  ["Monitors per sweep", "DATA_MONITORS_PER_SWEEP", "20", "Due data monitors one pass runs."],
  [
    "Anomaly threshold (sigma)",
    "DATA_MONITOR_ANOMALY_SIGMA",
    "3",
    "Standard deviations from a monitor's learned baseline beyond which a volume check alerts.",
  ],
  [
    "Cells per grid sheet",
    "SHEETS_MAX_CELLS",
    "200,000",
    "Non-empty cells one grid sheet may hold, on save and on import. Large data belongs in a table sheet.",
  ],
  [
    "Table sheet page (rows)",
    "SHEETS_PAGE_ROWS",
    "500",
    "Rows a table sheet fetches from the lakehouse at a time while you scroll.",
  ],
  [
    "Lakehouse upload size (MB)",
    "LAKEHOUSE_UPLOAD_MAX_MB",
    "1024",
    "Largest file (CSV, TSV, Excel, Parquet or JSON) one upload brings into a new lakehouse table, from Sheets, the Lakehouse page or the Data Catalog. It waits on the app server's disk while it loads. The old name SHEETS_UPLOAD_MAX_MB is still read.",
  ],
  [
    "Sheets per file import",
    "SHEETS_IMPORT_MAX_SHEETS",
    "100",
    "Sheets one Excel or CSV import brings into a workbook.",
  ],
  [
    "Rows per table in a download",
    "SHEETS_EXPORT_MAX_ROWS",
    "100,000",
    "Rows of a table sheet written into a downloaded .xlsx or .csv; the download says when it stopped short.",
  ],
  [
    "Minutes between automatic versions",
    "SHEETS_VERSION_INTERVAL_MINUTES",
    "30",
    "The least time between two versions a workbook keeps of itself as people save. Named versions are not limited.",
  ],
  [
    "Automatic versions kept per workbook",
    "SHEETS_VERSIONS_MAX",
    "50",
    "Older automatic versions are removed first; named ones are kept.",
  ],
  [
    "Assistant model",
    null,
    "The default model",
    "The model the Sheets assistant and Fill with AI call. Each person may pick another in the panel; their model rules and budget apply.",
  ],
  [
    "Assistant requests per person a minute",
    "SHEETS_ASSIST_PER_MINUTE",
    "30",
    "Model calls one person's Sheets assistant and Fill with AI make in a minute; each step of a question is one call.",
  ],
  [
    "Rows one Fill with AI may write",
    "SHEETS_AI_FILL_MAX_ROWS",
    "2,000",
    "Rows one Fill with AI works through, sent to the model 50 at a time.",
  ],
  [
    "Clusters come from",
    "SPARK_PROVIDER",
    "An endpoint you run",
    "Where a Spark-engine run gets its cluster: one shared endpoint, or a driver and executors per run on Kubernetes.",
  ],
  [
    "Spark Connect URL",
    "SPARK_CONNECT_URL",
    "None",
    "The shared endpoint every run dials. With none, the engine picker says Spark is unavailable.",
  ],
  [
    "Spark image",
    "SPARK_IMAGE",
    "apache/spark:4.1.4-python3, pinned by digest",
    "Kubernetes only: the driver's and executors' image. It must be Spark 4.1.",
  ],
  ["Executors per run", "SPARK_EXECUTORS", "2", "Kubernetes only: executor pods one run asks for."],
  ["Cores per executor", "SPARK_EXECUTOR_CORES", "1", "Kubernetes only."],
  ["Executor memory (MB)", "SPARK_EXECUTOR_MEM_MB", "2048", "Kubernetes only."],
  [
    "Driver memory (MB)",
    "SPARK_DRIVER_MEM_MB",
    "2048",
    "Kubernetes only. Collected results land here.",
  ],
];

const MACHINE_LEARNING: AdminSetting[] = [
  [
    "Training rows",
    "ML_TRAIN_MAX_ROWS",
    "2,000,000",
    "Rows one training run reads; a larger table is reservoir-sampled down to this.",
  ],
  [
    "Training time budget (min)",
    "ML_TRAIN_TIME_BUDGET_MINUTES",
    "30",
    "A training run's time budget unless the wizard sets a lower one.",
  ],
  [
    "Training sandbox memory (MB)",
    "ML_TRAIN_MEM_LIMIT_MB",
    "8192",
    "Memory for each training and batch-prediction sandbox.",
  ],
  [
    "Serving sandbox memory (MB)",
    "ML_SERVE_MEM_LIMIT_MB",
    "2048",
    "Memory for each copy of a warm endpoint, which holds one fitted model. On Kubernetes a namespace quota counts it per copy.",
  ],
  [
    "Concurrent trainings / user",
    "ML_MAX_CONCURRENT_TRAININGS_PER_USER",
    "2",
    "Training runs one model owner may have going at once. Batch predictions count against it too, with at least 2 allowed.",
  ],
  [
    "Batch prediction rows",
    "ML_PREDICT_MAX_ROWS",
    "5,000,000",
    "Rows one batch prediction may score; a larger one is refused before a sandbox starts.",
  ],
  [
    "Search workers",
    "ML_TRAIN_WORKERS",
    "1",
    "Sandboxes one classification or regression search spreads its candidates across. Never more than the sessions a person has left (Sandboxes → Max sessions / user).",
  ],
  [
    "Training GPUs",
    "ML_TRAIN_GPUS",
    "0",
    "GPUs for the sandbox that trains XGBoost in a search. Not on the ecs backend: Fargate has none.",
  ],
  [
    "Notebook artifact size (MB)",
    "ML_ARTIFACT_MAX_MB",
    "512",
    "Largest model a notebook run may save into the lake through the platform.",
  ],
  [
    "Drift alert threshold (PSI)",
    "ML_DRIFT_ALERT_PSI",
    "0.25",
    "A batch prediction whose rows drift past this population stability index notifies the model's owner.",
  ],
  [
    "Fairness review threshold (ratio)",
    "ML_FAIRNESS_MIN_RATIO",
    "0.8",
    "A group selected less often than this share of the best-treated group's rate asks for review: the four-fifths rule of thumb.",
  ],
  [
    "Cross-validate below this many holdout rows",
    "ML_CV_MIN_HOLDOUT_ROWS",
    "2,000",
    "Below it, candidates are compared with k-fold; above it, one inner split. Time-ordered data always uses time-series folds.",
  ],
  [
    "Split training above this many rows per worker",
    "ML_PARALLEL_MIN_ROWS",
    "25,000",
    "A dataset is refitted across several containers only when each still gets this many rows.",
  ],
  [
    "Decay alert threshold (ratio)",
    "ML_DECAY_ALERT_RATIO",
    "0.1",
    "How much worse than its training score a model may do against real outcomes before its owner is told; 0.1 is ten per cent.",
  ],
  [
    "Warm endpoints per person",
    "ML_MAX_DEPLOYMENTS_PER_USER",
    "2",
    "Warm endpoints one person may hold open; each holds a model in memory whether or not anyone scores.",
  ],
  [
    "Warm endpoints in total",
    "ML_MAX_DEPLOYMENTS_TOTAL",
    "10",
    "Warm endpoints across the instance.",
  ],
  [
    "Requests a minute per copy",
    "ML_SERVE_TARGET_RPM_PER_REPLICA",
    "120",
    "What one copy of a warm endpoint is sized for; past it a copy is added, up to the endpoint's own maximum.",
  ],
  [
    "Wait between resizes (s)",
    "ML_SERVE_SCALE_COOLDOWN_SECONDS",
    "180",
    "So a short burst does not start a copy that is stopped again a minute later.",
  ],
  [
    "Rows one request may explain",
    "ML_EXPLAIN_MAX_ROWS",
    "20",
    "Every feature of every row costs one more prediction, so this bounds work, not who may ask.",
  ],
  [
    "Features per explanation",
    "ML_EXPLAIN_TOP_K",
    "8",
    "Features an explanation lists, largest effect first.",
  ],
  [
    "Rows a batch may write reason codes for",
    "ML_EXPLAIN_BATCH_MAX_ROWS",
    "50,000",
    "Above it, a batch with reason codes is refused before a sandbox starts, from the page and the API alike.",
  ],
  [
    "Reason codes per row in a batch",
    "ML_EXPLAIN_BATCH_TOP_K",
    "3",
    "Each is two columns on the scored table.",
  ],
  [
    "Rows explained together",
    "ML_EXPLAIN_CHUNK_ROWS",
    "2,000",
    "Rows that share one stacked frame while a batch writes reason codes: higher is faster and takes more memory.",
  ],
  [
    "API calls a minute per key",
    "ML_API_RATE_LIMIT_PER_MIN",
    "60",
    "Calls a minute one ML API key may make to /api/ml/*.",
  ],
  [
    "Largest MLflow import (MB)",
    "ML_IMPORT_MAX_MB",
    "500",
    "1 to 4,096. The model file is checked again after unzipping.",
  ],
  [
    "Accuracy checks per sweep",
    "ML_EVALUATIONS_PER_SWEEP",
    "20",
    "Prediction runs re-measured against real outcomes in one pass of the scheduler.",
  ],
];

const AI_SERVICES: AdminSetting[] = [
  [
    "AI calls per statement",
    "AI_SQL_MAX_CALLS_PER_STATEMENT",
    "200",
    "Model calls one lakehouse statement may make through ai_* functions. Only distinct inputs count; cached answers are free.",
  ],
  [
    "Default model",
    null,
    "The default model",
    "The model an ai_* function uses when the statement names none.",
  ],
  [
    "Answer cache (days)",
    "AI_SQL_CACHE_TTL_DAYS",
    "30",
    "How long an ai_* answer is reused for the same input and model.",
  ],
  [
    "Vision model",
    null,
    "The default model",
    "The model that reads scanned PDF pages and images uploaded to a knowledge base. It must accept images.",
  ],
  [
    "Pages per document",
    "DOCUMENT_VISION_MAX_PAGES",
    "200",
    "Pages of one uploaded document the vision model reads, one call per page.",
  ],
];

/** One tab's fields as table rows. */
function adminRows(settings: AdminSetting[]) {
  return settings.map(([field, variable, builtIn, what]) => [
    <strong key="f">{field}</strong>,
    variable ? <C key="v">{variable}</C> : "None: set here only",
    builtIn,
    what,
  ]);
}

const ADMIN_HEADERS = ["Field", "Variable", "Built in", "What it bounds"];

function SelfHostingConfigurationPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Self-hosting"
        title="Install & deploy · Configuration"
        description="Every environment variable, grouped by what it configures, and the settings that fit each way of running the platform — a laptop, one team, public embeds, a regulated network, a fleet behind a load balancer."
      />
      <P>
        Part of the <DocLink to="/docs/self-hosting">Install &amp; deploy</DocLink> guide. This page
        is the reference: every environment variable, grouped by what it configures, then the
        settings that fit each way of running the platform.
      </P>

      <H2 id="where-settings-go">Where a setting goes</H2>
      <P>
        Every setting below is an environment variable the server reads at startup. Where you write
        it, and what makes it take effect, depends on how the instance runs:
      </P>
      <Table
        headers={["The instance runs as", "Write the setting in", "It takes effect when"]}
        rows={[
          [
            "Docker Compose, on a laptop or one VM",
            <>
              <C key="a">.env</C> in the checkout
            </>,
            <>
              <C key="b">docker compose up -d</C> recreates the containers whose settings changed
            </>,
          ],
          [
            <>
              <C key="a">npm run dev</C>
            </>,
            <>
              <C key="b">.env</C>
            </>,
            "You restart the dev server",
          ],
          [
            <>
              AWS, one machine (<C key="a">tiny</C>)
            </>,
            <>
              <C key="b">app_env</C> in Terraform
            </>,
            "terraform apply: Session Manager writes it into the machine's .env and restarts what changed",
          ],
          [
            <>
              AWS, <C key="a">ecs</C>
            </>,
            <>
              <C key="b">app_env</C> in Terraform
            </>,
            "terraform apply registers new task definitions, and the services roll",
          ],
          [
            <>
              AWS, <C key="a">vm</C>
            </>,
            <>
              <C key="b">app_env</C> in Terraform
            </>,
            "terraform apply makes a new launch template version, and an instance refresh replaces the VMs, half at a time",
          ],
          [
            <>
              AWS, <C key="a">eks</C>, or the Helm chart anywhere
            </>,
            <>
              <C key="b">app_env</C> in Terraform, which becomes the chart&apos;s{" "}
              <C key="c">extraEnv</C>
            </>,
            "The Helm upgrade rolls the pods",
          ],
        ]}
      />
      <Callout kind="warn" title="Keep secrets out of app_env">
        On AWS, <C>app_env</C> lands in Terraform&apos;s state and in the task definitions or launch
        templates, where anyone who can read those can read it. The deployment&apos;s own secrets
        are made in AWS and never pass through Terraform. A model provider&apos;s key is added in
        the app (<DocLink to="/docs/models">Models &amp; providers</DocLink>), which keeps it
        encrypted; on <C>vm</C>, <C>ecs</C> and <C>eks</C> mail goes through Amazon SES with the
        app&apos;s role, and an SMTP password, where you use one, is given as the ARN of a Secrets
        Manager secret (<C>smtp</C>).
      </Callout>

      <H2 id="env">Environment reference</H2>
      <P>
        The variables you are most likely to set, grouped by what they do. Only the first group is
        required; everything else changes behaviour you may not need. Every variable the server
        reads is on <DocLink to="/docs/self-hosting/settings">All settings</DocLink>, generated from{" "}
        <C>.env.example</C>.
      </P>

      <H3 id="env-required">Required — Supabase and identity</H3>
      <Table
        headers={["Variable", "Purpose"]}
        rows={[
          [<C key="a">SUPABASE_URL</C>, "Project URL, server side"],
          [<C key="b">SUPABASE_PUBLISHABLE_KEY</C>, "Anon key, server side"],
          [
            <C key="c">SUPABASE_SERVICE_ROLE_KEY</C>,
            "Service role. Server only — must never reach a browser.",
          ],
          [<C key="d">VITE_SUPABASE_URL</C>, "Same URL, inlined into the client bundle"],
          [<C key="e">VITE_SUPABASE_PUBLISHABLE_KEY</C>, "Same anon key, client side"],
          [<C key="h">ADMIN_EMAIL</C>, "Bootstrap superadmin account"],
          [<C key="i">VITE_ADMIN_EMAIL</C>, "Same address, for client-side admin affordances"],
          [
            <C key="j">PROVIDER_CREDS_SECRET</C>,
            "Encryption key for every stored credential. Back this up — see the warning below.",
          ],
          [
            <C key="k">INTERNAL_RUN_SECRET</C>,
            "Signs internal service-to-service calls; if unset, one is derived from the service-role key",
          ],
        ]}
      />
      <Callout kind="warn" title="PROVIDER_CREDS_SECRET is not recoverable">
        Every stored credential is encrypted with it, and it lives in the environment rather than
        the database — so a database dump alone yields no secrets. Lose it and every connector,
        provider key and MCP token must be re-entered. Keep it wherever you keep your other
        break-glass secrets, and back it up separately from the database.
      </Callout>

      <H3 id="env-public">Browser settings: at startup or at build</H3>
      <P>
        The server reads the browser&apos;s settings when it starts and hands them to the page, so a
        change takes a restart, not a rebuild. The Docker image is built with none of them: it is
        the same image a release publishes, whatever the install. Each setting has a <C>PUBLIC_</C>{" "}
        name and a <C>VITE_</C> one; the server reads both, and the <C>PUBLIC_</C> value wins. Only
        a build on the host (<C>npm run build</C>) still inlines the <C>VITE_</C> names.
      </P>
      <Table
        headers={["Read at startup", "Also read at startup; inlined by npm run build", "Setting"]}
        rows={[
          [
            <C key="a">PUBLIC_SUPABASE_URL</C>,
            <C key="b">VITE_SUPABASE_URL</C>,
            "Supabase URL as the browser reaches it",
          ],
          [
            <C key="a">PUBLIC_SUPABASE_PUBLISHABLE_KEY</C>,
            <C key="b">VITE_SUPABASE_PUBLISHABLE_KEY</C>,
            "Anon key; a service-role or secret key is refused",
          ],
          [<C key="a">PUBLIC_ADMIN_EMAIL</C>, <C key="b">VITE_ADMIN_EMAIL</C>, "Bootstrap admin"],
          [
            <C key="a">PUBLIC_BI_SNAPSHOT_ROWS_CAP</C>,
            <C key="b">VITE_BI_SNAPSHOT_ROWS_CAP</C>,
            "BI widget snapshot rows",
          ],
          [<C key="a">PUBLIC_GA_ID</C>, <C key="b">VITE_GA_ID</C>, "Your Google Analytics ID"],
          [<C key="a">PUBLIC_GTM_ID</C>, <C key="b">VITE_GTM_ID</C>, "Your Tag Manager ID"],
          [
            <C key="a">PUBLIC_NOTEBOOK_GATEWAY_PORT</C>,
            <C key="b">VITE_NOTEBOOK_GATEWAY_PORT</C>,
            "Notebook gateway port",
          ],
          [
            <C key="a">PUBLIC_SUPABASE_REALTIME</C>,
            <C key="b">VITE_SUPABASE_REALTIME</C>,
            '"off" on Amazon RDS: the approvals inbox checks every 15 s instead',
          ],
        ]}
      />
      <P>
        The server also reads the <C>VITE_</C> names from its own environment, after the{" "}
        <C>PUBLIC_</C> ones, so an environment made from an existing <C>.env</C> (a Kubernetes
        Secret) configures an image built without them.
      </P>
      <P>
        Everything in this table is sent to every visitor. A value that fails its check is ignored
        and the next source applies; the server log names the variable, never the value. The build
        stops if <C>VITE_SUPABASE_PUBLISHABLE_KEY</C> is the service-role key.
      </P>

      <H3 id="env-models">Models and search</H3>
      <P>
        Which model runs is not set here. A superadmin sets the <strong>default model</strong> under
        Admin → Developer runtime → AI services → Default model; every part of the platform uses it
        when it has no model of its own, or when its own can&apos;t run for the person (its provider
        isn&apos;t connected for them, or their IAM model rules don&apos;t allow it). Until one is
        set the built-in default, <C>openrouter/anthropic/claude-haiku-5.5</C>, is used.{" "}
        <C>OPENROUTER_DEFAULT_MODEL</C> and the per-section model variables are no longer read.
      </P>
      <Table
        headers={["Variable", "Purpose"]}
        rows={[
          [
            <C key="a">OPENROUTER_API_KEY</C>,
            "Zero-config model fallback so a fresh workspace works before anyone connects their own provider.",
          ],
          [
            <C key="c">OPENROUTER_BASE_URL</C>,
            "Point at a compatible gateway instead of OpenRouter",
          ],
          [
            <C key="e">FIRECRAWL_API_KEY</C>,
            "Workspace-wide web search and JavaScript-rendered page fetching for web_search / web_browse. Optional: without it, web_browse uses the built-in fetcher (server-rendered pages only) and web_search falls back to DuckDuckGo entity lookups.",
          ],
        ]}
      />

      <H3 id="env-connections">Data connections</H3>
      <P>
        None of these are required — the defaults are the recommended settings. They exist for
        tuning against a particular warehouse or network.
      </P>
      <Table
        headers={["Variable", "Default", "Purpose"]}
        rows={[
          [<C key="a">WAREHOUSE_MAX_ROWS</C>, "1000", "Rows returned when a caller asks for none"],
          [<C key="b">WAREHOUSE_ABS_MAX_ROWS</C>, "5000", "Hard ceiling no caller can exceed"],
          [<C key="c">WAREHOUSE_QUERY_TIMEOUT_MS</C>, "60000", "Wall-clock budget for one query"],
          [<C key="d">WAREHOUSE_MAX_CONCURRENT</C>, "8", "Queries in flight, per instance"],
          [<C key="e">WAREHOUSE_MAX_CONCURRENT_PER_USER</C>, "3", "Per tenant"],
          [
            <C key="f">WAREHOUSE_POOL</C>,
            "on",
            <>
              Connection pooling for PostgreSQL/MySQL-family sources. Set <C key="off">off</C> for a
              connection per query.
            </>,
          ],
          [
            <C key="g">WAREHOUSE_POOL_MAX</C>,
            "4",
            "Sockets per credential set — see the sizing note below",
          ],
          [<C key="h">WAREHOUSE_POOL_MAX_KEYS</C>, "64", "Distinct credential sets held at once"],
          [
            <C key="i">HTTPS_PROXY</C>,
            "—",
            "Forward proxy for all outbound connector traffic. NO_PROXY takes a bypass list.",
          ],
          [<C key="j">CONNECTOR_MAX_RETRIES</C>, "2", "Retries on 429/503 and transport errors"],
          [
            <C key="k">CONNECTOR_RETRY_500</C>,
            "off",
            "Also retry 500s — only for providers that use 500 for throttling",
          ],
          [<C key="l">CONNECTION_HEALTH_HOURS</C>, "12", "Credential re-validation cadence"],
          [<C key="m">CREDENTIAL_MAX_AGE_DAYS</C>, "90", "When a credential is badged as old"],
        ]}
      />
      <Callout kind="warn" title="Size the pool against your database, not this page">
        Sockets held is roughly <C>WAREHOUSE_POOL_MAX</C> &times; <C>WAREHOUSE_POOL_MAX_KEYS</C>{" "}
        &times; your replica count, and each replica keeps its own pools. Check that product against
        the database&rsquo;s <C>max_connections</C> before raising either number. Pooling is worth
        having — it took a query from 30.7ms to 2.9ms in measurement — but an oversized pool
        exhausts a warehouse&rsquo;s connection limit instead.
      </Callout>

      <H3 id="env-email">Email delivery</H3>
      <P>
        Carries welcome mail, budget alerts, BI alerts, scheduled reports, approval requests and the
        contact form. Sign-in emails (confirmation, password reset, invitation) are sent by Supabase
        itself, unless you <em>hand them to the app</em> as well (below).
      </P>
      <P>
        There are three ways to send, and <C>EMAIL_PROVIDER</C> names one: <C>smtp</C>,{" "}
        <C>resend</C> or <C>ses</C>. Empty uses the first one set up, Resend before SMTP. Amazon SES
        is used only when it is named.
      </P>
      <P>
        <strong>No third-party account is required.</strong> SMTP is built in — nodemailer is a
        dependency of the app, not something to install — so any relay you already have works with
        four variables and nothing signed up for. Set <C>SMTP_HOST</C>, <C>SMTP_PORT</C>,{" "}
        <C>SMTP_USER</C> and <C>SMTP_PASS</C>, plus <C>EMAIL_FROM</C>. Port 587 with STARTTLS is the
        default; 465 turns on implicit TLS automatically. Leave <C>SMTP_USER</C> empty for a relay
        that authenticates by IP.
      </P>
      <Code lang="bash">{`SMTP_HOST="smtp.your-company.com"
SMTP_PORT="587"
SMTP_USER="apikey-or-username"
SMTP_PASS="..."
EMAIL_FROM="AgentSwarms <noreply@your-company.com>"`}</Code>
      <P>
        <strong>Resend</strong> is the alternative for a deployment with no relay to point at.
      </P>
      <P>
        <strong>Resend needs a verified domain, not just a key.</strong> In Resend: create an API
        key for <C>RESEND_API_KEY</C>, then <em>Domains → Add Domain</em>, publish the SPF and DKIM
        records it gives you at your DNS host, and press Verify. Then set <C>EMAIL_FROM</C> to an
        address on that domain.
      </P>
      <Code lang="bash">{`RESEND_API_KEY="re_..."
EMAIL_FROM="AgentSwarms <noreply@your-company.com>"
SITE_URL="https://your-domain.com"`}</Code>
      <P>
        <strong>Amazon SES</strong> is for an app running on AWS, and the default of the{" "}
        <DocLink to="/docs/self-hosting/aws">AWS deployments</DocLink>, which set it up. The app
        calls SES signed with the role it runs as, so there is no password to make, store or rotate.
        The role needs <C>ses:SendEmail</C> and <C>ses:SendRawEmail</C>, and <C>EMAIL_FROM</C> must
        be an address or a domain verified in SES. A new SES account delivers to verified addresses
        only, until AWS grants it production access.
      </P>
      <Code lang="bash">{`EMAIL_PROVIDER="ses"
EMAIL_FROM="AgentSwarms <no-reply@your-company.com>"
# Only where SES is in another region than the app:
SES_REGION="eu-west-1"`}</Code>
      <P>
        <strong>Sign-in mail through the app.</strong> Supabase can hand over each confirmation,
        password reset and invitation, so one transport and one sender cover every message:
      </P>
      <Steps
        items={[
          {
            title: "Add the hook in Supabase",
            body: (
              <>
                In its dashboard, open <strong>Authentication → Hooks</strong> and add a{" "}
                <strong>Send Email</strong> hook of type HTTPS, with the address{" "}
                <C>https://your-domain/api/auth/send-email</C>.
              </>
            ),
          },
          {
            title: "Give the app its secret",
            body: (
              <>
                Press <strong>Generate secret</strong>, put the value (<C>v1,whsec_…</C>) in the
                app&apos;s <C>AUTH_EMAIL_HOOK_SECRET</C>, restart the app, and save the hook.
              </>
            ),
          },
          {
            title: "See one arrive",
            body: "Ask for a password reset on the sign-in page.",
          },
        ]}
      />
      <P>
        Supabase must be able to reach that address, so this does not suit an app on{" "}
        <C>localhost</C>. The app takes only requests signed with the secret, at most five minutes
        old. If a message cannot be sent, the person signing in is told so, and the reason is in the
        app&apos;s log under <C>[auth-email]</C>.
      </P>
      <Callout kind="warn" title="Two ways email fails without looking broken">
        Leaving <C>EMAIL_FROM</C> empty falls back to <C>noreply@example.com</C>, which Resend
        rejects — every app email fails while the app carries on normally. And until your domain is
        verified, Resend sends only from <C>onboarding@resend.dev</C> and delivers only to the
        address that owns the Resend account; mail to anyone else is accepted by the API and never
        arrives. Both outcomes are recorded in <C>email_send_log</C>, which is where to look when
        nobody is receiving anything.
      </Callout>
      <Table
        headers={["Variable", "Purpose"]}
        rows={[
          [<C key="p">EMAIL_PROVIDER</C>, "smtp, resend or ses; empty: the first one set up"],
          [<C key="a">RESEND_API_KEY</C>, "Resend delivery"],
          [<C key="r">SES_REGION</C>, "Where Amazon SES sends from; empty: AWS_REGION"],
          [
            <C key="s">AUTH_EMAIL_HOOK_SECRET</C>,
            "Takes sign-in mail from Supabase, signed with it",
          ],
          [<C key="b">SMTP_HOST</C>, "SMTP delivery"],
          [<C key="c">SMTP_PORT</C>, "—"],
          [<C key="d">SMTP_USER</C>, "—"],
          [<C key="e">SMTP_PASS</C>, "—"],
          [<C key="f">SMTP_SECURE</C>, "TLS on/off"],
          [<C key="g">EMAIL_FROM</C>, "From address on outgoing mail"],
          [<C key="h">SITE_URL</C>, "Base URL used in links inside emails"],
          [<C key="i">PUBLIC_APP_URL</C>, "Public base URL of this instance"],
        ]}
      />

      <H3 id="env-limits">Run limits and cost</H3>
      <Table
        headers={["Variable", "Purpose"]}
        rows={[
          [
            <C key="a">SWARM_RUN_RATE_LIMIT_PER_MIN</C>,
            "Requests per API key per minute, then 429",
          ],
          [<C key="b">SWARM_RUN_MAX_CONCURRENT</C>, "Simultaneous runs per key"],
          [<C key="c">SWARM_RUN_TIMEOUT_MS</C>, "Wall-clock ceiling for one run"],
          [
            <C key="o1">ONTOLOGY_MAX_ROWS</C>,
            "Most rows one Enterprise Ontology query returns (default 5000)",
          ],
          [
            <C key="o2">ONTOLOGY_MAX_SPEC_KB</C>,
            "Largest Enterprise Ontology document saved, in KB (default 4096)",
          ],
          [
            <C key="d">ENFORCE_BUDGET_CAP</C>,
            <>
              Makes budget caps BLOCK rather than only alert. Accepts <C key="v">1</C>,{" "}
              <C key="t">true</C>, <C key="y">yes</C>. Set this on any instance with a public embed
              — see{" "}
              <DocLink key="b" to="/docs/budgets">
                Budgets
              </DocLink>
              .
            </>,
          ],
          [
            <C key="e">BUDGET_FAIL_CLOSED</C>,
            <>
              What to do when the spend <em key="i">lookup itself</em> fails, as opposed to coming
              back under cap. Unset (the default) allows the call — governance should not be the
              reason legitimate work breaks. Set <C key="t2">true</C> when the cap must hold even if
              the figure cannot be established. Either way the failure is logged.
            </>,
          ],
        ]}
      />
      <Callout kind="info">
        These limits are counted <strong>in Postgres, shared by every instance</strong>, so the
        number you set is the number you get however many copies of the app are running. If the
        database is briefly unreachable each instance falls back to counting locally and logs that
        it has done so — the limit degrades rather than disappearing.
      </Callout>

      <H3 id="env-tuning">Performance and concurrency tuning</H3>
      <P>
        Every value here has a working default; an instance runs without setting any of them. They
        exist for the two situations where the defaults stop fitting — a small box that needs
        ceilings lowered, and a busy instance where one user's work should not crowd out everyone
        else's. The defaults below are the ones the code applies when the variable is unset.
      </P>
      <Table
        headers={["Variable", "Default", "Purpose"]}
        rows={[
          [<C key="a">SWARM_LEVEL_CONCURRENCY</C>, "4", "Nodes run in parallel per graph level."],
          [
            <C key="b">MCP_MAX_CONCURRENT_PER_SERVER</C>,
            "8",
            "In-flight calls to one published MCP server.",
          ],
          [
            <C key="c">BI_DIRECT_QUERY_RATE_PER_MIN</C>,
            "120",
            "Live warehouse queries per dashboard OWNER — a shared dashboard bills its owner's budget, so the limit follows the owner rather than the viewer.",
          ],
          [<C key="d">UPLOAD_PER_MINUTE</C>, "10", "Dataset uploads per user."],
          [<C key="d2">CHAT_DOC_PER_MINUTE</C>, "30", "Generated documents kept, per user."],
          [
            <C key="e">INTEGRATION_TEST_PER_MINUTE</C>,
            "10",
            "Live credential tests per user on the Integrations page, such as Test & connect on a model provider.",
          ],
          [
            <C key="f">NOTEBOOK_CELL_TIMEOUT_SECONDS</C>,
            "unset",
            "Wall-clock ceiling on one notebook cell, in seconds. Leave it unset to use the Cell timeout saved under Admin → Developer runtime (120 by default); set, it wins over that field.",
          ],
        ]}
      />

      <H4>Local query engine</H4>
      <P>
        The server-side engine that runs local datasets and scheduled refreshes. Lower these on a
        small VM; raising them past what the host has does not make queries faster, it makes them
        fail later.
      </P>
      <Table
        headers={["Variable", "Default", "Purpose"]}
        rows={[
          [<C key="a">LOCAL_ENGINE_MEMORY_MB</C>, "512", "Memory ceiling for one query."],
          [<C key="b">LOCAL_ENGINE_THREADS</C>, "2", "Threads per query."],
          [<C key="c">LOCAL_ENGINE_TIMEOUT_MS</C>, "30000", "Wall-clock ceiling for one query."],
        ]}
      />

      <H4>Warehouse connection pool</H4>
      <Table
        headers={["Variable", "Default", "Purpose"]}
        rows={[
          [<C key="a">WAREHOUSE_POOL_IDLE_MS</C>, "30000", "Before an idle socket is closed."],
          [<C key="b">WAREHOUSE_POOL_TTL_MS</C>, "300000", "Before a whole pool is dropped."],
          [
            <C key="c">WAREHOUSE_QUEUE_TIMEOUT_MS</C>,
            "30000",
            "How long a query waits for a free slot before failing.",
          ],
          [
            <C key="d">CONNECTOR_RETRY_BASE_MS</C>,
            "400",
            "First backoff step on a retryable error.",
          ],
          [<C key="e">CONNECTOR_RETRY_MAX_MS</C>, "8000", "Caps any single backoff wait."],
          [
            <C key="f">HTTP_PROXY</C>,
            "unset",
            "Routes outbound connector traffic through a proxy.",
          ],
        ]}
      />

      <H4>Parquet mirror</H4>
      <P>
        On by default. Large local datasets are mirrored to Parquet so repeat queries read a
        columnar file instead of re-reading rows; set <C>PARQUET_MIRROR=0</C> to turn it off, and
        everything still works from the rows. The stored copy is encrypted under the dataset
        owner&apos;s key.
      </P>
      <Table
        headers={["Variable", "Default", "Purpose"]}
        rows={[
          [<C key="a">PARQUET_MIRROR</C>, "on", "0 turns mirroring off."],
          [<C key="b">PARQUET_MIN_ROWS</C>, "5000", "Below this a table is not worth mirroring."],
          [<C key="c">PARQUET_MAX_ROWS</C>, "5000000", "Above this a table is not mirrored."],
          [<C key="d">PARQUET_CACHE_DIR</C>, "temp dir", "Where mirrored files live."],
          [<C key="e">PARQUET_CACHE_MAX_BYTES</C>, "2 GiB", "Cache ceiling on disk."],
          [<C key="f">MIRROR_BUDGET_BYTES</C>, "unlimited", "Total bytes mirroring may write."],
        ]}
      />

      <H4>JavaScript sandbox</H4>
      <P>
        Backs the swarm <C>function</C> node. User-authored code never runs in the app process,
        which holds the service-role key and every decrypted provider credential. Leaving{" "}
        <C>JS_SANDBOX_URL</C> unset does not mean in-process: the app probes{" "}
        <C>http://js-sandbox:8091</C>, then <C>http://127.0.0.1:8091</C>, and uses whichever
        answers. Set the variable only to point somewhere else. If nothing answers, the node is
        refused with a message explaining how to enable it.
      </P>
      <Table
        headers={["Variable", "Default", "Purpose"]}
        rows={[
          [
            <C key="a">JS_SANDBOX_URL</C>,
            "unset (auto-discovered)",
            "External sandbox service. Without one, function nodes are refused.",
          ],
          [<C key="b">JS_SANDBOX_MAX_TIMEOUT_MS</C>, "5000", "Ceiling on one function node."],
          [<C key="c">JS_SANDBOX_MAX_CONCURRENT</C>, "4", "Simultaneous executions."],
          [<C key="d">JS_SANDBOX_MEM_MB</C>, "128", "Memory ceiling per execution."],
          [<C key="e">JS_SANDBOX_MAX_BODY_BYTES</C>, "1000000", "Largest payload in or out."],
        ]}
      />

      <H3 id="env-network">Network egress</H3>
      <Table
        headers={["Variable", "Purpose"]}
        rows={[
          [
            <C key="a">BLOCK_PRIVATE_NETWORK_FETCH</C>,
            "Refuse outbound requests to private, loopback and link-local addresses, including cloud metadata endpoints. A cloud's own object-storage name (S3, GCS, Azure Blob) may still resolve privately: that is a private endpoint.",
          ],
          [
            <C key="b">ALLOW_PRIVATE_NETWORK_FETCH</C>,
            "The escape hatch, for when a warehouse or MCP server genuinely lives on a private network.",
          ],
          [
            <C key="c">TRUSTED_PROXY_HOPS</C>,
            <>
              How many reverse proxies of <em key="i">yours</em> sit in front of the app. Decides
              which entry of <C key="x">X-Forwarded-For</C> is treated as the caller — the header is
              appended to, so only the entries your own proxies added cannot be forged. Default{" "}
              <C key="1">1</C> (a single reverse proxy); use <C key="2">2</C> behind a CDN in front
              of that proxy. Only MCP key IP allow-lists depend on it.
            </>,
          ],
        ]}
      />
      <Callout kind="warn">
        Set <C>TRUSTED_PROXY_HOPS</C> to match your actual topology before relying on an MCP key's
        IP allow-list. Too low reads your proxy's address instead of the caller's and the allow-list
        never matches; too high reads a value the caller supplied, which is the bypass the setting
        exists to close. It is clamped to the length of the chain, so it can never walk past the
        end.
      </Callout>
      <Callout kind="info" title="How an outbound URL is checked">
        The app resolves the name itself and checks every address it gets back, on every redirect.
        Cloud metadata and the rest of link-local (IPv4 and IPv6, including an IPv4 address written
        inside IPv6) are refused whatever these settings say. A name that does not resolve from the
        server is refused too — before, it was sent anyway — unless the request goes through{" "}
        <C>HTTPS_PROXY</C>, which resolves it. A direct connection then goes only to the addresses
        that were checked, so a DNS answer that changes in between cannot redirect it. Object-store
        and Iceberg URLs are checked the same way but fetched by DuckDB, which resolves them again:
        egress rules are what stop a hostile resolver there.
      </Callout>
      <Callout kind="warn">
        Allowing private-network fetches means a URL chosen by a model — from <C>web_browse</C>, a
        swarm HTTP node, or a prompt-injected instruction — can reach inside your network. If you
        must enable it, do so on an instance with no public embeds.
      </Callout>

      <H3 id="env-security-headers">Security headers</H3>
      <P>
        Every response carries <C>X-Content-Type-Options: nosniff</C>,{" "}
        <C>Referrer-Policy: strict-origin-when-cross-origin</C> and a Content-Security-Policy. App
        pages may be framed only by the app itself; the embed pages (<C>/embed/…</C>) and published
        dashboards (<C>/share/bi/…</C>) may be framed by any site, because that is what they are for
        — an embed key&apos;s domain allow-list still decides what they show.
      </P>
      <Table
        headers={["Variable", "Default", "Purpose"]}
        rows={[
          [
            <C key="a">SECURITY_HEADERS</C>,
            "on",
            "Set off when a reverse proxy in front already sets these headers, so the two never disagree.",
          ],
          [
            <C key="b">CONTENT_SECURITY_POLICY</C>,
            <C key="d">
              object-src &apos;none&apos;; base-uri &apos;self&apos;; form-action &apos;self&apos;;
              script-src &apos;self&apos; &apos;nonce-{"{nonce}"}&apos;
            </C>,
            "The enforced policy, replacing the default. {nonce} is each response's nonce: keep 'nonce-{nonce}' in any script-src you write, or the page's own scripts are refused. frame-ancestors is set per page and ignored here.",
          ],
          [
            <C key="c">CONTENT_SECURITY_POLICY_REPORT_ONLY</C>,
            "unset",
            "A stricter policy to trial: the browser reports what it would block and blocks nothing. {nonce} works here too.",
          ],
          [
            <C key="e">EMBED_FRAME_ANCESTORS</C>,
            "any site",
            "Space-separated origins allowed to frame the embed and share pages.",
          ],
          [
            <C key="f">HSTS_MAX_AGE</C>,
            "15552000 (180 days)",
            "Sent only to a browser that came over HTTPS — directly, or through a proxy that sends X-Forwarded-Proto: https. 0 sends none.",
          ],
          [<C key="g">HSTS_INCLUDE_SUBDOMAINS</C>, "false", "Add includeSubDomains to HSTS."],
        ]}
      />
      <Callout kind="info" title="Scripts: the app's own, and nonced ones">
        The default <C>script-src</C> allows the app&apos;s own files and the inline scripts it
        renders with that response&apos;s nonce: no other inline script and no <C>eval</C>. Two
        workers carry a script-src of their own whatever you set. The browser SQL engine gets{" "}
        <C>&apos;self&apos; &apos;wasm-unsafe-eval&apos;</C>, and the swarm function node&apos;s
        sandbox gets <C>default-src &apos;none&apos;; script-src &apos;unsafe-eval&apos;</C>: it can
        run the snippet and reach nothing. If something you add needs more (an inline tag your
        reverse proxy injects, say), write your own <C>CONTENT_SECURITY_POLICY</C>. The three
        directives without a script-src give you no script restriction at all. Trial any change with{" "}
        <C>CONTENT_SECURITY_POLICY_REPORT_ONLY</C> and read the browser console before enforcing it.
      </Callout>

      <H3 id="env-observability">Observability and audit</H3>
      <Table
        headers={["Variable", "Purpose"]}
        rows={[
          [<C key="a">METRICS_TOKEN</C>, "Bearer token guarding the metrics endpoint"],
          [<C key="b">OTEL_EXPORTER_OTLP_ENDPOINT</C>, "OTLP collector endpoint"],
          [<C key="c">OTEL_EXPORTER_OTLP_TRACES_ENDPOINT</C>, "Traces-specific override"],
          [<C key="d">OTEL_EXPORTER_OTLP_HEADERS</C>, "Extra headers for the collector"],
          [<C key="e">OTEL_SERVICE_NAME</C>, "Service name reported in traces"],
          [
            <C key="f">AUDIT_ARCHIVE_ON_PURGE</C>,
            "Archive audit events instead of dropping them at retention",
          ],
          [
            <C key="g">PERSIST_PROMPT_BODIES</C>,
            "Whether full prompt and response bodies are stored on traces. Rich for debugging, heavier and more sensitive — decide deliberately.",
          ],
        ]}
      />

      <H3 id="env-scheduling">Scheduling</H3>
      <Table
        headers={["Variable", "Purpose"]}
        rows={[
          [
            <C key="a">DISABLE_INPROCESS_SCHEDULER</C>,
            "Turn off the in-process scheduler on the web tier — see scaling below.",
          ],
          [<C key="b">BI_CRON_TOKEN</C>, "Token an external cron presents to the BI cron endpoint"],
          [<C key="c">NOTEBOOK_CRON_TOKEN</C>, "Same, for the notebook reaper"],
        ]}
      />

      <H3 id="env-docgen">Document renderer</H3>
      <Table
        headers={["Variable", "Purpose"]}
        rows={[
          [
            <C key="a">DOCGEN_SERVICE_URL</C>,
            "Only when the renderer runs somewhere unusual. Leave empty — the app probes docgen:8099 and localhost:8099 and uses whichever answers.",
          ],
          [<C key="b">DOCGEN_TOKEN</C>, "Shared bearer token between the app and the renderer"],
        ]}
      />

      <H3 id="env-notebooks">Notebook runtime</H3>
      <Table
        headers={["Variable", "Purpose"]}
        rows={[
          [
            <C key="a">NOTEBOOK_RUNTIME_ENABLED</C>,
            "true or false keeps the server runtime on or off, whatever the switch under Admin → Developer runtime says. Leave it empty to use the switch.",
          ],
          [
            <C key="b">NOTEBOOK_RUNTIME_SECRET</C>,
            "Session-token signing key. Omit and the server generates one.",
          ],
          [
            <C key="c">NOTEBOOK_RUNTIME_BACKEND</C>,
            "docker | k8s | ecs | e2b. Set, it wins over the Backend field; empty leaves it to the field.",
          ],
          [
            <C key="d">NOTEBOOK_RUNTIME_IMAGE</C>,
            "Kernel image to launch. Wins over the Kernel image field; Compose always sets it to this release's image.",
          ],
          [<C key="e">NOTEBOOK_GATEWAY_URL</C>, "Websocket gateway address"],
          [
            <C key="f">SPARK_CONNECT_TOKEN</C>,
            "Pre-shared token the Compose Spark Connect server requires; the app sends it to every run, so a notebook kernel cannot drive the Spark driver unauthenticated. setup.sh generates one; empty = no auth. A managed cluster carries the token in SPARK_CONNECT_URL as ;token=… instead.",
          ],
          [
            <C key="g">NOTEBOOK_EGRESS_MODE</C>,
            "pull: the sandboxes' egress proxy fetches the allow-list from the app every 30 seconds, so saving the list writes no file and restarts nothing. The AWS and Helm deploys set it; Docker Compose leaves it unset and the app writes the proxy's files.",
          ],
          [
            <C key="h">NOTEBOOK_EGRESS_PULL_TOKEN</C>,
            "The token the proxy sends for that list, at least 32 characters, set on the app and the proxy alike. The preflight in Admin, Developer runtime fails while pull mode has none.",
          ],
        ]}
      />
      <P>
        The settings each backend reads, its cluster, network and placement (
        <C>NOTEBOOK_K8S_NODE_SELECTOR</C>, <C>NOTEBOOK_K8S_TOLERATIONS</C>,{" "}
        <C>NOTEBOOK_ECS_CLUSTER</C> and the rest), are on{" "}
        <DocLink
          to="/docs/self-hosting/settings"
          hash="developer-workspace-server-side-python-runtime"
        >
          All settings
        </DocLink>
        . The AWS deploys and the Helm chart set the ones their backend needs.
      </P>

      <H2 id="admin-settings">Settings saved in the app</H2>
      <P>
        Many limits can also be changed in the app, under <strong>Admin → Developer runtime</strong>
        , by a superadmin, with no restart: the next request reads the new value. The page has six
        tabs. <strong>Runtime</strong>, <strong>Sandboxes</strong> and <strong>Access</strong> are
        about notebooks, and{" "}
        <DocLink to="/docs/notebooks/running" hash="runtime-tab">
          Running notebooks
        </DocLink>{" "}
        covers them. The other three are below, every field on them.
      </P>

      <Shot
        src="/docs-shots/operations/default-model.png"
        alt="Admin → Developer runtime, AI services tab: the six tabs, then the Default model card with In force: openrouter/openai/gpt-4o-mini, what the default model is used for, a provider/model box, a picker, Save and Use built-in, and a note that OPENROUTER_DEFAULT_MODEL is no longer read from the environment"
        width={752}
        height={500}
        caption="The AI services tab. The badge says which model is in force; the line under the box names a variable this setting replaced, so it can be removed from .env."
      />
      <P>
        <strong>Which value wins.</strong> On these three tabs a value saved on the page wins. Until
        one is, the variable decides, then the built-in default. A line under each number says which
        it is: <em>Saved here</em> with a <strong>Reset</strong> link that hands it back, or the
        variable it came from, or the built-in value. A text field the server sets says so under it.
        The three model fields have no variable: left empty, that feature runs on the
        workspace&apos;s default model. On the <strong>Runtime</strong> tab it is the other way
        round: <C>NOTEBOOK_RUNTIME_ENABLED</C>, <C>NOTEBOOK_RUNTIME_BACKEND</C>,{" "}
        <C>NOTEBOOK_RUNTIME_IMAGE</C> and <C>NOTEBOOK_CELL_TIMEOUT_SECONDS</C> win over the page.
      </P>
      <P>
        Nothing here is capped by the application. A value above what the host reports is flagged,
        not refused, because a container&apos;s view of its host is not always the whole story. One{" "}
        <strong>Save settings</strong> button at the foot of the page saves every tab, and only what
        changed. Each save is in the audit log as <C>runtime.settings.update</C>, with every field
        it changed, from and to; an address that may carry credentials is recorded only as changed.
      </P>

      <H3 id="admin-data-platform">Data platform</H3>
      <P>
        The lakehouse query engine, ETL throughput, data monitors, Sheets, and where a Spark-engine
        pipeline gets its cluster. More on the Spark choice in{" "}
        <DocLink to="/docs/etl/running" hash="engines">
          Running pipelines
        </DocLink>
        .
      </P>
      <Table headers={ADMIN_HEADERS} rows={adminRows(DATA_PLATFORM)} />

      <H3 id="admin-machine-learning">Machine learning</H3>
      <P>
        Budgets for training, prediction and serving, explanations, and when an alert fires.{" "}
        <DocLink to="/docs/ml/operations">ML operations</DocLink> explains what each alert does.
      </P>
      <Table headers={ADMIN_HEADERS} rows={adminRows(MACHINE_LEARNING)} />

      <H3 id="admin-ai-services">AI services</H3>
      <P>
        The workspace&apos;s <strong>Default model</strong> at the top of this tab is the model
        every feature uses when it has none of its own (
        <DocLink to="/docs/models">Models &amp; providers</DocLink>). Below it, AI in SQL and
        document reading. The six AI gateway fields are listed with what they limit in{" "}
        <DocLink to="/docs/gateway" hash="limits">
          AI Gateway → Limits
        </DocLink>
        .
      </P>
      <Table headers={ADMIN_HEADERS} rows={adminRows(AI_SERVICES)} />

      <H2 id="recipes">Configuration by use case</H2>
      <P>
        The reference above explains the settings one at a time, and{" "}
        <DocLink to="/docs/self-hosting/settings">All settings</DocLink> lists every one. These are
        the combinations that actually go together, as complete blocks you can paste into{" "}
        <C>.env</C>. Each one names the risk it is answering, because the defaults are chosen for a
        single trusted operator and stop being right as soon as anyone else can reach the instance.
      </P>

      <H3 id="recipe-eval">Evaluating it on a laptop</H3>
      <P>
        Nothing is exposed, so nothing needs hardening. This is the default and you can ignore every
        other recipe until someone else can reach the app.
      </P>
      <Code lang="bash">{`SUPABASE_URL="https://<project>.supabase.co"
SUPABASE_SERVICE_ROLE_KEY="..."
SUPABASE_PUBLISHABLE_KEY="..."
VITE_SUPABASE_URL="https://<project>.supabase.co"
VITE_SUPABASE_PUBLISHABLE_KEY="..."

# One key and you can use everything; per-user keys can come later.
OPENROUTER_API_KEY="sk-or-..."

ADMIN_EMAIL="you@example.com"
VITE_ADMIN_EMAIL="you@example.com"`}</Code>

      <H3 id="recipe-team">An internal tool for one team</H3>
      <P>
        Reachable on your network or a private domain, no anonymous visitors. The work here is
        closing signup and making sure a runaway agent cannot bill you indefinitely.
      </P>
      <Code lang="bash">{`SITE_URL="https://agents.internal.example.com"
PUBLIC_APP_URL="https://agents.internal.example.com"

# Encrypts stored warehouse/SaaS credentials. Generate once and keep it;
# rotating needs PROVIDER_CREDS_SECRET_OLD (see below).  openssl rand -hex 32
PROVIDER_CREDS_SECRET="..."

# Caps stop being advisory.
ENFORCE_BUDGET_CAP="true"

# One reverse proxy in front (Caddy/nginx).
TRUSTED_PROXY_HOPS="1"

# Self-hosted Ollama or an in-cluster MCP server lives on a private address,
# so leave private-network fetches allowed — cloud metadata stays blocked
# either way.`}</Code>
      <Callout kind="info">
        Then turn on <strong>invite-only</strong> under Admin → IAM so the login page stops
        accepting new signups. See <DocLink to="/docs/iam">Access control</DocLink>.
      </Callout>

      <H3 id="recipe-public">Public embeds on a marketing site</H3>
      <P>
        The hardest case, because anonymous visitors spend <em>your</em> credits and you cannot
        authenticate them. Every setting here bounds what a stranger — or a leaked embed key — can
        cost you.
      </P>
      <Code lang="bash">{`SITE_URL="https://www.example.com"
PUBLIC_APP_URL="https://app.example.com"
PROVIDER_CREDS_SECRET="..."

# Refuse calls past the cap instead of emailing about them afterwards.
ENFORCE_BUDGET_CAP="true"
# If spend cannot be established, refuse rather than assume zero.
BUDGET_FAIL_CLOSED="true"

# A public embed has no reason to reach anything inside your network.
BLOCK_PRIVATE_NETWORK_FETCH="true"

# Only your own sites may frame the embed pages.
EMBED_FRAME_ANCESTORS="https://www.example.com"

TRUSTED_PROXY_HOPS="1"

# Tighten the public surface below the defaults (30/min chat, 10/min ask).
MCP_RATE_LIMIT_PER_MIN="30"
SWARM_RUN_RATE_LIMIT_PER_MIN="10"
SWARM_RUN_MAX_CONCURRENT="2"`}</Code>
      <Callout kind="warn">
        Give every embed key and swarm API key its own cap under{" "}
        <DocLink to="/docs/budgets">Budgets</DocLink>. The per-user cap is not enough on its own: it
        is what a leaked key drains, and a per-credential cap is what stops it.
      </Callout>

      <H3 id="recipe-regulated">Regulated or air-gapped</H3>
      <P>
        No outbound anything, evidence retained, and the audit trail shipped somewhere the app
        cannot rewrite.
      </P>
      <Code lang="bash">{`BLOCK_PRIVATE_NETWORK_FETCH="true"
ENFORCE_BUDGET_CAP="true"
BUDGET_FAIL_CLOSED="true"

# Traces to your own collector; nothing leaves for a vendor.
OTEL_EXPORTER_OTLP_ENDPOINT="http://otel-collector.internal:4318"
OTEL_SERVICE_NAME="agentswarms-prod"

# Expiring audit rows are printed as NDJSON before deletion, so a log
# shipper keeps them past the database's own retention.
AUDIT_ARCHIVE_ON_PURGE="1"

# No model prices are fetched at runtime; the table is vendored in the repo
# and refreshed deliberately with:  npm run prices:refresh`}</Code>
      <Callout kind="info">
        Audit retention is set in the product, not the environment — Admin → IAM, default 365 days.
        Deleting a user no longer deletes their trail: the row is kept with the actor's email so an
        investigation still has something to read.
      </Callout>

      <Callout kind="info" title="New to keys?">
        Nothing below has to be set up: the installer generates <C>PROVIDER_CREDS_SECRET</C>, and
        every feature works with it. <DocLink to="/docs/keys">Keys &amp; encryption</DocLink>{" "}
        explains the keys from the beginning, with tutorials for backing up, rotating, moving to a
        KMS and giving a customer their own key.
      </Callout>

      <Callout kind="info" title="Rotating the credential key is supported">
        Changing <C>PROVIDER_CREDS_SECRET</C> on its own does strand everything already encrypted,
        which is why the snippet above says to set it once. Rotating it properly needs no downtime:
        move the outgoing value to <C>PROVIDER_CREDS_SECRET_OLD</C> (comma-separated, accepted for
        decryption only), put the new one in <C>PROVIDER_CREDS_SECRET</C>, restart, then run{" "}
        <strong>Admin → IAM → Settings → Re-encrypt to current key</strong>. Clear{" "}
        <C>PROVIDER_CREDS_SECRET_OLD</C> once nothing is left on the old key. Stored ciphertext
        carries a fingerprint of the key that wrote it, so the platform knows which secret decrypts
        which row.
      </Callout>

      <Callout kind="info" title="Or keep the key in Vault">
        With <C>KMS_PROVIDER=vault</C> the key that encrypts credentials is a data key wrapped by a
        HashiCorp Vault Transit key that never leaves Vault, unwrapped once per process start — the
        app holds a permission to decrypt, not the key, and a process that cannot unwrap refuses to
        start: it exits with code 78 before it takes any traffic, so the container shows as stopped
        and your orchestrator&apos;s restart back-off applies. Set <C>KMS_KEY_REF</C> and the{" "}
        <C>VAULT_*</C> variables, create the data key on{" "}
        <strong>Admin → IAM → Settings → Credential encryption key</strong>, then switch the
        provider and run the same re-encrypt sweep; the env secret keeps decrypting old rows until
        it has moved them. Details and the failure modes in <C>docs/KEY_MANAGEMENT.md</C>.
      </Callout>

      <Callout kind="info" title="Or in AWS KMS">
        <C>KMS_PROVIDER=aws</C> does the same with an AWS KMS key: set <C>KMS_KEY_REF</C> to the
        key&apos;s ARN. AWS KMS generates the data key, and every call carries the encryption
        context <C>agentswarms:purpose=credential-data-key</C>, so the key policy can allow{" "}
        <C>kms:GenerateDataKey</C> and <C>kms:Decrypt</C> for this use only (and{" "}
        <C>kms:DescribeKey</C>, which the settings card uses). The app signs as its own role: EKS
        IRSA (<C>AWS_WEB_IDENTITY_TOKEN_FILE</C>, <C>AWS_ROLE_ARN</C>), an ECS task role or EKS Pod
        Identity, or an EC2 instance profile over IMDSv2; outside AWS, <C>AWS_ACCESS_KEY_ID</C> and{" "}
        <C>AWS_SECRET_ACCESS_KEY</C>. The first source that is configured is used, never a
        fall-back. <C>AWS_ENDPOINT_URL_KMS</C> takes a VPC endpoint, <C>AWS_USE_FIPS_ENDPOINT</C>{" "}
        the FIPS one, and <C>KMS_REQUIRE_PRIVATE=true</C> refuses any KMS or STS call that would go
        to a public address. A key in a CloudHSM custom key store or an external key store needs
        nothing different. The settings card shows where the key material is kept.
      </Callout>

      <Callout kind="info" title="Or in Azure Key Vault">
        <C>KMS_PROVIDER=azure</C> does the same with a Key Vault or Managed HSM key: set{" "}
        <C>KMS_KEY_REF</C> to the key identifier (
        <C>https://&lt;vault&gt;.vault.azure.net/keys/&lt;name&gt;</C>) and give the app&apos;s
        identity the <strong>Key Vault Crypto Service Encryption User</strong> role on the key. A
        Premium vault&apos;s <C>RSA-HSM</C> key, or a Managed HSM, keeps the key in HSMs. Turn on
        purge protection: a purged key takes every credential it wraps with it. The app signs in as
        its own identity: a managed identity, AKS workload identity (
        <C>AZURE_FEDERATED_TOKEN_FILE</C>), or outside Azure a service principal with a certificate
        (<C>AZURE_CLIENT_CERTIFICATE_PATH</C>) or a secret. With a private endpoint the vault&apos;s
        own name resolves privately, and <C>KMS_REQUIRE_PRIVATE=true</C> refuses any Key Vault call
        that would go to a public address. Entra ID has no private endpoint, so its sign-in is not
        held to that rule.
      </Callout>

      <Callout kind="info" title="Or in Google Cloud KMS">
        <C>KMS_PROVIDER=gcp</C> does the same with a Cloud KMS key: set <C>KMS_KEY_REF</C> to the
        key&apos;s resource name (
        <C>
          projects/&lt;project&gt;/locations/&lt;location&gt;/keyRings/&lt;ring&gt;/cryptoKeys/&lt;key&gt;
        </C>
        ), give the app&apos;s service account{" "}
        <strong>Cloud KMS CryptoKey Encrypter/Decrypter</strong> on the key, and give the key a
        rotation period. An HSM key lives in Cloud HSM, an External one in your own key manager. The
        app signs in as the service account on the metadata server (Compute Engine, GKE with
        workload identity, Cloud Run), or through <C>GOOGLE_APPLICATION_CREDENTIALS</C>: a workload
        identity federation file from any other cloud, or a service account key. Every byte string
        is checked with its CRC-32C both ways. With a Private Service Connect endpoint, set{" "}
        <C>GCP_KMS_ENDPOINT</C> to its <C>cloudkms-&lt;endpoint&gt;.p.googleapis.com</C> name, and{" "}
        <C>KMS_REQUIRE_PRIVATE=true</C> refuses any Cloud KMS call that would go to a public
        address. The token request is not held to that rule.
      </Callout>

      <Callout kind="info" title="Or in OCI Vault">
        <C>KMS_PROVIDER=oci</C> does the same with an OCI Vault key: set <C>KMS_KEY_REF</C> to the
        key&apos;s OCID and <C>OCI_KMS_CRYPTO_ENDPOINT</C> to its vault&apos;s cryptographic
        endpoint (<C>https://&lt;vault&gt;-crypto.kms.&lt;region&gt;.oraclecloud.com</C>), and let
        the app&apos;s identity use that key and nothing else (
        <C>
          Allow dynamic-group &lt;group&gt; to use keys in compartment &lt;c&gt; where target.key.id
          = &apos;&lt;key OCID&gt;&apos;
        </C>
        ). The key is AES-256: HSM-protected, software-protected, or in your own key manager through
        OCI External KMS. The app signs every request as its instance principal (a compute instance
        or OKE node in a dynamic group), a resource principal (
        <C>OCI_RESOURCE_PRINCIPAL_VERSION=2.2</C>), or outside OCI an API key from the config file{" "}
        <C>oci setup config</C> writes (<C>OCI_CONFIG_FILE</C>). A service gateway keeps the traffic
        on Oracle&apos;s network, but the vault&apos;s addresses stay public: with{" "}
        <C>KMS_REQUIRE_PRIVATE=true</C> reach it through a Private Service Access endpoint or{" "}
        <C>HTTPS_PROXY</C>.
      </Callout>

      <Callout kind="warn" title="Changing key providers">
        Moving the app to another cloud does not mean moving the key: it can keep using the key
        provider it has, signing in from the new cloud with workload identity federation (an AWS
        role trusting the cluster&apos;s OIDC issuer, an Entra ID federated credential, or a Google
        workload identity pool). From <C>env</C> to a provider is a rotation and nothing becomes
        unreadable. Between two external providers it is a re-key: values on the old provider&apos;s
        data key do not decrypt under the new one. <strong>Credential encryption key</strong> counts
        them and names the key, the old data key is kept so the way back works, and they are entered
        again. The steps are in <C>docs/KEY_MANAGEMENT.md</C>, under Changing key providers.
      </Callout>

      <Callout kind="info" title="Customer keys and user keys">
        Under the deployment&apos;s key, every user&apos;s credentials are under a key of their own,
        and <strong>Admin → IAM → Settings → Customer keys</strong> creates a key per customer: held
        by the app, or a key in the customer&apos;s own AWS KMS, Azure Key Vault, Cloud KMS, OCI
        Vault or Vault Transit, which the app calls as its own identity, so the customer grants that
        identity encrypt and decrypt on it. Assign IAM groups or users to it and their keys are
        wrapped by it at once. Erasing a user&apos;s key, destroying a customer key, or the customer
        revoking theirs leaves only those users&apos; credentials unreadable, within{" "}
        <C>DATA_KEY_CACHE_SECONDS</C> (300 by default) in every process. Needs the migration{" "}
        <C>20261105000000_customer_keys.sql</C>; until it is applied everything stays under the
        deployment&apos;s key. After it, <strong>Re-encrypt to current key</strong> moves what was
        stored before onto its owners&apos; keys (the card counts those as on the deployment key,
        not yet on their owner&apos;s). A database backup taken before an erasure still holds the
        erased key: only a customer key deleted in its own KMS reaches backups. A key in AWS KMS
        also has the store encrypt its members&apos; lakehouse files, model artifacts and staged
        rows under it when the lakehouse is on S3, and a key in Cloud KMS does on Cloud Storage (
        <C>LAKEHOUSE_SSE_KMS</C>: <C>auto</C> by default, on for AWS S3; <C>on</C> for an
        S3-compatible store with KMS keys; <C>off</C>), as long as the key is in the bucket&apos;s
        region and the lakehouse&apos;s storage identity may use it. The documents chat generates
        and the copies of uploaded datasets are encrypted by the app under their owner&apos;s user
        key, whatever the customer key&apos;s kind (<C>CHAT_DOC_MAX_BYTES</C>, 50 MB by default, is
        the largest document kept; <C>STORED_FILES_PER_PASS</C>, 25, how many files stored before
        one hourly pass encrypts), and so is what agents remember about each user (
        <C>MEMORY_SEAL_PER_PASS</C>, 1000, how many values kept before one hourly pass encrypts). So
        is Agent Chat history (<C>CHAT_SEAL_PER_PASS</C>, 2000, how many chat values kept before one
        hourly pass encrypts). Swarm chats and AI Analyst threads are too, under the same pass. So
        is what model calls keep (<C>TRACE_SEAL_PER_PASS</C>, 2000, how many traces kept before one
        hourly pass encrypts), and so is what swarm runs keep (the same setting, of its own). So are
        approval requests and notifications (<C>INBOX_SEAL_PER_PASS</C>, 2000). Knowledge-base text
        and datasets&apos; rows are not under these keys yet (the design is in{" "}
        <C>docs/KEY_MANAGEMENT.md</C>).
      </Callout>

      <H3 id="recipe-fleet">Autoscaled behind a load balancer</H3>
      <P>
        Several app instances against one Supabase project. Rate limits and concurrency slots are
        counted in Postgres, so the numbers you set are the numbers you get — but two settings need
        to match the topology.
      </P>
      <Code lang="bash">{`# MUST be set: instances resolve their own origin from this, never from the
# request's Host header.
PUBLIC_APP_URL="https://app.example.com"

# A dedicated secret for server-to-server calls, so the database master key
# stays out of outbound headers.  openssl rand -hex 32
INTERNAL_RUN_SECRET="..."

# CDN in front of the load balancer? Then two hops, not one.
TRUSTED_PROXY_HOPS="2"

# Alerts, refreshes and purges run in-process. A cross-instance lease stops
# them double-firing, but the tidier arrangement on a fleet is to disable
# them on the web tier and drive /api/bi/cron from one external scheduler.
DISABLE_INPROCESS_SCHEDULER="true"
BI_CRON_TOKEN="..."`}</Code>

      <NextPrev current="/docs/self-hosting/configuration" />
    </>
  );
}
