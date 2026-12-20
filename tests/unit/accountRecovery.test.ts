// A deleted account can be recovered by an admin until its window ends, then
// it is deleted for good.
//
// THE ASK. Someone deletes their account, or an admin does, and asks for it
// back. Deleting removed the user at once, and everything they owned with it.
// Now the account is HELD for the window an admin sets (Data retention →
// Deleted accounts, 30 days by default): banned, signed out everywhere, listed
// in Admin → IAM as Deleted with Recover, nothing it owns touched. Recovered,
// the same email and password work again; when the window ends the maintenance
// pass deletes it for good and it leaves the list. While held, nothing acts as
// the account: embeds, share and trigger tokens, chat apps, API keys and
// scheduled work all stop, and start again if it is recovered.
//
// The database half (migration 20270102000000) was run against PostgreSQL 16
// with a stand-in auth schema: see the PR for the scenarios.
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  announcingRefusals,
  isBannedAccount,
  signOutIfSessionEnded,
  signedOutMessage,
  takeSignedOutBecause,
  takeSignedOutEmail,
} from "@/lib/endedSession";
import {
  DEACTIVATED_SIGN_IN_MESSAGE,
  deletedAccountMessage,
  deletedAccountNotice,
  isBannedSignIn,
  signedOutDeletedMessage,
} from "@/lib/deletedAccount";

const read = (p: string) => readFileSync(p, "utf8");
const MIGRATION = "supabase/migrations/20270102000000_account_recovery.sql";

// --- A database the server module can talk to ------------------------------

type Held = {
  user_id: string;
  email: string | null;
  deleted_at: string;
  purge_after: string;
  deleted_by: string | null;
  deleted_by_email: string | null;
};

const db = {
  window: 30 as number,
  settingsError: null as string | null,
  tableMissing: false,
  readError: null as string | null,
  held: [] as Held[],
  rpc: vi.fn(),
  deleteUser: vi.fn(),
};
const MISSING_TABLE = 'relation "public.account_deletions" does not exist';

/** A PostgREST-shaped builder over `db`, enough for accountDeletion.server.ts. */
function from(table: string) {
  const filters: { op: string; col: string; val: unknown }[] = [];
  let mode: "select" | "delete" = "select";
  const result = (): { data: unknown; error: { message: string } | null } => {
    if (table === "iam_settings") {
      if (db.settingsError) return { data: null, error: { message: db.settingsError } };
      return { data: { deleted_account_notice_days: db.window }, error: null };
    }
    if (table === "account_deletions") {
      if (db.tableMissing) return { data: null, error: { message: MISSING_TABLE } };
      if (db.readError) return { data: null, error: { message: db.readError } };
      let rows = db.held.filter((r) =>
        filters.every((f) =>
          f.op === "eq"
            ? (r as Record<string, unknown>)[f.col] === f.val
            : f.op === "lte"
              ? String((r as Record<string, unknown>)[f.col]) <= String(f.val)
              : true,
        ),
      );
      if (mode === "delete") {
        db.held = db.held.filter((r) => !rows.includes(r));
        rows = [];
      }
      return { data: rows, error: null };
    }
    throw new Error(`unexpected table ${table}`);
  };
  const b = {
    select: () => b,
    delete: () => ((mode = "delete"), b),
    eq: (col: string, val: unknown) => (filters.push({ op: "eq", col, val }), b),
    lte: (col: string, val: unknown) => (filters.push({ op: "lte", col, val }), b),
    order: () => b,
    limit: () => b,
    maybeSingle: async () => {
      const r = result();
      return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error };
    },
    then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) =>
      Promise.resolve(result()).then(ok, no),
  };
  return b;
}

const audits: { action: string }[] = [];

let mod: typeof import("@/utils/accountDeletion.server");

