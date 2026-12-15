// Monitoring — service health probes and hardware utilisation.
//
// Superadmin-only: this reports infrastructure detail (hostnames, container
// limits, which services are running) that ordinary users have no reason
// to see.
//
// Both functions are read-only and best-effort. A probe that fails is a
// RESULT, not an exception: the page's whole job is to show what is broken, so
// throwing on the first unreachable service would hide the rest.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSuperadmin } from "@/utils/iam.server";
import {
  SERVICE_CATALOGUE,
  publishedDefaultWarnings,
  schedulerProbe,
  wiringWarnings,
  withPublishedDefaultWarnings,
  type ServiceProbe,
  type SystemMetrics,
} from "@/lib/serviceHealth";

// When this process started: a scheduler that has never passed is fine for
// the first minutes after boot and a failure after that. From the process's
// uptime, not this module's load: the module loads on the first Monitoring
// request, which is how a worker up for 46 minutes said "18 minutes since this
// process started" (R409).
const BOOTED_AT = Date.now() - Math.round(process.uptime() * 1000);
import { resolveInternalOrigin } from "@/utils/internalOrigin.server";
import { appRole } from "@/utils/appRole";
import { releaseInfo } from "@/utils/release.server";
import {
  PROBE_TIMEOUT_MS,
  lookupNames,
  probeService,
  realProbeDeps,
} from "@/utils/serviceProbe.server";

export const serviceHealth = createServerFn({ method: "POST" })
  .validator((i: unknown) => z.object({ access_token: z.string().min(1) }).parse(i))
  .handler(async ({ data }): Promise<{ services: ServiceProbe[]; checkedAt: string }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) throw new Error(guard.error);

    // The app itself and the database are probed differently, so they get bespoke
    // probes rather than catalogue entries.
    const appProbe = async (): Promise<ServiceProbe> => {
      const started = Date.now();
      try {
        const res = await fetch(`${resolveInternalOrigin()}/api/health`, {
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });
        const body = (await res.json().catch(() => null)) as { status?: string } | null;
        return {
          id: "app",
          label: "Application server",
          purpose: "Serves the UI, the API and every background schedule.",
          status: res.ok && body?.status === "ok" ? "up" : "degraded",
          latencyMs: Date.now() - started,
          endpoint: resolveInternalOrigin(),
        };
      } catch (e) {
        return {
          id: "app",
          label: "Application server",
          purpose: "Serves the UI, the API and every background schedule.",
          status: "degraded",
          latencyMs: null,
          endpoint: resolveInternalOrigin(),
          // If this reports at all, the server is obviously running — so a
          // failure here means the self-call is misconfigured, not that the
          // app is down. Say that instead of a scary red.
          message: `Self-call failed (${(e as Error).message}). PUBLIC_APP_URL may be wrong.`,
        };
      }
    };

    const dbProbe = async (): Promise<ServiceProbe> => {
      const started = Date.now();
      const url = process.env.SUPABASE_URL;
      try {
        if (!url) throw new Error("SUPABASE_URL is not set");
        const res = await fetch(`${url}/auth/v1/health`, {
          headers: { apikey: process.env.SUPABASE_PUBLISHABLE_KEY ?? "" },
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });
        return {
          id: "database",
          label: "Supabase",
          purpose: "Postgres, authentication, storage and vector search.",
          status: res.ok ? "up" : "degraded",
          latencyMs: Date.now() - started,
          endpoint: url,
          message: res.ok ? undefined : `HTTP ${res.status}`,
        };
      } catch (e) {
        return {
          id: "database",
          label: "Supabase",
          purpose: "Postgres, authentication, storage and vector search.",
          status: "down",
          latencyMs: null,
          endpoint: url ?? null,
          message: (e as Error).message,
        };
      }
    };

    // The scheduler is a service like the others, probed by its passes, not a
    // port: when the latest one began anywhere (the lease row), and what this
    // process's own last pass did.
    const scheduler = async (): Promise<ServiceProbe> => {
      const { getLastCronPass } = await import("@/utils/bi/refresh.server");
      const { lastCronLeaseClaimAt } = await import("@/utils/cronLock.server");
      const fleetLastPassAt = await lastCronLeaseClaimAt("scheduler");
      return schedulerProbe({
        last: getLastCronPass(),
        now: new Date(),
        bootedAt: BOOTED_AT,
        inProcessDisabled: /^(1|true|yes)$/i.test(process.env.DISABLE_INPROCESS_SCHEDULER ?? ""),
        fleetLastPassAt,
      });
    };
    const names = lookupNames(SERVICE_CATALOGUE, realProbeDeps.lookup);
    const [app, db, ...rest] = await Promise.all([
      appProbe(),
      dbProbe(),
      scheduler(),
      // Every name is looked up first, so each probe knows whether this app
      // is inside the Compose network (R565, serviceProbe.server.ts).
      ...SERVICE_CATALOGUE.map(async (entry) => probeService(entry, await names, realProbeDeps)),
    ]);
    // A lake service on a published default credential answers fine and is
    // still not healthy (VA-44).
    const services = withPublishedDefaultWarnings([app, db, ...rest], {
      ...publishedDefaultWarnings(process.env),
      ...wiringWarnings(process.env),
    });
    return { services, checkedAt: new Date().toISOString() };
  });

