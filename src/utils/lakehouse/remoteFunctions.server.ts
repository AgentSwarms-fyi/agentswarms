// Remote functions on the engine (SQL round 6). What a remote function is,
// and the request and answer it exchanges, is in src/lib/remoteFunctions.ts.
//
// A DuckDB scalar function is synchronous and an HTTP call is not, so a
// statement that calls one runs in passes, as one calling ai_* functions
// does, and in the same loop (runWithAiSql): a pass answers each row from the
// session, writes down what it could not answer and returns NULL for it; the
// misses are then answered (the cache first, then the endpoint, in batches),
// and the statement runs again. A write runs each pass in a transaction and
// keeps only the pass that had every answer.
//
// Each statement opens its own connection (runLakehouseStatement), and the
// functions are registered on it, so one owner's functions never reach
// another's statement. Every request goes through safeFetch (no private or
// metadata addresses unless the instance allows them, no redirects), to a
// host on the admin's list, checked again at every call.
import { DuckDBScalarFunction, VARCHAR, type DuckDBConnection } from "@duckdb/node-api";
import { createHash } from "node:crypto";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  REMOTE_FUNCTION_CONCURRENCY,
  REMOTE_FUNCTION_MAX_RESPONSE_BYTES,
  REMOTE_FUNCTIONS_OFF,
  answerText,
  countOf,
  remoteMacroSql,
  remoteRequestBody,
  remoteScalarName,
  remoteStatusProblem,
  remoteUrlProblem,
  type RemoteFunctionDef,
  type RemoteFunctionStats,
} from "@/lib/remoteFunctions";
import type { SqlFunctionParam } from "@/lib/sqlFunctions";
import { auditEvent } from "@/utils/audit.server";
import { calledNames } from "@/utils/lakehouse/sqlRefs";
import { builtinFunctionNames, namesNeverYours } from "@/utils/lakehouse/userFunctions.server";
import { getPlatformResources } from "@/utils/notebookRuntime/config.server";
import { resolveSecretRefs } from "@/utils/secrets.server";
import { safeFetch } from "@/utils/ssrfGuard.server";

export const REMOTE_FUNCTIONS_MIGRATION = "20261229000000";

type Fetcher = (url: string, init: RequestInit & Record<string, unknown>) => Promise<Response>;

type Miss = { fn: string; row: string };

export type RemoteSession = {
  userId: string;
  defs: Map<string, RemoteFunctionDef>;
  /** Cache key → the answer as text (null is an answer). */
  answers: Map<string, string | null>;
  misses: Map<string, Miss>;
  stats: RemoteFunctionStats;
  /** Values one statement may send. */
  cap: number;
  /** The admin's list, read when the statement started. */
  hosts: string[];
  fetcher: Fetcher;
  /** Each function's header value, resolved once per statement. */
  headers: Map<string, string | null>;
};

export type RemoteFunctionRow = {
  name: string;
  params: unknown;
  returns: string;
  url: string;
  header_name: string | null;
  header_value: string | null;
  batch_size: number;
  timeout_seconds: number;
  cache_hours: number;
};

export function toRemoteDef(r: RemoteFunctionRow): RemoteFunctionDef {
  return {
    name: r.name,
    params: Array.isArray(r.params) ? (r.params as SqlFunctionParam[]) : [],
    returns: r.returns,
    url: r.url,
    headerName: r.header_name,
    headerValue: r.header_value,
    batchSize: r.batch_size,
    timeoutSeconds: r.timeout_seconds,
    cacheHours: r.cache_hours,
  };
}

const COLUMNS =
  "name, params, returns, url, header_name, header_value, batch_size, timeout_seconds, cache_hours";

function missingTable(message: string): boolean {
  return /relation|does not exist|schema cache/i.test(message);
}

/** The owner's remote functions with these names (all of them when `names` is omitted). */
export async function ownerRemoteFunctions(
  userId: string,
  names?: string[],
): Promise<Map<string, RemoteFunctionDef>> {
  let q = supabaseAdmin.from("lakehouse_remote_functions").select(COLUMNS).eq("user_id", userId);
  if (names) q = q.in("name", names);
  const { data, error } = await q;
  if (error) {
    if (missingTable(error.message)) {
      throw new Error(
        `Remote functions are not in the database yet: apply migration ${REMOTE_FUNCTIONS_MIGRATION}.`,
      );
    }
    throw new Error(error.message);
  }
  return new Map(
    ((data ?? []) as RemoteFunctionRow[]).map((r) => [r.name, toRemoteDef(r)] as const),
  );
}

