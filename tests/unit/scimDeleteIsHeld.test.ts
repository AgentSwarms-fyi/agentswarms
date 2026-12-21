// An account the identity provider deletes is held like one an admin deletes.
//
// FOUND WITH A REAL PROVIDER (2026-12-21). A SCIM DELETE removed the account at
// once, with everything it owned. authentik sends one for everybody who loses
// access to the application there, so one wrong setting in the provider erased
// people's work here, past the recovery window an admin's own Delete keeps.
//
// Held now: gone to the provider (404, not listed, not in the way of a POST),
// recoverable in Admin → IAM, and the same account again if the provider sends
// the person back. The whole of it runs against PostgreSQL and Auth in
// deploy/ci/sso-scim; these are the decisions.
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type User = {
  id: string;
  email: string;
  banned_until?: string;
  app_metadata: Record<string, unknown>;
};
const FAR = "2099-01-01T00:00:00Z";
const KAI = "11111111-1111-4111-8111-111111111111";
const NEW = "22222222-2222-4222-8222-222222222222";
const db = {
  users: new Map<string, User>(),
  held: [] as { user_id: string; email: string; by: string | null }[],
  heldError: null as string | null,
  groups: [] as { user_id: string; group_id: string; external: boolean }[],
  windowOver: false,
  protected: false,
};
const did: string[] = [];
const audits: { action: string; detail?: Record<string, unknown> }[] = [];

function from(table: string) {
  const eq: Record<string, unknown> = {};
  let mode = "select";
  let ids: string[] = [];
  const answer = () => {
    if (table === "iam_group_members") {
      if (mode === "delete") {
        did.push(`left ${ids.join(",")}`);
        db.groups = db.groups.filter((g) => !ids.includes(g.group_id));
        return { data: null, error: null };
      }
      return {
        data: db.groups.filter((g) => g.user_id === eq.user_id && (!outer || g.external)),
        error: null,
      };
    }
    if (table === "profiles")
      return { data: mode === "one" ? { id: "p" } : [{ user_id: KAI }], error: null };
    return { data: [], error: null };
  };
  let outer = false;
  const b: Record<string, unknown> = {};
  Object.assign(b, {
    select: () => b,
    delete: () => ((mode = "delete"), b),
    update: () => b,
    insert: () => b,
    eq: (k: string, v: unknown) => ((eq[k] = v), b),
    not: () => ((outer = true), b),
    in: (_k: string, v: string[]) => ((ids = v), b),
    maybeSingle: async () => ((mode = "one"), answer()),
    then: (ok: (v: unknown) => unknown) => Promise.resolve(answer()).then(ok),
  });
  return b;
}

let scim: typeof import("@/utils/scim.server");
const actor = { tokenId: "t", label: "authentik", createdBy: "admin" };
const body = { userName: "kai@corp.test", name: { givenName: "Kai", familyName: "Frost" } };

beforeAll(async () => {
  vi.doMock("@/integrations/supabase/client.server", () => ({
    supabaseAdmin: {
      from,
      rpc: async () => ({ data: [], error: null }),
      auth: {
        admin: {
          getUserById: async (id: string) => ({
            data: { user: db.users.get(id) ?? null },
            error: db.users.has(id) ? null : { status: 404, message: "not found" },
          }),
          createUser: async (u: { email: string }) => {
            did.push("created");
            const user = { id: NEW, email: u.email, app_metadata: {} };
            db.users.set(NEW, user);
            return { data: { user }, error: null };
          },
          updateUserById: async (id: string, patch: { ban_duration?: string }) => {
            const u = db.users.get(id)!;
            if (patch.ban_duration)
              u.banned_until = patch.ban_duration === "none" ? undefined : FAR;
            return { data: {}, error: null };
          },
          deleteUser: async (id: string) => (did.push(`ERASED ${id}`), { error: null }),
        },
      },
    },
  }));
  vi.doMock("@/utils/audit.server", () => ({
    auditEvent: (e: { action: string }) => void audits.push(e),
  }));
  vi.doMock("@/utils/iam.server", () => ({ isProtectedAccount: async () => db.protected }));
  vi.doMock("@/utils/accountDeletion.server", () => ({
    providerActor: (label: string) => ({ id: null, email: `scim:${label}` }),
    heldByProvider: async (by: { userId?: string; email?: string }) => {
      if (db.heldError) throw new Error(db.heldError);
      return (
        db.held.find(
          (h) => h.by?.startsWith("scim:") && (h.user_id === by.userId || h.email === by.email),
        ) ?? null
      );
    },
    deleteAccount: async (id: string, by: { email: string }) => {
      did.push(`held ${id} by ${by.email}`);
      const u = db.users.get(id)!;
      u.banned_until = FAR;
      db.held.push({ user_id: id, email: u.email, by: by.email });
      return { kind: "held", deletedAt: "", purgeAfter: "2027-01-20", already: false };
    },
    readAccountDeletion: async () => null,
    recoverAccount: async (id: string) => {
      if (db.windowOver) throw new Error("This account's recovery window has ended; it is …");
      did.push(`recovered ${id}`);
      db.held = [];
      db.users.get(id)!.banned_until = undefined;
      return { email: null, stillBanned: false };
    },
    purgeAccountNow: async (id: string) => {
      did.push(`purged ${id}`);
      db.held = [];
      db.users.delete(id);
    },
  }));
  scim = await import("@/utils/scim.server");
});