// ── Hardware utilisation ────────────────────────────────────────────────────

/**
 * Read a cgroup v2 (then v1) file. Inside a container these describe the
 * CONTAINER's limits; on a host they are absent and we fall back to os.*.
 */
async function readCgroup(paths: string[]): Promise<string | null> {
  const { readFile } = await import("node:fs/promises");
  for (const p of paths) {
    try {
      const txt = (await readFile(p, "utf-8")).trim();
      if (txt) return txt;
    } catch {
      /* not this layout */
    }
  }
  return null;
}

export const systemMetrics = createServerFn({ method: "POST" })
  .validator((i: unknown) => z.object({ access_token: z.string().min(1) }).parse(i))
  .handler(async ({ data }): Promise<SystemMetrics> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) throw new Error(guard.error);
    const os = await import("node:os");

    // CPU usage: sample the aggregate CPU times twice and diff. os.loadavg()
    // is 0 on Windows and reflects the HOST inside a container, so it is
    // reported alongside rather than used as the number.
    const snapshot = () => {
      let idle = 0;
      let total = 0;
      for (const c of os.cpus()) {
        for (const [k, v] of Object.entries(c.times)) {
          total += v as number;
          if (k === "idle") idle += v as number;
        }
      }
      return { idle, total };
    };
    const a = snapshot();
    await new Promise((r) => setTimeout(r, 200));
    const b = snapshot();
    const dTotal = b.total - a.total;
    const dIdle = b.idle - a.idle;
    const usage = dTotal > 0 ? Math.min(1, Math.max(0, 1 - dIdle / dTotal)) : null;

    // Memory: prefer the container's limit over the host's RAM.
    const memCurrent = await readCgroup([
      "/sys/fs/cgroup/memory.current",
      "/sys/fs/cgroup/memory/memory.usage_in_bytes",
    ]);
    const memMax = await readCgroup([
      "/sys/fs/cgroup/memory.max",
      "/sys/fs/cgroup/memory/memory.limit_in_bytes",
    ]);
    const limitBytes = memMax && memMax !== "max" ? Number(memMax) : NaN;
    const hostTotal = os.totalmem();
    // A cgroup with no limit reports a sentinel far larger than real RAM.
    const useCgroup =
      Number.isFinite(limitBytes) && limitBytes > 0 && limitBytes < hostTotal * 4 && !!memCurrent;
    const memory = useCgroup
      ? { usedBytes: Number(memCurrent), totalBytes: limitBytes, source: "cgroup" as const }
      : { usedBytes: hostTotal - os.freemem(), totalBytes: hostTotal, source: "host" as const };

    // CPU quota, when the container has one (cgroup v2: "<quota> <period>").
    const cpuMax = await readCgroup(["/sys/fs/cgroup/cpu.max"]);
    let limitCores: number | null = null;
    if (cpuMax && !cpuMax.startsWith("max")) {
      const [q, p] = cpuMax.split(/\s+/).map(Number);
      if (Number.isFinite(q) && Number.isFinite(p) && p > 0) limitCores = q / p;
    }

    // Disk: the filesystem the app is installed on. statfs is unavailable on
    // some platforms/older runtimes, in which case the card is simply omitted
    // rather than filled with a guess.
    let disk: SystemMetrics["disk"] = null;
    try {
      const { statfs } = await import("node:fs/promises");
      const path = process.cwd();
      const st = await (
        statfs as (p: string) => Promise<{ bsize: number; blocks: number; bavail: number }>
      )(path);
      const totalBytes = st.blocks * st.bsize;
      const freeBytes = st.bavail * st.bsize;
      if (totalBytes > 0) disk = { usedBytes: totalBytes - freeBytes, totalBytes, path };
    } catch {
      /* no statfs on this platform */
    }

    // Asked here, not left to the Usage tab: Health is drawn before anyone
    // opens Usage, and has to know whether the cards would repeat it.
    const { metricsStoreHealth } = await import("@/utils/metricsStore.server");
    const history = await metricsStoreHealth();

    const mem = process.memoryUsage();
    const load = os.loadavg() as [number, number, number];
    return {
      hostname: os.hostname(),
      role: appRole(),
      workers: Number(process.env.AGENTSWARMS_WORKERS) || 1,
      ...releaseInfo(),
      platform: `${os.type()} ${os.release()} (${os.arch()})`,
      nodeVersion: process.version,
      uptimeSeconds: process.uptime(),
      cpu: { cores: os.cpus().length, usage, load, limitCores },
      memory,
      process: { rssBytes: mem.rss, heapUsedBytes: mem.heapUsed, heapTotalBytes: mem.heapTotal },
      disk,
      history,
      sampledAt: new Date().toISOString(),
    };
  });

