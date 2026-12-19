// A connected schema registry (round 2): how its schemas are named on the
// page, what address is accepted, what the app's own address passes on to
// it, and the guards around its connection.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  connectedSchemaKey,
  connectedVersionId,
  parseConnectedVersionId,
  parseSchemaKey,
} from "@/utils/schemaRegistry/keys";
import {
  cleanRegistryUrl,
  connectedPassThrough,
  passedQuery,
  RemoteRefusal,
} from "@/utils/schemaRegistry/remoteRules";

const rd = (p: string) => readFileSync(p, "utf8");
const REG = "8909d572-2731-4ba0-9ad3-4b87ae282571";

describe("schema keys", () => {
  it("a kept schema is its id; a connected one is the registry and the subject", () => {
    expect(parseSchemaKey(REG)).toEqual({ kind: "builtin", id: REG });
    expect(parseSchemaKey(connectedSchemaKey(REG, "orders-value"))).toEqual({
      kind: "connected",
      registryId: REG,
      subject: "orders-value",
    });
  });

  it("keeps a subject whole, colons, slashes and contexts included", () => {
    for (const subject of [":.team:orders-value", "a/b", "x:y:z", "naïve subject"]) {
      expect(parseSchemaKey(connectedSchemaKey(REG, subject))).toEqual({
        kind: "connected",
        registryId: REG,
        subject,
      });
    }
  });

  it("refuses what is neither", () => {
    for (const k of ["", "orders-value", `${REG}:`, `${REG}x orders`, `not-a-uuid:orders`]) {
      expect(parseSchemaKey(k)).toBeNull();
    }
  });

  it("names a connected version by its number", () => {
    expect(parseConnectedVersionId(connectedVersionId(12))).toBe(12);
    expect(parseConnectedVersionId("12")).toBeNull();
    expect(parseConnectedVersionId(REG)).toBeNull();
  });
});

describe("a connected registry's address", () => {
  it("takes http(s) base addresses, without a trailing slash", () => {
    expect(cleanRegistryUrl(" http://sr-registry.local:8081/ ")).toBe(
      "http://sr-registry.local:8081",
    );
    expect(cleanRegistryUrl("https://psrc-1.example.com/registry")).toBe(
      "https://psrc-1.example.com/registry",
    );
  });

  it("refuses credentials in it, queries, other schemes and spaces", () => {
    for (const bad of [
      "https://user:pass@registry.example.com",
      "https://registry.example.com/?x=1",
      "ftp://registry.example.com",
      "registry.example.com",
      "https://registry .example.com",
    ]) {
      expect(() => cleanRegistryUrl(bad)).toThrow(RemoteRefusal);
    }
  });
});

describe("the app's address for a connected registry", () => {
  const p = (path: string) => path.split("/").filter(Boolean);

  it("passes on the reads serializers, deserializers and runs make", () => {
    for (const path of [
      "",
      "schemas/ids/7",
      "schemas/ids/7/schema",
      "schemas/ids/7/versions",
      "schemas/ids/7/subjects",
      "schemas/types",
      "subjects",
      "subjects/orders-value/versions",
      "subjects/orders-value/versions/latest",
      "subjects/orders-value/versions/3/schema",
      "subjects/orders-value/versions/3/referencedby",
      "config",
      "config/orders-value",
      "mode",
    ]) {
      expect(connectedPassThrough("GET", p(path)), path).toBe(true);
    }
  });

  it("passes on the two lookups that keep nothing", () => {
    expect(connectedPassThrough("POST", ["subjects", "orders-value"])).toBe(true);
    expect(
      connectedPassThrough("POST", ["compatibility", "subjects", "orders-value", "versions"]),
    ).toBe(true);
    expect(
      connectedPassThrough("POST", [
        "compatibility",
        "subjects",
        "orders-value",
        "versions",
        "latest",
      ]),
    ).toBe(true);
  });

  it("refuses registering, configuring, deleting and anything else", () => {
    expect(connectedPassThrough("POST", ["subjects", "orders-value", "versions"])).toBe(false);
    expect(connectedPassThrough("PUT", ["config", "orders-value"])).toBe(false);
    expect(connectedPassThrough("PUT", ["mode"])).toBe(false);
    expect(connectedPassThrough("DELETE", ["subjects", "orders-value"])).toBe(false);
    expect(connectedPassThrough("DELETE", ["subjects", "orders-value", "versions", "1"])).toBe(
      false,
    );
    expect(connectedPassThrough("GET", ["exporters"])).toBe(false);
    expect(connectedPassThrough("GET", ["contexts"])).toBe(false);
    expect(connectedPassThrough("GET", ["schemas", "ids", "x"])).toBe(false);
  });

  it("matches a subject holding a slash as one segment", () => {
    expect(connectedPassThrough("GET", ["subjects", "a/b", "versions", "latest"])).toBe(true);
    expect(connectedPassThrough("POST", ["subjects", "a/b"])).toBe(true);
    expect(connectedPassThrough("POST", ["subjects", "a/versions"])).toBe(true);
  });

  it("sends on only the protocol's own query keys", () => {
    const q = passedQuery(
      new URLSearchParams("deleted=true&verbose=true&access_token=x&apikey=y&normalize=false"),
    );
    expect([...q.keys()].sort()).toEqual(["deleted", "normalize", "verbose"]);
  });
});

