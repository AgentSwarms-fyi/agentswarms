// A sealed value opens only in its owner's rows, and never leaves the server (R560).
//
// A JSON envelope ({ciphertext, iv, kid}) carries nothing that ties it to the
// row it was written into, and the server opened one under whichever user key
// its `kid` named. Someone a secret, a catalog source or a knowledge base is
// shared with could read its envelope (the row came with it), put it in a row
// of their own, and have the server open it there: a shared secret, which they
// may use but never see, resolved into their own sandbox as if it were theirs.
//
// These tests use the real AES-GCM and the real key hierarchy over an
// in-memory key store, and a fake PostgREST whose signed-in role refuses the
// sealed columns as migration 20261214000000 has the database do.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ALICE = "00000000-0000-4000-8000-00000000a11c";
const BOB = "00000000-0000-4000-8000-000000000b0b";

const h = vi.hoisted(() => ({
  fake: null as null | {
    client: { from: (t: string) => unknown };
    signedIn: { from: (t: string) => unknown };
  },
  granted: new Set<string>(),
  crawled: [] as Array<{ userId: string; source: Record<string, unknown> }>,
  redeemed: null as unknown,
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (i: unknown) => unknown = (i) => i;
    const b = {
      validator: (v: (i: unknown) => unknown) => ((validate = v), b),
      handler: (fn: (a: { data: unknown }) => unknown) => (opts: { data: unknown }) =>
        fn({ data: validate(opts.data) }),
    };
    return b;
  },
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (t: string) => h.fake!.client.from(t),
    rpc: async (fn: string, args: { rtype: string; rid: string; uid: string }) => {
      if (fn === "redeem_notebook_bootstrap") return { data: h.redeemed, error: null };
      if (fn !== "has_resource_access") throw new Error(`unexpected rpc ${fn}`);
      return { data: h.granted.has(`${args.rtype}:${args.rid}:${args.uid}`), error: null };
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: null } } }) } },
  },
}));
// The browser's role, as a server function's user client: it may not touch a
// sealed column.
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: async (token: string) =>
        token === "alice-token"
          ? { data: { user: { id: ALICE } }, error: null }
          : token === "bob-token"
            ? { data: { user: { id: BOB } }, error: null }
            : { data: { user: null }, error: { message: "invalid JWT" } },
    },
    from: (t: string) => h.fake!.signedIn.from(t),
  }),
}));
vi.mock("@/utils/audit.server", () => ({ auditEvent: () => {} }));
vi.mock("@/utils/catalog/crawler.server", async (original) => ({
  ...(await original<typeof import("@/utils/catalog/crawler.server")>()),
  // No network: the catalog's own connectivity test and crawl.
  testIcebergCatalog: async () => {},
  runCrawl: async (userId: string, source: Record<string, unknown>) => {
    h.crawled.push({ userId, source });
    return { assets: 0, columns: 0, sampled: 0, duration_ms: 0 };
  },
}));

import {
  encryptJson,
  keyHierarchy,
  openEnvelope,
  SealedForAnotherAccount,
  __setKeyHierarchyForTests,
} from "@/utils/providers/crypto.server";
import { resolveSecretRefs } from "@/utils/secrets.server";
import {
  loadGlueConfig,
  loadIcebergConfig,
  loadStorageConfig,
  type CatalogSourceRow,
} from "@/utils/catalog/crawler.server";
import { syncKbSource } from "@/utils/kb/sync.server";
import { createSecret, deleteSecret, listSecrets, updateSecret } from "@/utils/secrets.functions";
import { catalogCrawlSource, catalogCreateSource } from "@/utils/catalog.functions";
import { reEncryptDeep, writeKeyFor } from "@/utils/providers/crypto.server";
import { resolveMcpAuthToken } from "@/lib/mcp/auth.server";
import { storedGitToken } from "@/utils/git/token.server";
import { encryptedSecretFields, encryptedSecretName } from "@/utils/credentialRefs.server";
import { readViewerSecret } from "@/utils/embedViewer.server";
import { resolveIntegrationConfig } from "@/utils/providers/integrationConfig.server";
import { slackBotToken, slackSigningSecret } from "@/utils/channels/slack.server";
import { teamsAppPassword } from "@/utils/channels/teams.server";
import { loadWarehouseConnection } from "@/utils/warehouse/connections.server";
import { loadWritableConnection } from "@/utils/saas/write.server";
import { redeemBootstrap } from "@/utils/notebookRuntime/bootstrap.server";
import { execFileSync } from "node:child_process";
import { fakePostgrest } from "../fixtures/fakePostgrest";
import { memoryKeyStore } from "../fixtures/keyStores";

