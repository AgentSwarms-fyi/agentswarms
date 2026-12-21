// SCIM 2.0 provisioning, the server side: the token check every request
// passes, and the User and Group operations over Supabase Auth, profiles
// and the IAM groups the rest of the platform already reads.
//
// One rule runs through all of it: SCIM may never remove the last way in.
// A superadmin cannot be deactivated or deleted from here, whatever the
// IdP says — an IdP misconfiguration (or a compromised token) must not be
// able to lock the instance. The refusal is a 403 the IdP shows an admin.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  SCIM_CONTENT_TYPE,
  SCIM_GROUP_SCHEMA,
  SCIM_SCHEMA,
  ScimError,
  applyGroupPatch,
  applyUserPatch,
  displayNameFrom,
  hashScimToken,
  looksLikeScimToken,
  parseScimFilter,
  readPatch,
  readScimUser,
  scimErrorBody,
  type ScimGroupState,
  type ScimPatchOp,
  type ScimUserState,
} from "@/lib/scim";
import { auditEvent } from "@/utils/audit.server";
import { isProtectedAccount } from "@/utils/iam.server";
import { groupMembershipChanged } from "@/utils/kms/membershipChanged.server";
import { envInt, rateLimitedGlobal } from "@/utils/rateLimit.server";
import { trustedClientIp } from "@/utils/requestMeta.server";

const BAN_DURATION = "87600h"; // the same ~10 years the IAM page uses
const MAX_BODY_BYTES = 256 * 1024;

// --- Responses ---------------------------------------------------------------

export const scimJson = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": SCIM_CONTENT_TYPE, ...headers },
  });

export const scimFail = (status: number, detail: string, scimType?: string) =>
  scimJson(scimErrorBody(status, detail, scimType), status);

/** Over the limit, and when to come back: identity providers wait and go on. */
const scimTooMany = () =>
  scimJson(scimErrorBody(429, "Too many requests", "tooMany"), 429, { "Retry-After": "30" });

/** Run a handler and turn a ScimError into the SCIM error body it means. */
export async function scimHandler(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ScimError) return scimFail(e.status, e.message, e.scimType);
    const message = (e as Error).message || "Internal error";
    console.error("[scim]", message);
    return scimFail(500, message);
  }
}

export async function readScimBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new ScimError(413, "Request body too large", "tooLarge");
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ScimError(400, "Request body is not JSON", "invalidSyntax");
  }
}

/** The resource id is the last path segment; read it from the path, never a header. */
export function idFromPath(request: Request): string {
  const url = new URL(request.url);
  const last = url.pathname.replace(/\/+$/, "").split("/").pop() ?? "";
  return decodeURIComponent(last);
}

/** `https://host/api/scim/v2`, from the request so the IdP's own view of us is used. */
export function scimBaseUrl(request: Request): string {
  const url = new URL(request.url);
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
  return `${proto}://${host}/api/scim/v2`;
}

// --- Authentication ------------------------------------------------------------

export type ScimActor = {
  tokenId: string;
  label: string;
  createdBy: string | null;
};

export type ScimAuth = { ok: true; actor: ScimActor } | { ok: false; response: Response };

/**
 * Authenticate `Authorization: Bearer scim_...`. Unknown and revoked tokens
 * are rate limited together so a token cannot be guessed at speed; a known
 * token is counted so the SSO tab can show when the IdP last synced.
 */
