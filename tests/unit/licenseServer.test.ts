// Seat licensing on the server (src/utils/license.server.ts): applying a key,
// the minute-by-minute reconcile, the AGENTSWARMS_LICENSE_KEY setting, and
// whether an API key's owner may use it. The database is a small in-memory
// stand-in; what the database itself does (seats, the sign-in hook) is
// measured on a real GoTrue and PostgreSQL by deploy/ci/licensing/run.sh.
import { generateKeyPairSync, sign } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

const KEYS = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { generateKeyPairSync: gen } = require("node:crypto") as typeof import("node:crypto");
  const pair = gen("ed25519");
  return {
    pair,
    spki: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
  };
});

vi.mock("@/lib/license/publicKeys", () => ({
  LICENSE_PUBLIC_KEYS: Object.freeze({ "test-1": KEYS.spki }),
}));

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  seats: [] as { user_id: string; since: string }[],
  users: new Map<string, { banned_until?: string | null; email?: string }>(),
  rootId: "root" as string | null,
  otherUsers: 0,
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const table = (name: string) => {
    let filter: ((r: Row) => boolean) | null = null;
    let patch: Row | null = null;
    let del = false;
    let order = false;
    const rows = (): Row[] => (name === "license_state" ? [db.state] : (db.seats as Row[]));
    const api = {
      select: () => api,
      eq: (col: string, v: unknown) => {
        filter = (r) => r[col] === v || (col === "id" && v === true);
        return api;
      },
      in: (col: string, vs: unknown[]) => {
        filter = (r) => vs.includes(r[col]);
        return api;
      },
      limit: () => api,
      order: () => {
        order = true;
        return api;
      },
      update: (p: Row) => {
        patch = p;
        return api;
      },
      delete: () => {
        del = true;
        return api;
      },
      maybeSingle: async () => ({
        data: rows().find((r) => !filter || filter(r)) ?? null,
        error: null,
      }),
      then: (res: (v: { data: Row[] | null; error: null }) => unknown) => {
        if (patch && name === "license_state") Object.assign(db.state, patch);
        if (del && name === "license_seats")
          db.seats = db.seats.filter((r) => !(filter && filter(r as Row)));
        let out = rows().filter((r) => !filter || filter(r));
        if (order) out = [...out].sort((a, b) => String(a.since).localeCompare(String(b.since)));
        return Promise.resolve(res({ data: out, error: null }));
      },
    };
    return api;
  };
  return {
    supabaseAdmin: {
      from: table,
      rpc: async (fn: string) => {
        if (fn === "license_counts")
          return {
            data: [
              { root_user_id: db.rootId, other_users: db.otherUsers, seats_used: db.seats.length },
            ],
            error: null,
          };
        return { data: db.rootId, error: null };
      },
      auth: {
        admin: {
          getUserById: async (id: string) => ({
            data: { user: db.users.has(id) ? { id, ...db.users.get(id) } : null },
          }),
        },
      },
    },
  };
});

import {
  applyLicenseKey,
  forgetLicenseCache,
  licenseAllowsUser,
  licenseJoinable,
  licenseView,
  reconcileLicense,
  whyNoUserCanBeAdded,
} from "@/utils/license.server";

const INSTALL = "6f1c2c0e-8f53-4a43-9c55-1a2b3c4d5e6f";
const iso = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().replace(/\.\d+Z$/, "Z");
function key(over: Record<string, unknown> = {}): string {
  const p = {
    v: 1,
    kid: "test-1",
    id: "lic_1",
    kind: "paid",
    licensee: "Example Ltd",
    installId: INSTALL,
    seats: 2,
    issuedAt: iso(-1),
    notBefore: iso(-1),
    expiresAt: iso(365),
    ...over,
  };
  const body = Buffer.from(JSON.stringify(p)).toString("base64url");
  const sig = sign(null, Buffer.from(`AGS1.${body}`), KEYS.pair.privateKey).toString("base64url");
  return `AGS1.${body}.${sig}`;
}
void generateKeyPairSync; // the real one is used inside vi.hoisted

beforeEach(() => {
  db.state = {
    id: true,
    install_id: INSTALL,
    root_user_id: "root",
    license_key: null,
    key_id: null,
    kind: null,
    licensee: null,
    seats: null,
    issued_at: null,
    expires_at: null,
    applied_at: null,
    applied_by: null,
    grace_until: null,
    reminder_sent_at: null,
    setting_problem: null,
  };
  db.seats = [];
  db.users = new Map([
    ["root", { email: "root@example.test" }],
    ["ann", { email: "ann@example.test" }],
    ["ben", { email: "ben@example.test" }],
  ]);
  db.rootId = "root";
  db.otherUsers = 0;
  delete process.env.AGENTSWARMS_LICENSE_KEY;
  forgetLicenseCache();
});

describe("applying a key", () => {
  it("stores it, ends grace, and is in force at once", async () => {
    db.state.grace_until = iso(30);
    const r = await applyLicenseKey(key(), "root");
    expect(r.ok).toBe(true);
    expect(db.state).toMatchObject({
      seats: 2,
      kind: "paid",
      licensee: "Example Ltd",
      grace_until: null,
    });
    const v = await licenseView();
    expect(v.status.state).toBe("active");
  });

  it("refuses a key for another installation, saying why, and changes nothing", async () => {
    const r = await applyLicenseKey(
      key({ installId: "00000000-0000-4000-8000-000000000000" }),
      "root",
    );
    expect(r.ok === false && r.error).toMatch(/for another installation/);
    expect(db.state.license_key).toBeNull();
  });

  it("with fewer seats than are held, keeps the longest-held", async () => {
    db.seats = [
      { user_id: "ann", since: "2026-01-01T00:00:00Z" },
      { user_id: "ben", since: "2026-02-01T00:00:00Z" },
    ];
    await applyLicenseKey(key({ seats: 1 }), "root");
    expect(db.seats.map((s) => s.user_id)).toEqual(["ann"]);
  });
});

