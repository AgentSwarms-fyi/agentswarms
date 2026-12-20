// What a person is told when something failed: the app's own words are kept,
// and the raw text a database, the network, the browser or a crashed server
// wrote is replaced with a plain sentence. See src/lib/userError.ts.
import { describe, expect, it } from "vitest";

import {
  GENERIC_ERROR_TEXT,
  KIND_TEXT,
  errorKind,
  isRawError,
  userErrorMessage,
} from "@/lib/userError";
import { ValidatorRefusal } from "@/lib/validatorError";

const FALLBACK = "The list could not be loaded just now. Try again in a moment.";

describe("raw errors become a plain sentence", () => {
  const cases: [string, unknown, keyof typeof KIND_TEXT | "server"][] = [
    // Network: the browser, Node and Safari each word it differently.
    ["browser fetch", new TypeError("Failed to fetch"), "offline"],
    ["Firefox fetch", new Error("NetworkError when attempting to fetch resource."), "offline"],
    ["Safari fetch", new Error("Load failed"), "offline"],
    ["Node fetch", new Error("fetch failed"), "offline"],
    ["refused", new Error("connect ECONNREFUSED 127.0.0.1:5432"), "offline"],
    // Session.
    ["PostgREST JWT", { code: "PGRST303", message: "JWT expired" }, "session"],
    ["JWT text", new Error("JWT expired"), "session"],
    ["refresh", new Error("Invalid Refresh Token: Refresh Token Not Found"), "session"],
    ["auth middleware", new Error("Unauthorized: No authorization header provided"), "session"],
    ["bare Unauthorized", new Error("Unauthorized"), "session"],
    ["bare Forbidden", new Error("Forbidden"), "permission"],
    ["bare permission denied", { message: "permission denied" }, "permission"],
    // Database, by code and by text.
    [
      "permission code",
      { code: "42501", message: "permission denied for table sql_models" },
      "permission",
    ],
    ["permission text", new Error("permission denied for table sql_models"), "permission"],
    [
      "RLS",
      new Error('new row violates row-level security policy for table "agents"'),
      "permission",
    ],
    [
      "missing table",
      { code: "42P01", message: 'relation "public.data_incidents" does not exist' },
      "notSetUp",
    ],
    [
      "schema cache",
      { code: "PGRST205", message: "Could not find the table 'public.x' in the schema cache" },
      "notSetUp",
    ],
    [
      "missing function",
      new Error("function public.budget_spend_since(uuid, timestamptz) does not exist"),
      "notSetUp",
    ],
    ["missing column", new Error('column "pricing_missing" does not exist'), "notSetUp"],
    [
      "timeout",
      { code: "57014", message: "canceling statement due to statement timeout" },
      "timeout",
    ],
    [
      "busy",
      new Error(
        "remaining connection slots are reserved for non-replication superuser connections",
      ),
      "busy",
    ],
    [
      "duplicate",
      {
        code: "23505",
        message: 'duplicate key value violates unique constraint "agents_name_key"',
      },
      "duplicate",
    ],
    [
      "bad value",
      { code: "22P02", message: 'invalid input syntax for type uuid: "abc"' },
      "invalid",
    ],
    // Crashes and dumps: the caller's fallback.
    ["crash", new TypeError("Cannot read properties of undefined (reading 'rows')"), "server"],
    ["not a function", new TypeError("data.map is not a function"), "server"],
    [
      "bad JSON",
      new SyntaxError("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON"),
      "server",
    ],
    ["HTML page", new Error("<!DOCTYPE html><html><body>502 Bad Gateway</body></html>"), "server"],
    ["stack", new Error("boom\n    at load (/app/server.js:12:5)"), "server"],
    [
      "other PostgREST code",
      { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
      "server",
    ],
    ["other SQLSTATE", { code: "XX000", message: "something internal" }, "server"],
    ["JSON blob", new Error('{"error":"internal","trace":"abc"}'), "server"],
    ["long dump", new Error("x".repeat(600)), "server"],
    ["empty", new Error(""), "server"],
    ["object", "[object Object]", "server"],
    ["DuckDB", new Error('Binder Error: Referenced column "x" not found'), "server"],
  ];
  for (const [name, err, kind] of cases) {
    it(name, () => {
      expect(errorKind(err)).toBe(kind);
      expect(isRawError(err)).toBe(true);
      const shown = userErrorMessage(err, FALLBACK);
      expect(shown).toBe(kind === "server" ? FALLBACK : KIND_TEXT[kind]);
    });
  }

  it("never shows the raw text it replaced", () => {
    for (const [, err] of cases) {
      const raw = err instanceof Error ? err.message : JSON.stringify(err);
      const shown = userErrorMessage(err, FALLBACK);
      for (const leak of [
        "relation",
        "permission denied",
        "PGRST",
        "TypeError",
        "DOCTYPE",
        "constraint",
        "JWT",
      ]) {
        if (raw.includes(leak)) expect(shown).not.toContain(leak);
      }
    }
  });

  it("reads the database's code even when the text says nothing known", () => {
    expect(errorKind({ code: "23505", message: "Key (name)=(Sales) already exists." })).toBe(
      "duplicate",
    );
    expect(errorKind({ code: "42501", message: "" })).toBe("permission");
    expect(errorKind({ code: "PGRST205", message: "no such thing" })).toBe("notSetUp");
    expect(errorKind({ code: "57014", message: "stopped" })).toBe("timeout");
  });

  it("falls back to a generic sentence when the caller gives none", () => {
    expect(userErrorMessage(new TypeError("x is not a function"))).toBe(GENERIC_ERROR_TEXT);
  });
});

describe("the app's own words are kept", () => {
  for (const text of [
    "Organisation-wide figures are available to superadmins only.",
    "You are not a member of any team yet.",
    "Could not check who you are just now. Nothing was done; try again in a moment.",
    "Choose a new password that is different from your current one",
    "This run timed out after 5 minutes.",
    "Too many tries. Wait a few minutes and try again",
    "Name is required",
  ]) {
    it(JSON.stringify(text), () => {
      expect(errorKind(new Error(text))).toBeNull();
      expect(userErrorMessage(new Error(text), FALLBACK)).toBe(text);
    });
  }

  it("keeps a worded refusal the app's own SQL raised (P0001)", () => {
    const e = { code: "P0001", message: "It is not in your trash" };
    expect(userErrorMessage(e, FALLBACK)).toBe("It is not in your trash");
  });

  it("keeps a validator's sentences", () => {
    const e = new ValidatorRefusal([
      { code: "too_small", path: ["name"], message: "Name is required" },
    ]);
    expect(userErrorMessage(e, FALLBACK)).toBe("Name is required");
    // The same issues as raw JSON, as the transport carries them.
    const json = new Error(
      JSON.stringify([{ code: "too_small", path: ["name"], message: "Name is required" }]),
    );
    expect(userErrorMessage(json, FALLBACK)).toBe("Name is required");
  });

  it("reads a plain string or a Supabase-style object", () => {
    expect(userErrorMessage("Pick a time range first.", FALLBACK)).toBe("Pick a time range first.");
    expect(userErrorMessage({ message: "Pick a time range first." }, FALLBACK)).toBe(
      "Pick a time range first.",
    );
  });

  it("is not fooled by a code named like an object property", () => {
    expect(errorKind({ code: "constructor", message: "Pick a time range first." })).toBeNull();
  });
});