export async function authenticateScim(request: Request): Promise<ScimAuth> {
  const raw = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  // 25 a second: what Microsoft Entra ID asks of a SCIM server.
  const limit = envInt("SCIM_RATE_LIMIT_PER_MIN", 1500);
  // Two allowances (2026-12-20). The provider's own token has the shared one;
  // calls without a token that works have one of their own, per address, which
  // they cannot spend for it. Before, strangers' calls were counted first, and
  // enough of them refused the provider's. A malformed token costs no lookup.
  const refused = async (response: Response): Promise<ScimAuth> => {
    const strangers = Math.min(limit, 300);
    if (
      await rateLimitedGlobal(`scim:refused:${trustedClientIp(request) || "direct"}`, strangers)
    ) {
      return { ok: false, response: scimTooMany() };
    }
    return { ok: false, response };
  };
  if (!looksLikeScimToken(raw)) {
    return refused(
      scimJson(scimErrorBody(401, "A provisioning token is required"), 401, {
        "WWW-Authenticate": 'Bearer realm="scim"',
      }),
    );
  }
  const hash = await hashScimToken(raw);
  const { data: row, error: tokenErr } = await supabaseAdmin
    .from("iam_scim_tokens")
    .select("id, label, created_by, revoked_at, use_count")
    .eq("token_hash", hash)
    .maybeSingle();
  // R248: a lookup that failed is not a token that is invalid. A 401 tells
  // the IdP its credential was revoked, and some disable the app on it; a
  // 503 is the truth, and they retry it.
  if (tokenErr) {
    return {
      ok: false,
      response: scimFail(503, `Could not check the provisioning token: ${tokenErr.message}`),
    };
  }
  if (!row || row.revoked_at) {
    if (row) {
      auditEvent({
        userId: row.created_by,
        actorEmail: `scim:${row.label}`,
        action: "scim.access.denied",
        resourceType: "scim_token",
        resourceId: row.id,
        detail: { reason: "revoked" },
      });
    }
    return refused(
      scimJson(scimErrorBody(401, "Invalid or revoked provisioning token"), 401, {
        "WWW-Authenticate": 'Bearer realm="scim"',
      }),
    );
  }
  if (await rateLimitedGlobal("scim", limit)) {
    return { ok: false, response: scimTooMany() };
  }
  void supabaseAdmin
    .from("iam_scim_tokens")
    .update({ last_used_at: new Date().toISOString(), use_count: (row.use_count ?? 0) + 1 })
    .eq("id", row.id)
    .then(() => undefined);
  return { ok: true, actor: { tokenId: row.id, label: row.label, createdBy: row.created_by } };
}

/**
 * A read SCIM could not do. Every answer this file gives an identity provider
 * is taken as a fact about the directory - "no members", "no such group", "not
 * a user", "invalid token" - and the IdP acts on it. A read that failed is none
 * of those; it is a 503, which Okta and Entra retry (R248).
 */
function unreadable(what: string, error: { message: string }): ScimError {
  return new ScimError(503, `Could not read ${what}: ${error.message}`);
}

function audit(actor: ScimActor, action: string, resource: Record<string, unknown> = {}) {
  auditEvent({
    userId: actor.createdBy,
    actorEmail: `scim:${actor.label}`,
    action,
    resourceType: typeof resource.resourceType === "string" ? resource.resourceType : undefined,
    resourceId: typeof resource.resourceId === "string" ? resource.resourceId : undefined,
    resourceName: typeof resource.resourceName === "string" ? resource.resourceName : undefined,
    detail: {
      token_id: actor.tokenId,
      ...(resource.detail as Record<string, unknown> | undefined),
    },
  });
}

// --- Users ------------------------------------------------------------------------

type AdminUser = {
  id: string;
  email?: string;
  created_at?: string;
  updated_at?: string;
  banned_until?: string;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
};

/** The lookup before 20270109020000: every account through Auth's admin API, up to 10,000. */
async function usersPageBefore(
  attribute: "email" | "externalid" | "id" | null,
  value: string | null,
  offset: number,
  limit: number,
): Promise<{ users: AdminUser[]; total: number }> {
  const all: AdminUser[] = [];
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 500 });
    if (error) throw new ScimError(500, error.message);
    all.push(...(data.users as unknown as AdminUser[]));
    if (data.users.length < 500) break;
  }
  const want = (value ?? "").toLowerCase();
  const matching = all
    .filter((u) =>
      attribute === "email"
        ? (u.email ?? "").toLowerCase() === want ||
          String(u.app_metadata?.scim_user_name ?? "").toLowerCase() === want
        : attribute === "externalid"
          ? String(u.app_metadata?.scim_external_id ?? "") === value
          : attribute === "id"
            ? u.id === value
            : true,
    )
    .sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""));
  return { users: matching.slice(offset, offset + limit), total: matching.length };
}

/**
 * Accounts matching a lookup, a page at a time, and how many match
 * (20270109020000). It listed every account through Auth's admin API and
 * stopped at 10,000, past which a person was not found and made again.
 */
async function usersPage(
  attribute: "email" | "externalid" | "id" | null,
  value: string | null,
  offset: number,
  limit: number,
): Promise<{ users: AdminUser[]; total: number }> {
  const { data, error } = await supabaseAdmin.rpc("scim_users_page", {
    p_attribute: attribute,
    p_value: value,
    p_offset: offset,
    p_limit: limit,
  });
  // A database the migration has not reached yet answers as before.
  if (error && (error.code === "PGRST202" || /scim_users_page/.test(error.message)))
    return usersPageBefore(attribute, value, offset, limit);
  if (error) throw unreadable("the accounts", error);
  const rows = data ?? [];
  return {
    users: rows.map((r) => ({
      id: r.id,
      email: r.email ?? undefined,
      created_at: r.created_at,
      updated_at: r.updated_at,
      banned_until: r.banned_until ?? undefined,
      app_metadata: (r.app_metadata ?? {}) as Record<string, unknown>,
      user_metadata: (r.user_metadata ?? {}) as Record<string, unknown>,
    })),
    total: rows.length ? Number(rows[0].total) : 0,
  };
}