describe("the reconcile", () => {
  it("puts fields edited by hand back to what the key says", async () => {
    await applyLicenseKey(key({ seats: 2 }), "root");
    db.state.seats = 500;
    db.state.expires_at = iso(9999);
    await reconcileLicense();
    expect(db.state.seats).toBe(2);
    expect(Date.parse(db.state.expires_at as string)).toBeLessThan(Date.parse(iso(400)));
  });

  it("grants nothing from a stored key that no longer checks", async () => {
    await applyLicenseKey(key(), "root");
    db.state.license_key = String(db.state.license_key).replace(/\.(.)/, ".X");
    await reconcileLicense();
    expect(db.state.seats).toBeNull();
    const v = await licenseView();
    expect(v.keyProblem).toMatch(/not a complete licence key|signature does not match/);
  });

  it("applies AGENTSWARMS_LICENSE_KEY when newer than the stored key, and not when older", async () => {
    process.env.AGENTSWARMS_LICENSE_KEY = key({ id: "from-setting", seats: 3 });
    await reconcileLicense();
    expect(db.state).toMatchObject({ key_id: "from-setting", seats: 3, applied_by: null });
    // A newer pasted key wins; the older setting does not put itself back.
    await applyLicenseKey(key({ id: "pasted", seats: 4, issuedAt: iso(0) }), "root");
    await reconcileLicense();
    expect(db.state.key_id).toBe("pasted");
  });

  it("says why the setting was not applied, without blocking anything", async () => {
    process.env.AGENTSWARMS_LICENSE_KEY = "AGS1.nonsense.key";
    await reconcileLicense();
    expect(db.state.setting_problem).toMatch(
      /^AGENTSWARMS_LICENSE_KEY was not applied: This is not a complete licence key/,
    );
  });
});

describe("API keys follow the sign-in rules: refused, never revoked", () => {
  it("one user, no key: the root admin's keys work", async () => {
    expect(await licenseAllowsUser("root")).toEqual({ ok: true });
  });

  it("no key and other users: only the root admin", async () => {
    db.otherUsers = 1;
    const r = await licenseAllowsUser("ann");
    expect(r.ok === false && r.error).toMatch(/free for one user/);
  });

  it("licensed: a seat holder's keys work, anyone else's are refused until they hold one", async () => {
    db.otherUsers = 2;
    await applyLicenseKey(key({ seats: 1 }), "root");
    db.seats = [{ user_id: "ann", since: "2026-01-01T00:00:00Z" }];
    forgetLicenseCache();
    expect(await licenseAllowsUser("ann")).toEqual({ ok: true });
    const ben = await licenseAllowsUser("ben");
    expect(ben.ok === false && ben.error).toMatch(/holds no seat/);
    // Ben gets a seat: the same key works, nothing reissued.
    db.seats = [{ user_id: "ben", since: "2026-03-01T00:00:00Z" }];
    forgetLicenseCache();
    expect(await licenseAllowsUser("ben")).toEqual({ ok: true });
  });

  it("deactivated: refused, whatever the licence", async () => {
    db.users.set("ann", { banned_until: iso(100) });
    db.state.grace_until = iso(30);
    db.otherUsers = 1;
    const r = await licenseAllowsUser("ann");
    expect(r.ok === false && r.error).toMatch(/deactivated/);
  });

  it("after the end, only the root admin", async () => {
    db.otherUsers = 1;
    await applyLicenseKey(key(), "root");
    db.seats = [{ user_id: "ann", since: "2026-01-01T00:00:00Z" }];
    db.state.license_key = key({ issuedAt: iso(-60), notBefore: iso(-60), expiresAt: iso(-1) });
    forgetLicenseCache();
    expect((await licenseAllowsUser("ann")).ok).toBe(false);
    expect(await licenseAllowsUser("root")).toEqual({ ok: true });
  });
});

describe("adding people", () => {
  it("is refused at the limit, with what to do", async () => {
    await applyLicenseKey(key({ seats: 1 }), "root");
    db.seats = [{ user_id: "ann", since: "2026-01-01T00:00:00Z" }];
    expect(await whyNoUserCanBeAdded()).toMatch(
      /^All 1 seat is taken\. Deactivate or delete a user/,
    );
    expect(await licenseJoinable()).toBe(false);
  });

  it("is allowed with a free seat, and during grace", async () => {
    await applyLicenseKey(key({ seats: 2 }), "root");
    expect(await whyNoUserCanBeAdded()).toBeNull();
    db.state.license_key = null;
    db.state.grace_until = iso(10);
    forgetLicenseCache();
    expect(await whyNoUserCanBeAdded()).toBeNull();
    expect(await licenseJoinable()).toBe(true);
  });

  it("a one-user install: free for one user, and says how to add more", async () => {
    expect(await whyNoUserCanBeAdded()).toMatch(
      /free for one user\. Apply a licence or a trial key/,
    );
  });
});
