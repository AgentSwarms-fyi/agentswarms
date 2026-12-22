// A slow answer's headers sent early, behind a proxy that gives up first (R481).
//
// CloudFront waits at most 60 s for an origin's first byte, then answers 504.
// A chat turn whose tool rounds take longer (30 to 95 s is common for an
// agent that queries data) sent nothing until they finished, so behind
// CloudFront, which deploy/aws puts in front when there is no domain, the
// user lost the turn.
//
// With EARLY_HEADERS_AFTER_MS set, a response that is not ready by then is
// answered at once as an event stream: comments (": waiting") keep the
// connection alive, the real answer's stream follows when it exists, and a
// failure arrives as `event: error` with the status it would have had. Every
// reader of /api/chat handles that event (chatStream.ts, the playground, the
// canvas runtime).
//
// Off unless set, so a response everywhere else keeps its real status. Behind
// CloudFront the status a slow failure would have had is lost either way.
//
// A route that answers with JSON has the same wait and no events to send:
// `earlyJson`, below.
export type EarlyHeadersOptions = {
  afterMs: number;
  heartbeatMs?: number;
  /** CORS and the like, on the early response. */
  headers?: Record<string, string>;
};

export const EARLY_HEARTBEAT_MS = 15_000;

/** EARLY_HEADERS_AFTER_MS as a positive number of milliseconds, or null: off. */
export function earlyHeadersAfterMs(
  env: Record<string, string | undefined> = process.env,
): number | null {
  const n = Number((env.EARLY_HEADERS_AFTER_MS ?? "").trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

const enc = new TextEncoder();

function errorEvent(message: string, status: number): Uint8Array {
  return enc.encode(`event: error\ndata: ${JSON.stringify({ error: message, status })}\n\n`);
}

/** A failed response's JSON object (empty when it is not one) and its message. */
async function failureOf(res: Response): Promise<{ body: object; message: string }> {
  const text = await res.text().catch(() => "");
  const message = text.trim().slice(0, 500) || `The request failed (HTTP ${res.status})`;
  try {
    const j = JSON.parse(text) as unknown;
    if (!j || typeof j !== "object" || Array.isArray(j)) return { body: {}, message };
    const { error } = j as { error?: unknown };
    return { body: j, message: typeof error === "string" && error ? error : message };
  } catch {
    return { body: {}, message };
  }
}

type Settled = { res: Response } | { err: unknown };

/** The response when it is ready within `afterMs` (or its throw), else the wait for it. */
async function inTime(
  work: Promise<Response>,
  afterMs: number,
): Promise<{ res: Response } | { settled: Promise<Settled> }> {
  const settled: Promise<Settled> = work.then(
    (res) => ({ res }),
    (err: unknown) => ({ err }),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), afterMs);
  });
  const first = await Promise.race([settled, late]);
  clearTimeout(timer);
  if (first === "late") return { settled };
  if ("err" in first) throw first.err;
  return first;
}

export async function withEarlyHeaders(
  work: Promise<Response>,
  opts: EarlyHeadersOptions,
): Promise<Response> {
  const first = await inTime(work, opts.afterMs);
  if ("res" in first) return first.res;
  const { settled } = first;

  const heartbeatMs = opts.heartbeatMs ?? EARLY_HEARTBEAT_MS;
  let beat: ReturnType<typeof setInterval> | undefined;
  let cancelled = false;
  let upstream: ReadableStreamDefaultReader<Uint8Array> | null = null;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (b: Uint8Array) => {
        if (!cancelled) controller.enqueue(b);
      };
      send(enc.encode(": waiting\n\n"));
      beat = setInterval(() => send(enc.encode(": waiting\n\n")), heartbeatMs);
      const done = await settled;
      clearInterval(beat);
      if (cancelled) return;
      try {
        if ("err" in done) {
          const e = done.err;
          send(errorEvent(e instanceof Error ? e.message : String(e), 500));
        } else if (!done.res.ok) {
          send(errorEvent((await failureOf(done.res)).message, done.res.status));
        } else if (
          done.res.body &&
          (done.res.headers.get("content-type") ?? "").includes("text/event-stream")
        ) {
          upstream = done.res.body.getReader();
          for (;;) {
            const { done: end, value } = await upstream.read();
            if (end || cancelled) break;
            if (value) send(value);
          }
        } else {
          send(
            errorEvent(
              `The answer was not an event stream (${done.res.headers.get("content-type") ?? "no type"})`,
              502,
            ),
          );
        }
      } catch (e) {
        send(errorEvent(e instanceof Error ? e.message : String(e), 502));
      }
      if (!cancelled) controller.close();
    },
    cancel(reason) {
      cancelled = true;
      clearInterval(beat);
      upstream?.cancel(reason).catch(() => {});
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      ...(opts.headers ?? {}),
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      // So a support session can tell why a failure came as an event.
      "X-Early-Headers": "1",
    },
  });
}

