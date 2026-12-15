// Service catalogue and health/utilisation shapes for the monitoring page.
//
// PURE module — no fetch, no node APIs — so the catalogue is one definition
// shared by the prober, the UI and the tests, and so the rules below (what
// counts as "not deployed" versus "down", how a cgroup limit beats a host
// total) can be unit-tested without a container.

export type ServiceId =
  | "app"
  | "database"
  | "docgen"
  | "js-sandbox"
  | "notebook-gateway"
  | "notebook-egress"
  | "notebook-docker-proxy"
  | "lakehouse-catalog"
  | "spark-connect"
  | "qdrant"
  | "valkey"
  | "minio"
  | "metrics"
  | "logs"
  | "log-shipper"
  | "scheduler";

export type ServiceStatus =
  /** Answered, and answered correctly. */
  | "up"
  /** Reachable but unhealthy (bad status code, wrong body). */
  | "degraded"
  /**
   * Nothing is listening. For an OPTIONAL service that is the expected state
   * when its Compose profile was never started — the UI must not paint a red
   * "down" for a feature the operator deliberately did not enable.
   */
  | "down"
  /** Not probed because the deployment says it does not apply. */
  | "not-deployed"
  /**
   * Cannot be determined FROM HERE. Some services are reachable only inside
   * the Compose network (the egress proxy publishes no host port), so an app
   * running on the host with `npm run dev` cannot probe them at all. Reporting
   * that as "not running" is a lie the operator would have to disprove by
   * hand — and a status page that lies about one row is not trusted about any.
   */
  | "unreachable";

/** The last scheduler pass this process ran — see getLastCronPass in bi/refresh.server. */
export type LastCronPass = {
  at: string;
  result: { ran: boolean; errors: string[]; processed: number; prep_flows: number };
};

/**
 * The lake credentials this project publishes in `.env.example` and the
 * Compose fallbacks (VA-2026-10-25-44, R414). On the bundled store the S3
 * secret is the ROOT password, and the catalog password owns the lakehouse's
 * metadata. Both services sit on the Compose network with spark-connect, where
 * pipelines' Python UDFs run, and publish a loopback port.
 */
export const PUBLISHED_LAKE_DEFAULTS = {
  s3Secret: "agentswarms-lake-dev",
  catalogPassword: "change-me",
} as const;

/** The password inside a postgres:// URL, decoded, or null. */
function urlPassword(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.password ? decodeURIComponent(u.password) : null;
  } catch {
    return null;
  }
}

/**
 * Which lake services run on a published default credential, read from the
 * app's own configuration, never by trying one. Pure, for the health handler.
 */
export function publishedDefaultWarnings(
  env: Record<string, string | undefined>,
): Partial<Record<ServiceId, string>> {
  const out: Partial<Record<ServiceId, string>> = {};
  if (env.LAKEHOUSE_S3_SECRET?.trim() === PUBLISHED_LAKE_DEFAULTS.s3Secret) {
    out.minio =
      "Runs on the published default secret (LAKEHOUSE_S3_SECRET=agentswarms-lake-dev), the object store's root password: anything on the Compose network can read and rewrite every table's files. Put a new LAKEHOUSE_S3_SECRET in .env and run `docker compose up -d minio agentswarms`; the data stays.";
  }
  if (urlPassword(env.LAKEHOUSE_CATALOG_URL) === PUBLISHED_LAKE_DEFAULTS.catalogPassword) {
    out["lakehouse-catalog"] =
      "Runs on the published default password (change-me): anything that reaches it controls the lakehouse's metadata. Rotate it with ALTER USER inside the catalog, then put the new password in LAKEHOUSE_CATALOG_PASSWORD and LAKEHOUSE_CATALOG_URL (docs/LAKEHOUSE.md).";
  }
  return out;
}

/**
 * A bundled service the app was never pointed at (R417). Measured on an
 * install whose .env predated the wiring: Qdrant ran, healthy, and searched
 * nothing, while RAG Settings said it was not configured and this page said
 * "No problems detected". An explicit VECTOR_STORE="pgvector", or a
 * QDRANT_URL set to nothing, is a choice and is not flagged; an .env with
 * neither line is an install that missed the wiring.
 */
