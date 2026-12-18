// AgentSwarms notebook runtime gateway.
//
// A small, stateless websocket bridge: the browser speaks a simple JSON
// protocol ({type:'run', id, code} → stream/display/clear/error/done), and the gateway
// translates that to the Jupyter Kernel Gateway websocket protocol against the
// per-session kernel. Auth is the session token (same HMAC secret as the app);
// the kernel endpoint is looked up from the DB and ownership is enforced. Cell
// execution is bounded by a timeout (kernel interrupt on overrun).
//
// Stateless + horizontally scalable: no session state is held beyond a live
// connection, so run as many replicas as needed behind the ingress.
import http from "node:http";
import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import { deriveSandboxToken, ensureKernel } from "./kernels.mjs";
import { cellTimeoutResolver, runLimit } from "./cellTimeout.mjs";
import { CELL_MAX_BYTES, displayBundle, errorText, plainText } from "./output.mjs";

const PORT = Number(process.env.PORT || 8090);
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

function b64urlJson(part) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

// The signing secret: an explicit env var wins, otherwise read the
// server-generated one from the database (service-role only table), so operators
// don't have to invent or sync a secret by hand. Cached after first read.
let cachedSecret = process.env.NOTEBOOK_RUNTIME_SECRET || "";
async function getSecret() {
  if (cachedSecret) return cachedSecret;
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/notebook_runtime_secrets?select=signing_secret&id=eq.true`,
      { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } },
    );
    if (!res.ok) return "";
    const rows = await res.json();
    cachedSecret = (Array.isArray(rows) && rows[0] && rows[0].signing_secret) || "";
  } catch {
    return "";
  }
  return cachedSecret;
}

// Verify the app's HMAC session token (mirrors token.server.ts).
async function verifyToken(token) {
  const SECRET = await getSecret();
  if (!SECRET || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expected = createHmac("sha256", SECRET).update(`${header}.${payload}`).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let claims;
  try {
    claims = b64urlJson(payload);
  } catch {
    return null;
  }
  if (claims.scope !== "notebook-runtime") return null;
  if (typeof claims.exp !== "number" || claims.exp < Math.floor(Date.now() / 1000)) return null;
  if (typeof claims.sub !== "string" || typeof claims.sid !== "string") return null;
  return claims;
}

// The cell limit (R645): NOTEBOOK_CELL_TIMEOUT_SECONDS when an operator sets
// it, otherwise the one saved under Admin → Developer runtime (cellTimeout.mjs).
async function readSavedCellTimeout() {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/notebook_runtime_settings?select=cell_timeout_seconds&id=eq.true`,
    { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } },
  );
  if (!res.ok) throw new Error(`settings read answered ${res.status}`);
  const rows = await res.json();
  return Array.isArray(rows) && rows[0] ? rows[0].cell_timeout_seconds : null;
}
const cellTimeout = cellTimeoutResolver({
  readSaved: readSavedCellTimeout,
  onError: (e) =>
    console.warn(`[gateway] cell limit not read, keeping the last one: ${e && e.message}`),
});

async function lookupSession(sid) {
  const url =
    `${SUPABASE_URL}/rest/v1/notebook_runtime_sessions` +
    `?select=endpoint,user_id,status&id=eq.${encodeURIComponent(sid)}`;
  const res = await fetch(url, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
  });
  if (!res.ok) return null;
  const rows = await res.json();
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

function executeRequest(msgId, sessionId, code) {
  const now = new Date().toISOString();
  return JSON.stringify({
    header: {
      msg_id: msgId,
      username: "agentswarms",
      session: sessionId,
      date: now,
      msg_type: "execute_request",
      version: "5.3",
    },
    parent_header: {},
    metadata: {},
    content: {
      code,
      silent: false,
      store_history: true,
      user_expressions: {},
      allow_stdin: false,
      stop_on_error: true,
    },
    channel: "shell",
    buffers: [],
  });
}

