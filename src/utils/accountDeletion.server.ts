// Deleting an account, recovering it, and deleting it for good.
//
// THE ASK. Someone deletes their account, or an admin does, and then asks for
// it back. Deleting used to remove the user at once, and everything they owned
// with it, so there was nothing to give back. Now an account is HELD for the
// window an admin sets (Admin → IAM → Settings → Data retention → Deleted
// accounts, 30 days by default): banned, signed out everywhere, listed in
// Admin → IAM as Deleted with Recover, and nothing it owns is touched. Recovered,
// the same email and password work again. When the window ends the maintenance
// pass deletes it for good (purgeExpiredAccounts, below), and it leaves the
// list because there is no account left to list. A window of 0 deletes at once,
// as before. The database half is migration 20270102000000.
//
// WHILE HELD, NOTHING ACTS AS THE ACCOUNT. Deleting used to end every embed,
// share link, trigger token, chat app, API key and schedule by deleting them.
// They still exist now, so each place that acts as an account without its
// session asks deletedOwnerRefusal(), notDeletedOwners() or withoutDeletedOwners() first (see
// tests/unit/accountRecovery.test.ts for the list). They all work again if the
// account is recovered, because nothing was revoked.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { DELETED_ACCOUNT_NOTICE_DEFAULT_DAYS } from "@/lib/retention";
import { auditEvent } from "@/utils/audit.server";

/** The migration recovery arrives with, named when it is missing. */
export const ACCOUNT_RECOVERY_MIGRATION = "20270102000000";

/** A table, column or function that is not in the database yet. */
const MISSING = /does not exist|could not find|schema cache/i;

/** One held account, as Admin → IAM lists it. */
export type AccountDeletion = {
  user_id: string;
  email: string | null;
  deleted_at: string;
  purge_after: string;
  /** Null when the person deleted their own account. */
  deleted_by: string | null;
  deleted_by_email: string | null;
};

/**
 * Days a deleted account is kept before it is deleted for good. 0 before the
 * setting exists (migration 20270101000000 not applied): delete at once, as
 * the app always did. Any other failed read throws: a deletion that cannot
 * tell whether it may be undone does not guess.
 */
export async function deletionWindowDays(): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from("iam_settings")
    .select("deleted_account_notice_days")
    .eq("id", true)
    .maybeSingle();
  if (error) {
    if (MISSING.test(error.message)) return 0;
    throw new Error(`could not read how long deleted accounts are kept: ${error.message}`);
  }
  return Number(data?.deleted_account_notice_days ?? DELETED_ACCOUNT_NOTICE_DEFAULT_DAYS);
}

export type DeleteOutcome =
  { kind: "held"; deletedAt: string; purgeAfter: string; already: boolean } | { kind: "deleted" };

/** Whether the recovery tables are in this database at all. */
async function recoveryInstalled(): Promise<boolean> {
  const { error } = await supabaseAdmin.from("account_deletions").select("user_id").limit(1);
  if (!error) return true;
  if (MISSING.test(error.message)) return false;
  throw new Error(error.message);
}

/**
 * Delete an account: held for the window, or at once when the window is 0.
 * `actor` is the admin doing it, or null for the person themselves. An identity
 * provider has a name (providerActor, below) and no id.
 *
 * Deleting for good does not come back, so it happens only when the window is
 * 0 or recovery is not installed. A database that has the tables but answers
 * "no such function" (a schema cache not yet reloaded after the migration) is
 * refused, never deleted for good by accident.
 */