export function wiringWarnings(
  env: Record<string, string | undefined>,
): Partial<Record<ServiceId, string>> {
  const out: Partial<Record<ServiceId, string>> = {};
  const store = env.VECTOR_STORE?.trim().toLowerCase();
  if (env.QDRANT_URL === undefined && store !== "pgvector") {
    out.qdrant =
      'Running, but this deployment does not search it: QDRANT_URL is not set, so knowledge bases search Postgres and RAG settings cannot offer it. Re-run the installer (it wires an older .env), or add QDRANT_URL="http://qdrant:6333" and VECTOR_STORE="qdrant" to .env and run `docker compose up -d agentswarms`; the existing vectors are copied in by themselves.';
  }
  return out;
}

/** A service that answers but runs on a published default is degraded, and says why. */
export function withPublishedDefaultWarnings(
  probes: ServiceProbe[],
  warnings: Partial<Record<ServiceId, string>>,
): ServiceProbe[] {
  return probes.map((p) => {
    const why = warnings[p.id];
    if (!why || p.status !== "up") return p;
    return { ...p, status: "degraded", message: why };
  });
}

/**
 * What to add to "not answering" where `docker compose up -d` is not the fix.
 *
 * Qdrant (VA-2026-10-25-38, R416): its pin moved from 1.12.4 to 1.20.0, and a
 * release opens storage from the previous minor only. Measured: 1.20.0 on a
 * 1.12.4 volume panics while loading the first collection ("unknown variant
 * `on_disk`") and exits 101, so `restart: unless-stopped` turns a skipped
 * upgrade into a crash loop that `up -d` only restarts.
 */
export const DOWN_HINTS: Partial<Record<ServiceId, string>> = {
  qdrant:
    "If its log says a segment could not be read after an upgrade, its volume skipped a release: run `node scripts/upgrade-qdrant.mjs`, then `docker compose up -d qdrant`. Retrieval searches Postgres's copy of the vectors until then.",
};

/** A pass is expected every minute; five without one is a scheduler that stopped. */
export const SCHEDULER_STALE_MS = 5 * 60_000;

/**
 * The scheduler as a service. Pure: the health handler hands it the last pass
 * from process memory, the clock, when this process booted, and whether the
 * in-process scheduler is disabled (an external cron then drives the passes
 * and this instance may legitimately never record one).
 *
 * R57 made the pass record its failures; this is where they are seen.
 *
 * `fleetLastPassAt` is when the latest pass began anywhere: the `scheduler`
 * row of `cron_locks`, whose `updated_at` the winning runner sets. Each pass
 * runs in whichever worker or instance takes that lease, so one process's
 * memory cannot say whether the scheduler is running. Measured (R409): with
 * the default eight workers, the page answered "the scheduler has stopped"
 * from whichever worker served it while passes ran in another. When the row
 * cannot be read the probe falls back to this process's memory.
 */
