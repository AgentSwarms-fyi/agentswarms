// Starts a worker's lakehouse engine as the worker starts (R698), for server.mjs.
//
// FOUND MEASURING (R697/R698): each worker boots its own engine, and it used
// to wait for that worker's first lakehouse request, so the first Lakehouse
// page after a restart took 4.8 s against 1.0-1.7 s afterwards (8080 stack,
// idle host). server.mjs now asks for the engine as each worker listens.
//
// FOUND ON THE FIRST BUILD: after a full `docker compose up` the catalog
// Postgres was still starting when the workers asked ("FATAL: the database
// system is starting up"), so both warm-ups failed and the first page waited
// again. docker-compose.yml notes that WAL replay after an unclean stop can
// take minutes. So a failed boot is tried again on a widening interval, and
// the attempt stops when the worker drains.
//
// FOUND ON THE SECOND BUILD: the first retry counted tries (7, with 90 s of
// waits between them). After a Docker restart every container starts at once
// (the app does not wait for the catalog, and should not: most installs run
// no lakehouse), and the catalog answered 6 minutes after the workers
// listened. Both workers got the engine on their 7th and last try, only
// because each failed try took about 50 s on a busy host; with fast failures
// they would have given up after 90 s. So the limit is time, not tries: ten
// minutes from when the worker started, a minute at most between tries.
//
// Nothing here blocks readiness, and every outcome falls back to the old
// behaviour: a request that needs the engine starts it, or shares the boot in
// flight. A refused call (401) is not retried: retrying cannot change it.
import { DRAINING } from "./serverDrain.mjs";

/** The waits between tries: 2, 4, 8, 16 and 30 s, then a minute each time. */
export const WARM_RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 16_000, 30_000, 60_000];

/** No try starts later than this after the worker started: ten minutes. */
export const WARM_BUDGET_MS = 10 * 60_000;

const FALLBACK = "it starts on the first lakehouse request instead";

/**
 * One line for the log. The engine's errors span lines and run to several
 * hundred characters (the catalog's address, twice); the cause is at the end.
 */
export function shortReason(text, max = 300) {
  const flat = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, 100)} … ${flat.slice(-(max - 103))}`;
}

/**
 * @param {object} o
 * @param {() => Promise<{ ok: boolean, status: number, body: any }>} o.call
 *   POSTs /api/lakehouse/warm in-process with the per-boot token.
 * @param {string} o.who  "worker 14", for the log.
 * @returns {Promise<{ state: "ready" | "off" | "failed" | "stopped", tries: number }>}
 */
export async function warmLakehouseAtBoot({
  call,
  who,
  log = console,
  delaysMs = WARM_RETRY_DELAYS_MS,
  budgetMs = WARM_BUDGET_MS,
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()),
  draining = () => globalThis[DRAINING] === true,
}) {
  const started = now();
  const since = () => Math.round((now() - started) / 1000);
  let last = "";
  let tries = 0;
  for (;;) {
    if (tries > 0) {
      const wait = delaysMs[Math.min(tries - 1, delaysMs.length - 1)];
      // A slow failure counts against the limit too: on a busy host one try
      // can take most of a minute.
      if (now() - started + wait > budgetMs) break;
      await sleep(wait);
    }
    if (draining()) return { state: "stopped", tries };
    tries += 1;
    try {
      const { ok, status, body } = await call();
      if (ok && body?.state === "ready") {
        const secs = (Number(body.ms) / 1000).toFixed(1);
        log.log(
          `[agentswarms] ${who} lakehouse engine ready in ${secs} s` +
            (tries > 1 ? ` (try ${tries}, ${since()} s after the worker started)` : ""),
        );
        return { state: "ready", tries };
      }
      if (ok && body?.state === "off") return { state: "off", tries };
      if (!ok) {
        log.warn(
          `[agentswarms] ${who} did not start the lakehouse engine at boot (${shortReason(body?.error ?? `HTTP ${status}`)}); ${FALLBACK}`,
        );
        return { state: "failed", tries };
      }
      last = body?.reason ?? "no reason given";
    } catch (e) {
      last = e?.message ?? String(e);
    }
  }
  log.warn(
    `[agentswarms] ${who} did not start the lakehouse engine at boot after ${tries} tries in ${since()} s (${shortReason(last)}); ${FALLBACK}`,
  );
  return { state: "failed", tries };
}
