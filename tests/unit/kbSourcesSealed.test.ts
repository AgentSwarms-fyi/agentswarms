// Editing a knowledge base source keeps its stored credentials, which it
// opens and seals again under the editor's key (R494). A copy of someone
// else's credentials in the editor's own source was therefore laundered by an
// edit: opened, then saved as theirs (R560). It opens only as its owner's now.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ALICE = "00000000-0000-4000-8000-00000000a11c";
const BOB = "00000000-0000-4000-8000-000000000b0b";
const KB = "d0000000-0000-4000-8000-000000000001";
const SRC = "b0000000-0000-4000-8000-000000000001";

const h = vi.hoisted(() => ({
  fake: null as null | { client: { from: (t: string) => unknown } },
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: (
    _url: string,
    _key: string,
    opts?: { global?: { headers?: Record<string, string> } },
  ) => {
    const auth = opts?.global?.headers?.Authorization ?? "";
    const who = auth === "Bearer alice" ? ALICE : auth === "Bearer bob" ? BOB : null;
    return {
      auth: { getUser: async () => ({ data: { user: who ? { id: who } : null }, error: null }) },
      from: (t: string) => h.fake!.client.from(t),
    };
  },
}));

import {
  encryptJson,
  openEnvelope,
  __setKeyHierarchyForTests,
} from "@/utils/providers/crypto.server";
import { Route } from "@/routes/api/kb/sources";
import { fakePostgrest } from "../fixtures/fakePostgrest";
import { memoryKeyStore } from "../fixtures/keyStores";

type Handler = (a: { request: Request }) => Promise<Response>;
const POST = (Route as unknown as { options: { server: { handlers: { POST: Handler } } } }).options
  .server.handlers.POST;

const CONFIG = { site_url: "https://confluence.example.com", space_keys: ["ENG"] };
const edit = (who: string, extra: Record<string, unknown> = {}) =>
  POST({
    request: new Request("http://app.test/api/kb/sources", {
      method: "POST",
      headers: { Authorization: `Bearer ${who}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "upsert",
        source_id: SRC,
        knowledge_base_id: KB,
        kind: "confluence",
        label: "Wiki",
        config: CONFIG,
        ...extra,
      }),
    }),
  });

beforeEach(() => {
  process.env.PROVIDER_CREDS_SECRET = "f".repeat(64);
  process.env.DATA_KEY_CACHE_SECONDS = "0";
  process.env.SUPABASE_URL = "https://db.example.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "svc";
  __setKeyHierarchyForTests(memoryKeyStore().store);
});
afterEach(() => {
  __setKeyHierarchyForTests(null);
  delete process.env.DATA_KEY_CACHE_SECONDS;
});

async function seed(owner: string, sealedFor: string) {
  const credentials = await encryptJson({ token: "alice-confluence-token" }, { owner: sealedFor });
  h.fake = fakePostgrest({
    knowledge_bases: [{ id: KB, user_id: owner, name: "Docs" }],
    kb_sources: [
      {
        id: SRC,
        knowledge_base_id: KB,
        user_id: owner,
        kind: "confluence",
        label: "Wiki",
        config: CONFIG,
        credentials,
      },
    ],
  }) as never;
  return (h.fake as unknown as ReturnType<typeof fakePostgrest>).tables.kb_sources[0];
}

describe("editing a knowledge base source", () => {
  it("keeps the owner's own stored credentials, as before", async () => {
    const row = await seed(ALICE, ALICE);
    const res = await edit("alice", { label: "Team wiki" });
    expect(res.status).toBe(200);
    expect(await openEnvelope(row.credentials as never, { owner: ALICE })).toEqual({
      token: "alice-confluence-token",
    });
  });

  it("does not launder a copy of someone else's credentials into the editor's own", async () => {
    // Bob's source holds an envelope sealed for Alice.
    const row = await seed(BOB, ALICE);
    const res = await edit("bob");
    expect(res.status).toBe(400);
    // Still Alice's envelope, which opens for nobody in Bob's row.
    await expect(openEnvelope(row.credentials as never, { owner: BOB })).rejects.toThrow();

    // A token of his own saves as his, with nothing of Alice's merged in.
    const fresh = await edit("bob", { credentials: { token: "bob-token" } });
    expect(fresh.status).toBe(200);
    expect(await openEnvelope(row.credentials as never, { owner: BOB })).toEqual({
      token: "bob-token",
    });
  });
});