export function schedulerProbe(input: {
  last: LastCronPass | null;
  now: Date;
  bootedAt: number;
  inProcessDisabled: boolean;
  fleetLastPassAt?: string | null;
}): ServiceProbe {
  const base = {
    id: "scheduler" as const,
    label: "Scheduler",
    purpose:
      "Runs every schedule the platform has — BI refreshes, prep flows, crawls, ETL, retention — once a minute, in whichever worker or instance holds the scheduler lease.",
    latencyMs: null,
    endpoint: null,
  };
  const minutes = (ms: number) => Math.max(1, Math.round(ms / 60_000));
  if (input.fleetLastPassAt) {
    const fleetAge = input.now.getTime() - new Date(input.fleetLastPassAt).getTime();
    // This process's own pass, when recent, still carries its counts and failures.
    const mine =
      input.last && input.now.getTime() - new Date(input.last.at).getTime() <= SCHEDULER_STALE_MS
        ? input.last
        : null;
    const detail = {
      last_pass: `${Math.max(0, Math.round(fleetAge / 1000))} s ago`,
      ...(mine
        ? {
            processed: mine.result.processed,
            prep_flows: mine.result.prep_flows,
            failures: mine.result.errors.length,
          }
        : {}),
    };
    if (fleetAge > SCHEDULER_STALE_MS) {
      if (input.now.getTime() - input.bootedAt < SCHEDULER_STALE_MS) {
        return {
          ...base,
          status: "up",
          message: "No pass recorded yet — the first runs a minute after start.",
        };
      }
      return {
        ...base,
        status: "degraded",
        message: input.inProcessDisabled
          ? `No pass for ${minutes(fleetAge)} minutes. The in-process scheduler is disabled here (DISABLE_INPROCESS_SCHEDULER), and the external cron has not called /api/bi/cron in that time.`
          : `No pass in any worker or instance for ${minutes(fleetAge)} minutes — the scheduler has stopped.`,
        detail,
      };
    }
    if (mine && mine.result.errors.length > 0) {
      const shown = mine.result.errors.slice(0, 3).join("; ");
      const more = mine.result.errors.length - 3;
      return {
        ...base,
        status: "degraded",
        message: `Last pass had ${mine.result.errors.length} failure(s): ${shown}${more > 0 ? `; and ${more} more` : ""}`,
        detail,
      };
    }
    return { ...base, status: "up", detail };
  }
  if (!input.last) {
    if (input.inProcessDisabled) {
      return {
        ...base,
        status: "up",
        message:
          "In-process scheduler disabled (DISABLE_INPROCESS_SCHEDULER) — passes come from the external cron, and this instance records none.",
      };
    }
    const sinceBoot = input.now.getTime() - input.bootedAt;
    if (sinceBoot < SCHEDULER_STALE_MS) {
      return {
        ...base,
        status: "up",
        message: "No pass recorded yet — the first runs a minute after start.",
      };
    }
    return {
      ...base,
      status: "degraded",
      message: `No pass in the ${minutes(sinceBoot)} minutes since this process started.`,
    };
  }
  const age = input.now.getTime() - new Date(input.last.at).getTime();
  const detail = {
    last_pass: `${Math.round(age / 1000)} s ago`,
    processed: input.last.result.processed,
    prep_flows: input.last.result.prep_flows,
    failures: input.last.result.errors.length,
  };
  if (age > SCHEDULER_STALE_MS) {
    return {
      ...base,
      status: "degraded",
      message: `Last pass ${minutes(age)} minutes ago — the scheduler has stopped.`,
      detail,
    };
  }
  if (input.last.result.errors.length > 0) {
    const shown = input.last.result.errors.slice(0, 3).join("; ");
    const more = input.last.result.errors.length - 3;
    return {
      ...base,
      status: "degraded",
      message: `Last pass had ${input.last.result.errors.length} failure(s): ${shown}${more > 0 ? `; and ${more} more` : ""}`,
      detail,
    };
  }
  return { ...base, status: "up", detail };
}

export type ServiceProbe = {
  id: ServiceId;
  label: string;
  /** What breaks if this is down, in the operator's terms. */
  purpose: string;
  status: ServiceStatus;
  latencyMs: number | null;
  /** Endpoint that answered (or the last one tried). */
  endpoint: string | null;
  /** Extra facts the service itself reported (docgen's slide renderer, etc). */
  detail?: Record<string, string | number | boolean>;
  message?: string;
};

/**
 * The catalogue. Endpoints list the in-network Compose name FIRST and the
 * published loopback second, so the same probe works whether the app runs in
 * Compose or on the host with `npm run dev` — the same discovery order the
 * document renderer and the JS sandbox already use.
 */
