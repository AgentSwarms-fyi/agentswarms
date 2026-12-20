// Seat licensing on the server: the licence an installation holds, applying a
// new key, the minute-by-minute reconcile, the weekly reminder, and the one
// question the rest of the app asks: may this user's API keys work?
//
// Where the rules live:
// - src/lib/license/format.ts, verify.server.ts: what a key is, and checking
//   one offline against the public keys built into this version;
// - src/lib/license/rules.ts: where an install stands, its banner, reminders;
// - supabase/migrations/20261231000000_seat_licensing.sql: who holds a seat,
//   and GoTrue's hook that refuses sign-in (license_admit).
//
// The database keeps the key and what the app read from it. The reconcile
// below checks the stored key again every minute and rewrites those fields
// from it, so an edit by hand does not last; and the licence's terms
// (LICENSE.md) forbid getting round the key.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { normaliseKey, type LicensePayload } from "@/lib/license/format";
import {
  bannerFor,
  endsAt,
  licenseStatus,
  reminderDue,
  type Banner,
  type LicenseStatus,
} from "@/lib/license/rules";
import { verifyLicenseKey } from "@/lib/license/verify.server";

type StateRow = Database["public"]["Tables"]["license_state"]["Row"];

export type LicenseView = {
  installId: string;
  status: LicenseStatus;
  banner: Banner;
  /** The stored key, when it is genuine (it may have ended). */
  key: LicensePayload | null;
  /** Why the stored key is not being honoured, when there is one and it is not. */
  keyProblem: string | null;
  /** Why AGENTSWARMS_LICENSE_KEY was not applied, when it is set and was not. */
  settingProblem: string | null;
  rootUserId: string | null;
  otherUsers: number;
  seatsUsed: number;
  appliedAt: string | null;
  reminderSentAt: string | null;
};

async function readState(): Promise<StateRow> {
  const { data, error } = await supabaseAdmin
    .from("license_state")
    .select("*")
    .eq("id", true)
    .maybeSingle();
  if (error) throw new Error(`could not read the licence: ${error.message}`);
  if (!data)
    throw new Error(
      "the licence table is empty: apply migration 20261231000000_seat_licensing.sql",
    );
  return data;
}

async function counts(): Promise<{
  rootUserId: string | null;
  otherUsers: number;
  seatsUsed: number;
}> {
  const { data, error } = await supabaseAdmin.rpc("license_counts");
  if (error) throw new Error(`could not count users: ${error.message}`);
  const row = (data ?? [])[0];
  return {
    rootUserId: row?.root_user_id ?? null,
    otherUsers: row?.other_users ?? 0,
    seatsUsed: row?.seats_used ?? 0,
  };
}

/** The stored key, checked: genuine (perhaps ended), or why not. */
function storedKey(
  row: StateRow,
  now: Date,
): { key: LicensePayload | null; problem: string | null } {
  if (!row.license_key) return { key: null, problem: null };
  const r = verifyLicenseKey(row.license_key, { installId: row.install_id, now });
  if (r.ok) return { key: r.license, problem: null };
  if (r.code === "expired" && r.license) return { key: r.license, problem: null };
  return { key: null, problem: r.reason };
}

/** `timeZone`: the reader's, so the banner's dates match the page's (rules.ts). */
export async function licenseView(now = new Date(), timeZone?: string): Promise<LicenseView> {
  const [row, c] = await Promise.all([readState(), counts()]);
  const { key, problem } = storedKey(row, now);
  const status = licenseStatus({
    key,
    graceUntil: row.grace_until,
    otherUsers: c.otherUsers,
    seatsUsed: c.seatsUsed,
    now,
  });
  return {
    installId: row.install_id,
    status,
    banner: bannerFor(status, now, timeZone),
    key,
    keyProblem: problem,
    settingProblem: row.setting_problem,
    rootUserId: c.rootUserId,
    otherUsers: c.otherUsers,
    seatsUsed: c.seatsUsed,
    appliedAt: row.applied_at,
    reminderSentAt: row.reminder_sent_at,
  };
}

// A minute is the most a changed licence (a key applied, a seat freed) takes
// to reach API keys; sign-in sees it at once, through the hook.
const TTL_MS = 60_000;
let cached: { at: number; view: LicenseView } | null = null;
const userCache = new Map<string, { at: number; answer: Allowed }>();
export function forgetLicenseCache(): void {
  cached = null;
  userCache.clear();
}
async function cachedView(): Promise<LicenseView> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.view;
  const view = await licenseView();
  cached = { at: Date.now(), view };
  return view;
}

/** The fields the hook reads, from a key that checks. */
function fieldsFrom(p: LicensePayload) {
  return {
    key_id: p.id,
    kind: p.kind,
    licensee: p.licensee,
    seats: p.seats,
    issued_at: p.issuedAt,
    expires_at: p.expiresAt,
  };
}

/**
 * Keep at most `seats` holders: a key with fewer seats than are held keeps
 * the longest-held, and the rest take a seat again at their next sign-in if
 * one is free. Nobody's work or keys change.
 */