beforeAll(async () => {
  vi.doMock("@/integrations/supabase/client.server", () => ({
    supabaseAdmin: {
      from,
      rpc: (...a: unknown[]) => db.rpc(...a),
      auth: { admin: { deleteUser: (id: string) => db.deleteUser(id) } },
    },
  }));
  vi.doMock("@/utils/audit.server", () => ({
    auditEvent: (e: { action: string }) => void audits.push(e),
  }));
  vi.doMock("@/utils/license.server", () => ({ forgetLicenseCache: () => undefined }));
  mod = await import("@/utils/accountDeletion.server");
});

beforeEach(() => {
  db.window = 30;
  db.settingsError = null;
  db.tableMissing = false;
  db.readError = null;
  db.held = [];
  db.rpc.mockReset();
  db.deleteUser.mockReset().mockResolvedValue({ error: null });
  audits.length = 0;
  mod.forgetDeletedOwners();
});

const HELD = {
  deleted_at: "2026-12-17T10:00:00Z",
  purge_after: "2027-01-16T10:00:00Z",
  sessions_ended: true,
  already: false,
};

describe("deleting an account holds it for the window", () => {
  it("holds it, as the admin who did it, and never deletes it for good", async () => {
    db.rpc.mockResolvedValue({ data: HELD, error: null });
    const out = await mod.deleteAccount("u1", { id: "admin", email: "admin@x.io" });
    expect(out).toEqual({
      kind: "held",
      deletedAt: HELD.deleted_at,
      purgeAfter: HELD.purge_after,
      already: false,
    });
    expect(db.rpc).toHaveBeenCalledWith("account_soft_delete", {
      p_user: "u1",
      p_actor: "admin",
      p_actor_email: "admin@x.io",
    });
    expect(db.deleteUser).not.toHaveBeenCalled();
  });

  it("records a person deleting their own account with no actor", async () => {
    db.rpc.mockResolvedValue({ data: HELD, error: null });
    await mod.deleteAccount("u1", null);
    expect(db.rpc).toHaveBeenCalledWith("account_soft_delete", {
      p_user: "u1",
      p_actor: null,
      p_actor_email: null,
    });
  });

  it("deletes at once when the window is 0, as it always did", async () => {
    db.window = 0;
    expect(await mod.deleteAccount("u1", null)).toEqual({ kind: "deleted" });
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.deleteUser).toHaveBeenCalledWith("u1");
  });

  it("deletes at once when the window was set to 0 a moment ago", async () => {
    db.rpc.mockResolvedValue({ data: null, error: { message: "account_recovery_off" } });
    expect(await mod.deleteAccount("u1", null)).toEqual({ kind: "deleted" });
    expect(db.deleteUser).toHaveBeenCalledWith("u1");
  });

  it("deletes at once before the migration, when neither the function nor its table exists", async () => {
    db.tableMissing = true;
    db.rpc.mockResolvedValue({
      data: null,
      error: { message: "Could not find the function public.account_soft_delete" },
    });
    expect(await mod.deleteAccount("u1", null)).toEqual({ kind: "deleted" });
    expect(db.deleteUser).toHaveBeenCalledWith("u1");
  });

  it("deletes NOTHING when the table exists but the function is not loaded yet", async () => {
    // A schema cache not yet reloaded after the migration: deleting for good
    // here would break the promise of recovery, and it does not come back.
    db.rpc.mockResolvedValue({
      data: null,
      error: { message: "Could not find the function public.account_soft_delete" },
    });
    await expect(mod.deleteAccount("u1", null)).rejects.toThrow(/nothing was deleted/);
    expect(db.deleteUser).not.toHaveBeenCalled();
  });

  it.each([
    ["any other failure", "permission denied for table users"],
    ["a vanished account", "account_not_found"],
  ])("deletes nothing on %s", async (_, message) => {
    db.rpc.mockResolvedValue({ data: null, error: { message } });
    await expect(mod.deleteAccount("u1", null)).rejects.toThrow();
    expect(db.deleteUser).not.toHaveBeenCalled();
  });

  it("does not guess when the window cannot be read", async () => {
    db.settingsError = "connection reset";
    await expect(mod.deleteAccount("u1", null)).rejects.toThrow(/how long deleted accounts/);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.deleteUser).not.toHaveBeenCalled();
  });

  it("reads a missing setting (before 20270101000000) as 0: delete at once", async () => {
    db.settingsError = "column iam_settings.deleted_account_notice_days does not exist";
    expect(await mod.deletionWindowDays()).toBe(0);
  });
});