export async function deleteAccount(
  userId: string,
  actor: { id: string | null; email: string | null } | null,
): Promise<DeleteOutcome> {
  const days = await deletionWindowDays();
  if (days > 0) {
    const { data, error } = await supabaseAdmin.rpc("account_soft_delete", {
      p_user: userId,
      p_actor: actor?.id ?? null,
      p_actor_email: actor?.email ?? null,
    });
    if (!error) {
      const held = (data ?? {}) as {
        deleted_at?: string;
        purge_after?: string;
        already?: boolean;
        sessions_ended?: boolean;
      };
      if (held.sessions_ended === false && !held.already) {
        console.warn(
          `[account-deletion] ${userId} is held as deleted, but its sessions could not be ended; its devices sign out when they next ask Auth`,
        );
      }
      forgetDeletedOwners();
      return {
        kind: "held",
        deletedAt: String(held.deleted_at),
        purgeAfter: String(held.purge_after),
        already: held.already === true,
      };
    }
    if (/account_not_found/.test(error.message)) throw new Error("This account no longer exists.");
    // The window was set to 0 between the read above and the call: at once.
    const off = /account_recovery_off/.test(error.message);
    if (!off) {
      if (!MISSING.test(error.message) || (await recoveryInstalled())) {
        throw new Error(
          MISSING.test(error.message)
            ? "The database has not loaded account recovery yet, so nothing was deleted. Try again in a minute."
            : error.message,
        );
      }
    }
  }
  const { error } = await supabaseAdmin.auth.admin.deleteUser(userId);
  if (error) throw new Error(error.message);
  forgetDeletedOwners();
  return { kind: "deleted" };
}

const RECOVER_REFUSALS: [RegExp, string][] = [
  [/account_not_deleted/, "This account is not deleted, so there is nothing to recover."],
  [
    /account_recovery_ended/,
    "This account's recovery window has ended; it is being permanently deleted.",
  ],
  [/account_not_found/, "This account has already been permanently deleted."],
];

/** Give a held account back. Its email and password work again. */
export async function recoverAccount(
  userId: string,
): Promise<{ email: string | null; stillBanned: boolean }> {
  const { data, error } = await supabaseAdmin.rpc("account_recover", { p_user: userId });
  if (error) {
    const known = RECOVER_REFUSALS.find(([re]) => re.test(error.message));
    throw new Error(known ? known[1] : error.message);
  }
  forgetDeletedOwners();
  const r = (data ?? {}) as { email?: string | null; still_banned?: boolean };
  return { email: r.email ?? null, stillBanned: r.still_banned === true };
}

/** The held account, or null when the account is not deleted. */
export async function readAccountDeletion(userId: string): Promise<AccountDeletion | null> {
  const { data, error } = await supabaseAdmin
    .from("account_deletions")
    .select("user_id, email, deleted_at, purge_after, deleted_by, deleted_by_email")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    if (MISSING.test(error.message)) return null;
    throw new Error(error.message);
  }
  return (data as AccountDeletion | null) ?? null;
}

// --- Deleted by the identity provider -------------------------------------------
//
// FOUND WITH A REAL PROVIDER (2026-12-21). A SCIM DELETE removed the account and
// everything it owned at once. Okta never sends one, but authentik sends one for
// everybody who loses access to the application, so one wrong setting there
// erased people's work here. Such an account is held for the same window now,
// and an admin can recover it.
//
// To the provider it is gone, as SCIM says it must be (RFC 7644 §3.6): not
// found, not listed, and not in the way when the provider sends the person
// again. Then they get this account back, with what it owned. An account an
// ADMIN deleted is another matter: the provider sees that one as inactive, and
// cannot bring it back.

/** Who deleted it, when that was a provider: "scim:" and its token's label. */
export const PROVIDER_ACTOR = "scim:";

export function providerActor(label: string): { id: null; email: string } {
  return { id: null, email: `${PROVIDER_ACTOR}${label}` };
}

/** The account a provider deleted that is still held, by id or by address. */
export async function heldByProvider(
  by: { userId: string } | { email: string },
): Promise<{ user_id: string; purge_after: string } | null> {
  const { data, error } = await supabaseAdmin
    .from("account_deletions")
    .select("user_id, purge_after")
    .eq("userId" in by ? "user_id" : "email", "userId" in by ? by.userId : by.email)
    .is("deleted_by", null)
    .like("deleted_by_email", `${PROVIDER_ACTOR}%`)
    .limit(1);
  if (error) {
    if (MISSING.test(error.message)) return null;
    throw new Error(error.message);
  }
  return data?.[0] ?? null;
}