const C1 = "c0000000-0000-4000-8000-000000000001";
const SEALED = { user_secrets: "value", catalog_sources: "credentials", kb_sources: "credentials" };
type Fake = ReturnType<typeof fakePostgrest>;
let fake: Fake;
const use = (seed: Parameters<typeof fakePostgrest>[0]) => {
  fake = fakePostgrest(seed, { sealed: SEALED });
  h.fake = fake as never;
  return fake;
};

beforeEach(() => {
  process.env.PROVIDER_CREDS_SECRET = "e".repeat(64);
  process.env.DATA_KEY_CACHE_SECONDS = "0";
  process.env.SUPABASE_URL = "https://db.example.test";
  process.env.SUPABASE_PUBLISHABLE_KEY = "pk";
  __setKeyHierarchyForTests(memoryKeyStore().store);
  h.granted = new Set();
  h.crawled = [];
});
afterEach(() => {
  __setKeyHierarchyForTests(null);
  delete process.env.DATA_KEY_CACHE_SECONDS;
});

const ok = <T>(r: T): Exclude<T, { ok: false }> => {
  const v = r as { ok: boolean; error?: string };
  if (!v.ok) throw new Error(`expected ok: ${v.error}`);
  return r as Exclude<T, { ok: false }>;
};

describe("openEnvelope", () => {
  it("opens a value in its owner's row and refuses it in anyone else's", async () => {
    const blob = await encryptJson({ token: "t" }, { owner: ALICE });
    expect(await openEnvelope(blob, { owner: ALICE })).toEqual({ token: "t" });
    await expect(openEnvelope(blob, { owner: BOB })).rejects.toThrow(SealedForAnotherAccount);
    // A row nobody owns (a sample) holds no user's value either.
    await expect(openEnvelope(blob, { owner: null })).rejects.toThrow(SealedForAnotherAccount);
  });

  it("still opens a value under the deployment's key, which has no owner to check", async () => {
    const blob = await encryptJson({ token: "legacy" }, { owner: null });
    expect(await openEnvelope(blob, { owner: BOB })).toEqual({ token: "legacy" });
  });

  it("keeps refusing once the key is cached, and the message names no one", async () => {
    process.env.DATA_KEY_CACHE_SECONDS = "60";
    keyHierarchy().forgetAll();
    const blob = await encryptJson("x", { owner: ALICE });
    expect(await openEnvelope(blob, { owner: ALICE })).toBe("x");
    const err = await openEnvelope(blob, { owner: BOB }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(SealedForAnotherAccount);
    expect((err as Error).message).not.toContain(ALICE);
    expect((err as Error).message).not.toContain(BOB);
  });

  it("knows the owner of a key made by a save, not only of one read back", async () => {
    // writeKey makes Alice's key; nothing reads it back from the store first.
    const blob = await encryptJson("fresh", { owner: ALICE });
    process.env.DATA_KEY_CACHE_SECONDS = "60";
    // The cached key is the one the save made: it must name Alice.
    expect(await openEnvelope(blob, { owner: ALICE })).toBe("fresh");
    await expect(openEnvelope(blob, { owner: BOB })).rejects.toThrow(SealedForAnotherAccount);
  });
});

describe("a secret's envelope copied into someone else's secret", () => {
  it("does not resolve for them, though their own secrets still do", async () => {
    const alices = await encryptJson("alice-database-password", { owner: ALICE });
    const bobs = await encryptJson("bob-own-token", { owner: BOB });
    use({
      user_secrets: [
        { id: "s-alice", user_id: ALICE, name: "WAREHOUSE", value: alices, allowed_hosts: [] },
        // Bob read Alice's envelope (the secret is shared with him) and saved
        // it as a secret of his own.
        { id: "s-copy", user_id: BOB, name: "COPY", value: alices, allowed_hosts: [] },
        { id: "s-bob", user_id: BOB, name: "MINE", value: bobs, allowed_hosts: [] },
      ],
    });
    h.granted.add(`secret:s-alice:${BOB}`);

    await expect(resolveSecretRefs(BOB, "KEY={{secret:COPY}}")).rejects.toThrow(
      SealedForAnotherAccount,
    );
    expect(await resolveSecretRefs(BOB, "KEY={{secret:MINE}}")).toBe("KEY=bob-own-token");
    expect(await resolveSecretRefs(ALICE, "{{secret:WAREHOUSE}}")).toBe("alice-database-password");
  });

  it("still lets a colleague use a secret shared with them, toward a host its owner allowed", async () => {
    const alices = await encryptJson("alice-api-key", { owner: ALICE });
    use({
      user_secrets: [
        {
          id: "s-alice",
          user_id: ALICE,
          name: "API",
          value: alices,
          allowed_hosts: ["api.example.com"],
        },
      ],
    });
    h.granted.add(`secret:s-alice:${BOB}`);
    expect(
      await resolveSecretRefs(BOB, "{{secret:API}}", { sendTo: ["https://api.example.com/v1"] }),
    ).toBe("alice-api-key");
  });
});

describe("a catalog source's credentials copied into someone else's source", () => {
  const source = (owner: string, credentials: unknown, config: unknown = {}) =>
    ({
      id: C1,
      user_id: owner,
      name: "lake",
      kind: "object_storage",
      config,
      credentials,
    }) as unknown as CatalogSourceRow;

  it("do not open for a bucket, an Iceberg catalog or a Glue catalog", async () => {
    use({});
    const keys = await encryptJson(
      {
        provider: "minio",
        region: "us-east-1",
        bucket: "b",
        access_key_id: "AK",
        secret_access_key: "SK",
      },
      { owner: ALICE },
    );
    expect((await loadStorageConfig(ALICE, source(ALICE, keys))).access_key_id).toBe("AK");
    await expect(loadStorageConfig(BOB, source(BOB, keys))).rejects.toThrow(
      SealedForAnotherAccount,
    );
    // Whoever the load is for, the source's own owner decides.
    await expect(loadStorageConfig(ALICE, source(BOB, keys))).rejects.toThrow(
      SealedForAnotherAccount,
    );

    const token = await encryptJson({ token: "iceberg-token" }, { owner: ALICE });
    const iceberg = source(ALICE, token, { uri: "https://iceberg.example.com" });
    expect((await loadIcebergConfig(iceberg)).token).toBe("iceberg-token");
    await expect(
      loadIcebergConfig(source(BOB, token, { uri: "https://iceberg.example.com" })),
    ).rejects.toThrow(SealedForAnotherAccount);

    const glue = await encryptJson(
      { access_key_id: "GA", secret_access_key: "GS" },
      { owner: ALICE },
    );
    expect((await loadGlueConfig(source(ALICE, glue, { region: "eu-west-1" }))).access_key_id).toBe(
      "GA",
    );
    await expect(loadGlueConfig(source(BOB, glue, { region: "eu-west-1" }))).rejects.toThrow(
      SealedForAnotherAccount,
    );
  });
});

describe("a knowledge base source's credentials copied into someone else's source", () => {
  it("fail the sync with the reason, and fetch nothing", async () => {
    const creds = await encryptJson({ email: "a@example.com", api_token: "t" }, { owner: ALICE });
    const f = use({
      kb_sources: [
        {
          id: "k-copy",
          user_id: BOB,
          knowledge_base_id: "kb-bob",
          kind: "confluence",
          label: "Wiki copy",
          config: { base_url: "https://wiki.example.com" },
          credentials: creds,
          access_scope: "owner",
        },
      ],
    });
    const fetched = vi.spyOn(globalThis, "fetch");
    const out = await syncKbSource(f.client as never, f.tables.kb_sources[0] as never);
    expect(out.ok).toBe(false);
    expect((out as { error: string }).error).toBe(new SealedForAnotherAccount().message);
    expect(f.tables.kb_sources[0].status).toBe("error");
    expect(fetched).not.toHaveBeenCalled();
    fetched.mockRestore();
  });
});

describe("the Secrets page's server functions", () => {
  it("save a value only as the caller's, through the server, and list without it", async () => {
    const f = use({ user_secrets: [] });
    const { id } = ok(
      await createSecret({ data: { access_token: "alice-token", name: "TOKEN", value: "v1" } }),
    );
    const row = f.tables.user_secrets.find((r) => r.id === id)!;
    expect(row.user_id).toBe(ALICE);
    expect(await openEnvelope(row.value as never, { owner: ALICE })).toBe("v1");

    // Listed through the signed-in role, which refuses `value` and `*`.
    const listed = ok(await listSecrets({ data: { access_token: "alice-token" } }));
    expect(listed.secrets.map((s) => s.name)).toEqual(["TOKEN"]);

    ok(await updateSecret({ data: { access_token: "alice-token", secret_id: id, value: "v2" } }));
    expect(await openEnvelope(row.value as never, { owner: ALICE })).toBe("v2");
  });

  it("let nobody but the owner change a secret, now that the write bypasses RLS", async () => {
    const f = use({ user_secrets: [] });
    const { id } = ok(
      await createSecret({ data: { access_token: "alice-token", name: "TOKEN", value: "v1" } }),
    );
    h.granted.add(`secret:${id}:${BOB}`);
    const res = await updateSecret({
      data: { access_token: "bob-token", secret_id: id, value: "bob-chose-this" },
    });
    expect(res.ok).toBe(false);
    const row = f.tables.user_secrets.find((r) => r.id === id)!;
    expect(await openEnvelope(row.value as never, { owner: ALICE })).toBe("v1");
    ok(await deleteSecret({ data: { access_token: "alice-token", secret_id: id } }));
    expect(f.tables.user_secrets).toHaveLength(0);
  });
});

describe("the catalog's server functions", () => {
  it("save a source's credentials as its owner's, through the server", async () => {
    const f = use({ catalog_sources: [] });
    const { source_id } = ok(
      await catalogCreateSource({
        data: {
          access_token: "alice-token",
          name: "iceberg",
          kind: "iceberg_rest",
          iceberg: { uri: "https://iceberg.example.com", token: "bearer-1" },
        },
      }),
    );
    const row = f.tables.catalog_sources.find((r) => r.id === source_id)!;
    expect(row.user_id).toBe(ALICE);
    expect((await loadIcebergConfig(row as never)).token).toBe("bearer-1");
  });

  it("crawl only the owner's source, with its credentials read by the server", async () => {
    const keys = await encryptJson({ token: "t" }, { owner: ALICE });
    use({
      catalog_sources: [
        {
          id: C1,
          user_id: ALICE,
          name: "lake",
          kind: "iceberg_rest",
          status: "ready",
          credentials: keys,
        },
      ],
    });
    h.granted.add(`catalog_source:${C1}:${BOB}`);
    ok(await catalogCrawlSource({ data: { access_token: "alice-token", source_id: C1 } }));
    expect(h.crawled).toHaveLength(1);
    expect(h.crawled[0].userId).toBe(ALICE);
    expect(h.crawled[0].source.credentials).toEqual(keys);

    const bob = await catalogCrawlSource({ data: { access_token: "bob-token", source_id: C1 } });
    expect(bob).toEqual({ ok: false, error: "Only the owner can re-crawl a shared source" });
    expect(h.crawled).toHaveLength(1);
  });
});

describe("the tables only their owner reads", () => {
  // Nothing lets anyone else read these envelopes, so a copy would have to
  // come from elsewhere. If one did, it still opens for no one but its owner.
  const pair = async (value: unknown) => ({
    alices: await encryptJson(value, { owner: ALICE }),
    bobs: await encryptJson(value, { owner: BOB }),
  });

  it("an MCP server's token, a Git token and the secret names a form shows", async () => {
    const t = await pair("mcp-token");
    expect(await resolveMcpAuthToken({ user_id: BOB, auth_token_enc: t.bobs })).toBe("mcp-token");
    expect(await resolveMcpAuthToken({ user_id: BOB, auth_token_enc: t.alices })).toBeNull();

    const g = await pair({ token: "ghp-value" });
    expect(await storedGitToken(g.bobs, BOB)).toBe("ghp-value");
    await expect(storedGitToken(g.alices, BOB)).rejects.toThrow(SealedForAnotherAccount);

    const n = await pair({ token: "{{secret:GH}}", key: "raw" });
    expect(await encryptedSecretName(n.bobs, "token", BOB)).toBe("GH");
    expect(await encryptedSecretName(n.alices, "token", BOB)).toBeNull();
    expect(await encryptedSecretFields(n.bobs, BOB)).toEqual({
      secrets: { token: "GH" },
      raw: ["key"],
    });
    expect(await encryptedSecretFields(n.alices, BOB)).toEqual({ secrets: {}, raw: [] });
  });

  it("an embed key's viewer secret and an integration's key", async () => {
    const v = await pair("evs_secret");
    expect(await readViewerSecret(v.bobs, BOB)).toBe("evs_secret");
    expect(await readViewerSecret(v.alices, BOB)).toBeNull();

    const k = await pair("gateway-key");
    const own = await resolveIntegrationConfig(BOB, "llm_gateway", { api_key_enc: k.bobs });
    expect(own.api_key).toBe("gateway-key");
    const copy = await resolveIntegrationConfig(BOB, "llm_gateway", { api_key_enc: k.alices });
    expect(copy.api_key).toBeUndefined();
  });

  it("a Slack workspace's secrets and a Teams bot's password", async () => {
    const sig = await pair({ secret: "sig" });
    const tok = await pair({ token: "xoxb" });
    const row = (enc: unknown, bot: unknown) =>
      ({ user_id: BOB, signing_secret_enc: enc, bot_token_enc: bot }) as never;
    expect(await slackSigningSecret(row(sig.bobs, tok.bobs))).toBe("sig");
    expect(await slackBotToken(row(sig.bobs, tok.bobs))).toBe("xoxb");
    expect(await slackSigningSecret(row(sig.alices, tok.alices))).toBeNull();
    expect(await slackBotToken(row(sig.alices, tok.alices))).toBeNull();

    const pw = await pair({ password: "teams-pw" });
    const bot = (enc: unknown) => ({ user_id: BOB, app_id: "app", app_password_enc: enc }) as never;
    expect(await teamsAppPassword(bot(pw.bobs))).toBe("teams-pw");
    expect(await teamsAppPassword(bot(pw.alices))).toBeNull();
  });

  it("a warehouse connection and a SaaS connection, as their owner's whoever loads them", async () => {
    const w = await pair({ provider: "postgres", host: "db.example.com", password: "pw" });
    const s = await pair({ provider: "stripe", api_key: "sk" });
    const f = use({
      data_warehouse_connections: [
        {
          id: "w-own",
          name: "own",
          provider: "postgres",
          credentials: w.bobs,
          is_active: true,
          user_id: BOB,
        },
        {
          id: "w-copy",
          name: "copy",
          provider: "postgres",
          credentials: w.alices,
          is_active: true,
          user_id: BOB,
        },
      ],
      saas_connections: [
        { id: "s-own", name: "own", config: s.bobs, is_active: true, user_id: BOB },
        { id: "s-copy", name: "copy", config: s.alices, is_active: true, user_id: BOB },
      ],
    });
    const own = await loadWarehouseConnection(f.client as never, { connectionId: "w-own" }, BOB);
    expect((own.config as { host?: string }).host).toBe("db.example.com");
    await expect(
      loadWarehouseConnection(f.client as never, { connectionId: "w-copy" }, BOB),
    ).rejects.toThrow(SealedForAnotherAccount);

    expect((await loadWritableConnection(BOB, "s-own")).config).toMatchObject({ api_key: "sk" });
    await expect(loadWritableConnection(BOB, "s-copy")).rejects.toThrow(SealedForAnotherAccount);
  });

  it("a sandbox's environment, as its session's owner's", async () => {
    const env = await pair({ KG_AUTH_TOKEN: "t" });
    use({ notebook_runtime_sessions: [{ id: "sess-1", user_id: BOB }] });
    const nonce = "n".repeat(43);
    h.redeemed = env.bobs;
    expect(await redeemBootstrap("sess-1", nonce)).toEqual({ KG_AUTH_TOKEN: "t" });
    h.redeemed = env.alices;
    await expect(redeemBootstrap("sess-1", nonce)).rejects.toThrow(SealedForAnotherAccount);
  });

  it("a key rotation leaves a copy where it is, and moves the owner's own values", async () => {
    // Bob's row holds a copy of Alice's value and one of his own, on the
    // deployment's key. Rotation moves only his.
    const copy = await encryptJson("alice-value", { owner: ALICE });
    const legacy = await encryptJson("bob-value", { owner: null });
    const bobKey = await writeKeyFor(BOB);
    const out = await reEncryptDeep({ copy, legacy }, { target: async () => bobKey, owner: BOB });
    expect(out.failed).toBe(1);
    expect(out.migrated).toBe(1);
    expect(out.value.copy).toEqual(copy);
    expect(out.value.legacy.kid).toBe(bobKey.kid);
    expect(await openEnvelope(out.value.legacy, { owner: BOB })).toBe("bob-value");
    await expect(openEnvelope(out.value.copy, { owner: BOB })).rejects.toThrow(
      SealedForAnotherAccount,
    );
  });
});

describe("every value read from a row", () => {
  it("is opened through openEnvelope, with its row's owner", () => {
    // decryptJson opens whatever its key id names; outside the crypto module
    // nothing may call it (R560).
    const hits = execFileSync("git", ["grep", "-n", "decryptJson", "--", "src"], {
      encoding: "utf8",
    })
      .split("\n")
      .filter((l) => l && !l.startsWith("src/utils/providers/crypto.server.ts:"));
    expect(hits).toEqual([]);
  });
});