/**
 * Refuse, in the caller's words, a statement that calls one of the owner's
 * remote functions where they cannot run: Explain, a materialized view's
 * refresh, a SQL model's build, a sandbox's read. Each runs on a connection of
 * its own, outside the pass loop that answers them, where the engine would
 * otherwise say only that the function does not exist.
 */
export async function refuseRemoteFunctionsIn(
  c: DuckDBConnection,
  userId: string,
  sql: string,
  why: (named: string) => string,
): Promise<void> {
  const never = await namesNeverYours(c);
  const unknown = calledNames(sql).filter((n) => !never.has(n));
  if (!unknown.length) return;
  let defs: Map<string, RemoteFunctionDef>;
  try {
    defs = await ownerRemoteFunctions(userId, unknown);
  } catch (e) {
    if ((e as Error).message.includes(REMOTE_FUNCTIONS_MIGRATION)) return;
    throw e;
  }
  if (defs.size) throw new Error(why([...defs.keys()].map((n) => `${n}()`).join(", ")));
}

/** The identity an answer is kept under: owner, function, what it sends where, and the row. */
function keyOf(userId: string, def: RemoteFunctionDef, row: string): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        userId,
        def.name,
        def.url,
        def.params.map((p) => p.type),
        def.returns,
        def.headerName,
        def.headerValue,
        row,
      ]),
    )
    .digest("hex");
}

/**
 * The remote functions `sql` calls, registered on `c` against a session, or
 * null when it calls none. Reads the database only when the statement calls a
 * name the engine does not know. `skip` holds names already taken by the
 * owner's SQL functions.
 */
export async function registerRemoteFunctionsFor(
  c: DuckDBConnection,
  userId: string,
  sql: string,
  opts: { skip?: ReadonlySet<string>; fetcher?: Fetcher } = {},
): Promise<RemoteSession | null> {
  const builtins = await builtinFunctionNames(c);
  const never = await namesNeverYours(c);
  const unknown = calledNames(sql).filter((n) => !never.has(n) && !opts.skip?.has(n));
  if (!unknown.length) return null;
  let defs: Map<string, RemoteFunctionDef>;
  try {
    defs = await ownerRemoteFunctions(userId, unknown);
  } catch (e) {
    // No table yet: the statement runs as before, and an unknown name is the
    // engine's own "does not exist".
    if ((e as Error).message.includes(REMOTE_FUNCTIONS_MIGRATION)) return null;
    throw e;
  }
  if (!defs.size) return null;
  const settings = await getPlatformResources();
  const hosts = settings.remoteFunctionHosts;
  if (!hosts.length) throw new Error(REMOTE_FUNCTIONS_OFF);
  for (const def of defs.values()) {
    // Checked at every call, not only at save: an admin may have taken the
    // host off the list since.
    const why = remoteUrlProblem(def.url, hosts);
    if (why) throw new Error(`${def.name}(): ${why}`);
    if (builtins.has(def.name)) {
      throw new Error(
        `Your remote function ${def.name}() now has the name of a built-in function. Rename it under Lakehouse → Functions → Remote.`,
      );
    }
  }
  const session: RemoteSession = {
    userId,
    defs,
    answers: new Map(),
    misses: new Map(),
    stats: { functions: [...defs.keys()], hosts: [], requests: 0, rows: 0, cached: 0 },
    cap: settings.remoteFunctionMaxRowsPerStatement,
    hosts,
    fetcher: opts.fetcher ?? (safeFetch as Fetcher),
    headers: new Map(),
  };
  for (const def of defs.values()) {
    c.registerScalarFunction(
      DuckDBScalarFunction.create({
        name: remoteScalarName(def.name),
        returnType: VARCHAR,
        varArgsType: VARCHAR,
        // The answers change between passes, so the planner must not fold a
        // constant call once and keep the NULL.
        volatile: true,
        mainFunction: (_info, input, output) => {
          const vectors = [];
          for (let i = 0; i < input.columnCount; i++) vectors.push(input.getColumnVector(i));
          for (let r = 0; r < input.rowCount; r++) {
            const args = vectors.map((v) => v.getItem(r) as string | null);
            if (args.some((a) => a === null || a === undefined)) {
              output.setItem(r, null);
              continue;
            }
            const row = `[${args.join(",")}]`;
            const key = keyOf(userId, def, row);
            if (session.answers.has(key)) {
              output.setItem(r, session.answers.get(key) ?? null);
            } else {
              session.misses.set(key, { fn: def.name, row });
              output.setItem(r, null);
            }
          }
          output.flush();
        },
      }),
    );
    const macro = remoteMacroSql(def);
    // One statement, or nothing: a stored type that closed the macro early
    // could not add a second statement to the connection.
    const extracted = await c.extractStatements(macro);
    if (extracted.count !== 1) {
      throw new Error(
        `Your remote function ${def.name}() could not be read; open it under Lakehouse → Functions → Remote and save it again.`,
      );
    }
    await c.run(macro);
  }
  return session;
}