/** Every held account, by user id. Empty before the migration. */
export async function listAccountDeletions(): Promise<Map<string, AccountDeletion>> {
  const { data, error } = await supabaseAdmin
    .from("account_deletions")
    .select("user_id, email, deleted_at, purge_after, deleted_by, deleted_by_email");
  if (error) {
    if (MISSING.test(error.message)) return new Map();
    throw new Error(error.message);
  }
  return new Map(((data ?? []) as AccountDeletion[]).map((d) => [d.user_id, d]));
}

/**
 * Delete a held account for good now, without waiting for its window (Admin →
 * IAM → Delete now). Only a held account: anything else goes through
 * deleteAccount first.
 */
export async function purgeAccountNow(userId: string): Promise<AccountDeletion> {
  const held = await readAccountDeletion(userId);
  if (!held) throw new Error("Only a deleted account can be deleted permanently.");
  const { error } = await supabaseAdmin.auth.admin.deleteUser(userId);
  if (error) throw new Error(error.message);
  forgetDeletedOwners();
  return held;
}

/** Held accounts deleted for good per pass; the rest wait for the next minute. */
const PURGE_PER_PASS = 25;

/**
 * Delete for good every held account whose window has ended. Called by the
 * maintenance pass every minute. Each deletion takes everything the account
 * owned with it (owner_fk_cascades), and the trigger on auth.users removes its
 * record, which takes it out of Admin → IAM.
 */
export async function purgeExpiredAccounts(): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from("account_deletions")
    .select("user_id, email, deleted_at, purge_after")
    .lte("purge_after", new Date().toISOString())
    .order("purge_after", { ascending: true })
    .limit(PURGE_PER_PASS);
  if (error) {
    if (MISSING.test(error.message)) return 0;
    throw new Error(error.message);
  }
  let purged = 0;
  for (const row of (data ?? []) as Pick<
    AccountDeletion,
    "user_id" | "email" | "deleted_at" | "purge_after"
  >[]) {
    const { error: delError } = await supabaseAdmin.auth.admin.deleteUser(row.user_id);
    if (delError && !/not found/i.test(delError.message)) {
      console.warn(`[account-deletion] could not delete ${row.user_id}: ${delError.message}`);
      continue;
    }
    if (delError) {
      // Deleted some other way already: only its record is left.
      await supabaseAdmin.from("account_deletions").delete().eq("user_id", row.user_id);
    }
    purged++;
    auditEvent({
      userId: null,
      actorEmail: "maintenance pass",
      action: "account.purge",
      resourceType: "user",
      resourceId: row.user_id,
      resourceName: row.email ?? undefined,
      detail: { deleted_at: row.deleted_at, purge_after: row.purge_after },
    });
  }
  if (purged > 0) forgetDeletedOwners();
  return purged;
}

// --- Deleted owners ------------------------------------------------------

/** How long one read of the held accounts is reused. */
const OWNERS_TTL_MS = 30_000;
let owners: { at: number; ids: Set<string> } | null = null;

/**
 * Drop the cached list, after this process deletes or recovers an account,
 * and the licence's per-owner answers with it (API keys ask those). Other
 * processes catch up within their caches' lifetimes (30 s here, 60 s there).
 */
export function forgetDeletedOwners(): void {
  owners = null;
  void import("@/utils/license.server").then((m) => m.forgetLicenseCache()).catch(() => undefined);
}

/**
 * The ids of every held account. Empty before the migration; any other failed
 * read throws, so the caller refuses rather than acts as a deleted account.
 */
export async function deletedOwnerIds(): Promise<Set<string>> {
  if (owners && Date.now() - owners.at < OWNERS_TTL_MS) return owners.ids;
  const { data, error } = await supabaseAdmin.from("account_deletions").select("user_id");
  if (error) {
    if (MISSING.test(error.message)) {
      owners = { at: Date.now(), ids: new Set() };
      return owners.ids;
    }
    throw new Error(`could not read which accounts are deleted: ${error.message}`);
  }
  owners = { at: Date.now(), ids: new Set((data ?? []).map((r) => String(r.user_id))) };
  return owners.ids;
}