export const SERVICE_CATALOGUE: {
  id: ServiceId;
  label: string;
  purpose: string;
  candidates: string[];
  /**
   * Whether compose publishes a host port. When false, only an app running
   * INSIDE the Compose network can probe it — see the "unreachable" status.
   */
  hostPublished: boolean;
  /** Path appended to each candidate. */
  path: string;
  /** A 2xx that is not JSON is still fine for some of these. */
  expect: "json-ok" | "any-2xx" | "docker-ping" | "tcp-open";
}[] = [
  {
    id: "docgen",
    hostPublished: true,
    label: "Document renderer",
    purpose:
      "Deep-mode PowerPoint / Word / Excel exports. Without it, Agent Chat falls back to the in-browser builder.",
    candidates: ["http://docgen:8099", "http://127.0.0.1:8099"],
    path: "/health",
    expect: "json-ok",
  },
  {
    id: "js-sandbox",
    hostPublished: true,
    label: "JS sandbox",
    purpose:
      "Function and custom-component nodes in deployed and scheduled swarm runs. Without it, those nodes are canvas-only.",
    candidates: ["http://js-sandbox:8091", "http://127.0.0.1:8091"],
    path: "/health",
    expect: "json-ok",
  },
  {
    id: "notebook-gateway",
    hostPublished: true,
    label: "Notebook gateway",
    purpose: "Websocket bridge between the notebook editor and per-session Python kernels.",
    candidates: ["http://notebook-gateway:8090", "http://127.0.0.1:8090"],
    path: "/",
    expect: "any-2xx",
  },
  {
    id: "notebook-egress",
    hostPublished: false,
    label: "Notebook egress proxy",
    purpose: "The kernels' only route to the internet, default-deny with an allow-list.",
    // An accepted connection on 3128 is the claim. Not an HTTP request: the
    // proxy answers one that is not proxied with a 500 ("does not respond to
    // non-proxy requests"), which would read as degraded while it works.
    // Both names: compose sets container_name for this one, and the service
    // name stays a network alias — try each before concluding it is down.
    candidates: [
      "http://notebook-egress:3128",
      "http://agentswarms-notebook-egress:3128",
      "http://127.0.0.1:3128",
    ],
    path: "/",
    expect: "tcp-open",
  },
  {
    id: "lakehouse-catalog",
    hostPublished: true,
    label: "Lakehouse catalog",
    purpose:
      "DuckLake's transactional catalog (schemas, snapshots, file manifests). Without it, the Lakehouse page says it is not configured.",
    // Postgres speaks no HTTP — an open TCP socket is the whole claim.
    // 55432 on the host: a developer's own Postgres usually holds 5432, and
    // probing that would report somebody else's database as this one.
    candidates: ["tcp://lakehouse-catalog:5432", "tcp://127.0.0.1:55432"],
    path: "",
    expect: "tcp-open",
  },
  {
    id: "spark-connect",
    hostPublished: true,
    label: "Spark Connect",
    purpose:
      "The shared Spark cluster for ETL pipelines on the Spark engine. Without it those runs fail to connect; pipelines on the default engine are unaffected.",
    // gRPC over HTTP/2 with no unauthenticated health path — an open socket is
    // the whole claim, as for the catalog's Postgres.
    candidates: ["tcp://spark-connect:15002", "tcp://127.0.0.1:15002"],
    path: "",
    expect: "tcp-open",
  },
  {
    id: "notebook-docker-proxy",
    // Not published (VA-40, R408): whoever reaches this proxy can start any
    // container, so it shares an internal network with the app alone. The
    // loopback candidate finds the proxy a host-run app starts for itself.
    hostPublished: false,
    label: "Docker API proxy",
    purpose: "Least-privilege container control used to start notebook kernels.",
    candidates: ["http://notebook-docker-proxy:2375", "http://127.0.0.1:2375"],
    path: "/_ping",
    expect: "docker-ping",
  },
  {
    id: "valkey",
    // Not published to the host, for the reason the vector store is not: a
    // feature store reachable on a laptop's loopback is one anybody on that
    // laptop can read, and it holds whatever the feature table holds.
    hostPublished: true,
    label: "Online feature store",
    purpose:
      "Where a feature view's latest row per key is served from. Without it, every lookup reads the lakehouse instead — correct, and about sixty times slower.",
    // RESP is not HTTP, so an open socket is the whole claim — as for the
    // catalog's Postgres and Spark's gRPC.
    candidates: ["tcp://valkey:6379", "tcp://127.0.0.1:6379"],
    path: "",
    expect: "tcp-open",
  },
  {
    id: "qdrant",
    // Not published to the host: on the Compose network the app reaches it by
    // service name, and a vector store on a laptop's loopback is a vector
    // store anyone on that laptop can read.
    hostPublished: true,
    label: "Vector store (Qdrant)",
    purpose:
      "Where knowledge-base embeddings are searched when VECTOR_STORE=qdrant. Without it, retrieval searches Postgres's copy of the same vectors — slower on a large collection, the same answers.",
    candidates: ["http://qdrant:6333", "http://127.0.0.1:6333"],
    // /readyz, not /livez: "the process is up" is not the same claim as "it
    // can answer a search", and this page exists to tell them apart.
    path: "/readyz",
    expect: "any-2xx",
  },
  {
    id: "minio",
    // Published on loopback so a host-run app probes the same store the
    // containerised one writes to.
    hostPublished: true,
    // SeaweedFS, which replaced SILO (a MinIO fork). The id stays `minio`: it
    // is the Compose service name, and saved state keys rows by it.
    label: "Object store (SeaweedFS)",
    purpose:
      "Where the lakehouse's Parquet files live. Without it the catalog has nowhere to write and every table operation fails.",
    candidates: ["http://minio:9000", "http://127.0.0.1:9000"],
    // The S3 gateway's readiness path, answered through the store's forwarder
    // once the store behind it can serve an object: this page exists to tell
    // "the process is up" from "it can serve an object".
    path: "/healthz",
    expect: "any-2xx",
  },
  {
    id: "metrics",
    // Not published (observability O2): it holds the install's figures, and
    // only the app reads it, on its own internal network.
    hostPublished: false,
    label: "Metrics store",
    purpose:
      "Keeps the CPU, memory and network history the Monitoring graphs draw. Without it, Monitoring shows only what is in use now.",
    // The loopback candidate finds a store a host-run app was given.
    candidates: ["http://metrics:8428", "http://127.0.0.1:8428"],
    path: "/health",
    expect: "any-2xx",
  },
  {
    id: "logs",
    // Not published (observability O4): it holds every service's output, and
    // only the app and the shipper reach it, on their own internal network.
    hostPublished: false,
    label: "Log store",
    purpose:
      "Keeps the platform services' logs, which Monitoring searches. Without it, each service's output is only in its own container log.",
    candidates: ["http://logs:9428", "http://127.0.0.1:9428"],
    path: "/health",
    expect: "any-2xx",
  },
  {
    id: "log-shipper",
    // Published on the host's loopback only, where Docker's log driver writes;
    // the app reaches it on the log store's network. It speaks the fluentd
    // forward protocol, not HTTP, so an open port is the claim.
    hostPublished: true,
    label: "Log shipper",
    purpose:
      "Hands each platform service's output to the log store. Without it, new lines stop reaching the store; the services keep running.",
    candidates: ["http://log-shipper:24224", "http://127.0.0.1:24224"],
    path: "/",
    expect: "tcp-open",
  },
];

