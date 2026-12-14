// One service's health, for the Monitoring page (monitoring.functions.ts).
//
// R565. The probe tried a service's Compose name, then its published loopback
// port, and read any failure on the name that looked like a lookup failure OR
// a timeout as "this app is outside the Compose network". MEASURED on the 8080
// stack, where the app runs in Compose:
// - the notebook gateway, paused (running, not answering), read "Down" at
//   http://127.0.0.1:8090 (the app container's own loopback) with "docker
//   compose up -d starts it", which does nothing for a container that is up;
//   once it read so with nothing paused, on one slow check after a restart;
// - the egress proxy, stopped, read "Can't check from here: this app is
//   running outside the Compose network", for the kernels' only route out.
//
// Names are now looked up first, all of them, so the page knows which side of
// the network it is on: if any service's name resolves, the app is inside.
// Then a name that resolves and does not answer in time is a service that is
// there but slow or stuck; a name that is missing while others resolve is a
// container that is not running (or a network the app is not on); and the
// loopback ports are tried only by an app outside the network, the one place
// they mean anything.
import type { ServiceProbe } from "@/lib/serviceHealth";
import { DOWN_HINTS, SERVICE_CATALOGUE } from "@/lib/serviceHealth";

export const PROBE_TIMEOUT_MS = 2500;
const LOOKUP_TIMEOUT_MS = 1000;

type Entry = (typeof SERVICE_CATALOGUE)[number];

/** true: the name resolves here; false: no such name here; null: the lookup could not say. */
export type NameState = boolean | null;

export type Attempt =
  | { kind: "answered"; probe: ServiceProbe }
  | { kind: "failed"; why: "timeout" | "refused" | "no-name" | "other"; detail: string };

export type ProbeDeps = {
  lookup(host: string): Promise<NameState>;
  attempt(entry: Entry, candidate: string): Promise<Attempt>;
};

export function hostOf(candidate: string): string {
  return new URL(candidate).hostname;
}

export function isLoopback(candidate: string): boolean {
  return /^(127\.\d+\.\d+\.\d+|localhost|\[::1\])$/.test(hostOf(candidate));
}

/** Why a request failed, from the whole error text (SSR and plain Node word it differently). */
export function failureKind(why: string): "timeout" | "refused" | "no-name" | "other" {
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(why)) return "no-name";
  if (/ECONNREFUSED/i.test(why)) return "refused";
  if (/Timeout|timed out|aborted|ETIMEDOUT/i.test(why)) return "timeout";
  return "other";
}

/** Every in-network name in the catalogue, looked up at once. */
export async function lookupNames(
  entries: readonly Entry[],
  lookup: ProbeDeps["lookup"],
): Promise<Map<string, NameState>> {
  const hosts = [
    ...new Set(entries.flatMap((e) => e.candidates.filter((c) => !isLoopback(c)).map(hostOf))),
  ];
  const states = await Promise.all(hosts.map((h) => lookup(h).catch(() => null)));
  return new Map(hosts.map((h, i) => [h, states[i]]));
}

/** Inside the Compose network: some service's name resolves from here. */
export function insideNetwork(names: Map<string, NameState>): boolean {
  return [...names.values()].some((v) => v === true);
}

export async function probeService(
  entry: Entry,
  names: Map<string, NameState>,
  deps: ProbeDeps,
): Promise<ServiceProbe> {
  const base = { id: entry.id, label: entry.label, purpose: entry.purpose };
  const down = (endpoint: string | null, message: string): ServiceProbe => ({
    ...base,
    status: "down",
    latencyMs: null,
    endpoint,
    message: message + (DOWN_HINTS[entry.id] ? ` ${DOWN_HINTS[entry.id]}` : ""),
  });
  const inNetwork = entry.candidates.filter((c) => !isLoopback(c));
  const loopback = entry.candidates.filter(isLoopback);

  // The service's own names first. Proof that one resolved: the lookup said
  // so, or a connection was refused (something at that address said no).
  let slow: string | null = null;
  let refused: string | null = null;
  let failed: { at: string; detail: string } | null = null;
  for (const c of inNetwork) {
    const known = names.get(hostOf(c)) ?? null;
    if (known === false) continue;
    const a = await deps.attempt(entry, c);
    if (a.kind === "answered") return a.probe;
    if (a.why === "refused") refused ??= c;
    else if (known === true && a.why === "timeout") slow ??= c;
    else if (known === true && a.why === "other") failed ??= { at: c, detail: a.detail };
  }
  if (slow) {
    return {
      ...base,
      status: "degraded",
      latencyMs: null,
      endpoint: slow,
      message: `No answer within ${PROBE_TIMEOUT_MS / 1000} s. Its name resolves on this network, so its container is there but not answering in time. \`docker compose logs ${entry.id}\` says why; \`docker compose restart ${entry.id}\` if it stays this way.`,
    };
  }
  if (refused) {
    return down(
      refused,
      `Refused the connection: its container is on this network but nothing listens on that port. \`docker compose logs ${entry.id}\` says why; \`docker compose up -d ${entry.id}\` starts it again.`,
    );
  }
  if (failed) {
    return down(
      failed.at,
      `Could not be checked: ${failed.detail}. \`docker compose logs ${entry.id}\` may say why.`,
    );
  }

  // Inside the network, a missing name is a container that is not running.
  // The loopback ports here are this app's own container's, so they say nothing.
  if (insideNetwork(names)) {
    return down(
      inNetwork[0] ?? null,
      `Not running: its name is not on this app's network, so its container is stopped, or the app is not attached to its network. \`docker compose up -d ${entry.id}\` starts it; \`docker compose ps ${entry.id}\` says which.`,
    );
  }

  // Outside the network (the app on the host): the published ports, as before.
  for (const c of loopback) {
    const a = await deps.attempt(entry, c);
    if (a.kind === "answered") return a.probe;
  }
  if (!entry.hostPublished) {
    return {
      ...base,
      status: "unreachable",
      latencyMs: null,
      endpoint: loopback.at(-1) ?? inNetwork.at(-1) ?? null,
      message:
        "Publishes no host port, and this app is running outside the Compose network — so its state cannot be determined from here. Run the app in Compose to include it in this check.",
    };
  }
  return down(
    loopback.at(-1) ?? inNetwork.at(-1) ?? null,
    `Not answering. \`docker compose up -d\` starts it; \`docker compose logs ${entry.id}\` says why it stopped.`,
  );
}

