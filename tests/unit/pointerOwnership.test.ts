// A row may point only at what its owner may use (R561).
//
// Each of these rows is one its owner may write straight through the database
// API, pointer columns included. The server reads with the service role, where
// row-level security is off, so following a pointer someone else wrote would
// reach someone else's row: their MCP server, their model version, their
// Slack workspace, their feature store. Migration 20261215000000 refuses such
// writes; these hold the server to the same rule for rows already written.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const ALICE = "00000000-0000-4000-8000-00000000a11c";
const BOB = "00000000-0000-4000-8000-000000000b0b";
const id = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;

const h = vi.hoisted(() => ({
  fake: null as null | { client: { from: (t: string) => unknown } },
  dropped: [] as string[],
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (i: unknown) => unknown = (i) => i;
    const b = {
      validator: (v: (i: unknown) => unknown) => ((validate = v), b),
      middleware: () => b,
      handler: (fn: (a: { data: unknown }) => unknown) => (opts: { data: unknown }) =>
        fn({ data: validate(opts.data) }),
    };
    return b;
  },
}));
const who = (token: string) => (token === "alice" ? ALICE : token === "bob" ? BOB : null);
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (t: string) => h.fake!.client.from(t),
    auth: {
      getUser: async (token: string) => {
        const u = who(token);
        return u
          ? { data: { user: { id: u } }, error: null }
          : { data: { user: null }, error: { message: "no" } };
      },
    },
  },
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: async (token: string) => {
        const u = who(token);
        return u
          ? { data: { user: { id: u } }, error: null }
          : { data: { user: null }, error: { message: "no" } };
      },
    },
    from: (t: string) => h.fake!.client.from(t),
  }),
}));
vi.mock("@/utils/featureStore/online.server", async (original) => ({
  ...(await original<typeof import("@/utils/featureStore/online.server")>()),
  dropView: async (viewId: string) => {
    h.dropped.push(viewId);
  },
}));
vi.mock("@/utils/audit.server", () => ({ auditEvent: () => {} }));

import { pickVersion } from "@/utils/ml/api.server";
import { applyPromotion } from "@/utils/ml/promote.server";
import { slackRoutesFor } from "@/utils/channels/slack.server";
import { saveSlackRoute } from "@/utils/slack.functions";
import { featureViewDelete } from "@/utils/featureViews.functions";
import { keyedModelViews } from "@/utils/featureViews/keyed.server";
import { fakePostgrest } from "../fixtures/fakePostgrest";

const M_ALICE = id(1);
const M_BOB = id(2);
const V_ALICE = id(11);
const V_BOB_OLD = id(12);
const V_BOB_NEW = id(13);

beforeEach(() => {
  h.dropped = [];
  process.env.SUPABASE_URL = "https://db.example.test";
  process.env.SUPABASE_PUBLISHABLE_KEY = "pk";
});

describe("a model's production pointer", () => {
  beforeEach(() => {
    h.fake = fakePostgrest({
      ml_model_versions: [
        {
          id: V_ALICE,
          model_id: M_ALICE,
          user_id: ALICE,
          version: 1,
          status: "ready",
          stage: "production",
        },
        {
          id: V_BOB_OLD,
          model_id: M_BOB,
          user_id: BOB,
          version: 1,
          status: "ready",
          stage: "production",
        },
        {
          id: V_BOB_NEW,
          model_id: M_BOB,
          user_id: BOB,
          version: 2,
          status: "ready",
          stage: "candidate",
        },
      ],
      ml_models: [
        { id: M_ALICE, user_id: ALICE, production_version_id: V_ALICE },
        // Bob wrote Alice's version into his own model's pointer.
        { id: M_BOB, user_id: BOB, production_version_id: V_ALICE },
      ],
    }) as never;
  });

  it("serves only one of the model's own versions", async () => {
    expect((await pickVersion(M_ALICE, undefined, V_ALICE))?.id).toBe(V_ALICE);
    await expect(pickVersion(M_BOB, undefined, V_ALICE)).rejects.toThrow(
      /production version could not be found/,
    );
  });

  it("archives only the model's own previous version on promotion", async () => {
    const fake = h.fake as unknown as ReturnType<typeof fakePostgrest>;
    // Copies, as the server reads them: the table's own row would change under
    // the call when the pointer moves, and the archive step would never run.
    const model = { ...fake.tables.ml_models.find((m) => m.id === M_BOB)! };
    const version = { ...fake.tables.ml_model_versions.find((v) => v.id === V_BOB_NEW)! };
    const out = await applyPromotion(model as never, version as never, "production", BOB);
    expect(out.ok).toBe(true);
    expect(fake.tables.ml_model_versions.find((v) => v.id === V_ALICE)!.stage).toBe("production");
  });
});