describe("recovering and deleting for good", () => {
  it("recovers through the database function and says what it found", async () => {
    db.rpc.mockResolvedValue({ data: { email: "me@x.io", still_banned: false }, error: null });
    expect(await mod.recoverAccount("u1")).toEqual({ email: "me@x.io", stillBanned: false });
    expect(db.rpc).toHaveBeenCalledWith("account_recover", { p_user: "u1" });
  });

  it.each([
    ["account_not_deleted", /not deleted/],
    ["account_recovery_ended", /recovery window has ended/],
    ["account_not_found", /already been permanently deleted/],
  ])("turns %s into a sentence", async (code, said) => {
    db.rpc.mockResolvedValue({ data: null, error: { message: code } });
    await expect(mod.recoverAccount("u1")).rejects.toThrow(said);
  });

  it("deletes for good now only an account that is held", async () => {
    await expect(mod.purgeAccountNow("u1")).rejects.toThrow(/Only a deleted account/);
    expect(db.deleteUser).not.toHaveBeenCalled();
    db.held = [
      { user_id: "u1", email: "me@x.io", ...HELD, deleted_by: null, deleted_by_email: null },
    ];
    expect((await mod.purgeAccountNow("u1")).email).toBe("me@x.io");
    expect(db.deleteUser).toHaveBeenCalledWith("u1");
  });

  it("the maintenance pass deletes for good only accounts past their window, and audits each", async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const future = new Date(Date.now() + 86_400_000).toISOString();
    db.held = [
      {
        user_id: "due",
        email: "a@x.io",
        deleted_at: past,
        purge_after: past,
        deleted_by: null,
        deleted_by_email: null,
      },
      {
        user_id: "later",
        email: "b@x.io",
        deleted_at: past,
        purge_after: future,
        deleted_by: null,
        deleted_by_email: null,
      },
    ];
    expect(await mod.purgeExpiredAccounts()).toBe(1);
    expect(db.deleteUser.mock.calls).toEqual([["due"]]);
    expect(audits.map((a) => a.action)).toEqual(["account.purge"]);
  });

  it("drops the record of an account already deleted some other way", async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    db.held = [
      {
        user_id: "gone",
        email: null,
        deleted_at: past,
        purge_after: past,
        deleted_by: null,
        deleted_by_email: null,
      },
    ];
    db.deleteUser.mockResolvedValue({ error: { message: "User not found" } });
    expect(await mod.purgeExpiredAccounts()).toBe(1);
    expect(db.held).toEqual([]);
  });

  it("leaves an account it could not delete for the next pass", async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    db.held = [
      {
        user_id: "stuck",
        email: null,
        deleted_at: past,
        purge_after: past,
        deleted_by: null,
        deleted_by_email: null,
      },
    ];
    db.deleteUser.mockResolvedValue({ error: { message: "upstream timeout" } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await mod.purgeExpiredAccounts()).toBe(0);
    expect(db.held).toHaveLength(1);
    warn.mockRestore();
  });

  it("does nothing before the migration", async () => {
    db.tableMissing = true;
    expect(await mod.purgeExpiredAccounts()).toBe(0);
  });
});