// ── JSON routes ─────────────────────────────────────────────────────────────
//
// FOUND ON A REAL AWS DEPLOYMENT. The AI Analyst answered "BI call failed
// (504)": /api/bi sent nothing until the model had finished, which for a
// reasoning model is minutes, and CloudFront had answered 504 at 60 s. The
// model's answer arrived, and was paid for, after the page had given up.
//
// JSON may start with whitespace, so a late answer needs no new format: its
// headers go at once, a newline keeps the connection open, and the body
// follows. `res.json()` reads it as it always did. A late failure cannot have
// its status any more: it is `{ error, status }` under a 200, so a reader
// looks at `error` as well as `res.ok`.
//
// Unlike the event stream this is on everywhere: its only readers are this
// app's own pages, and a proxy that gives up after 60 s is the default of
// more than CloudFront (nginx, most ingress controllers).

/** When a JSON answer's headers go early, unless EARLY_HEADERS_AFTER_MS says otherwise. */
export const EARLY_JSON_AFTER_MS = 45_000;

/** A late answer as the body its reader gets. */
async function lateJson(done: Settled): Promise<string> {
  if ("err" in done) {
    console.error("A request failed after its headers were sent:", done.err);
    return JSON.stringify({ error: "Something went wrong. Try again in a moment.", status: 500 });
  }
  if (done.res.ok) return done.res.text();
  const { body, message } = await failureOf(done.res);
  return JSON.stringify({ ...body, error: message, status: done.res.status });
}

export async function withEarlyJson(
  work: Promise<Response>,
  opts: EarlyHeadersOptions,
): Promise<Response> {
  const first = await inTime(work, opts.afterMs);
  if ("res" in first) return first.res;

  let beat: ReturnType<typeof setInterval> | undefined;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (s: string) => {
        if (!cancelled) controller.enqueue(enc.encode(s));
      };
      send("\n");
      beat = setInterval(() => send("\n"), opts.heartbeatMs ?? EARLY_HEARTBEAT_MS);
      const done = await first.settled;
      const text = await lateJson(done).catch((err: unknown) => lateJson({ err }));
      clearInterval(beat);
      send(text);
      if (!cancelled) controller.close();
    },
    cancel() {
      cancelled = true;
      clearInterval(beat);
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      ...(opts.headers ?? {}),
      "Content-Type": "application/json",
      // no-transform: compressed, the newlines would be held back until the
      // end (serverCompression.mjs), and the wait would be silent again.
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
      "X-Early-Headers": "1",
    },
  });
}

/** A JSON route's POST that may wait on a model: see above. */
export function earlyJson(
  headers: Record<string, string>,
  handler: (ctx: { request: Request }) => Promise<Response>,
): (ctx: { request: Request }) => Promise<Response> {
  return (ctx) => {
    const afterMs = earlyHeadersAfterMs() ?? EARLY_JSON_AFTER_MS;
    // Never quieter than the wait a proxy was already said not to stand.
    const heartbeatMs = Math.min(EARLY_HEARTBEAT_MS, afterMs);
    return withEarlyJson(handler(ctx), { afterMs, heartbeatMs, headers });
  };
}