const server = http.createServer((req, res) => {
  // Health check for load balancers.
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("agentswarms-notebook-gateway");
});
// Idle keep-alive sockets must outlive a load balancer's (an AWS ALB keeps
// them 60 s or more), or the balancer reuses one Node is closing: an
// intermittent 502 (R463). Same setting and default as the app's server.
const KEEPALIVE_MS = Number(process.env.HTTP_KEEPALIVE_TIMEOUT_MS) || 75_000;
server.keepAliveTimeout = KEEPALIVE_MS;
server.headersTimeout = KEEPALIVE_MS + 5_000;

const wss = new WebSocketServer({ server });

// A notebook websocket can sit idle for minutes while someone reads output.
// A ping every 25 s keeps it below any balancer's idle timeout, and a browser
// that did not answer the previous ping is gone — its socket is ended rather
// than left holding a kernel (R463). Browsers answer pings on their own.
const PING_MS = 25_000;
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {
      /* a socket mid-close; the next round ends it */
    }
  }
}, PING_MS);
heartbeat.unref();

wss.on("connection", async (browser, req) => {
  browser.isAlive = true;
  browser.on("pong", () => {
    browser.isAlive = true;
  });
  const send = (obj) => {
    if (browser.readyState === WebSocket.OPEN) browser.send(JSON.stringify(obj));
  };
  // Every rejection path logs a reason AND tells the browser why, so a failure
  // never shows up as an unexplained client-side timeout.
  const reject = (code, reason, detail) => {
    console.log(`[gateway] REJECT ${code} ${reason}${detail ? ` — ${detail}` : ""}`);
    try {
      send({ type: "fatal", reason: detail ? `${reason}: ${detail}` : reason });
    } catch {
      /* noop */
    }
    browser.close(code, reason);
  };

  console.log("[gateway] connection opened");
  const url = new URL(req.url, "http://localhost");
  const claims = await verifyToken(url.searchParams.get("token"));
  if (!claims) {
    return reject(4001, "invalid token", "signature/expiry check failed");
  }
  console.log(
    `[gateway] token ok user=${claims.sub.slice(0, 8)} session=${claims.sid.slice(0, 8)}`,
  );

  let session;
  try {
    session = await lookupSession(claims.sid);
  } catch (e) {
    return reject(4004, "session lookup failed", e.message);
  }
  if (!session) return reject(4004, "session not found", claims.sid);
  if (session.user_id !== claims.sub) return reject(4003, "session belongs to another user");
  if (session.status !== "ready")
    return reject(4004, "session not ready", `status=${session.status}`);
  if (!session.endpoint) return reject(4004, "session has no endpoint yet");
  const endpoint = session.endpoint.replace(/\/$/, "");
  console.log(`[gateway] session ok endpoint=${endpoint}`);
  // Read once per connection, so the cells of one notebook all keep one limit.
  const limit = await cellTimeout();
  const limitSource =
    limit.source === "env" ? "set on the server" : "set under Admin → Developer runtime";
  console.log(`[gateway] cell limit ${limit.seconds}s (${limit.source})`);
  // Every request to the kernel carries the sandbox's token (R466).
  const kernelAuth = {
    Authorization: `token ${deriveSandboxToken(await getSecret(), claims.sid)}`,
  };

  // Create a kernel on the session's Jupyter Kernel Gateway. A slow first boot
  // is waited for, never asked for twice (R322).
  let kernelId;
  try {
    kernelId = await ensureKernel(endpoint, { headers: kernelAuth });
  } catch (e) {
    return reject(4500, "kernel unavailable", `${endpoint} — ${e && e.message}`);
  }

  const jsession = randomUUID();
  const pending = new Map(); // jupyter msg_id -> { browserId, timer }
  const setupState = { setupUsed: false };
  const kernel = new WebSocket(
    `${endpoint.replace(/^http/, "ws")}/api/kernels/${kernelId}/channels?session_id=${jsession}`,
    { headers: kernelAuth },
  );

  kernel.on("open", () => {
    console.log("[gateway] kernel websocket open — ready");
    send({ type: "ready" });
  });

  browser.on("message", (raw) => {
    let m;
    try {
      m = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (m.type === "run" && typeof m.code === "string") {
      const msgId = randomUUID();
      // The Libraries cell's imports, run first, get the setup limit (once).
      const runFor = runLimit(limit, { setup: m.setup === true }, setupState);
      const timer = setTimeout(() => {
        fetch(`${endpoint}/api/kernels/${kernelId}/interrupt`, {
          method: "POST",
          headers: kernelAuth,
        }).catch(() => {});
        send({
          type: "error",
          id: m.id,
          text: runFor.setup
            ? `The libraries were still importing after ${runFor.seconds}s, so they were stopped. Run the Libraries cell again, or turn off the libraries this notebook does not use.`
            : `Cell timed out after ${limit.seconds}s, the cell limit ${limitSource}.`,
        });
        send({ type: "done", id: m.id });
        pending.delete(msgId);
      }, runFor.seconds * 1000);
      // bytes: what the cell has shown so far, against CELL_MAX_BYTES.
      pending.set(msgId, { browserId: m.id, timer, bytes: 0 });
      if (kernel.readyState === WebSocket.OPEN)
        kernel.send(executeRequest(msgId, jsession, m.code));
    }
  });

  kernel.on("message", (raw) => {
    let m;
    try {
      m = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const parent = m.parent_header && m.parent_header.msg_id;
    const p = parent && pending.get(parent);
    if (!p) return;
    const t = m.header && m.header.msg_type;
    const c = m.content || {};
    if (t === "stream") {
      send({ type: "stream", id: p.browserId, text: plainText(c.text) });
    } else if (t === "execute_result" || t === "display_data" || t === "update_display_data") {
      // What the page can draw, within the cell's budget (output.mjs).
      const shown = displayBundle(c, CELL_MAX_BYTES - p.bytes);
      if (shown) {
        p.bytes += shown.bytes;
        send({
          type: "display",
          id: p.browserId,
          bundle: shown.bundle,
          metadata: shown.metadata,
          displayId: shown.displayId,
          update: t === "update_display_data",
          trimmed: shown.trimmed,
        });
      }
    } else if (t === "clear_output") {
      send({ type: "clear", id: p.browserId, wait: !!c.wait });
    } else if (t === "error") {
      // Without the terminal colour codes IPython puts in a traceback (R649).
      send({ type: "error", id: p.browserId, text: errorText(c) });
    } else if (t === "status" && c.execution_state === "idle") {
      clearTimeout(p.timer);
      pending.delete(parent);
      send({ type: "done", id: p.browserId });
    }
  });

  const cleanup = () => {
    for (const p of pending.values()) clearTimeout(p.timer);
    pending.clear();
    try {
      kernel.close();
    } catch {
      /* noop */
    }
    fetch(`${endpoint}/api/kernels/${kernelId}`, { method: "DELETE", headers: kernelAuth }).catch(
      () => {},
    );
  };
  browser.on("close", cleanup);
  browser.on("error", cleanup);
  kernel.on("close", () => {
    try {
      browser.close();
    } catch {
      /* noop */
    }
  });
  kernel.on("error", (e) => {
    console.log(`[gateway] kernel websocket error: ${e && e.message}`);
    try {
      send({ type: "fatal", reason: `kernel websocket error: ${e && e.message}` });
      browser.close(4500, "kernel error");
    } catch {
      /* noop */
    }
  });
});

server.listen(PORT, () => {
  console.log(`[notebook-gateway] listening on :${PORT}`);
});

// SIGTERM (a restart, a rollout, a scale-in): stop taking connections and
// close each open notebook with 1012 "service restart", the close code that
// means "come back shortly", instead of letting the process die under it.
// Closing the browser side runs the same cleanup as a user leaving, so each
// kernel connection is released.
let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    console.log(`[notebook-gateway] ${signal}: closing ${wss.clients.size} notebook connection(s)`);
    clearInterval(heartbeat);
    server.close();
    for (const ws of wss.clients) {
      try {
        ws.close(1012, "gateway restarting");
      } catch {
        /* already closing */
      }
    }
    // Give the close frames a moment to go out, then exit.
    setTimeout(() => process.exit(0), 1_000).unref();
  });
}