describe("while held, nothing acts as the account", () => {
  const heldRow = (user_id: string) => ({
    user_id,
    email: null,
    ...HELD,
    deleted_by: null,
    deleted_by_email: null,
  });

  it("scheduled reads leave a deleted owner's rows out IN THE QUERY, so they cannot fill it", async () => {
    db.held = [heldRow("gone-1"), heldRow("gone-2")];
    const ids = await mod.deletedOwnerIds();
    const not = vi.fn(function (this: unknown) {
      return this;
    });
    const q = { not };
    expect(mod.notDeletedOwners(q, ids)).toBe(q);
    expect(not).toHaveBeenCalledWith("user_id", "in", "(gone-1,gone-2)");
  });

  it("adds no filter when nobody is deleted", () => {
    const not = vi.fn();
    mod.notDeletedOwners({ not }, new Set());
    expect(not).not.toHaveBeenCalled();
  });

  it("filters rows already read, and keeps rows with no owner", async () => {
    db.held = [heldRow("gone")];
    expect(
      await mod.withoutDeletedOwners([{ user_id: "gone" }, { user_id: "here" }, { user_id: null }]),
    ).toEqual([{ user_id: "here" }, { user_id: null }]);
  });

  it("public routes: 403 for a deleted owner, 503 when it cannot tell, nothing otherwise", async () => {
    db.held = [heldRow("gone")];
    expect(await mod.deletedOwnerRefusal("gone")).toEqual({
      status: 403,
      error: mod.DELETED_OWNER_MESSAGE,
    });
    expect(await mod.deletedOwnerRefusal("here")).toBeNull();
  });

  it("a read that fails refuses (503) and stops scheduled work; a missing table refuses nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    db.readError = "connection reset";
    expect(await mod.deletedOwnerRefusal("anyone")).toEqual({
      status: 503,
      error: "Could not check the account behind this. Try again shortly.",
    });
    await expect(mod.withoutDeletedOwners([{ user_id: "x" }])).rejects.toThrow(
      /could not read which accounts are deleted/,
    );
    await expect(mod.deletedOwnerIds()).rejects.toThrow();
    db.readError = null;
    db.tableMissing = true;
    mod.forgetDeletedOwners();
    expect(await mod.deletedOwnerRefusal("anyone")).toBeNull();
    warn.mockRestore();
  });

  it("remembers the list for a little while, and forgets it after a change here", async () => {
    db.held = [heldRow("gone")];
    expect(await mod.isDeletedOwner("gone")).toBe(true);
    db.held = [];
    expect(await mod.isDeletedOwner("gone")).toBe(true); // cached
    mod.forgetDeletedOwners();
    expect(await mod.isDeletedOwner("gone")).toBe(false);
  });
});

// --- Where each of those checks lives ---------------------------------------