// ── Hardware utilisation ────────────────────────────────────────────────────

export type MemoryUsage = {
  usedBytes: number;
  totalBytes: number;
  /**
   * Where the total came from. A container with a memory limit reports the
   * LIMIT, not the host's RAM — showing 3 GB of 64 GB when the container dies
   * at 4 GB is worse than useless.
   */
  source: "cgroup" | "host";
};

export type SystemMetrics = {
  /**
   * Whichever instance answered this request. On Kubernetes this is the POD
   * NAME, which is the point: behind a Service with N replicas, each refresh
   * of this page can be answered by a different one, and the numbers below
   * belong to that one only. Without saying so, the CPU figure looks like it
   * is jumping around when it is really three different machines taking turns.
   */
  hostname: string;
  /** "web" or "analytics" — see APP_ROLE. */
  role: string;
  /** Worker processes in this instance. Per-process limits multiply by it. */
  workers: number;
  /**
   * The release this instance runs (R470): what the image recorded at build
   * time (src/utils/release.server.ts), or "dev" for an image built from a
   * checkout. An install that set AGENTSWARMS_VERSION and still reads "dev"
   * built from source instead of pulling the release. Shown to superadmins
   * only: /api/health, which anyone can call, does not say which version
   * answers.
   */
  version: string;
  /** The commit the image was built from, when the release workflow built it. */
  revision: string | null;
  platform: string;
  nodeVersion: string;
  uptimeSeconds: number;
  cpu: {
    cores: number;
    /** 0–1, averaged across cores over the sample window. */
    usage: number | null;
    /** 1/5/15-minute load averages; zeros on platforms without them. */
    load: [number, number, number];
    /** Container CPU quota in cores, when one is set. */
    limitCores: number | null;
  };
  memory: MemoryUsage;
  process: { rssBytes: number; heapUsedBytes: number; heapTotalBytes: number };
  disk: { usedBytes: number; totalBytes: number; path: string } | null;
  /**
   * Whether the Usage tab has history to draw: no store configured, a store
   * that answered its health check, or one that did not. Health shows the
   * four machine cards unless the store answers, because then Usage already
   * shows the same figures for every container, with their history.
   */
  history: "none" | "up" | "down";
  sampledAt: string;
};