beforeEach(() => {
  db.users = new Map([[KAI, { id: KAI, email: "kai@corp.test", app_metadata: {} }]]);
  db.held = [];
  db.heldError = null;
  db.groups = [];
  db.windowOver = false;
  db.protected = false;
  did.length = 0;
  audits.length = 0;
});
const status = (p: Promise<unknown>) => p.then(() => 200).catch((e) => e.status as number);

describe("a provider deletes somebody", () => {
  it("holds the account, by the token's name, and never erases it", async () => {
    await scim.deleteScimUser(KAI, actor);
    expect(did).toEqual([`held ${KAI} by scim:authentik`]);
    expect(audits.at(-1)).toMatchObject({
      action: "scim.user.delete",
      detail: { recoverable_until: "2027-01-20" },
    });
  });

  it("takes them out of the provider's groups first, and leaves the others", async () => {
    db.groups = [
      { user_id: KAI, group_id: "from-ad", external: true },
      { user_id: KAI, group_id: "made-here", external: false },
    ];
    await scim.deleteScimUser(KAI, actor);
    expect(did).toEqual(["left from-ad", `held ${KAI} by scim:authentik`]);
    expect(db.groups.map((g) => g.group_id)).toEqual(["made-here"]);
  });

  it("refuses for a superadmin, before anything is touched", async () => {
    db.protected = true;
    expect(await status(scim.deleteScimUser(KAI, actor))).toBe(403);
    expect(did).toEqual([]);
  });

  it("is gone to the provider: not found, and not deleted twice", async () => {
    await scim.deleteScimUser(KAI, actor);
    expect(await status(scim.getScimUser(KAI, "https://x"))).toBe(404);
    expect(await status(scim.deleteScimUser(KAI, actor))).toBe(404);
    expect(did).toHaveLength(1);
  });

  it("does not say 'gone' when it could not tell", async () => {
    await scim.deleteScimUser(KAI, actor);
    db.heldError = "connection reset";
    expect(await status(scim.getScimUser(KAI, "https://x"))).toBe(503);
  });

  it("an account an admin deleted is still there for the provider, inactive", async () => {
    db.users.get(KAI)!.banned_until = FAR;
    db.held = [{ user_id: KAI, email: "kai@corp.test", by: "admin@corp.test" }];
    expect(await scim.getScimUser(KAI, "https://x")).toMatchObject({ id: KAI, active: false });
  });
});

describe("and sends them again", () => {
  it("gives the same account back", async () => {
    await scim.deleteScimUser(KAI, actor);
    did.length = 0;
    const back = await scim.createScimUser(body, actor, "https://x");
    expect(back).toMatchObject({ id: KAI, active: true });
    expect(did).toEqual([`recovered ${KAI}`]);
    expect(audits.map((a) => a.action)).toContain("scim.user.recover");
  });

  it("starts afresh when the window ended meanwhile", async () => {
    await scim.deleteScimUser(KAI, actor);
    db.windowOver = true;
    did.length = 0;
    expect(await scim.createScimUser(body, actor, "https://x")).toMatchObject({ id: NEW });
    expect(did).toEqual([`purged ${KAI}`, "created"]);
  });
});

describe("the parts that hold it together", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  it("a provider's lookups leave such accounts out, and only those", () => {
    const sql = read("supabase/migrations/20270111010000_scim_delete_is_held.sql");
    expect(sql).toMatch(
      /NOT EXISTS \(\s+SELECT 1 FROM public\.account_deletions d\s+WHERE d\.user_id = u\.id AND d\.deleted_by IS NULL AND d\.deleted_by_email LIKE 'scim:%'/,
    );
    expect(read("src/utils/accountDeletion.server.ts")).toContain('PROVIDER_ACTOR = "scim:"');
  });

  it("Admin → IAM names the provider, not the person themselves", () => {
    expect(read("src/utils/iam.functions.ts")).toContain(
      "by_self: d.deleted_by === null && !d.deleted_by_email",
    );
  });
});