function isBanned(u: AdminUser): boolean {
  return Boolean(u.banned_until && new Date(u.banned_until).getTime() > Date.now());
}

type ProfileRow = {
  user_id: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
};

async function profilesFor(userIds: string[]): Promise<Map<string, ProfileRow>> {
  if (!userIds.length) return new Map();
  const { data, error } = await supabaseAdmin
    .from("profiles")
    .select("user_id, display_name, first_name, last_name")
    .in("user_id", userIds);
  if (error) throw unreadable("profiles", error);
  return new Map((data ?? []).map((p) => [p.user_id, p as ProfileRow]));
}

async function groupsFor(
  userIds: string[],
): Promise<Map<string, { value: string; display: string }[]>> {
  const out = new Map<string, { value: string; display: string }[]>();
  if (!userIds.length) return out;
  const { data: memberships, error: mErr } = await supabaseAdmin
    .from("iam_group_members")
    .select("user_id, group_id")
    .in("user_id", userIds);
  if (mErr) throw unreadable("group memberships", mErr);
  const groupIds = [...new Set((memberships ?? []).map((m) => m.group_id))];
  if (!groupIds.length) return out;
  const { data: groups, error: gErr } = await supabaseAdmin
    .from("iam_groups")
    .select("id, name")
    .in("id", groupIds);
  if (gErr) throw unreadable("groups", gErr);
  const nameOf = new Map((groups ?? []).map((g) => [g.id, g.name]));
  for (const m of memberships ?? []) {
    const list = out.get(m.user_id) ?? [];
    list.push({ value: m.group_id, display: nameOf.get(m.group_id) ?? m.group_id });
    out.set(m.user_id, list);
  }
  return out;
}

export function userResource(
  u: AdminUser,
  profile: ProfileRow | undefined,
  groups: { value: string; display: string }[],
  baseUrl: string,
) {
  const meta = u.app_metadata ?? {};
  const userName = typeof meta.scim_user_name === "string" ? meta.scim_user_name : (u.email ?? "");
  const givenName = profile?.first_name ?? undefined;
  const familyName = profile?.last_name ?? undefined;
  return {
    schemas: [SCIM_SCHEMA.user],
    id: u.id,
    ...(typeof meta.scim_external_id === "string" ? { externalId: meta.scim_external_id } : {}),
    userName,
    ...(givenName || familyName
      ? {
          name: {
            ...(givenName ? { givenName } : {}),
            ...(familyName ? { familyName } : {}),
            formatted: [givenName, familyName].filter(Boolean).join(" "),
          },
        }
      : {}),
    ...(profile?.display_name ? { displayName: profile.display_name } : {}),
    active: !isBanned(u),
    emails: u.email ? [{ value: u.email, primary: true, type: "work" }] : [],
    groups,
    meta: {
      resourceType: "User",
      created: u.created_at ?? null,
      lastModified: u.updated_at ?? u.created_at ?? null,
      location: `${baseUrl}/Users/${u.id}`,
    },
  };
}

async function resourcesForUsers(users: AdminUser[], baseUrl: string) {
  const ids = users.map((u) => u.id);
  const [profiles, groups] = await Promise.all([profilesFor(ids), groupsFor(ids)]);
  return users.map((u) => userResource(u, profiles.get(u.id), groups.get(u.id) ?? [], baseUrl));
}

/** One page of the users matching a lookup filter, or of every user, and how many match. */
export async function listScimUsers(
  filter: string | null,
  page: { startIndex: number; count: number },
  baseUrl: string,
) {
  const parsed = parseScimFilter(filter);
  let attribute: "email" | "externalid" | "id" | null = null;
  if (parsed) {
    switch (parsed.attribute) {
      case "username":
      case "emails.value":
      case 'emails[type eq "work"].value':
      case "emails[primary eq true].value":
        attribute = "email";
        break;
      case "externalid":
        attribute = "externalid";
        break;
      case "id":
        attribute = "id";
        break;
      default:
        throw new ScimError(
          400,
          `Unsupported filter attribute: ${parsed.attribute}`,
          "invalidFilter",
        );
    }
  }
  const { users, total } = await usersPage(
    attribute,
    parsed?.value ?? null,
    page.startIndex - 1,
    page.count,
  );
  return { resources: await resourcesForUsers(users, baseUrl), total };
}