export const pct = (used: number, total: number): number =>
  total > 0 ? Math.min(100, Math.max(0, (used / total) * 100)) : 0;

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  // One decimal until the number is big enough not to need it: "1.5 KB",
  // "5.0 MB", but "814 GB" rather than "814.3 GB".
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

export function formatUptime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

/** Traffic-light thresholds, shared by every gauge so they cannot disagree. */
export function utilisationTone(percent: number): "ok" | "warn" | "critical" {
  if (percent >= 90) return "critical";
  if (percent >= 75) return "warn";
  return "ok";
}

/**
 * How a service's state should read to an operator.
 *
 * Every service in the catalogue is installed by every install — there are no
 * profiles and nothing to opt into — so "down" means down. It used to read
 * "Not running" in grey for anything behind a profile, which was right when a
 * service could legitimately have never been started and is now a way to make
 * a real outage look deliberate.
 */
export function statusTone(p: Pick<ServiceProbe, "status">): {
  tone: "ok" | "warn" | "critical" | "muted";
  label: string;
} {
  if (p.status === "up") return { tone: "ok", label: "Healthy" };
  if (p.status === "degraded") return { tone: "warn", label: "Degraded" };
  if (p.status === "not-deployed") return { tone: "muted", label: "Not deployed" };
  if (p.status === "unreachable") return { tone: "muted", label: "Can't check from here" };
  return { tone: "critical", label: "Down" };
}

// The one-line summary above the services table.
//
// MEASURED as a source certainty on /monitoring: the header read
// `unhealthy.length === 0 ? "No problems detected" : …`, which asserts health
// whenever the probe set is EMPTY — a first-load failure (the catch keeps
// services at []), a misconfiguration that returns no probes, or an
// all-filtered set. On a page whose entire job is to tell you whether anything
// is wrong, "No problems detected" over zero probes is the reassurance it
// exists to prevent. The fix distinguishes "nothing was checked" from
// "everything checked out", and lets a load error speak instead of a health
// claim it cannot support.
export function servicesSummary(args: {
  services: { status: ServiceStatus }[];
  unhealthy: number;
  /** A load error is present — the probes on hand are stale or absent. */
  errored: boolean;
}): string {
  // A failed refresh leaves the PREVIOUS probes on screen — the page's catch
  // sets the error and nothing else — and the page re-polls every 15s, so a
  // network that stays down freezes this line on its last value for as long as
  // the tab is open. The first pass let the verdict stand and left the banner to
  // carry the failure; that is two surfaces for one claim, and a reader who
  // takes the header at its word takes a reassurance the page can no longer
  // support. The asymmetry is the familiar one: over a stale snapshot a
  // needs-attention count is a floor still worth acting on, while "no problems"
  // is sound in no direction at all — anything could have broken since. So the
  // verdict moves into the past tense and names the check it came from, which is
  // what the timestamp beside it has meant all along.
  if (args.errored) {
    if (args.services.length === 0) return "Health unknown — could not probe";
    return args.unhealthy === 0
      ? "No problems at the last successful check"
      : `${args.unhealthy} needing attention at the last successful check`;
  }
  if (args.services.length === 0) return "No services to probe";
  if (args.unhealthy === 0) return "No problems detected";
  return `${args.unhealthy} needing attention`;
}

// The banner says the refresh failed. It does not say that the gauges, the
// service rows and the capacity figures beneath it all stopped moving at that
// moment — while the page's own subtitle promises what the machine is doing
// "right now". One line, once, above everything that is no longer live. A
// monitoring board that quietly freezes on its last good reading is the exact
// failure this page exists to catch.
export function stalenessNotice(args: {
  errored: boolean;
  hasServices: boolean;
  hasMetrics: boolean;
}): string | null {
  if (!args.errored) return null;
  // Nothing was ever loaded: the banner and the unknown-health header already
  // say so, and there is no stale figure to warn about.
  if (!args.hasServices && !args.hasMetrics) return null;
  return "Live updates have stopped — every figure below is from the last successful check, not from now.";
}