export async function isDeletedOwner(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  return (await deletedOwnerIds()).has(String(userId));
}

/**
 * Scheduled work: the same query, without rows whose owner is held as deleted.
 *
 * In the query, not after it: every scheduled read takes the first N rows due,
 * and a deleted account's rows stay due (nothing claims them), so filtering
 * the N afterwards would let one deleted account with N due jobs fill every
 * pass and starve everybody else. `ids` comes from deletedOwnerIds(), read
 * before the query is sent.
 */
export function notDeletedOwners<
  Q extends { not(column: string, operator: string, value: unknown): unknown },
>(query: Q, ids: ReadonlySet<string>, column = "user_id"): Q {
  if (ids.size === 0) return query;
  return query.not(column, "in", `(${[...ids].join(",")})`) as Q;
}

/**
 * Scheduled work: the rows whose owner is not held as deleted. A pass that
 * cannot tell throws, and the scheduler folds that into the pass's errors:
 * the work waits a minute rather than runs for an account that was deleted.
 */
export async function withoutDeletedOwners<T extends { user_id?: unknown }>(
  rows: readonly T[] | null | undefined,
): Promise<T[]> {
  const list = [...(rows ?? [])];
  if (list.length === 0) return list;
  const ids = await deletedOwnerIds();
  if (ids.size === 0) return list;
  return list.filter((r) => !(r.user_id && ids.has(String(r.user_id))));
}

/** What a public route answers when the account behind it is deleted. */
export const DELETED_OWNER_MESSAGE = "The account behind this has been deleted.";

/**
 * Public routes (embeds, share links, trigger tokens, chat apps): null when
 * the owner may be acted for; otherwise the status and sentence to answer with.
 */
export async function deletedOwnerRefusal(
  userId: string | null | undefined,
): Promise<{ status: number; error: string } | null> {
  try {
    return (await isDeletedOwner(userId)) ? { status: 403, error: DELETED_OWNER_MESSAGE } : null;
  } catch (e) {
    console.warn(`[account-deletion] ${(e as Error).message}`);
    return { status: 503, error: "Could not check the account behind this. Try again shortly." };
  }
}

// --- Telling the person ---------------------------------------------------

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A date as the account holder and the admin read it: "16 Jan 2027" (UTC). */
export function deletionDay(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? d.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : iso;
}

/**
 * Email the account's address that it was deleted and until when it can be
 * recovered, or that it was recovered. Best effort: nothing waits on it, and
 * nothing is sent where no mailer is configured.
 */
export function tellAccountHolder(
  email: string | null | undefined,
  what: { kind: "held"; purgeAfter: string; byAdmin: boolean } | { kind: "recovered" },
): void {
  if (!email) return;
  void (async () => {
    const { isMailerConfigured, sendMail } = await import("@/lib/email/mailer.server");
    if (!isMailerConfigured()) return;
    const { emailShell, siteUrl } = await import("@/utils/bi/refresh.server");
    const login = `${siteUrl()}/login`;
    if (what.kind === "held") {
      const by = what.byAdmin ? "An administrator deleted" : "You deleted";
      const html = emailShell(
        "Your AgentSwarms account was deleted",
        `<p>${by} your AgentSwarms account (${esc(email)}).</p>` +
          `<p>It can be recovered until <strong>${esc(deletionDay(what.purgeAfter))}</strong>. To get it back, ask your administrator before then. After that date the account and everything in it are permanently deleted.</p>`,
        login,
        "Open AgentSwarms",
      );
      await sendMail({ to: email, subject: "Your AgentSwarms account was deleted", html });
    } else {
      const html = emailShell(
        "Your AgentSwarms account was recovered",
        `<p>An administrator recovered your AgentSwarms account (${esc(email)}). Sign in with your usual email and password; your work is as you left it.</p>`,
        login,
        "Sign in",
      );
      await sendMail({ to: email, subject: "Your AgentSwarms account was recovered", html });
    }
  })().catch((e) =>
    console.warn(`[account-deletion] email not sent: ${e instanceof Error ? e.message : e}`),
  );
}