async function trimSeats(seats: number): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from("license_seats")
    .select("user_id")
    .order("since", { ascending: true });
  if (error) throw new Error(error.message);
  const extra = (data ?? []).slice(seats).map((r) => r.user_id);
  if (extra.length) await supabaseAdmin.from("license_seats").delete().in("user_id", extra);
}

export type ApplyResult = { ok: true; license: LicensePayload } | { ok: false; error: string };

/** Apply a pasted key (or the setting's): checked, stored, in force at once. */
export async function applyLicenseKey(text: string, byUserId: string | null): Promise<ApplyResult> {
  const row = await readState();
  const r = verifyLicenseKey(text, { installId: row.install_id });
  if (!r.ok) return { ok: false, error: r.reason };
  const { error } = await supabaseAdmin
    .from("license_state")
    .update({
      license_key: normaliseKey(text),
      ...fieldsFrom(r.license),
      applied_at: new Date().toISOString(),
      applied_by: byUserId,
      // A key ends the grace period and restarts the reminders.
      grace_until: null,
      reminder_sent_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", true);
  if (error)
    return { ok: false, error: `The key checks, but it could not be saved: ${error.message}` };
  await trimSeats(r.license.seats);
  forgetLicenseCache();
  return { ok: true, license: r.license };
}

function adminEmail(): string {
  return (process.env.ADMIN_EMAIL || "").trim();
}

/**
 * Run by the scheduler every minute (it holds the lease): pin the root admin,
 * apply AGENTSWARMS_LICENSE_KEY when it is newer than the stored key, and put
 * the fields the hook reads back to what the stored key says.
 */
export async function reconcileLicense(now = new Date()): Promise<void> {
  // A database without the licensing migration: nothing to do, and nothing
  // to report every minute until it is applied.
  const probe = await supabaseAdmin.from("license_state").select("id").limit(1);
  if (
    probe.error &&
    /does not exist|could not find the table|schema cache/i.test(probe.error.message)
  )
    return;
  await supabaseAdmin.rpc("license_pin_root", { p_email: adminEmail() });
  let row = await readState();

  const setting = (process.env.AGENTSWARMS_LICENSE_KEY || "").trim();
  let settingProblem: string | null = null;
  if (setting && normaliseKey(setting) !== row.license_key) {
    const r = verifyLicenseKey(setting, { installId: row.install_id, now });
    const stored = storedKey(row, now).key;
    if (!r.ok) settingProblem = `AGENTSWARMS_LICENSE_KEY was not applied: ${r.reason}`;
    else if (!stored || Date.parse(r.license.issuedAt) > Date.parse(stored.issuedAt)) {
      const applied = await applyLicenseKey(setting, null);
      if (!applied.ok) settingProblem = `AGENTSWARMS_LICENSE_KEY was not applied: ${applied.error}`;
      row = await readState();
    }
  }
  if (settingProblem !== row.setting_problem)
    await supabaseAdmin
      .from("license_state")
      .update({ setting_problem: settingProblem })
      .eq("id", true);

  // The fields must say what the key says; a key that no longer checks
  // (changed, or signed by a key this version does not know) grants nothing.
  if (row.license_key) {
    const { key } = storedKey(row, now);
    const want = key
      ? fieldsFrom(key)
      : {
          key_id: null,
          kind: null,
          licensee: null,
          seats: null,
          issued_at: null,
          expires_at: null,
        };
    const differs =
      row.key_id !== want.key_id ||
      row.kind !== want.kind ||
      row.licensee !== want.licensee ||
      row.seats !== want.seats ||
      (row.issued_at ? Date.parse(row.issued_at) : null) !==
        (want.issued_at ? Date.parse(want.issued_at) : null) ||
      (row.expires_at ? Date.parse(row.expires_at) : null) !==
        (want.expires_at ? Date.parse(want.expires_at) : null);
    if (differs) {
      console.warn(
        "[license] the stored licence fields did not match the key; put back from the key",
      );
      await supabaseAdmin
        .from("license_state")
        .update({ ...want, updated_at: now.toISOString() })
        .eq("id", true);
      if (key) await trimSeats(key.seats);
    }
  }
  forgetLicenseCache();
}

async function adminRecipients(rootUserId: string | null): Promise<string[]> {
  const ids = new Set<string>();
  if (rootUserId) ids.add(rootUserId);
  const { data } = await supabaseAdmin
    .from("user_roles")
    .select("user_id")
    .eq("role", "superadmin");
  for (const r of data ?? []) ids.add(r.user_id);
  const emails: string[] = [];
  for (const id of ids) {
    const { data: u } = await supabaseAdmin.auth.admin.getUserById(id);
    const banned = u.user?.banned_until && Date.parse(u.user.banned_until) > Date.now();
    if (u.user?.email && !banned) emails.push(u.user.email);
  }
  return emails;
}

/** The weekly reminder, from 60 days before the end, until a new key. */
export async function sendLicenseReminders(now = new Date()): Promise<{ sent: number }> {
  let view: LicenseView;
  try {
    view = await licenseView(now);
  } catch (e) {
    if (
      /does not exist|could not find the table|schema cache|licence table is empty/i.test(
        (e as Error).message,
      )
    )
      return { sent: 0 }; // the licensing migration is not applied yet
    throw e;
  }
  if (!reminderDue(view.status, view.reminderSentAt, now)) return { sent: 0 };
  const { isMailerConfigured, sendMail } = await import("@/lib/email/mailer.server");
  if (!isMailerConfigured()) return { sent: 0 }; // the Licence page says so instead
  const { emailShell, siteUrl } = await import("@/utils/bi/refresh.server");
  const banner = view.banner;
  const end =
    endsAt(view.status) ?? (view.status.state === "expired" ? view.status.key.expiresAt : null);
  if (!banner || !end) return { sent: 0 };
  const subject =
    view.status.state === "expired"
      ? "AgentSwarms: the licence has ended"
      : `AgentSwarms: the licence ends on ${new Date(end).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`;
  const body =
    `<p>${banner.text}</p>` +
    "<p>On Admin → Licence you will find the install ID to send with a request for a key, and where to apply it. Nothing anyone made is deleted.</p>";
  const html = emailShell(subject, body, `${siteUrl()}/admin/license`, "Open Admin → Licence");
  let sent = 0;
  for (const to of await adminRecipients(view.rootUserId)) {
    const r = await sendMail({ to, subject, html });
    if (r.sent) sent++;
  }
  if (sent > 0)
    await supabaseAdmin
      .from("license_state")
      .update({ reminder_sent_at: now.toISOString() })
      .eq("id", true);
  return { sent };
}

export type Allowed = { ok: true } | { ok: false; error: string };

/**
 * May this user's API keys work now? The same rules as signing in: the root
 * admin always; nobody deactivated; everyone during grace; otherwise only a
 * user holding a seat on a licence in its dates. A refusal changes nothing:
 * the key works again as soon as its owner holds a seat (or is reactivated,
 * or the licence is renewed).
 */
export async function licenseAllowsUser(userId: string): Promise<Allowed> {
  const hit = userCache.get(userId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.answer;
  const answer = await decide(userId);
  userCache.set(userId, { at: Date.now(), answer });
  return answer;
}

async function decide(userId: string): Promise<Allowed> {
  let view: LicenseView;
  try {
    view = await cachedView();
  } catch (e) {
    // Licensing not installed yet (the migration not applied): nothing changes.
    console.warn(`[license] ${(e as Error).message}`);
    return { ok: true };
  }
  const { data: u } = await supabaseAdmin.auth.admin.getUserById(userId);
  if (u.user?.banned_until && Date.parse(u.user.banned_until) > Date.now()) {
    // A deleted account is held by the same ban (accountDeletion.server.ts):
    // say which, since "reactivated" is not what brings it back.
    const { isDeletedOwner } = await import("@/utils/accountDeletion.server");
    const deleted = await isDeletedOwner(userId).catch(() => false);
    return {
      ok: false,
      error: deleted
        ? "This key's owner account has been deleted. The key works again if an administrator recovers the account."
        : "This key's owner has been deactivated. The key works again if they are reactivated.",
    };
  }
  if (userId === view.rootUserId) return { ok: true };
  const s = view.status;
  if (s.state === "grace") return { ok: true };
  if (s.state === "expired")
    return {
      ok: false,
      error: "This workspace's licence has ended. The key works again once it is renewed.",
    };
  if (s.state !== "active")
    return {
      ok: false,
      error:
        "AgentSwarms here is free for one user, its administrator. The key works again once a licence or a trial adds its owner.",
    };
  const { data } = await supabaseAdmin
    .from("license_seats")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  return data
    ? { ok: true }
    : {
        ok: false,
        error:
          "This key's owner holds no seat on the licence. The key works again once they sign in to a free seat.",
      };
}

/** Would a new person get in now? For the sign-up page: yes or no, nothing more. */
export async function licenseJoinable(): Promise<boolean> {
  try {
    const v = await cachedView();
    if (v.status.state === "grace") return true;
    return v.status.state === "active" && v.seatsUsed < v.status.key.seats;
  } catch {
    return true; // licensing not installed: sign-up is as it was
  }
}

/** Why an admin cannot add a user now, or null when they can. */
export async function whyNoUserCanBeAdded(): Promise<string | null> {
  forgetLicenseCache();
  const v = await cachedView();
  const s = v.status;
  if (s.state === "grace") return null;
  if (s.state === "active")
    return v.seatsUsed < s.key.seats
      ? null
      : `All ${s.key.seats} seat${s.key.seats === 1 ? " is" : "s are"} taken. Deactivate or delete a user to free one, or apply a licence with more users on Admin → Licence.`;
  if (s.state === "expired")
    return "The licence has ended. Apply a new key on Admin → Licence to add users.";
  return "AgentSwarms is free for one user. Apply a licence or a trial key on Admin → Licence to add users.";
}