describe("guards around a connection", () => {
  const migration = rd("supabase/migrations/20261231050000_schema_registry_connections.sql");

  it("keeps the connection where only the server reads it", () => {
    expect(migration).toContain(
      "ALTER TABLE public.schema_registry_connections ENABLE ROW LEVEL SECURITY;",
    );
    expect(migration).toContain(
      "REVOKE ALL ON public.schema_registry_connections FROM anon, authenticated;",
    );
    expect(migration).not.toMatch(/CREATE POLICY[^;]*schema_registry_connections/);
    expect(migration).toContain("CHECK (kind IN ('builtin', 'connected'))");
  });

  it("holds the app's own calls to the runs' egress rule", () => {
    const remote = rd("src/utils/schemaRegistry/remote.server.ts");
    expect(remote).toContain("if (!(await reachableByRuns(host)))");
    expect(remote).toContain("assertPublicUrl(base, { allowPrivate: true })");
    expect(remote.indexOf("reachableByRuns(host)")).toBeLessThan(remote.indexOf("safeFetch("));
  });

  it("gives secret names to the owner alone, and never their values", () => {
    const view = rd("src/utils/schemaRegistry/connected.server.ts");
    expect(view).toContain('username_secret: own ? conn.username_secret : ""');
    expect(view).toContain('password_secret: own ? conn.password_secret : ""');
    expect(view).toContain('token_secret: own ? conn.token_secret : ""');
    expect(view).not.toMatch(/secretValue|resolveSecretRefs/);
  });

  it("answers a connected registry's API calls by passing them on, before anything kept here", () => {
    const api = rd("src/utils/schemaRegistry/api.server.ts");
    const pass = api.indexOf('if (registry.kind === "connected")');
    expect(pass).toBeGreaterThan(api.indexOf("const caller = await authenticate(request);"));
    expect(pass).toBeLessThan(api.indexOf("const needWrite"));
    expect(api).toContain(
      "return await proxyConnectedRequest(request, registry.id, registry.user_id, parts);",
    );
  });

  it("says why a version is refused in the app's own words, beside the registry's", () => {
    const view = rd("src/utils/schemaRegistry/connected.server.ts");
    expect(view).toContain("const saysTheRegistry = (m: string) => `The registry says: ${m}`;");
    expect(view).toContain("...(await reasons()), ...r.messages.map(saysTheRegistry)");
    // "Checked against the newest only" is said only where the mode names more.
    expect(view).toContain('v.against === "latest" && mode.endsWith("_TRANSITIVE")');
  });

  it("changes a connected registry only when its owner allows it from here", () => {
    const fns = rd("src/utils/schemaRegistry.functions.ts");
    expect(fns.match(/conn\?\.allow_writes/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    // A new address or sign-in is reached before it is kept.
    expect(fns).toContain("const p = await probeConnection(userId, c);");
  });
});