describe("a Slack command route", () => {
  const WS_ALICE = id(21);
  const WS_BOB = id(22);
  const AGENT_BOB = id(31);
  beforeEach(() => {
    h.fake = fakePostgrest({
      slack_workspaces: [
        { id: WS_ALICE, user_id: ALICE },
        { id: WS_BOB, user_id: BOB },
      ],
      agents: [{ id: AGENT_BOB, user_id: BOB }],
      ai_analysts: [],
      slack_command_routes: [
        {
          id: id(41),
          user_id: ALICE,
          workspace_id: WS_ALICE,
          command: "/ask",
          target_type: "agent",
          target_id: id(32),
          is_active: true,
        },
        // Bob's row, written into Alice's workspace.
        {
          id: id(42),
          user_id: BOB,
          workspace_id: WS_ALICE,
          command: "/sales",
          target_type: "agent",
          target_id: AGENT_BOB,
          is_active: true,
        },
      ],
    }) as never;
  });

  it("is saved only into a workspace its owner connected", async () => {
    const save = (workspace_id: string) =>
      saveSlackRoute({
        data: {
          access_token: "bob",
          workspace_id,
          command: "/report",
          target_type: "agent",
          target_id: AGENT_BOB,
        },
      });
    await expect(save(WS_ALICE)).rejects.toThrow("Pick a Slack workspace you connected.");
    await expect(save(WS_BOB)).resolves.toMatchObject({ id: expect.any(String) });
  });

  it("is read for a workspace only when the workspace's owner wrote it", async () => {
    const routes = await slackRoutesFor({ id: WS_ALICE, user_id: ALICE });
    expect(routes.map((r) => r.command)).toEqual(["/ask"]);
  });
});

describe("a feature view", () => {
  const VIEW_ALICE = id(51);
  const VIEW_BOB = id(52);
  beforeEach(() => {
    h.fake = fakePostgrest({
      feature_views: [
        { id: VIEW_ALICE, user_id: ALICE, name: "customers", key_columns: ["customer_id"] },
        { id: VIEW_BOB, user_id: BOB, name: "orders", key_columns: ["order_id"] },
      ],
      ml_models: [],
    }) as never;
  });

  it("keeps its stored rows when someone else asks to delete it", async () => {
    const out = await featureViewDelete({ data: { accessToken: "bob", id: VIEW_ALICE } });
    expect(out).toEqual({ ok: false, error: "Feature view not found" });
    expect(h.dropped).toEqual([]);
    const fake = h.fake as unknown as ReturnType<typeof fakePostgrest>;
    expect(fake.tables.feature_views).toHaveLength(2);

    expect(await featureViewDelete({ data: { accessToken: "bob", id: VIEW_BOB } })).toMatchObject({
      ok: true,
    });
    expect(h.dropped).toEqual([VIEW_BOB]);
  });

  it("is a model's keyed view only when the model's owner owns it", async () => {
    const views = await keyedModelViews([
      { id: M_ALICE, user_id: ALICE, feature_view_id: VIEW_ALICE },
      { id: M_BOB, user_id: BOB, feature_view_id: VIEW_ALICE },
    ]);
    expect(views.get(M_ALICE)?.key_columns).toEqual(["customer_id"]);
    expect(views.has(M_BOB)).toBe(false);
  });
});

describe("the reads that follow a pointer under the service role", () => {
  // Server functions whose callers would need a full sandbox to drive; the
  // owner filter is pinned in the very chain that reads the row.
  const chain = (file: string, start: string) => {
    const src = readFileSync(file, "utf8");
    const at = src.indexOf(start);
    expect(at, `${file}: ${start}`).toBeGreaterThan(-1);
    return src.slice(at, at + 1400);
  };

  it("an MCP app updates and deletes only its owner's server", () => {
    expect(
      chain("src/utils/mcpApps.functions.ts", '.update(payload)\n        .eq("id", serverId)'),
    ).toMatch(/\.eq\("id", serverId\)\s*\.eq\("user_id", context\.userId\)/);
    expect(chain("src/utils/mcpApps.functions.ts", "async function unregisterInternal(")).toMatch(
      /\.delete\(\)\s*\.eq\("id", app\.registered_server_id\)\s*\.eq\("user_id", app\.user_id\)/,
    );
  });

  it("a training job returns only its own model's version", () => {
    expect(chain("src/utils/ml.functions.ts", "export const mlGetJob")).toMatch(
      /\.eq\("id", job\.version_id\)\s*(\/\/[^\n]*\n\s*)?\.eq\("model_id", job\.model_id\)/,
    );
    expect(chain("src/routes/api/ml.train.status.ts", 'from("ml_model_versions")')).toMatch(
      /\.eq\("id", job\.version_id\)\s*\.eq\("model_id", job\.model_id\)/,
    );
  });

  it("every read of a model's production version names the model", () => {
    const files = [
      "src/utils/ml.functions.ts",
      "src/utils/ml/fairness.server.ts",
      "src/utils/ml/scoreRows.server.ts",
    ];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      const reads = [...src.matchAll(/\.eq\("id", model\.production_version_id[^)]*\)/g)];
      expect(reads.length, f).toBeGreaterThan(0);
      for (const r of reads) {
        expect(src.slice(r.index!, r.index! + 120), f).toMatch(/\.eq\("model_id", model\.id\)/);
      }
    }
  });
});