export function remoteOverCapMessage(n: number, cap: number): string {
  return `This statement would send ${n.toLocaleString("en-US")} values to remote functions; this instance allows ${cap.toLocaleString("en-US")} per statement (Admin → Developer runtime → Data platform → Remote function values per statement). Filter the rows first, or ask an admin. Answers already kept do not count.`;
}

async function headerFor(session: RemoteSession, def: RemoteFunctionDef): Promise<string | null> {
  if (!def.headerName || !def.headerValue) return null;
  if (!session.headers.has(def.name)) {
    // Toward this function's host only: a secret shared with the owner
    // resolves only when its owner allowed that host.
    session.headers.set(
      def.name,
      await resolveSecretRefs(session.userId, def.headerValue, { sendTo: [def.url] }),
    );
  }
  return session.headers.get(def.name) ?? null;
}

/** An endpoint's words, short, with the header value taken out in case it echoes it. */
function redirectProblem(name: string, host: string, status?: number): string {
  return `${name}(): ${host} answered with a redirect${status ? ` (${status})` : ""}; a remote function's URL must answer itself, so put the address it sends you to in the URL (Edit).`;
}

function snippet(text: string, secret: string | null): string {
  let s = text.replace(/\s+/g, " ").trim().slice(0, 200);
  if (secret && secret.length >= 4) s = s.split(secret).join("•••");
  return s;
}

async function callBatch(
  session: RemoteSession,
  def: RemoteFunctionDef,
  batch: [string, Miss][],
): Promise<void> {
  const host = new URL(def.url).hostname;
  const secret = await headerFor(session, def);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
    "user-agent": "AgentSwarms remote function",
  };
  if (def.headerName && secret !== null) headers[def.headerName] = secret;
  const body = remoteRequestBody(
    def.name,
    batch.map(([, m]) => m.row),
  );
  let res: Response;
  try {
    res = await session.fetcher(def.url, {
      method: "POST",
      headers,
      body,
      maxRedirects: 0,
      maxBodyBytes: REMOTE_FUNCTION_MAX_RESPONSE_BYTES,
      signal: AbortSignal.timeout(def.timeoutSeconds * 1000),
    });
  } catch (e) {
    const err = e as Error;
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      throw new Error(
        `${def.name}(): ${host} did not answer within ${def.timeoutSeconds} s. Nothing was applied.`,
      );
    }
    // safeFetch follows none (maxRedirects 0), so a redirect ends here, after
    // the host answered: say that, not "could not reach".
    if (/Too many redirects/i.test(err.message)) throw new Error(redirectProblem(def.name, host));
    throw new Error(`${def.name}(): could not reach ${host}: ${snippet(err.message, secret)}`);
  }
  session.stats.requests++;
  if (!session.stats.hosts.includes(host)) session.stats.hosts.push(host);
  const text = await res.text().catch((e: Error) => {
    throw new Error(`${def.name}(): ${host}'s answer could not be read: ${e.message}`);
  });
  if (res.status >= 300 && res.status < 400) {
    throw new Error(redirectProblem(def.name, host, res.status));
  }
  if (!res.ok) {
    throw new Error(remoteStatusProblem(def.name, host, res.status, snippet(text, secret)));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(
      `${def.name}(): ${host} did not answer JSON. It should answer {"results": [...]}, one value per row sent.`,
    );
  }
  const results = (parsed as { results?: unknown })?.results;
  if (!Array.isArray(results)) {
    const what =
      results === undefined || parsed === null || typeof parsed !== "object"
        ? `without "results"`
        : `"results" as ${snippet(JSON.stringify(results) ?? "", secret).slice(0, 60)}, not a list`;
    throw new Error(
      `${def.name}(): ${host} answered ${what}. It should answer {"results": [...]}, one value per row sent.`,
    );
  }
  if (results.length !== batch.length) {
    throw new Error(
      `${def.name}(): ${host} answered ${countOf(results.length, "result")} for ${countOf(batch.length, "row")}; it must answer one per row, in order.`,
    );
  }
  const expires =
    def.cacheHours > 0 ? new Date(Date.now() + def.cacheHours * 3_600_000).toISOString() : null;
  const keep: {
    key: string;
    user_id: string;
    fn: string;
    model: string;
    answer: string | null;
    expires_at: string;
  }[] = [];
  for (const [i, [key]] of batch.entries()) {
    const a = answerText(results[i], def.returns);
    if (!a.ok) {
      throw new Error(
        `${def.name}(): ${host} answered ${snippet(JSON.stringify(results[i]) ?? "undefined", secret).slice(0, 60)} for a row, which is not ${def.returns}.`,
      );
    }
    session.answers.set(key, a.text);
    session.misses.delete(key);
    if (expires) {
      keep.push({
        key,
        user_id: session.userId,
        fn: `remote:${def.name}`,
        model: host,
        answer: a.text,
        expires_at: expires,
      });
    }
  }
  session.stats.rows += batch.length;
  if (keep.length) {
    await supabaseAdmin.from("ai_function_cache").upsert(keep, { onConflict: "key" });
  }
}