async function getAuthUser(id: string): Promise<AdminUser> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ScimError(404, `No user ${id}`);
  const { data, error } = await supabaseAdmin.auth.admin.getUserById(id);
  // R248: "No user" only when the lookup says so. GoTrue reports a missing
  // user AS an error, with status 404; anything else is a lookup that failed,
  // and a 404 for it would tell the IdP a user it is deactivating is already
  // gone - so the account stays active.
  if (error && error.status !== 404) throw unreadable("the account", error);
  if (!data?.user) throw new ScimError(404, `No user ${id}`);
  const u = data.user as unknown as AdminUser;
  // Deleted by a provider and held for its recovery window: gone, as far as a
  // provider may see. A held account is always banned, so nobody else is asked.
  if (isBanned(u) && (await heldForProvider({ userId: u.id })))
    throw new ScimError(404, `No user ${id}`);
  return u;
}

/** heldByProvider, with a failed read said as one. */
async function heldForProvider(by: { userId: string } | { email: string }) {
  const { heldByProvider } = await import("@/utils/accountDeletion.server");
  try {
    return await heldByProvider(by);
  } catch (e) {
    throw unreadable("which accounts are deleted", e as Error);
  }
}

export async function getScimUser(id: string, baseUrl: string) {
  const u = await getAuthUser(id);
  return (await resourcesForUsers([u], baseUrl))[0];
}

async function stateOf(u: AdminUser): Promise<ScimUserState> {
  const profile = (await profilesFor([u.id])).get(u.id);
  const meta = u.app_metadata ?? {};
  return {
    email: (u.email ?? "").toLowerCase(),
    userName: typeof meta.scim_user_name === "string" ? meta.scim_user_name : (u.email ?? ""),
    externalId: typeof meta.scim_external_id === "string" ? meta.scim_external_id : null,
    givenName: profile?.first_name ?? null,
    familyName: profile?.last_name ?? null,
    // What the IdP set explicitly, not the derived name on the profile — so
    // an IdP that never sends displayName keeps it following the names.
    displayName: typeof meta.scim_display_name === "string" ? meta.scim_display_name : null,
    active: !isBanned(u),
  };
}

