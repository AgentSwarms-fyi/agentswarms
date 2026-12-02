// The startup schema check put a 401 in the console of every page.
//
// Found while testing on the 8080 stack: every page load, signed in or not,
// logged "401 Unauthorized" for `rest/v1/trash_items`. The schema guard reads
// each table on its curated list with the publishable key, and the trash
// table is closed to every client role on purpose (the trash is reached only
// through its functions). So the read was refused on every load, for every
// visitor, and the check only ever passed through its "permission denied is
// not a schema problem" branch.
//
// Now a check on such a table names a function from the same migration, and
// that check runs once someone is signed in, as them. These tests pin:
//   - a signed-out load asks nothing the database is bound to refuse;
//   - the signed-in check still finds a missing migration (PGRST202);
//   - it runs once per page load, not on every token refresh;
//   - no check on the list reads a table its role may not read.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/publicConfig", () => ({
  publicConfig: () => ({
    supabaseUrl: "https://db.example.test",
    supabasePublishableKey: "publishable-key-for-tests",
  }),
}));

type Seen = { method: string; path: string; auth: string | null; apikey: string | null };

let seen: Seen[] = [];
// What the database answers for the trash function: present, missing, refused.
let rpcAnswer: "present" | "missing" | "refused" | "network" = "present";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url);
  const headers = new Headers(init?.headers);
  seen.push({
    method: init?.method ?? "GET",
    path: url.pathname,
    auth: headers.get("authorization"),
    apikey: headers.get("apikey"),
  });
  if (url.pathname === "/rest/v1/trash_items") {
    // What the 8080 stack answered: the table exists, the role may not read it.
    return Promise.resolve(
      json(401, { code: "42501", message: "permission denied for table trash_items" }),
    );
  }
  if (url.pathname === "/rest/v1/rpc/trash_retention") {
    if (rpcAnswer === "network") return Promise.reject(new TypeError("Failed to fetch"));
    if (rpcAnswer === "missing") {
      return Promise.resolve(
        json(404, {
          code: "PGRST202",
          message:
            "Could not find the function public.trash_retention without parameters in the schema cache",
        }),
      );
    }
    if (rpcAnswer === "refused") {
      return Promise.resolve(
        json(403, { code: "42501", message: "permission denied for function trash_retention" }),
      );
    }
    return Promise.resolve(json(200, "30 days"));
  }
  return Promise.resolve(json(200, []));
}

async function freshModule() {
  // The probe client and the once-per-load flag are module state.
  vi.resetModules();
  return import("@/lib/schemaHealthCheck");
}

beforeEach(() => {
  seen = [];
  rpcAnswer = "present";
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a signed-out page load", () => {
  it("asks nothing the database is bound to refuse", async () => {
    const m = await freshModule();
    expect(await m.checkSchemaHealth()).toEqual([]);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.map((s) => s.path)).not.toContain("/rest/v1/trash_items");
    expect(seen.some((s) => s.path.startsWith("/rest/v1/rpc/"))).toBe(false);
  });

  it("still checks every table a visitor's role may read", async () => {
    const m = await freshModule();
    await m.checkSchemaHealth();
    const expected = m.REQUIRED_SCHEMA_CHECKS.filter((c) => !c.rpc).map(
      (c) => `/rest/v1/${c.table}`,
    );
    expect(seen.map((s) => s.path).sort()).toEqual(expected.sort());
  });
});

describe("once someone is signed in", () => {
  it("calls the trash function as them, and finds nothing wrong when it is there", async () => {
    const m = await freshModule();
    expect(await m.checkSignedInSchemaHealth("signed-in-token")).toEqual([]);
    expect(seen).toEqual([
      {
        method: "POST",
        path: "/rest/v1/rpc/trash_retention",
        // Their token, not the publishable key: the function is theirs to call.
        auth: "Bearer signed-in-token",
        apikey: "publishable-key-for-tests",
      },
    ]);
  });

  it("reports the trash migration as missing when the function is not there", async () => {
    rpcAnswer = "missing";
    const m = await freshModule();
    const trash = m.REQUIRED_SCHEMA_CHECKS.find((c) => c.table === "trash_items");
    expect(await m.checkSignedInSchemaHealth("signed-in-token")).toEqual([
      { table: "trash_items", kind: "missing_table", check: trash },
    ]);
  });

  it("does not call a refusal or a dropped connection a schema problem", async () => {
    for (const answer of ["refused", "network"] as const) {
      rpcAnswer = answer;
      const m = await freshModule();
      expect(await m.checkSignedInSchemaHealth("signed-in-token")).toEqual([]);
    }
  });

  it("asks nothing without a token", async () => {
    const m = await freshModule();
    expect(await m.checkSignedInSchemaHealth("")).toEqual([]);
    expect(seen).toEqual([]);
  });

  it("leaves the table checks to the signed-out pass", async () => {
    const m = await freshModule();
    await m.checkSignedInSchemaHealth("signed-in-token");
    expect(seen.every((s) => s.path.startsWith("/rest/v1/rpc/"))).toBe(true);
  });
});