/**
 * Answer every miss the last pass wrote down: the cache first, then each
 * function's endpoint in batches, never more values than the instance allows
 * for one statement. `stopped` is asked before each request.
 */
export async function resolveRemoteMisses(
  session: RemoteSession,
  stopped?: () => boolean,
): Promise<void> {
  const keys = [...session.misses.keys()];
  if (!keys.length) return;
  const nowIso = new Date().toISOString();
  for (let i = 0; i < keys.length; i += 200) {
    const slice = keys.slice(i, i + 200);
    const { data } = await supabaseAdmin
      .from("ai_function_cache")
      .select("key, answer")
      .eq("user_id", session.userId)
      .in("key", slice)
      .gt("expires_at", nowIso);
    for (const row of (data ?? []) as { key: string; answer: string | null }[]) {
      session.answers.set(row.key, row.answer);
      session.misses.delete(row.key);
      session.stats.cached++;
    }
  }
  const pending = [...session.misses.entries()];
  if (!pending.length) return;
  if (session.stats.rows + pending.length > session.cap) {
    throw new Error(remoteOverCapMessage(session.stats.rows + pending.length, session.cap));
  }
  const batches: { def: RemoteFunctionDef; rows: [string, Miss][] }[] = [];
  for (const def of session.defs.values()) {
    const mine = pending.filter(([, m]) => m.fn === def.name);
    for (let i = 0; i < mine.length; i += def.batchSize) {
      batches.push({ def, rows: mine.slice(i, i + def.batchSize) });
    }
  }
  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      if (stopped?.()) throw new Error("Stopped while remote functions were being answered.");
      const b = batches[next++]!;
      await callBatch(session, b.def, b.rows);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(REMOTE_FUNCTION_CONCURRENCY, batches.length) }, worker),
  );
}

/** One audit event for a statement whose remote functions were answered. */
export function auditRemoteFunctions(
  session: RemoteSession,
  extra: { passes: number; via?: string; decisionId?: string },
): void {
  if (!session.stats.requests && !session.stats.cached) return;
  auditEvent({
    userId: session.userId,
    action: "lakehouse.remote_functions",
    resourceType: "lakehouse",
    resourceName: session.stats.functions.join(", "),
    decisionId: extra.decisionId,
    detail: {
      functions: session.stats.functions,
      hosts: session.stats.hosts,
      requests: session.stats.requests,
      rows: session.stats.rows,
      cached: session.stats.cached,
      passes: extra.passes,
      via: extra.via,
    },
  });
}