/** A superadmin, or the bootstrap admin, is out of SCIM's reach for deactivation and deletion. */
async function assertNotProtected(userId: string, what: string): Promise<void> {
  // R236: the role read used to drop its error, so a transient failure said
  // "not a superadmin" and SCIM went on to do the thing this function exists to
  // prevent — on the word of an identity provider, unattended, to the account
  // that administers the instance.
  let protectedAccount: boolean;
  try {
    protectedAccount = await isProtectedAccount(userId);
  } catch (e) {
    throw new ScimError(
      503,
      `Could not check whether this account is protected, so SCIM did not ${what} it: ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
  }
  if (protectedAccount) {
    throw new ScimError(
      403,
      `This account is a superadmin; SCIM cannot ${what} it. Demote it in IAM first.`,
    );
  }
}

async function writeProfile(userId: string, state: ScimUserState): Promise<void> {
  const display = displayNameFrom({
    displayName: state.displayName,
    name: { givenName: state.givenName ?? undefined, familyName: state.familyName ?? undefined },
    email: state.email,
  });
  const patch = {
    display_name: display,
    first_name: state.givenName,
    last_name: state.familyName,
  };
  const { data: existing, error: existingErr } = await supabaseAdmin
    .from("profiles")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  if (existingErr) throw unreadable("the profile", existingErr);
  const { error } = existing
    ? await supabaseAdmin.from("profiles").update(patch).eq("user_id", userId)
    : await supabaseAdmin.from("profiles").insert({ user_id: userId, ...patch });
  if (error) throw new ScimError(500, `Could not write the profile: ${error.message}`);
}

async function applyState(
  u: AdminUser,
  before: ScimUserState,
  after: ScimUserState,
  actor: ScimActor,
): Promise<void> {
  const changes: Record<string, unknown> = {};
  const authPatch: Record<string, unknown> = {};
  if (after.email !== before.email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(after.email)) {
      throw new ScimError(400, "The email is not valid", "invalidValue");
    }
    authPatch.email = after.email;
    authPatch.email_confirm = true;
    changes.email = after.email;
  }
  if (
    after.externalId !== before.externalId ||
    after.userName !== before.userName ||
    after.displayName !== before.displayName
  ) {
    authPatch.app_metadata = {
      ...(u.app_metadata ?? {}),
      scim_external_id: after.externalId,
      scim_user_name: after.userName,
      scim_display_name: after.displayName,
    };
    if (after.externalId !== before.externalId) changes.externalId = after.externalId;
    if (after.userName !== before.userName) changes.userName = after.userName;
  }
  if (after.active !== before.active) {
    if (!after.active) await assertNotProtected(u.id, "deactivate");
    // A deleted account is held by its ban until an admin recovers it or its
    // window ends (src/utils/accountDeletion.server.ts). Reactivating it here
    // would give a deleted account its sign-in back past Recover.
    if (after.active) {
      const { readAccountDeletion } = await import("@/utils/accountDeletion.server");
      if (await readAccountDeletion(u.id))
        throw new ScimError(
          409,
          "This account was deleted in AgentSwarms. An administrator can recover it in Admin → IAM until its recovery window ends.",
        );
    }
    authPatch.ban_duration = after.active ? "none" : BAN_DURATION;
    changes.active = after.active;
  }
  if (Object.keys(authPatch).length) {
    const { error } = await supabaseAdmin.auth.admin.updateUserById(u.id, authPatch);
    if (error) throw new ScimError(500, error.message);
    if (authPatch.email) {
      // The provider says whose address this is, so its single sign-on opens
      // this account under it (20270110000000). Said again on the next save.
      const { error: linkErr } = await supabaseAdmin.rpc("sso_vouch_accounts", { p_users: [u.id] });
      if (linkErr) console.warn(`[scim] ${u.id} not linked to single sign-on: ${linkErr.message}`);
    }
  }
  if (
    after.givenName !== before.givenName ||
    after.familyName !== before.familyName ||
    after.displayName !== before.displayName
  ) {
    await writeProfile(u.id, after);
    changes.name = { givenName: after.givenName, familyName: after.familyName };
    if (after.displayName !== before.displayName) changes.displayName = after.displayName;
  }
  if (Object.keys(changes).length) {
    audit(
      actor,
      "active" in changes
        ? after.active
          ? "scim.user.activate"
          : "scim.user.deactivate"
        : "scim.user.update",
      {
        resourceType: "user",
        resourceId: u.id,
        resourceName: after.email,
        detail: { changes },
      },
    );
  }
}

/**
 * Somebody the provider deleted comes back: the same account, with everything
 * it owned, as the provider describes them now. Null when their window ended
 * meanwhile; the account is deleted for good then, and they start afresh.
 */
async function bringBackScimUser(
  userId: string,
  input: ReturnType<typeof readScimUser>,
  actor: ScimActor,
  baseUrl: string,
) {
  const { purgeAccountNow, recoverAccount } = await import("@/utils/accountDeletion.server");
  try {
    await recoverAccount(userId);
  } catch (e) {
    if (!/recovery window has ended/.test((e as Error).message))
      throw new ScimError(503, `Could not bring the account back: ${(e as Error).message}`);
    await purgeAccountNow(userId);
    return null;
  }
  const u = await getAuthUser(userId);
  await applyState(
    u,
    await stateOf(u),
    {
      email: input.email,
      userName: input.userName ?? input.email,
      externalId: input.externalId ?? null,
      givenName: input.name?.givenName ?? null,
      familyName: input.name?.familyName ?? null,
      displayName: input.displayName ?? null,
      active: input.active !== false,
    },
    actor,
  );
  audit(actor, "scim.user.recover", {
    resourceType: "user",
    resourceId: userId,
    resourceName: input.email,
  });
  return getScimUser(userId, baseUrl);
}

export async function createScimUser(body: unknown, actor: ScimActor, baseUrl: string) {
  const input = readScimUser(body);
  const held = await heldForProvider({ email: input.email });
  if (held) {
    const back = await bringBackScimUser(held.user_id, input, actor, baseUrl);
    if (back) return back;
  }
  const { users: clashes } = await usersPage("email", input.email, 0, 1);
  const clash = clashes.find((u) => (u.email ?? "").toLowerCase() === input.email);
  if (clash) {
    throw new ScimError(409, `A user with userName ${input.email} already exists`, "uniqueness");
  }
  const { data, error } = await supabaseAdmin.auth.admin.createUser({
    email: input.email,
    email_confirm: true,
    app_metadata: {
      provisioned_by: "scim",
      scim_external_id: input.externalId ?? null,
      scim_user_name: input.userName ?? input.email,
      scim_display_name: input.displayName ?? null,
    },
    user_metadata: {
      full_name: displayNameFrom(input),
    },
  });
  if (error || !data.user) throw new ScimError(500, error?.message ?? "Could not create the user");
  const state: ScimUserState = {
    email: input.email,
    userName: input.userName ?? input.email,
    externalId: input.externalId ?? null,
    givenName: input.name?.givenName ?? null,
    familyName: input.name?.familyName ?? null,
    displayName: input.displayName ?? null,
    active: input.active !== false,
  };
  await writeProfile(data.user.id, state);
  if (!state.active) {
    const { error: banErr } = await supabaseAdmin.auth.admin.updateUserById(data.user.id, {
      ban_duration: BAN_DURATION,
    });
    if (banErr) throw new ScimError(500, banErr.message);
  }
  audit(actor, "scim.user.create", {
    resourceType: "user",
    resourceId: data.user.id,
    resourceName: input.email,
    detail: { externalId: state.externalId, active: state.active },
  });
  return getScimUser(data.user.id, baseUrl);
}

/** PUT: the IdP sends the whole resource; the attributes this server stores are replaced. */
export async function replaceScimUser(
  id: string,
  body: unknown,
  actor: ScimActor,
  baseUrl: string,
) {
  const u = await getAuthUser(id);
  const input = readScimUser(body);
  const before = await stateOf(u);
  const after: ScimUserState = {
    email: input.email,
    userName: input.userName ?? input.email,
    externalId: input.externalId === undefined ? before.externalId : input.externalId,
    givenName: input.name ? (input.name.givenName ?? null) : before.givenName,
    familyName: input.name ? (input.name.familyName ?? null) : before.familyName,
    displayName: input.displayName === undefined ? before.displayName : input.displayName,
    active: input.active === undefined ? before.active : input.active,
  };
  await applyState(u, before, after, actor);
  return getScimUser(id, baseUrl);
}

export async function patchScimUser(id: string, body: unknown, actor: ScimActor, baseUrl: string) {
  const u = await getAuthUser(id);
  const ops: ScimPatchOp[] = readPatch(body);
  const before = await stateOf(u);
  const after = applyUserPatch(before, ops);
  await applyState(u, before, after, actor);
  return getScimUser(id, baseUrl);
}

/**
 * The provider deleted somebody: held for the recovery window, as when an admin
 * deletes them (src/utils/accountDeletion.server.ts), or deleted at once where
 * the window is 0. They leave the groups a provider keeps, first: were they to
 * come back, it says again which those are.
 */
export async function deleteScimUser(id: string, actor: ScimActor): Promise<void> {
  const u = await getAuthUser(id);
  await assertNotProtected(u.id, "delete");
  const { data: mine, error: mErr } = await supabaseAdmin
    .from("iam_group_members")
    .select("group_id, iam_groups!inner(external_id)")
    .eq("user_id", u.id)
    .not("iam_groups.external_id", "is", null);
  if (mErr) throw unreadable("group memberships", mErr);
  if (mine?.length) {
    const { error } = await supabaseAdmin
      .from("iam_group_members")
      .delete()
      .eq("user_id", u.id)
      .in(
        "group_id",
        mine.map((m) => m.group_id),
      );
    if (error) throw new ScimError(503, `Could not take them out of groups: ${error.message}`);
  }
  const { deleteAccount, providerActor } = await import("@/utils/accountDeletion.server");
  let outcome: Awaited<ReturnType<typeof deleteAccount>>;
  try {
    outcome = await deleteAccount(u.id, providerActor(actor.label));
  } catch (e) {
    throw new ScimError(503, `Could not delete the account: ${(e as Error).message}`);
  }
  audit(actor, "scim.user.delete", {
    resourceType: "user",
    resourceId: u.id,
    resourceName: u.email ?? u.id,
    detail: { recoverable_until: outcome.kind === "held" ? outcome.purgeAfter : null },
  });
}

// --- Groups ------------------------------------------------------------------------

type GroupRow = {
  id: string;
  name: string;
  external_id: string | null;
  created_at: string;
};

async function membersOf(
  groupIds: string[],
): Promise<Map<string, { value: string; display: string }[]>> {
  const out = new Map<string, { value: string; display: string }[]>();
  if (!groupIds.length) return out;
  const { data: memberships, error } = await supabaseAdmin
    .from("iam_group_members")
    .select("group_id, user_id")
    .in("group_id", groupIds);
  // R248: this is the read a PUT or PATCH diffs against to decide who to
  // REMOVE. Dropping its error made a failed read an empty group, so nobody
  // was removed and the IdP got a 200 for a deprovisioning that never happened.
  if (error) throw unreadable("group members", error);
  const userIds = [...new Set((memberships ?? []).map((m) => m.user_id))];
  const profiles = await profilesFor(userIds);
  for (const m of memberships ?? []) {
    const list = out.get(m.group_id) ?? [];
    list.push({ value: m.user_id, display: profiles.get(m.user_id)?.display_name ?? m.user_id });
    out.set(m.group_id, list);
  }
  return out;
}

/** `members` null: not read, because the caller asked for the group without them. */
function groupResource(
  g: GroupRow,
  members: { value: string; display: string }[] | null,
  baseUrl: string,
) {
  return {
    schemas: [SCIM_GROUP_SCHEMA],
    id: g.id,
    ...(g.external_id ? { externalId: g.external_id } : {}),
    displayName: g.name,
    ...(members ? { members } : {}),
    meta: {
      resourceType: "Group",
      created: g.created_at,
      lastModified: g.created_at,
      location: `${baseUrl}/Groups/${g.id}`,
    },
  };
}

const GROUP_COLUMNS = "id, name, external_id, created_at";

export async function listScimGroups(filter: string | null, baseUrl: string, withMembers = true) {
  const parsed = parseScimFilter(filter);
  let q = supabaseAdmin.from("iam_groups").select(GROUP_COLUMNS).order("name");
  if (parsed) {
    switch (parsed.attribute) {
      case "displayname":
        q = q.ilike(
          "name",
          parsed.value.replace(/[%_]/g, (c) => `\\${c}`),
        );
        break;
      case "externalid":
        q = q.eq("external_id", parsed.value);
        break;
      case "id":
        q = q.eq("id", parsed.value);
        break;
      default:
        throw new ScimError(
          400,
          `Unsupported filter attribute: ${parsed.attribute}`,
          "invalidFilter",
        );
    }
  }
  const { data, error } = await q;
  if (error) throw new ScimError(500, error.message);
  const rows = (data ?? []) as GroupRow[];
  if (!withMembers) return rows.map((g) => groupResource(g, null, baseUrl));
  const members = await membersOf(rows.map((g) => g.id));
  return rows.map((g) => groupResource(g, members.get(g.id) ?? [], baseUrl));
}

async function getGroupRow(id: string): Promise<GroupRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ScimError(404, `No group ${id}`);
  const { data, error } = await supabaseAdmin
    .from("iam_groups")
    .select(GROUP_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw unreadable("the group", error);
  if (!data) throw new ScimError(404, `No group ${id}`);
  return data as GroupRow;
}

export async function getScimGroup(id: string, baseUrl: string, withMembers = true) {
  const g = await getGroupRow(id);
  if (!withMembers) return groupResource(g, null, baseUrl);
  const members = await membersOf([g.id]);
  return groupResource(g, members.get(g.id) ?? [], baseUrl);
}

function readGroup(body: unknown): {
  displayName: string;
  externalId: string | null | undefined;
  members: string[];
} {
  if (!body || typeof body !== "object") {
    throw new ScimError(400, "A Group resource is required", "invalidSyntax");
  }
  const b = body as Record<string, unknown>;
  const displayName = typeof b.displayName === "string" ? b.displayName.trim() : "";
  if (!displayName) throw new ScimError(400, "displayName is required", "invalidValue");
  if (displayName.length > 80)
    throw new ScimError(400, "displayName is longer than 80 characters", "invalidValue");
  const members = Array.isArray(b.members)
    ? (b.members as Record<string, unknown>[])
        .map((m) => (m && typeof m === "object" ? m.value : m))
        .filter((v): v is string => typeof v === "string" && v.length > 0)
    : [];
  return {
    displayName,
    externalId:
      b.externalId === null ? null : typeof b.externalId === "string" ? b.externalId : undefined,
    members: [...new Set(members)],
  };
}

/** Every member id must be a user; a wrong id is the IdP's mistake to hear about, not a silent skip. */
async function assertUsersExist(ids: string[]): Promise<void> {
  for (const id of ids) {
    if (!/^[0-9a-f-]{36}$/i.test(id))
      throw new ScimError(400, `Member ${id} is not a user id`, "invalidValue");
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(id);
    // A failed lookup is not the IdP's mistake; only GoTrue's own 404 is.
    if (error && error.status !== 404) throw unreadable("a member's account", error);
    if (!data?.user) throw new ScimError(400, `Member ${id} is not a user`, "invalidValue");
  }
}

async function writeMembers(
  groupId: string,
  before: string[],
  after: string[],
  actor: ScimActor,
): Promise<void> {
  const add = after.filter((m) => !before.includes(m));
  const remove = before.filter((m) => !after.includes(m));
  await assertUsersExist(add);
  if (add.length) {
    const { error } = await supabaseAdmin.from("iam_group_members").upsert(
      add.map((user_id) => ({ group_id: groupId, user_id, added_by: actor.createdBy })),
      { onConflict: "group_id,user_id", ignoreDuplicates: true },
    );
    if (error) throw new ScimError(500, error.message);
  }
  if (remove.length) {
    const { error } = await supabaseAdmin
      .from("iam_group_members")
      .delete()
      .eq("group_id", groupId)
      .in("user_id", remove);
    if (error) throw new ScimError(500, error.message);
  }
  // A customer key assigned to this group now covers different users (R438).
  groupMembershipChanged([...add, ...remove], "a SCIM group change");
}

export async function createScimGroup(body: unknown, actor: ScimActor, baseUrl: string) {
  const input = readGroup(body);
  const { data: clash, error: clashErr } = await supabaseAdmin
    .from("iam_groups")
    .select("id")
    .ilike(
      "name",
      input.displayName.replace(/[%_]/g, (c) => `\\${c}`),
    )
    .maybeSingle();
  if (clashErr) throw unreadable("the groups", clashErr);
  if (clash)
    throw new ScimError(409, `A group named ${input.displayName} already exists`, "uniqueness");
  await assertUsersExist(input.members);
  const { data: row, error } = await supabaseAdmin
    .from("iam_groups")
    .insert({
      name: input.displayName,
      description: "Provisioned by the identity provider",
      created_by: actor.createdBy,
      external_id: input.externalId ?? null,
    })
    .select(GROUP_COLUMNS)
    .single();
  if (error) throw new ScimError(500, error.message);
  await writeMembers(row.id, [], input.members, actor);
  audit(actor, "scim.group.create", {
    resourceType: "iam_group",
    resourceId: row.id,
    resourceName: input.displayName,
    detail: { externalId: input.externalId ?? null, members: input.members.length },
  });
  return getScimGroup(row.id, baseUrl);
}

async function applyGroupState(
  g: GroupRow,
  before: ScimGroupState,
  after: ScimGroupState,
  actor: ScimActor,
) {
  const patch: { name?: string; external_id?: string | null } = {};
  if (after.displayName !== before.displayName) patch.name = after.displayName;
  if (after.externalId !== before.externalId) patch.external_id = after.externalId;
  if (Object.keys(patch).length) {
    const { error } = await supabaseAdmin.from("iam_groups").update(patch).eq("id", g.id);
    if (error) {
      throw new ScimError(
        error.code === "23505" ? 409 : 500,
        error.code === "23505"
          ? `A group named ${after.displayName} already exists`
          : error.message,
        error.code === "23505" ? "uniqueness" : undefined,
      );
    }
  }
  await writeMembers(g.id, before.members, after.members, actor);
  const added = after.members.filter((m) => !before.members.includes(m)).length;
  const removed = before.members.filter((m) => !after.members.includes(m)).length;
  if (Object.keys(patch).length || added || removed) {
    audit(actor, "scim.group.update", {
      resourceType: "iam_group",
      resourceId: g.id,
      resourceName: after.displayName,
      detail: { ...patch, members_added: added, members_removed: removed },
    });
  }
}

async function groupState(g: GroupRow): Promise<ScimGroupState> {
  const members = await membersOf([g.id]);
  return {
    displayName: g.name,
    externalId: g.external_id,
    members: (members.get(g.id) ?? []).map((m) => m.value),
  };
}

export async function replaceScimGroup(
  id: string,
  body: unknown,
  actor: ScimActor,
  baseUrl: string,
) {
  const g = await getGroupRow(id);
  const input = readGroup(body);
  const before = await groupState(g);
  await applyGroupState(
    g,
    before,
    {
      displayName: input.displayName,
      externalId: input.externalId === undefined ? before.externalId : input.externalId,
      members: input.members,
    },
    actor,
  );
  return getScimGroup(id, baseUrl);
}

export async function patchScimGroup(id: string, body: unknown, actor: ScimActor, baseUrl: string) {
  const g = await getGroupRow(id);
  const ops = readPatch(body);
  const before = await groupState(g);
  const after = applyGroupPatch(before, ops);
  await applyGroupState(g, before, after, actor);
  return getScimGroup(id, baseUrl);
}

export async function deleteScimGroup(id: string, actor: ScimActor): Promise<void> {
  const g = await getGroupRow(id);
  // Its members, read first: a customer key assigned to it stops covering them.
  const { data: had, error: hadErr } = await supabaseAdmin
    .from("iam_group_members")
    .select("user_id")
    .eq("group_id", g.id);
  if (hadErr) throw unreadable("the group's members", hadErr);
  const { error } = await supabaseAdmin.from("iam_groups").delete().eq("id", g.id);
  if (error) throw new ScimError(500, error.message);
  groupMembershipChanged(
    (had ?? []).map((m) => m.user_id as string),
    "deleting a group over SCIM",
  );
  audit(actor, "scim.group.delete", {
    resourceType: "iam_group",
    resourceId: g.id,
    resourceName: g.name,
  });
}