describe("watching for the first session", () => {
  type Callback = (event: string, session: { access_token?: string } | null) => void;

  function fakeAuth() {
    let cb: Callback | null = null;
    const unsubscribe = vi.fn();
    return {
      auth: {
        onAuthStateChange(callback: Callback) {
          cb = callback;
          return { data: { subscription: { unsubscribe } } };
        },
      },
      emit: (event: string, token: string | null) =>
        cb?.(event, token ? { access_token: token } : null),
      unsubscribe,
    };
  }

  async function settle() {
    await vi.runAllTimersAsync();
  }

  it("runs the signed-in checks once, on the first session, and not on refreshes", async () => {
    vi.useFakeTimers();
    rpcAnswer = "missing";
    const m = await freshModule();
    const a = fakeAuth();
    const issues: unknown[] = [];
    m.watchSignedInSchemaHealth(a.auth, (i) => issues.push(i));

    a.emit("INITIAL_SESSION", null); // signed out: nothing asked
    await settle();
    expect(seen).toEqual([]);

    a.emit("SIGNED_IN", "first-token");
    a.emit("TOKEN_REFRESHED", "second-token");
    a.emit("SIGNED_IN", "someone-else");
    await settle();
    expect(seen.map((s) => s.auth)).toEqual(["Bearer first-token"]);
    expect(issues).toHaveLength(1);
  });

  it("does not run them again when the guard mounts a second time", async () => {
    vi.useFakeTimers();
    const m = await freshModule();
    const first = fakeAuth();
    const stop = m.watchSignedInSchemaHealth(first.auth, () => {});
    first.emit("INITIAL_SESSION", "token");
    await settle();
    stop();
    expect(first.unsubscribe).toHaveBeenCalledOnce();

    const second = fakeAuth();
    m.watchSignedInSchemaHealth(second.auth, () => {});
    second.emit("INITIAL_SESSION", "token");
    await settle();
    expect(seen).toHaveLength(1);
  });

  it("is what the guard on every page uses, and it lets go when unmounted", () => {
    const src = readFileSync("src/components/SchemaHealthGuard.tsx", "utf8");
    expect(src).toContain("stop = watchSignedInSchemaHealth(supabase.auth, addIssue)");
    expect(src).toContain("return () => stop?.()");
  });

  it("defers the call out of the auth callback", async () => {
    vi.useFakeTimers();
    const m = await freshModule();
    const a = fakeAuth();
    m.watchSignedInSchemaHealth(a.auth, () => {});
    a.emit("INITIAL_SESSION", "token");
    // Every promise job, but no timer: the request must not have started.
    // Auth calls made while the callback runs can stall the auth client.
    for (let i = 0; i < 200; i++) await Promise.resolve();
    expect(seen).toEqual([]);
    await settle();
    expect(seen).toHaveLength(1);
  });
});

describe("the curated list", () => {
  const dir = "supabase/migrations";
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const statements = files.flatMap((f) =>
    readFileSync(join(dir, f), "utf8")
      .replace(/--[^\n]*/g, "")
      .split(";")
      .map((s) => s.replace(/\s+/g, " ").trim()),
  );

  // Whether the anon role may still SELECT the table after every migration.
  function anonMaySelect(table: string): boolean {
    let may = true;
    const on = new RegExp(`\\bON (TABLE )?public\\.${table}\\b`, "i");
    for (const s of statements) {
      if (!on.test(s) || !/\banon\b/i.test(s)) continue;
      const privileges = s.split(/\bON\b/i)[0];
      if (!/\b(ALL|SELECT)\b/i.test(privileges)) continue;
      if (/^REVOKE\b/i.test(s)) may = false;
      if (/^GRANT\b/i.test(s)) may = true;
    }
    return may;
  }

  it("knows a table closed to visitors when it sees one", () => {
    // The check below is only worth something if it recognises the case it
    // guards against.
    expect(anonMaySelect("trash_items")).toBe(false);
    expect(anonMaySelect("object_marks")).toBe(true);
  });

  it("reads no table its role may not read", async () => {
    const m = await freshModule();
    for (const c of m.REQUIRED_SCHEMA_CHECKS.filter((x) => !x.rpc)) {
      expect(anonMaySelect(c.table), `${c.table} is closed to visitors: give it an rpc`).toBe(true);
    }
  });

  it("names, for each signed-in check, a function signed-in people may call that changes nothing", async () => {
    const m = await freshModule();
    for (const c of m.REQUIRED_SCHEMA_CHECKS.filter((x) => x.rpc)) {
      const sql = readFileSync(join(dir, c.migration), "utf8");
      const create = new RegExp(
        `CREATE (OR REPLACE )?FUNCTION public\\.${c.rpc}\\(\\)[^$]*?\\b(IMMUTABLE|STABLE)\\b`,
        "i",
      );
      expect(sql, `${c.rpc}() with no arguments, IMMUTABLE or STABLE`).toMatch(create);
      expect(sql).toMatch(
        new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${c.rpc}\\(\\) TO [^;]*\\bauthenticated\\b`),
      );
      // And it is in the migration that creates the table it stands for.
      expect(sql).toMatch(new RegExp(`CREATE TABLE (IF NOT EXISTS )?public\\.${c.table}\\b`, "i"));
    }
  });
});