/**
 * One chart of the Monitoring page's usage history (observability round O3):
 * a chart, a window and platform or sandboxes, all from fixed lists, so no text
 * a person types reaches the metrics store. Every container of the install,
 * from the bundled store, not the one replica that answered.
 */
export const usageHistory = createServerFn({ method: "POST" })
  .validator((i: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        chart: z.enum(["cpu", "memory", "network_in", "network_out", "containers"], {
          message: "Chart: pick one of the charts on the page.",
        }),
        window: z.enum(["15m", "1h", "6h", "24h", "7d"], {
          message: "Time range: pick one of the ranges on the page.",
        }),
        scope: z.enum(["platform", "sandbox"], {
          message: "Show: platform services or sandboxes.",
        }),
      })
      .parse(i),
  )
  .handler(async ({ data }) => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) throw new Error(guard.error);
    const { readChart } = await import("@/utils/metricsStore.server");
    return readChart(data.chart, data.window, data.scope);
  });

const LOG_WINDOWS = ["15m", "1h", "6h", "24h", "7d"] as const;

/**
 * One page of the platform services' logs (observability round O4), newest
 * first. The range, the service and the stream come from fixed lists; a search
 * is sent only as literal text (src/lib/logsQueries.ts).
 */
export const serviceLogs = createServerFn({ method: "POST" })
  .validator((i: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        window: z.enum(LOG_WINDOWS, { message: "Time range: pick one of the ranges on the page." }),
        service: z
          .string()
          .regex(/^[a-z0-9][a-z0-9_.-]{0,62}$/, { message: "Service: pick one from the list." })
          .optional(),
        stream: z.enum(["stdout", "stderr"], { message: "Show: output or errors." }).optional(),
        search: z.string().max(200, { message: "Search: at most 200 characters." }).optional(),
        before: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/, {
            message: "Older: not a time.",
          })
          .optional(),
      })
      .parse(i),
  )
  .handler(async ({ data }) => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) throw new Error(guard.error);
    const { readLogs } = await import("@/utils/logsStore.server");
    const { access_token: _token, ...filters } = data;
    return readLogs(filters);
  });

/** Lines each service wrote in a range, for the overview's Service logs tile. */
export const logVolume = createServerFn({ method: "POST" })
  .validator((i: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        window: z.enum(LOG_WINDOWS, { message: "Time range: pick one of the ranges on the page." }),
      })
      .parse(i),
  )
  .handler(async ({ data }) => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) throw new Error(guard.error);
    const { readLogVolume } = await import("@/utils/logsStore.server");
    return readLogVolume(data.window);
  });

/** The services with lines in a range, for the logs' service picker. */
export const logServices = createServerFn({ method: "POST" })
  .validator((i: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        window: z.enum(LOG_WINDOWS, { message: "Time range: pick one of the ranges on the page." }),
      })
      .parse(i),
  )
  .handler(async ({ data }) => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) throw new Error(guard.error);
    const { readLogServices } = await import("@/utils/logsStore.server");
    return readLogServices(data.window);
  });