// ── The real lookup and request ─────────────────────────────────────────────

async function lookup(host: string): Promise<NameState> {
  const { lookup: dnsLookup } = await import("node:dns/promises");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      dnsLookup(host).then(() => true as const),
      new Promise<null>((r) => {
        timer = setTimeout(() => r(null), LOOKUP_TIMEOUT_MS);
      }),
    ]);
  } catch (e) {
    return /ENOTFOUND/.test(String((e as { code?: string }).code ?? e)) ? false : null;
  } finally {
    clearTimeout(timer);
  }
}

async function attempt(entry: Entry, candidate: string): Promise<Attempt> {
  const base = { id: entry.id, label: entry.label, purpose: entry.purpose };
  const started = Date.now();
  if (entry.expect === "tcp-open") {
    // No protocol above TCP to speak (Postgres et al) — an accepted
    // connection is the whole health claim.
    try {
      const { connect } = await import("node:net");
      const target = new URL(candidate);
      await new Promise<void>((resolvePromise, reject) => {
        const sock = connect({ host: target.hostname, port: Number(target.port || 5432) }, () => {
          sock.end();
          resolvePromise();
        });
        sock.setTimeout(PROBE_TIMEOUT_MS, () => {
          sock.destroy();
          reject(new Error("timeout"));
        });
        sock.on("error", reject);
      });
      return {
        kind: "answered",
        probe: { ...base, status: "up", latencyMs: Date.now() - started, endpoint: candidate },
      };
    } catch (e) {
      const err = e as { code?: string; message?: string };
      const detail = [err.code, err.message].filter(Boolean).join(" ");
      return { kind: "failed", why: failureKind(detail), detail };
    }
  }
  try {
    const res = await fetch(`${candidate}${entry.path}`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const latencyMs = Date.now() - started;
    if (entry.expect === "json-ok") {
      const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (res.ok && body?.ok === true) {
        // Surface whatever extra facts the service volunteers (docgen's
        // soffice availability, for instance) rather than only up/down.
        const detail: Record<string, string | number | boolean> = {};
        for (const [k, v] of Object.entries(body)) {
          if (k === "ok") continue;
          if (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
            detail[k] = v;
          else if (Array.isArray(v)) detail[k] = v.join(", ");
        }
        return {
          kind: "answered",
          probe: { ...base, status: "up", latencyMs, endpoint: candidate, detail },
        };
      }
      return {
        kind: "answered",
        probe: {
          ...base,
          status: "degraded",
          latencyMs,
          endpoint: candidate,
          message: res.ok ? "answered without ok:true" : `HTTP ${res.status}`,
        },
      };
    }
    if (entry.expect === "docker-ping") {
      // The socket proxy answers /_ping with "OK" and no JSON.
      return {
        kind: "answered",
        probe: res.ok
          ? { ...base, status: "up", latencyMs, endpoint: candidate }
          : {
              ...base,
              status: "degraded",
              latencyMs,
              endpoint: candidate,
              message: `HTTP ${res.status}`,
            },
      };
    }
    // any-2xx: anything that answers HTTP proves the process is alive. A
    // service may reply 400 to a request it does not serve, which still means
    // "running" — so a 4xx is reported as up, and only a connection failure
    // counts as down.
    return {
      kind: "answered",
      probe: {
        ...base,
        status: res.status < 500 ? "up" : "degraded",
        latencyMs,
        endpoint: candidate,
        message: res.status < 500 ? undefined : `HTTP ${res.status}`,
      },
    };
  } catch (e) {
    // Read the WHOLE error chain: under the SSR runtime a failure can arrive
    // as a bare TimeoutError, while plain Node reports cause.code.
    const err = e as {
      name?: string;
      message?: string;
      cause?: { code?: string; message?: string };
    };
    const detail = [err?.name, err?.message, err?.cause?.code, err?.cause?.message]
      .filter(Boolean)
      .join(" ");
    return { kind: "failed", why: failureKind(detail), detail };
  }
}

export const realProbeDeps: ProbeDeps = { lookup, attempt };