describe("every scheduled job skips a deleted owner in its query", () => {
  // [file, the query's table]: each due-work read goes through notDeletedOwners.
  const SCHEDULED: [string, string][] = [
    ["src/utils/bi/refresh.server.ts", "bi_schedules"],
    ["src/utils/bi/refresh.server.ts", "user_prep_flows"],
    ["src/utils/analyst/schedule.server.ts", "ai_analyst_schedules"],
    ["src/utils/bi/reportSchedule.server.ts", "bi_report_schedules"],
    ["src/utils/bi/quality.server.ts", "data_quality_tests"],
    ["src/utils/catalog/schedule.server.ts", "catalog_sources"],
    ["src/utils/saas/schedule.server.ts", "saas_connections"],
    ["src/utils/kb/schedule.server.ts", "kb_sources"],
    ["src/utils/swarmSchedules.server.ts", "swarm_schedules"],
    ["src/utils/ml/traffic.server.ts", "ml_models"],
    ["src/utils/ml/evaluate.server.ts", "ml_predictions"],
  ];
  it.each(SCHEDULED)("%s (%s)", (file, table) => {
    const src = read(file);
    // The due-work read of that table is the wrapped one (the same table may
    // be read elsewhere in the file, by id, for one row).
    const wrapped = new RegExp(
      `notDeletedOwners\\(\\s*supabaseAdmin\\s*\\.from\\("${table}"\\)[\\s\\S]{0,700}?await deletedOwnerIds\\(\\),`,
    );
    expect(src, `the ${table} due read is not wrapped`).toMatch(wrapped);
  });

  // Built as `query` first, then filtered as it is sent.
  it.each([
    "src/utils/etl/schedule.server.ts",
    "src/utils/workflows/run.server.ts",
    "src/utils/workflows/feedTriggers.server.ts",
    "src/utils/sqlModels/run.server.ts",
    "src/utils/lakehouse/matviews.server.ts",
    "src/utils/dataMonitors/run.server.ts",
  ])("%s", (file) => {
    expect(read(file)).toContain("await notDeletedOwners(query, await deletedOwnerIds());");
  });

  it("ETL retries, continuous pipelines and live workflow runs too", () => {
    const etl = read("src/utils/etl/schedule.server.ts");
    expect(etl).toMatch(
      /notDeletedOwners\(\s*supabaseAdmin\s*\.from\("etl_runs"\)\s*\.select\("id, pipeline_id, user_id"\)/,
    );
    expect(etl).toMatch(/notDeletedOwners\(\s*supabaseAdmin\s*\.from\("etl_pipelines"\)/);
    expect(read("src/utils/workflows/run.server.ts")).toMatch(
      /notDeletedOwners\(\s*supabaseAdmin\s*\.from\("workflow_runs"\)\s*\.select\("id, user_id"\)/,
    );
  });

  it("health checks and online ML evaluation leave a deleted owner out before they pick", () => {
    expect(read("src/utils/integrations/health.server.ts")).toContain(
      "const due = (await withoutDeletedOwners(rows))",
    );
    expect(read("src/utils/integrations/connectionHealth.server.ts")).toContain(
      "const due = (await withoutDeletedOwners(rows))",
    );
    expect(read("src/utils/ml/outcomes.server.ts")).toContain(
      "if (await isDeletedOwner(model.user_id)) continue;",
    );
  });

  it("the maintenance pass deletes for good what has run out", () => {
    expect(read("src/utils/bi/refresh.server.ts")).toMatch(
      /step\(\s*"account-purge",\s*\(\) => import\("@\/utils\/accountDeletion\.server"\)\.then\(\(m\) => m\.purgeExpiredAccounts\(\)\),/,
    );
  });
});

describe("every public way in refuses a deleted owner", () => {
  it.each([
    ["src/utils/embed.server.ts", "row.user_id"],
    ["src/utils/lakehouse/shares.server.ts", "share.user_id"],
    ["src/routes/api/workflows.run.ts", "String(workflow.user_id)"],
    ["src/routes/api/etl.run.ts", "String(pipeline.user_id)"],
    ["src/routes/api/etl.ingest.ts", "String(pipeline.user_id)"],
    ["src/utils/bi.functions.ts", "row.user_id"],
    ["src/utils/channels/run.server.ts", "args.ownerId"],
    ["src/utils/schemaRegistry/remote.server.ts", "ownerId"],
  ])("%s", (file, owner) => {
    expect(read(file)).toContain(`deletedOwnerRefusal(${owner})`);
  });

  it("a published dashboard still never hands its owner's id to the public", () => {
    expect(read("src/utils/bi.functions.ts")).toContain(
      "const { id: _id, published: _published, user_id: _owner, ...rest } = hydrated;",
    );
  });

  it("server-side model calls for a deleted owner are refused before any spend", () => {
    const chat = read("src/routes/api/chat.ts");
    const check = chat.indexOf("if (isInternalRun && userId) {");
    expect(check).toBeGreaterThan(-1);
    expect(chat.slice(check, check + 300)).toContain("deletedOwnerRefusal(userId)");
    expect(check).toBeLessThan(chat.indexOf("const chosen = await chooseModel("));
  });

  it("API keys already stop on the ban; their refusal says the owner was deleted", () => {
    const lic = read("src/utils/license.server.ts");
    expect(lic).toContain("This key's owner account has been deleted.");
  });
});

describe("Admin → IAM", () => {
  const iam = read("src/utils/iam.functions.ts");
  const fn = (name: string) =>
    iam.slice(iam.indexOf(`export const ${name} =`)).split("\nexport ")[0];

  it("Delete holds the account through deleteAccount, and never deletes it directly", () => {
    const del = fn("iamDeleteUser");
    expect(del).toContain("deleteAccount(data.user_id, { id: guard.userId, email: guard.email })");
    expect(del).not.toContain("auth.admin.deleteUser(");
  });

  it.each(["iamRecoverUser", "iamPurgeUser"])(
    "%s is for superadmins only, checked first",
    (name) => {
      const body = fn(name);
      const guard = body.indexOf("const guard = await requireSuperadmin(data.access_token);");
      expect(guard).toBeGreaterThan(-1);
      expect(body.indexOf("if (!guard.ok) return guard;")).toBeGreaterThan(guard);
      const acts = body.search(/recoverAccount\(|purgeAccountNow\(/);
      expect(acts).toBeGreaterThan(body.indexOf("if (!guard.ok) return guard;"));
    },
  );

  it("unbanning, banning or promoting a deleted account is refused: Recover is the way back", () => {
    expect(fn("iamSetUserBan")).toContain(
      'await deletedRefusal(data.user_id, data.banned ? "ban it" : "unban it")',
    );
    expect(fn("iamGrantSuperadmin")).toContain(
      'await deletedRefusal(data.user_id, "make it a superadmin")',
    );
  });

  it("the list marks deleted accounts and says how long recovery lasts", () => {
    const list = fn("iamListUsers");
    expect(list).toContain("deleted: deletedRow(deletions.get(u.id)),");
    expect(list).toContain("deletion_window_days: windowDays");
  });

  it("the page offers Recover and Delete permanently now for a deleted account, and nothing else", () => {
    const page = read("src/routes/_authenticated/admin.iam.tsx");
    const menu = page.slice(
      page.indexOf("{u.deleted ? (\n                          // A deleted account offers only"),
    );
    expect(menu.length).toBeGreaterThan(0);
    const deletedBranch = menu.slice(0, menu.indexOf(") : ("));
    expect(deletedBranch).toContain("recoverUser({");
    expect(deletedBranch).toContain("setPurgeTarget(u)");
    expect(deletedBranch).not.toContain("setBan(");
    expect(deletedBranch).not.toContain("grantSuper(");
  });

  it("SCIM cannot reactivate a deleted account", () => {
    const scim = read("src/utils/scim.server.ts");
    const at = scim.indexOf("if (after.active) {");
    expect(at).toBeGreaterThan(-1);
    expect(scim.slice(at, at + 400)).toMatch(
      /readAccountDeletion\(u\.id\)\)\s+throw new ScimError\(\s+409,/,
    );
  });

  it("the person's own Delete holds the account too", () => {
    const own = read("src/lib/account.functions.ts");
    expect(own).toContain("const outcome = await deleteAccount(userId, null);");
    expect(own).not.toContain("auth.admin.deleteUser(");
  });
});

describe("the migration", () => {
  const sql = read(MIGRATION);
  const fnBody = (name: string) => {
    const at = sql.indexOf(`FUNCTION public.${name}(`);
    expect(at, `${name} is missing`).toBeGreaterThan(-1);
    return sql.slice(at, sql.indexOf("$$;", sql.indexOf("AS $$", at)));
  };

  it("each function is a definer function with a fixed search path", () => {
    for (const name of [
      "account_soft_delete",
      "account_recover",
      "deleted_account_notice",
      "remember_deleted_account",
    ]) {
      expect(fnBody(name), name).toMatch(/SECURITY DEFINER\s+SET search_path = ''/);
    }
  });

  it("holding bans the account, the same ~10 years the IAM page uses, and ends its sessions", () => {
    const hold = fnBody("account_soft_delete");
    expect(hold).toContain(
      "UPDATE auth.users SET banned_until = now() + interval '87600 hours' WHERE id = p_user;",
    );
    expect(hold).toMatch(
      /DELETE FROM auth\.sessions s WHERE s\.user_id = p_user;[\s\S]*WHEN insufficient_privilege THEN/,
    );
    expect(hold).toContain("now() + make_interval(days => v_days)");
    expect(hold).toContain("CASE WHEN v_banned > now() THEN v_banned END");
    expect(hold).toMatch(/IF v_days <= 0 THEN\s+RAISE EXCEPTION 'account_recovery_off'/);
  });

  it("recovery puts back the earlier ban, or none, and is refused once the window ended", () => {
    const rec = fnBody("account_recover");
    expect(rec).toMatch(
      /IF v_row\.purge_after <= now\(\) THEN\s+RAISE EXCEPTION 'account_recovery_ended'/,
    );
    expect(rec).toContain(
      "v_restore := CASE WHEN v_row.banned_until_before > now() THEN v_row.banned_until_before END;",
    );
    expect(rec).toContain("UPDATE auth.users SET banned_until = v_restore WHERE id = p_user;");
  });

  it("the final delete drops the record and counts the notice from the first deletion", () => {
    const trig = fnBody("remember_deleted_account");
    expect(trig).toContain("DELETE FROM public.account_deletions WHERE user_id = OLD.id;");
    expect(trig).toContain("v_since := coalesce(v_since, now());");
    expect(trig).toMatch(/EXCEPTION\s+WHEN OTHERS THEN\s+RAISE WARNING/);
  });

  it("the record has no foreign key, so the trigger still sees it", () => {
    const table = sql.slice(sql.indexOf("CREATE TABLE IF NOT EXISTS public.account_deletions"));
    expect(table.slice(0, table.indexOf(");"))).not.toMatch(/REFERENCES/);
  });

  it("is out of reach of every client; only the service role may call it", () => {
    expect(sql).toContain("ALTER TABLE public.account_deletions ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain(
      "REVOKE ALL ON public.account_deletions FROM PUBLIC, anon, authenticated;",
    );
    for (const sig of [
      "account_soft_delete(uuid, uuid, text)",
      "account_recover(uuid)",
      "deleted_account_notice(text)",
    ]) {
      expect(sql).toContain(
        `REVOKE EXECUTE ON FUNCTION public.${sig} FROM PUBLIC, anon, authenticated;`,
      );
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${sig} TO service_role;`);
    }
    expect(sql).not.toMatch(/GRANT [^;]*TO [^;]*\b(anon|authenticated)\b/);
  });
});

// --- The browser -------------------------------------------------------------

function browser(local: Record<string, string> = {}) {
  const session = new Map<string, string>();
  const stored = new Map<string, string>(Object.entries(local));
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => session.get(k) ?? null,
    setItem: (k: string, v: string) => void session.set(k, v),
    removeItem: (k: string) => void session.delete(k),
  });
  vi.stubGlobal("localStorage", {
    get length() {
      return stored.size;
    },
    key: (i: number) => [...stored.keys()][i] ?? null,
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
  });
  vi.stubGlobal("window", new EventTarget());
}

describe("a device signed in to an account that was deleted, and can be recovered", () => {
  beforeEach(() => browser());
  afterEach(() => vi.unstubAllGlobals());

  const drive = (userError: unknown, onAsk?: () => void) =>
    signOutIfSessionEnded({
      hasSession: async () => true,
      sessionEmail: async () => "me@x.io",
      userError: async () => {
        onAsk?.();
        return userError;
      },
      signOutHere: async () => undefined,
      toLogin: () => undefined,
    });

  it("its ended session signs it out and keeps the address, for the login page to ask", async () => {
    expect(await drive({ code: "session_not_found" })).toBe(true);
    expect(takeSignedOutBecause()).toBe("session_ended");
    expect(takeSignedOutEmail()).toBe("me@x.io");
  });

  it("Auth's user_banned signs it out too (a ban promises that), with the address kept", async () => {
    expect(isBannedAccount({ code: "user_banned" })).toBe(true);
    expect(await drive({ code: "user_banned", status: 403 })).toBe(true);
    expect(takeSignedOutBecause()).toBe("account_deactivated");
    expect(takeSignedOutEmail()).toBe("me@x.io");
    expect(signedOutMessage("account_deactivated")).toMatch(/deactivated by an administrator/);
  });

  it("reads the address BEFORE asking Auth, which may drop the session", async () => {
    const seen: string[] = [];
    await signOutIfSessionEnded({
      hasSession: async () => true,
      sessionEmail: async () => (seen.push("address"), "me@x.io"),
      userError: async () => (seen.push("asked Auth"), { code: "session_not_found" }),
      signOutHere: async () => undefined,
      toLogin: () => undefined,
    });
    expect(seen).toEqual(["address", "asked Auth"]);
  });

  it("a refresh refused for a banned account keeps 'deactivated' and the address", async () => {
    browser({
      "sb-p-auth-token": JSON.stringify({ refresh_token: "r1", user: { email: "me@x.io" } }),
    });
    await announcingRefusals(
      vi.fn(
        async () => new Response(JSON.stringify({ error_code: "user_banned" }), { status: 400 }),
      ),
    )("https://x.example/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      body: JSON.stringify({ refresh_token: "r1" }),
    });
    expect(takeSignedOutBecause()).toBe("account_deactivated");
    expect(takeSignedOutEmail()).toBe("me@x.io");
  });

  it("the login page asks for any reason but a password change", () => {
    const login = read("src/routes/login.tsx");
    expect(login).toContain('if (reason && reason !== "password_changed" && lastEmail) {');
  });
});

describe("the sign-in page, for a deleted account that can still be recovered", () => {
  it("says when it was deleted and until when an administrator can recover it", () => {
    const notice = { deletedAt: "2026-12-17T10:00:00Z", recoverableUntil: "2027-01-16T10:00:00Z" };
    expect(deletedAccountMessage(notice)).toBe(
      "This account was deleted on 17 Dec 2026. An administrator can recover it until 16 Jan 2027; after that it is permanently deleted.",
    );
    expect(signedOutDeletedMessage(notice)).toBe(
      "Your account was deleted, so you were signed out on this device. An administrator can recover it until 16 Jan 2027.",
    );
    expect(signedOutDeletedMessage({ ...notice, recoverableUntil: null })).toBe(
      "Your account was deleted, so you were signed out on this device.",
    );
  });

  it.each([
    [{ code: "user_banned", message: "User is banned" }, true],
    [{ message: "User is banned" }, true],
    [{ code: "invalid_credentials" }, false],
    [null, false],
  ])("%j is a banned sign-in: %s", (error, want) => {
    expect(isBannedSignIn(error)).toBe(want);
  });

  it("asks after a banned answer too (Auth checks the ban before the password)", () => {
    const login = read("src/routes/login.tsx");
    expect(login).toMatch(/isWrongCredentials\(err\) \|\| isBannedSignIn\(err\)/);
    // A plain ban reads as deactivated, not Auth's "User is banned".
    expect(login).toContain(
      'if (mode === "signin" && isBannedSignIn(err)) msg = DEACTIVATED_SIGN_IN_MESSAGE;',
    );
    expect(DEACTIVATED_SIGN_IN_MESSAGE).toMatch(/deactivated by an administrator/);
  });

  it("reads the recovery date from the route", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({
        deletedAt: "2026-12-17T10:00:00Z",
        recoverableUntil: "2027-01-16T10:00:00Z",
      }),
    );
    expect(await deletedAccountNotice("me@x.io", fetcher as unknown as typeof fetch)).toEqual({
      deletedAt: "2026-12-17T10:00:00Z",
      recoverableUntil: "2027-01-16T10:00:00Z",
    });
  });

  it("the route passes the database's jsonb answer through", () => {
    const route = read("src/routes/api/auth/deleted-account.ts");
    expect(route).toContain(
      'typeof notice.recoverable_until === "string" ? notice.recoverable_until : null',
    );
  });
});
