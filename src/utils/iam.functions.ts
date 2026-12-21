// Server functions backing the /admin/iam page.
// Every mutation/list here is superadmin-gated via requireSuperadmin();
// all reads/writes use the service-role client, so guards are mandatory.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { generateScimToken, hashScimToken, scimTokenPrefix } from "@/lib/scim";
import { USER_ATTR_TOKEN_RE } from "@/lib/semanticPolicy";
import { sharedUseNote } from "@/lib/secretHosts";
import { auditEvent } from "@/utils/audit.server";
import {
  deleteAccount,
  deletionDay,
  deletionWindowDays,
  listAccountDeletions,
  purgeAccountNow,
  readAccountDeletion,
  recoverAccount,
  tellAccountHolder,
} from "@/utils/accountDeletion.server";
import {
  isBootstrapAdmin,
  isProtectedAccount,
  readSuperadminRoleRow,
  requireSuperadmin,
  type SuperadminRoleRow,
} from "@/utils/iam.server";
import { deleteKeepingAtLeastOne } from "@/utils/lastOneGuard";
import { groupMembershipChanged } from "@/utils/kms/membershipChanged.server";
import { SSO_ACCOUNT_REFUSAL, addUserRefusal, isDatabaseRefusal } from "@/lib/addUserRefusal";
import SSO_ATTRIBUTE_MAPPING from "@/lib/ssoAttributeMapping.json";

/**
 * A row-filter value is either a plain literal or a WELL-FORMED attribute
 * token — the same grammar the enforcement resolver uses, imported so the
 * writer and the enforcer can never drift. Exported for tests.
 */
export const rowFilterValueOk = (v: string): boolean =>
  !v.includes("{{") || USER_ATTR_TOKEN_RE.test(v);

// --- Shared types --------------------------------------------------------

export type IamError = { ok: false; error: string };

export type IamUserRow = {
  user_id: string;
  email: string | null;
  display_name: string | null;
  created_at: string | null;
  last_sign_in_at: string | null;
  banned: boolean;
  invite_pending: boolean;
  is_superadmin: boolean;
  group_ids: string[];
  /** Seat licensing: the root admin (free), holds a seat, or none. Null without licensing. */
  seat: "root" | "held" | "none" | null;
  /**
   * Set while the account is deleted but still recoverable (migration
   * 20270102000000): when, by whom, and when it is deleted for good.
   */
  deleted: {
    deleted_at: string;
    purge_after: string;
    /** True when the person deleted their own account. */
    by_self: boolean;
    by_email: string | null;
  } | null;
};

export type IamGroupRow = {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
  member_user_ids: string[];
};

export type IamModelRuleRow = {
  id: string;
  principal_type: "user" | "group";
  principal_id: string;
  provider: string;
  model_pattern: string;
};

export type IamGrantRow = {
  id: string;
  resource_type:
    | "knowledge_base"
    | "data_table"
    | "secret"
    | "bi_dashboard"
    | "semantic_model"
    | "catalog_source"
    | "integration"
    | "provider_credential"
    | "warehouse_connection"
    | "saas_connection"
    | "ai_analyst"
    | "lakehouse_schema"
    | "ml_model"
    | "ontology"
    | "schema_registry";
  resource_id: string;
  resource_name: string | null; // null = resource was deleted
  resource_owner_id: string | null;
  principal_type: "user" | "group";
  principal_id: string;
  /** BI dashboards only: restrict the grantee to rows matching column ∈ values. */
  row_filter: { column: string; values: string[] } | null;
  /** BI dashboards only: columns hidden from the grantee. */
  column_mask: string[];
  /** Secrets only: where the grantee may send it (R419), in sharedUseNote's words. */
  resource_note?: string;
};

export type IamResourceOption = {
  resource_type:
    | "knowledge_base"
    | "data_table"
    | "secret"
    | "bi_dashboard"
    | "semantic_model"
    | "catalog_source"
    | "integration"
    | "provider_credential"
    | "warehouse_connection"
    | "saas_connection"
    | "ai_analyst"
    | "lakehouse_schema"
    | "ml_model"
    | "ontology"
    | "schema_registry";
  id: string;
  name: string;
  owner_user_id: string | null;
  /** Secrets only: where a grantee could send it (R419), shown under the picker. */
  note?: string;
  /** Secrets only: it allows no host, so a share would give nothing usable. */
  warn?: boolean;
};

/**
 * A secret's allowed hosts from a `*` row: absent until migration
 * 20261102000000, which is why these reads name no columns.
 */
const hostsOf = (row: unknown): string[] => {
  const h = (row as { allowed_hosts?: unknown }).allowed_hosts;
  return Array.isArray(h) ? h.filter((x): x is string => typeof x === "string") : [];
};

const BAN_DURATION = "87600h"; // ~10 years; "none" lifts the ban.

// Supabase's admin user shape (subset we rely on; banned_until is present
// in the API response but missing from the published User type).
type AdminUser = {
  id: string;
  email?: string;
  created_at?: string;
  last_sign_in_at?: string;
  invited_at?: string;
  email_confirmed_at?: string;
  banned_until?: string;
};

async function listAllAuthUsers(): Promise<AdminUser[]> {
  const users: AdminUser[] = [];
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 500 });
    if (error) throw new Error(error.message);
    users.push(...(data.users as unknown as AdminUser[]));
    if (data.users.length < 500) break;
  }
  return users;
}

function isBanned(u: AdminUser): boolean {
  return Boolean(u.banned_until && new Date(u.banned_until).getTime() > Date.now());
}

// --- Users ---------------------------------------------------------------

export const iamListUsers = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(
    async ({
      data,
    }): Promise<IamError | { ok: true; users: IamUserRow[]; deletion_window_days: number }> => {
      const guard = await requireSuperadmin(data.access_token);
      if (!guard.ok) return guard;

      const [
        authUsers,
        { data: profiles },
        { data: roles },
        { data: memberships },
        seats,
        counts,
        deletions,
        windowDays,
      ] = await Promise.all([
        listAllAuthUsers(),
        supabaseAdmin.from("profiles").select("user_id, display_name"),
        supabaseAdmin.from("user_roles").select("user_id, role"),
        supabaseAdmin.from("iam_group_members").select("user_id, group_id"),
        // Seat licensing; both fail harmlessly where its migration is not applied.
        supabaseAdmin.from("license_seats").select("user_id"),
        supabaseAdmin.rpc("license_counts"),
        // Deleted but recoverable accounts, listed as Deleted with Recover.
        listAccountDeletions(),
        deletionWindowDays(),
      ]);
      const licensing = !seats.error && !counts.error;
      const seated = new Set((seats.data ?? []).map((r) => r.user_id));
      const rootId = counts.data?.[0]?.root_user_id ?? null;

      const nameByUser = new Map((profiles ?? []).map((p) => [p.user_id, p.display_name]));
      const superadmins = new Set(
        (roles ?? []).filter((r) => r.role === "superadmin").map((r) => r.user_id),
      );
      const groupsByUser = new Map<string, string[]>();
      for (const m of memberships ?? []) {
        const list = groupsByUser.get(m.user_id) ?? [];
        list.push(m.group_id);
        groupsByUser.set(m.user_id, list);
      }

      const users: IamUserRow[] = authUsers
        .map((u) => ({
          user_id: u.id,
          email: u.email ?? null,
          display_name: nameByUser.get(u.id) ?? null,
          created_at: u.created_at ?? null,
          last_sign_in_at: u.last_sign_in_at ?? null,
          banned: isBanned(u),
          invite_pending: Boolean(u.invited_at && !u.last_sign_in_at),
          is_superadmin: superadmins.has(u.id),
          group_ids: groupsByUser.get(u.id) ?? [],
          seat: !licensing
            ? null
            : u.id === rootId
              ? ("root" as const)
              : seated.has(u.id)
                ? ("held" as const)
                : ("none" as const),
          deleted: deletedRow(deletions.get(u.id)),
        }))
        .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));

      return { ok: true, users, deletion_window_days: windowDays };
    },
  );

function deletedRow(
  d: Awaited<ReturnType<typeof readAccountDeletion>> | undefined,
): IamUserRow["deleted"] {
  if (!d) return null;
  return {
    deleted_at: d.deleted_at,
    purge_after: d.purge_after,
    // Nobody named: the person themselves. A provider has a name and no id.
    by_self: d.deleted_by === null && !d.deleted_by_email,
    by_email: d.deleted_by_email,
  };
}

/**
 * A deleted account's own ban is what keeps it deleted; lifting it, or making
 * it a superadmin, would hand a deleted account its sign-in back past Recover.
 * Throws when the check itself fails: an unverifiable state refuses.
 */
async function deletedRefusal(userId: string, what: string): Promise<IamError | null> {
  try {
    return (await readAccountDeletion(userId))
      ? { ok: false, error: `This account is deleted. Recover it before you ${what}.` }
      : null;
  } catch (e) {
    return {
      ok: false,
      error: `Could not check whether this account is deleted, so nothing changed: ${
        e instanceof Error ? e.message : String(e)
      }`,
    };
  }
}

export const iamCreateUser = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        email: z.string().email(),
        // With a password the account is created directly (email pre-confirmed);
        // without one an invitation email is sent instead.
        password: z.string().min(8).optional(),
        display_name: z.string().max(120).optional(),
      })
      .parse(input),
  )
  .handler(
    async ({ data }): Promise<IamError | { ok: true; user_id: string; invited: boolean }> => {
      const guard = await requireSuperadmin(data.access_token);
      if (!guard.ok) return guard;

      // Seat licensing: an added or invited user takes a seat at once, so with
      // none free there is no account (the database refuses too; this says why).
      try {
        const { whyNoUserCanBeAdded } = await import("@/utils/license.server");
        const why = await whyNoUserCanBeAdded();
        if (why) return { ok: false, error: why };
      } catch (e) {
        return {
          ok: false,
          error: `Could not check the licence, so nobody was added: ${(e as Error).message}`,
        };
      }
      // Auth refused the new user: a trigger on auth.users said no. A missing
      // seat (two adds racing for the last one) is one reason, so the licence
      // is asked again; anything else is said as what it is (addUserRefusal.ts).
      const refusal = async (message: string | undefined, fallback: string) => {
        if (!isDatabaseRefusal(message)) return message || fallback;
        // Auth itself refuses an address with an ordinary account ("already
        // registered"); the database, one single sign-on made. For an invite
        // Auth passes on none of its reason ("Unexpected failure").
        const [{ data: holder }, { data: held }] = await Promise.all([
          supabaseAdmin.rpc("scim_users_page", { p_attribute: "email", p_value: data.email }),
          supabaseAdmin
            .from("account_deletions")
            .select("user_id")
            .eq("email", data.email.toLowerCase()),
        ]);
        if (holder?.length || held?.length) return SSO_ACCOUNT_REFUSAL;
        const { whyNoUserCanBeAdded } = await import("@/utils/license.server");
        const why = await whyNoUserCanBeAdded().catch(() => null);
        return addUserRefusal(message, why, fallback);
      };

      if (data.password) {
        const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
          email: data.email,
          password: data.password,
          email_confirm: true,
          app_metadata: { provisioned_by: "admin" },
          user_metadata: data.display_name ? { full_name: data.display_name } : undefined,
        });
        if (error || !created.user)
          return { ok: false, error: await refusal(error?.message, "Create failed") };
        auditEvent({
          userId: guard.userId,
          action: "iam.user.create",
          resourceType: "user",
          resourceId: created.user.id,
          resourceName: data.email,
          detail: { invited: false },
        });
        return { ok: true, user_id: created.user.id, invited: false };
      }

      const { data: invited, error } = await supabaseAdmin.auth.admin.inviteUserByEmail(
        data.email,
        {
          data: data.display_name ? { full_name: data.display_name } : undefined,
        },
      );
      if (error || !invited.user)
        return { ok: false, error: await refusal(error?.message, "Invite failed") };
      auditEvent({
        userId: guard.userId,
        action: "iam.user.create",
        resourceType: "user",
        resourceId: invited.user.id,
        resourceName: data.email,
        detail: { invited: true },
      });
      return { ok: true, user_id: invited.user.id, invited: true };
    },
  );

export const iamSetUserBan = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({ access_token: z.string().min(1), user_id: z.string().uuid(), banned: z.boolean() })
      .parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true; notice?: string }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    if (data.user_id === guard.userId) return { ok: false, error: "You cannot ban yourself" };

    if (data.banned) {
      // R236: this read used to drop its error, so a transient failure answered
      // "not a superadmin" and banned the account the message says to demote.
      try {
        if (await isProtectedAccount(data.user_id)) {
          return { ok: false, error: "Demote this superadmin before banning them" };
        }
      } catch (e) {
        return {
          ok: false,
          error: `Could not check whether this account is protected, so it was not banned: ${
            e instanceof Error ? e.message : String(e)
          }`,
        };
      }
    }

    // After the protection check, whose refusal reads first.
    const deleted = await deletedRefusal(data.user_id, data.banned ? "ban it" : "unban it");
    if (deleted) return deleted;

    const { error } = await supabaseAdmin.auth.admin.updateUserById(data.user_id, {
      ban_duration: data.banned ? BAN_DURATION : "none",
    });
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId: guard.userId,
      action: data.banned ? "iam.user.ban" : "iam.user.unban",
      resourceType: "user",
      resourceId: data.user_id,
    });
    // Seat licensing: deactivating freed their seat (the database does it).
    // Reactivated, they take one again at their next sign-in, if one is free:
    // say so now when none is, rather than leave the admin to find out.
    if (!data.banned) {
      try {
        const { forgetLicenseCache, licenseView } = await import("@/utils/license.server");
        forgetLicenseCache();
        const v = await licenseView();
        const s = v.status;
        const noSeat =
          s.state === "expired" ||
          s.state === "admin_only" ||
          (s.state === "active" && v.seatsUsed >= s.key.seats);
        if (noSeat && v.rootUserId !== data.user_id)
          return {
            ok: true,
            notice:
              "No seat is free, so they cannot sign in until one is. Their work and keys are as they left them.",
          };
      } catch {
        // Licensing not installed yet: nothing to add.
      }
    }
    return { ok: true };
  });

export const iamDeleteUser = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), user_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true; notice?: string }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    if (data.user_id === guard.userId) return { ok: false, error: "You cannot delete yourself" };

    // R236. Deletion does not come back, so an unverifiable protection refuses.
    try {
      if (await isProtectedAccount(data.user_id)) {
        return { ok: false, error: "Demote this superadmin before deleting them" };
      }
    } catch (e) {
      return {
        ok: false,
        error: `Could not check whether this account is protected, so it was not deleted: ${
          e instanceof Error ? e.message : String(e)
        }`,
      };
    }

    // Held for the recovery window (or deleted at once when it is 0); see
    // src/utils/accountDeletion.server.ts.
    let outcome: Awaited<ReturnType<typeof deleteAccount>>;
    try {
      outcome = await deleteAccount(data.user_id, { id: guard.userId, email: guard.email });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    auditEvent({
      userId: guard.userId,
      actorEmail: guard.email,
      action: "iam.user.delete",
      resourceType: "user",
      resourceId: data.user_id,
      detail:
        outcome.kind === "held"
          ? { recoverable_until: outcome.purgeAfter }
          : { recoverable_until: null },
    });
    if (outcome.kind === "held") {
      if (!outcome.already) {
        const held = await readAccountDeletion(data.user_id).catch(() => null);
        tellAccountHolder(held?.email, {
          kind: "held",
          purgeAfter: outcome.purgeAfter,
          byAdmin: true,
        });
      }
      return {
        ok: true,
        notice: `It stays in this list as Deleted, and you can recover it until ${deletionDay(
          outcome.purgeAfter,
        )}. After that it is deleted permanently.`,
      };
    }
    return { ok: true };
  });

/**
 * Recover a deleted account inside its window: its sign-in, sessions-to-be,
 * API keys, embeds, links and schedules work again, with the same email and
 * password, and everything it owned is as it was.
 */
export const iamRecoverUser = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), user_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true; notice?: string }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    let recovered: Awaited<ReturnType<typeof recoverAccount>>;
    try {
      recovered = await recoverAccount(data.user_id);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    auditEvent({
      userId: guard.userId,
      actorEmail: guard.email,
      action: "iam.user.recover",
      resourceType: "user",
      resourceId: data.user_id,
      resourceName: recovered.email ?? undefined,
      detail: { still_banned: recovered.stillBanned },
    });
    tellAccountHolder(recovered.email, { kind: "recovered" });
    const notices: string[] = [];
    if (recovered.stillBanned)
      notices.push("It was banned before it was deleted, and that ban still applies.");
    // Seat licensing: the deletion freed its seat; it takes one again at its
    // next sign-in, if one is free (as after Unban).
    try {
      const { forgetLicenseCache, licenseView } = await import("@/utils/license.server");
      forgetLicenseCache();
      const v = await licenseView();
      const s = v.status;
      const noSeat =
        s.state === "expired" ||
        s.state === "admin_only" ||
        (s.state === "active" && v.seatsUsed >= s.key.seats);
      if (noSeat && v.rootUserId !== data.user_id)
        notices.push("No seat is free, so they cannot sign in until one is.");
    } catch {
      // Licensing not installed yet: nothing to add.
    }
    return notices.length ? { ok: true, notice: notices.join(" ") } : { ok: true };
  });

/**
 * Delete a deleted account permanently now, without waiting for its window.
 * It and everything it owns are gone, and it leaves the list.
 */
export const iamPurgeUser = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), user_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    if (data.user_id === guard.userId) return { ok: false, error: "You cannot delete yourself" };
    let held: Awaited<ReturnType<typeof purgeAccountNow>>;
    try {
      held = await purgeAccountNow(data.user_id);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    auditEvent({
      userId: guard.userId,
      actorEmail: guard.email,
      action: "iam.user.purge",
      resourceType: "user",
      resourceId: data.user_id,
      resourceName: held.email ?? undefined,
      detail: { deleted_at: held.deleted_at, purge_after: held.purge_after },
    });
    return { ok: true };
  });

// --- Superadmin role -----------------------------------------------------

export const iamGrantSuperadmin = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), user_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const deleted = await deletedRefusal(data.user_id, "make it a superadmin");
    if (deleted) return deleted;
    const { error } = await supabaseAdmin
      .from("user_roles")
      .upsert(
        { user_id: data.user_id, role: "superadmin", created_by: guard.userId },
        { onConflict: "user_id,role", ignoreDuplicates: true },
      );
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId: guard.userId,
      action: "iam.role.grant_superadmin",
      resourceType: "user",
      resourceId: data.user_id,
    });
    return { ok: true };
  });

export const iamRevokeSuperadmin = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), user_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;

    try {
      if (await isBootstrapAdmin(data.user_id)) {
        return {
          ok: false,
          error: "This account is the ADMIN_EMAIL bootstrap superadmin and cannot be demoted",
        };
      }
    } catch (e) {
      // R236: isBootstrapAdmin throws now rather than reporting an unreadable
      // account as "not the bootstrap one". A demotion is reversible, but it
      // is still not something to do on a guess.
      return {
        ok: false,
        error: `Could not check whether this is the bootstrap superadmin, so it was not demoted: ${
          e instanceof Error ? e.message : String(e)
        }`,
      };
    }

    // R246: this counted the superadmins and then deleted one, two round
    // trips apart. Two demotions arriving together both read 2, both passed,
    // and both deleted — a deployment with no superadmin left, and nobody
    // able to grant the role back, because granting it is superadmin-gated.
    // The count that decides is taken after the delete now. It also dropped
    // the count's own error, so an unreadable table reported the deployment's
    // last superadmin as a fact; it is read and raised now.
    let result;
    try {
      result = await deleteKeepingAtLeastOne<SuperadminRoleRow>(
        {
          read: () => readSuperadminRoleRow(data.user_id),
          remove: async () => {
            const { data: rows, error } = await supabaseAdmin
              .from("user_roles")
              .delete()
              .eq("user_id", data.user_id)
              .eq("role", "superadmin")
              .select("id");
            if (error) throw new Error(error.message);
            return !!rows?.length;
          },
          countRemaining: async () => {
            const { count, error } = await supabaseAdmin
              .from("user_roles")
              .select("id", { count: "exact", head: true })
              .eq("role", "superadmin");
            if (error) throw new Error(`Could not count the superadmins: ${error.message}`);
            if (count === null) throw new Error("the superadmins could not be counted");
            return count;
          },
          restore: async (row) => {
            const { error } = await supabaseAdmin.from("user_roles").insert(row);
            if (error) throw new Error(error.message);
          },
        },
        {
          refusal: "Cannot demote the last superadmin",
          missing: "This account is not a superadmin",
        },
      );
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    if (!result.ok) return result;
    auditEvent({
      userId: guard.userId,
      action: "iam.role.revoke_superadmin",
      resourceType: "user",
      resourceId: data.user_id,
    });
    return { ok: true };
  });

// --- Groups --------------------------------------------------------------

export const iamListGroups = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<IamError | { ok: true; groups: IamGroupRow[] }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;

    const [{ data: groups, error }, { data: memberships }] = await Promise.all([
      supabaseAdmin
        .from("iam_groups")
        .select("id, name, description, created_at")
        .order("name", { ascending: true }),
      supabaseAdmin.from("iam_group_members").select("group_id, user_id"),
    ]);
    if (error) return { ok: false, error: error.message };

    const membersByGroup = new Map<string, string[]>();
    for (const m of memberships ?? []) {
      const list = membersByGroup.get(m.group_id) ?? [];
      list.push(m.user_id);
      membersByGroup.set(m.group_id, list);
    }

    return {
      ok: true,
      groups: (groups ?? []).map((g) => ({
        ...g,
        member_user_ids: membersByGroup.get(g.id) ?? [],
      })),
    };
  });

export const iamCreateGroup = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        name: z.string().min(1).max(80),
        description: z.string().max(400).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true; group_id: string }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { data: row, error } = await supabaseAdmin
      .from("iam_groups")
      .insert({
        name: data.name.trim(),
        description: data.description?.trim() || null,
        created_by: guard.userId,
      })
      .select("id")
      .single();
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId: guard.userId,
      action: "iam.group.create",
      resourceType: "iam_group",
      resourceId: row.id,
      resourceName: data.name,
    });
    return { ok: true, group_id: row.id };
  });

export const iamUpdateGroup = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        group_id: z.string().uuid(),
        name: z.string().min(1).max(80),
        description: z.string().max(400).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { error } = await supabaseAdmin
      .from("iam_groups")
      .update({ name: data.name.trim(), description: data.description?.trim() || null })
      .eq("id", data.group_id);
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId: guard.userId,
      action: "iam.group.update",
      resourceType: "iam_group",
      resourceId: data.group_id,
    });
    return { ok: true };
  });

/** A group's members, for the key hierarchy; none when they cannot be read. */
async function groupUserIds(groupId: string): Promise<string[]> {
  try {
    const { data } = await supabaseAdmin
      .from("iam_group_members")
      .select("user_id")
      .eq("group_id", groupId);
    return (data ?? []).map((m) => m.user_id as string);
  } catch {
    return [];
  }
}

export const iamDeleteGroup = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), group_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    // Who the group had, read first: a customer key assigned to it stops
    // covering them, and their user keys move (R438).
    const members = await groupUserIds(data.group_id);
    // Memberships cascade via FK; clean up rules/grants pointing at the group.
    const [{ error }] = await Promise.all([
      supabaseAdmin.from("iam_groups").delete().eq("id", data.group_id),
      supabaseAdmin
        .from("iam_model_rules")
        .delete()
        .eq("principal_type", "group")
        .eq("principal_id", data.group_id),
      supabaseAdmin
        .from("iam_resource_grants")
        .delete()
        .eq("principal_type", "group")
        .eq("principal_id", data.group_id),
    ]);
    if (error) return { ok: false, error: error.message };
    groupMembershipChanged(members, "deleting a group");
    auditEvent({
      userId: guard.userId,
      action: "iam.group.delete",
      resourceType: "iam_group",
      resourceId: data.group_id,
    });
    return { ok: true };
  });

export const iamAddGroupMember = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        group_id: z.string().uuid(),
        user_id: z.string().uuid(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { error } = await supabaseAdmin
      .from("iam_group_members")
      .upsert(
        { group_id: data.group_id, user_id: data.user_id, added_by: guard.userId },
        { onConflict: "group_id,user_id", ignoreDuplicates: true },
      );
    if (error) return { ok: false, error: error.message };
    groupMembershipChanged([data.user_id], "adding a group member");
    auditEvent({
      userId: guard.userId,
      action: "iam.group.add_member",
      resourceType: "iam_group",
      resourceId: data.group_id,
      detail: { member_user_id: data.user_id },
    });
    return { ok: true };
  });

export const iamRemoveGroupMember = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        group_id: z.string().uuid(),
        user_id: z.string().uuid(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { error } = await supabaseAdmin
      .from("iam_group_members")
      .delete()
      .eq("group_id", data.group_id)
      .eq("user_id", data.user_id);
    if (error) return { ok: false, error: error.message };
    groupMembershipChanged([data.user_id], "removing a group member");
    auditEvent({
      userId: guard.userId,
      action: "iam.group.remove_member",
      resourceType: "iam_group",
      resourceId: data.group_id,
      detail: { member_user_id: data.user_id },
    });
    return { ok: true };
  });

// --- User attributes (attribute-driven row security) ---------------------
//
// Key/values pairs an admin pins on a user; a share grant's row filter may
// reference them as {{user.<key>}} and resolves per caller at query time
// (src/lib/semanticPolicy). Admin-written only — a user who could write
// their own attributes could widen their own scope.

const ATTRIBUTE_KEY_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export const iamListUserAttributes = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { data: rows, error } = await supabaseAdmin
      .from("iam_user_attributes")
      .select("user_id, key, attr_values, updated_at")
      .order("key");
    if (error) return { ok: false as const, error: error.message };
    return {
      ok: true as const,
      attributes: (rows ?? []).map((r) => ({
        user_id: r.user_id as string,
        key: r.key as string,
        values: Array.isArray(r.attr_values)
          ? (r.attr_values as unknown[]).filter((v): v is string => typeof v === "string")
          : [],
        updated_at: r.updated_at as string,
      })),
    };
  });

export const iamSetUserAttribute = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        user_id: z.string().uuid(),
        key: z
          .string()
          .trim()
          .max(64)
          .regex(ATTRIBUTE_KEY_RE, "Attribute keys are letters/digits/underscore"),
        values: z.array(z.string().trim().min(1).max(200)).min(1).max(100),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { error } = await supabaseAdmin.from("iam_user_attributes").upsert(
      {
        user_id: data.user_id,
        key: data.key,
        attr_values: data.values,
        updated_at: new Date().toISOString(),
        updated_by: guard.userId,
      },
      { onConflict: "user_id,key" },
    );
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId: guard.userId,
      action: "iam.attributes.set",
      resourceType: "iam_user",
      resourceId: data.user_id,
      detail: { key: data.key, values: data.values },
    });
    return { ok: true };
  });

export const iamDeleteUserAttribute = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        user_id: z.string().uuid(),
        key: z.string().trim().min(1).max(64),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { error } = await supabaseAdmin
      .from("iam_user_attributes")
      .delete()
      .eq("user_id", data.user_id)
      .eq("key", data.key);
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId: guard.userId,
      action: "iam.attributes.delete",
      resourceType: "iam_user",
      resourceId: data.user_id,
      detail: { key: data.key },
    });
    return { ok: true };
  });

// --- Model rules ---------------------------------------------------------

export const iamListModelRules = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<IamError | { ok: true; rules: IamModelRuleRow[] }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { data: rules, error } = await supabaseAdmin
      .from("iam_model_rules")
      .select("id, principal_type, principal_id, provider, model_pattern")
      .order("created_at", { ascending: true });
    if (error) return { ok: false, error: error.message };
    return { ok: true, rules: (rules ?? []) as IamModelRuleRow[] };
  });

export const iamSetModelRules = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        principal_type: z.enum(["user", "group"]),
        principal_id: z.string().uuid(),
        rules: z
          .array(
            z.object({
              provider: z.string().min(1).max(40),
              model_pattern: z.string().min(1).max(200),
            }),
          )
          .max(200),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;

    const { error: delError } = await supabaseAdmin
      .from("iam_model_rules")
      .delete()
      .eq("principal_type", data.principal_type)
      .eq("principal_id", data.principal_id);
    if (delError) return { ok: false, error: delError.message };

    if (data.rules.length > 0) {
      const { error } = await supabaseAdmin.from("iam_model_rules").insert(
        data.rules.map((r) => ({
          principal_type: data.principal_type,
          principal_id: data.principal_id,
          provider: r.provider,
          model_pattern: r.model_pattern,
          created_by: guard.userId,
        })),
      );
      if (error) return { ok: false, error: error.message };
    }
    auditEvent({
      userId: guard.userId,
      action: "iam.model_rules.set",
      resourceType: data.principal_type,
      resourceId: data.principal_id,
    });
    return { ok: true };
  });

// --- Resource grants -----------------------------------------------------

export const iamListGrantableResources = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<IamError | { ok: true; resources: IamResourceOption[] }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const [
      { data: kbs },
      { data: tables },
      { data: secrets },
      { data: dashboards },
      { data: models },
      { data: catalogSources },
      { data: llmIntegrations },
      { data: providerCreds },
      { data: warehouses },
      { data: saasSources },
      { data: analysts },
      { data: lakehouseSchemas },
      { data: mlModels },
      { data: ontologyRows },
      { data: registryRows },
    ] = await Promise.all([
      supabaseAdmin.from("knowledge_bases").select("id, name, user_id").order("name"),
      supabaseAdmin
        .from("user_data_tables")
        .select("id, name, user_id, is_sample")
        .eq("is_sample", false)
        .order("name"),
      // `*` (the ciphertext stays on this server; only id, name, owner and
      // hosts are mapped out): allowed_hosts may not exist yet, see hostsOf.
      supabaseAdmin.from("user_secrets").select("*").order("name"),
      supabaseAdmin.from("bi_dashboards").select("id, name, user_id").order("name"),
      supabaseAdmin.from("semantic_models").select("id, name, label, user_id").order("name"),
      supabaseAdmin.from("catalog_sources").select("id, name, user_id").order("name"),
      // Shareable LLM credentials. Only the two provider stores — sharing a
      // gateway/n8n/firecrawl connection is not supported (their semantics are
      // account-wide, not per-call).
      supabaseAdmin
        .from("integrations")
        .select("id, name, provider, user_id")
        .eq("type", "llm_provider")
        .eq("is_active", true)
        .order("provider"),
      supabaseAdmin.from("provider_credentials").select("id, provider, label, user_id"),
      supabaseAdmin
        .from("data_warehouse_connections")
        .select("id, name, provider, user_id")
        .order("name"),
      supabaseAdmin.from("saas_connections").select("id, name, provider, user_id").order("name"),
      supabaseAdmin.from("ai_analysts").select("id, name, user_id").order("name"),
      supabaseAdmin.from("lakehouse_schemas").select("id, name, user_id").order("name"),
      supabaseAdmin.from("ml_models").select("id, name, user_id").order("name"),
      supabaseAdmin.from("ontologies").select("id, name, user_id").order("name"),
      supabaseAdmin.from("schema_registries").select("id, name, user_id").order("name"),
    ]);
    const resources: IamResourceOption[] = [
      ...(kbs ?? []).map((k) => ({
        resource_type: "knowledge_base" as const,
        id: k.id,
        name: k.name,
        owner_user_id: k.user_id,
      })),
      ...(tables ?? []).map((t) => ({
        resource_type: "data_table" as const,
        id: t.id,
        name: t.name,
        owner_user_id: t.user_id,
      })),
      ...(secrets ?? []).map((s) => ({
        resource_type: "secret" as const,
        id: s.id,
        name: s.name,
        owner_user_id: s.user_id,
        note: sharedUseNote(hostsOf(s)),
        warn: hostsOf(s).length === 0,
      })),
      ...(dashboards ?? []).map((d) => ({
        resource_type: "bi_dashboard" as const,
        id: d.id,
        name: d.name,
        owner_user_id: d.user_id,
      })),
      ...(models ?? []).map((m) => ({
        resource_type: "semantic_model" as const,
        id: m.id,
        name: m.label || m.name,
        owner_user_id: m.user_id,
      })),
      ...(catalogSources ?? []).map((c) => ({
        resource_type: "catalog_source" as const,
        id: c.id,
        name: c.name,
        owner_user_id: c.user_id,
      })),
      ...(llmIntegrations ?? []).map((i) => ({
        resource_type: "integration" as const,
        id: i.id,
        name: `${i.provider || i.name} key`,
        owner_user_id: i.user_id,
      })),
      ...(providerCreds ?? []).map((c) => ({
        resource_type: "provider_credential" as const,
        id: c.id,
        name: `${c.provider}${c.label ? ` (${c.label})` : ""} credential`,
        owner_user_id: c.user_id,
      })),
      // Sharing a connection shares its USE, never its credential: the
      // grantee's queries run against the owner's warehouse with the owner's
      // credential, decrypted server-side and never sent anywhere.
      ...(warehouses ?? []).map((c) => ({
        resource_type: "warehouse_connection" as const,
        id: c.id,
        name: `${c.name} (${c.provider})`,
        owner_user_id: c.user_id,
      })),
      ...(saasSources ?? []).map((c) => ({
        resource_type: "saas_connection" as const,
        id: c.id,
        name: `${c.name} (${c.provider})`,
        owner_user_id: c.user_id,
      })),
      // Sharing an analyst shares its USE, never the owner's data access: the
      // grantee's questions are compiled and run as THEM, with their own
      // dataset grants, row filters and column masks. Saved analyses stay with
      // their author.
      ...(analysts ?? []).map((a) => ({
        resource_type: "ai_analyst" as const,
        id: a.id,
        name: a.name,
        owner_user_id: a.user_id,
      })),
      // Sharing a lakehouse schema shares QUERY + WRITE on its tables; the
      // engine-side chokepoint enforces it on every statement.
      ...(lakehouseSchemas ?? []).map((l) => ({
        resource_type: "lakehouse_schema" as const,
        id: l.id,
        name: `${l.name} (lakehouse)`,
        owner_user_id: l.user_id,
      })),
      // Sharing a model conveys the right to predict with it and read its
      // metrics; retraining, promotion and deletion stay with the owner.
      ...(mlModels ?? []).map((m) => ({
        resource_type: "ml_model" as const,
        id: m.id,
        name: m.name,
        owner_user_id: m.user_id,
      })),
      // Sharing an ontology conveys reading its published model, exploring
      // its objects (as the grantee, so their own lakehouse access applies),
      // asking it questions, proposing changes and requesting actions.
      ...(ontologyRows ?? []).map((o) => ({
        resource_type: "ontology" as const,
        id: o.id,
        name: `${o.name} (ontology)`,
        owner_user_id: o.user_id,
      })),
      // Sharing a registry conveys reading its schemas and versions, here and
      // through its API; registering and changing stay with the owner.
      ...(registryRows ?? []).map((r) => ({
        resource_type: "schema_registry" as const,
        id: r.id,
        name: r.name,
        owner_user_id: r.user_id,
      })),
    ];
    return { ok: true, resources };
  });

export const iamListGrants = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<IamError | { ok: true; grants: IamGrantRow[] }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;

    const { data: grants, error } = await supabaseAdmin
      .from("iam_resource_grants")
      .select(
        "id, resource_type, resource_id, principal_type, principal_id, row_filter, column_mask",
      )
      .order("created_at", { ascending: false });
    if (error) return { ok: false, error: error.message };

    const kbIds = (grants ?? [])
      .filter((g) => g.resource_type === "knowledge_base")
      .map((g) => g.resource_id);
    const tableIds = (grants ?? [])
      .filter((g) => g.resource_type === "data_table")
      .map((g) => g.resource_id);
    const secretIds = (grants ?? [])
      .filter((g) => g.resource_type === "secret")
      .map((g) => g.resource_id);
    const dashboardIds = (grants ?? [])
      .filter((g) => g.resource_type === "bi_dashboard")
      .map((g) => g.resource_id);
    const modelIds = (grants ?? [])
      .filter((g) => g.resource_type === "semantic_model")
      .map((g) => g.resource_id);
    const catalogIds = (grants ?? [])
      .filter((g) => g.resource_type === "catalog_source")
      .map((g) => g.resource_id);
    const integrationIds = (grants ?? [])
      .filter((g) => g.resource_type === "integration")
      .map((g) => g.resource_id);
    const credIds = (grants ?? [])
      .filter((g) => g.resource_type === "provider_credential")
      .map((g) => g.resource_id);

    const [
      { data: kbs },
      { data: tables },
      { data: secrets },
      { data: dashboards },
      { data: models },
      { data: catalogs },
      { data: integrationRows },
      { data: credRows },
    ] = await Promise.all([
      kbIds.length
        ? supabaseAdmin.from("knowledge_bases").select("id, name, user_id").in("id", kbIds)
        : Promise.resolve({ data: [] as { id: string; name: string; user_id: string }[] }),
      tableIds.length
        ? supabaseAdmin.from("user_data_tables").select("id, name, user_id").in("id", tableIds)
        : Promise.resolve({ data: [] as { id: string; name: string; user_id: string | null }[] }),
      secretIds.length
        ? supabaseAdmin.from("user_secrets").select("*").in("id", secretIds)
        : Promise.resolve({
            data: [] as { id: string; name: string; user_id: string; allowed_hosts?: string[] }[],
          }),
      dashboardIds.length
        ? supabaseAdmin.from("bi_dashboards").select("id, name, user_id").in("id", dashboardIds)
        : Promise.resolve({ data: [] as { id: string; name: string; user_id: string }[] }),
      modelIds.length
        ? supabaseAdmin
            .from("semantic_models")
            .select("id, name, label, user_id")
            .in("id", modelIds)
        : Promise.resolve({
            data: [] as { id: string; name: string; label: string | null; user_id: string }[],
          }),
      catalogIds.length
        ? supabaseAdmin.from("catalog_sources").select("id, name, user_id").in("id", catalogIds)
        : Promise.resolve({ data: [] as { id: string; name: string; user_id: string }[] }),
      integrationIds.length
        ? supabaseAdmin
            .from("integrations")
            .select("id, name, provider, user_id")
            .in("id", integrationIds)
        : Promise.resolve({
            data: [] as { id: string; name: string; provider: string | null; user_id: string }[],
          }),
      credIds.length
        ? supabaseAdmin
            .from("provider_credentials")
            .select("id, provider, label, user_id")
            .in("id", credIds)
        : Promise.resolve({
            data: [] as { id: string; provider: string; label: string | null; user_id: string }[],
          }),
    ]);

    const kbById = new Map((kbs ?? []).map((k) => [k.id, k]));
    const catalogById = new Map((catalogs ?? []).map((c) => [c.id, c]));
    const tableById = new Map((tables ?? []).map((t) => [t.id, t]));
    const secretById = new Map((secrets ?? []).map((s) => [s.id, s]));
    const dashboardById = new Map((dashboards ?? []).map((d) => [d.id, d]));
    const modelById = new Map(
      (models ?? []).map((m) => [m.id, { name: m.label || m.name, user_id: m.user_id }]),
    );
    const integrationById = new Map(
      (integrationRows ?? []).map((i) => [
        i.id,
        { name: `${i.provider || i.name} key`, user_id: i.user_id },
      ]),
    );
    const mlModelIds = (grants ?? [])
      .filter((g) => g.resource_type === "ml_model")
      .map((g) => g.resource_id);
    const { data: mlRows } = mlModelIds.length
      ? await supabaseAdmin.from("ml_models").select("id, name, user_id").in("id", mlModelIds)
      : { data: [] as { id: string; name: string; user_id: string }[] };
    const mlModelById = new Map(
      (mlRows ?? []).map((m) => [m.id, { name: m.name, user_id: m.user_id }]),
    );
    const ontologyIds = (grants ?? [])
      .filter((g) => g.resource_type === "ontology")
      .map((g) => g.resource_id);
    const { data: ontologyNameRows } = ontologyIds.length
      ? await supabaseAdmin.from("ontologies").select("id, name, user_id").in("id", ontologyIds)
      : { data: [] as { id: string; name: string; user_id: string }[] };
    const ontologyById = new Map(
      (ontologyNameRows ?? []).map((o) => [o.id, { name: o.name, user_id: o.user_id }]),
    );
    // The other kinds, each a table with a name and an owner. Without a name of
    // its own a live share is listed as "(deleted)".
    const named = new Map<string, { name: string; user_id: string }>();
    await Promise.all(
      (
        [
          ["warehouse_connection", "data_warehouse_connections"],
          ["saas_connection", "saas_connections"],
          ["ai_analyst", "ai_analysts"],
          ["lakehouse_schema", "lakehouse_schemas"],
          ["schema_registry", "schema_registries"],
        ] as const
      ).map(async ([type, table]) => {
        const ids = (grants ?? [])
          .filter((g) => g.resource_type === type)
          .map((g) => g.resource_id);
        if (!ids.length) return;
        const { data: rows } = await supabaseAdmin
          .from(table)
          .select("id, name, user_id")
          .in("id", ids);
        for (const r of rows ?? [])
          named.set(`${type}:${r.id}`, { name: r.name, user_id: r.user_id });
      }),
    );
    const credById = new Map(
      (credRows ?? []).map((c) => [
        c.id,
        { name: `${c.provider}${c.label ? ` (${c.label})` : ""} credential`, user_id: c.user_id },
      ]),
    );

    return {
      ok: true,
      grants: (grants ?? []).map((g) => {
        const res =
          g.resource_type === "knowledge_base"
            ? kbById.get(g.resource_id)
            : g.resource_type === "secret"
              ? secretById.get(g.resource_id)
              : g.resource_type === "bi_dashboard"
                ? dashboardById.get(g.resource_id)
                : g.resource_type === "semantic_model"
                  ? modelById.get(g.resource_id)
                  : g.resource_type === "catalog_source"
                    ? catalogById.get(g.resource_id)
                    : g.resource_type === "integration"
                      ? integrationById.get(g.resource_id)
                      : g.resource_type === "provider_credential"
                        ? credById.get(g.resource_id)
                        : g.resource_type === "ml_model"
                          ? mlModelById.get(g.resource_id)
                          : g.resource_type === "ontology"
                            ? ontologyById.get(g.resource_id)
                            : g.resource_type === "data_table"
                              ? tableById.get(g.resource_id)
                              : named.get(`${g.resource_type}:${g.resource_id}`);
        const rf = g.row_filter as { column?: unknown; values?: unknown } | null;
        return {
          id: g.id,
          resource_type: g.resource_type as IamGrantRow["resource_type"],
          resource_id: g.resource_id,
          resource_name: res?.name ?? null,
          resource_owner_id: res?.user_id ?? null,
          principal_type: g.principal_type as IamGrantRow["principal_type"],
          principal_id: g.principal_id,
          row_filter:
            rf && typeof rf.column === "string" && Array.isArray(rf.values)
              ? { column: rf.column, values: rf.values.map(String) }
              : null,
          column_mask: Array.isArray(g.column_mask) ? g.column_mask.map(String) : [],
          ...(g.resource_type === "secret" && res
            ? { resource_note: sharedUseNote(hostsOf(res)) }
            : {}),
        };
      }),
    };
  });

export const iamCreateGrant = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        resource_type: z.enum([
          "knowledge_base",
          "data_table",
          "secret",
          "bi_dashboard",
          "semantic_model",
          "catalog_source",
          "integration",
          "provider_credential",
          "warehouse_connection",
          "saas_connection",
          "ai_analyst",
          "lakehouse_schema",
          "ml_model",
          "ontology",
          "schema_registry",
        ]),
        resource_id: z.string().uuid(),
        principal_type: z.enum(["user", "group"]),
        principal_id: z.string().uuid(),
        row_filter: z
          .object({
            column: z.string().trim().min(1),
            // A value may be a literal OR the attribute token {{user.<key>}},
            // which resolves to the querying user's own values at enforcement
            // time. Anything that LOOKS like a token but is malformed is
            // refused here — stored as a literal it would silently match
            // nothing while reading like a rule.
            values: z
              .array(
                z.string().trim().min(1).refine(rowFilterValueOk, {
                  message:
                    'Attribute tokens must be exactly {{user.<key>}} (e.g. "{{user.region}}")',
                }),
              )
              .min(1)
              .max(100),
          })
          .nullish(),
        column_mask: z.array(z.string().trim().min(1).max(128)).max(100).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    // Row filters and column masks apply to the resource types that actually
    // serve rows: dashboards, datasets and semantic models. Granting a masked
    // dashboard while the underlying dataset stayed all-or-nothing was a hole
    // — the same person could read past the mask through SQL. For a SEMANTIC
    // MODEL the filter names a dimension (not a raw column) and is compiled
    // into the governed query itself; the grantee has no other path to the
    // owner's data, so the restriction is complete on its own. For an
    // ONTOLOGY the filter names `Type.property` and the mask names properties
    // (`Customer.email`, or `email` for every type); both are compiled into
    // every query the grantee's exploring, metrics and agent tools run.
    const RESTRICTABLE = new Set(["bi_dashboard", "data_table", "semantic_model", "ontology"]);
    if (data.row_filter && !RESTRICTABLE.has(data.resource_type)) {
      return {
        ok: false,
        error:
          "Row filters only apply to BI dashboard, dataset, semantic model and ontology grants",
      };
    }
    if (data.column_mask?.length && !RESTRICTABLE.has(data.resource_type)) {
      return {
        ok: false,
        error:
          "Column masks only apply to BI dashboard, dataset, semantic model and ontology grants",
      };
    }
    // Merge on conflict so re-granting updates the row filter in place.
    const { error } = await supabaseAdmin.from("iam_resource_grants").upsert(
      {
        resource_type: data.resource_type,
        resource_id: data.resource_id,
        principal_type: data.principal_type,
        principal_id: data.principal_id,
        created_by: guard.userId,
        row_filter: data.row_filter ?? null,
        column_mask: data.column_mask ?? [],
      },
      { onConflict: "resource_type,resource_id,principal_type,principal_id" },
    );
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId: guard.userId,
      action: "iam.access.grant",
      resourceType: data.resource_type,
      resourceId: data.resource_id,
      detail: { principal_type: data.principal_type, principal_id: data.principal_id },
    });
    return { ok: true };
  });

export const iamDeleteGrant = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), grant_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { error } = await supabaseAdmin
      .from("iam_resource_grants")
      .delete()
      .eq("id", data.grant_id);
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId: guard.userId,
      action: "iam.access.revoke",
      resourceType: "iam_grant",
      resourceId: data.grant_id,
    });
    return { ok: true };
  });

// --- Settings ------------------------------------------------------------

export type IamSettings = {
  allow_public_signup: boolean;
  sso_enabled: boolean;
  sso_enforced: boolean;
  // Trace retention moved to Data retention (retention.functions.ts), the one
  // writer for every retention window (migration 20261222000000).
  /**
   * What "no applicable model rules" means for a user: 'allow' (historical —
   * unrestricted) or 'deny' (nothing callable until an admin allow-lists it;
   * superadmins bypass). Resource access is unaffected — it is already
   * deny-by-default via owner-only RLS plus additive grants.
   */
  model_access_default: "allow" | "deny";
};

export const iamGetSettings = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<IamError | ({ ok: true } & IamSettings)> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { data: row, error } = await supabaseAdmin
      .from("iam_settings")
      .select("allow_public_signup, sso_enabled, sso_enforced, model_access_default")
      .eq("id", true)
      .maybeSingle();
    if (error) return { ok: false, error: error.message };
    return {
      ok: true,
      allow_public_signup: row?.allow_public_signup ?? true,
      sso_enabled: row?.sso_enabled ?? false,
      sso_enforced: row?.sso_enforced ?? false,
      model_access_default: row?.model_access_default === "deny" ? "deny" : "allow",
    };
  });

export const iamUpdateSettings = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        allow_public_signup: z.boolean().optional(),
        sso_enabled: z.boolean().optional(),
        sso_enforced: z.boolean().optional(),
        model_access_default: z.enum(["allow", "deny"]).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const patch: {
      updated_at: string;
      allow_public_signup?: boolean;
      sso_enabled?: boolean;
      sso_enforced?: boolean;
      model_access_default?: "allow" | "deny";
    } = { updated_at: new Date().toISOString() };
    if (typeof data.allow_public_signup === "boolean")
      patch.allow_public_signup = data.allow_public_signup;
    if (typeof data.sso_enabled === "boolean") patch.sso_enabled = data.sso_enabled;
    if (typeof data.sso_enforced === "boolean") patch.sso_enforced = data.sso_enforced;
    if (data.model_access_default) patch.model_access_default = data.model_access_default;
    const { error } = await supabaseAdmin.from("iam_settings").update(patch).eq("id", true);
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId: guard.userId,
      action: "iam.settings.update",
      resourceType: "iam_settings",
      detail: {
        allow_public_signup: data.allow_public_signup,
        sso_enabled: data.sso_enabled,
        sso_enforced: data.sso_enforced,
        model_access_default: data.model_access_default,
      },
    });
    return { ok: true };
  });

// --- Single sign-on (SAML identity providers) -----------------------------
// Providers live in GoTrue, managed through its admin API. On hosted
// Supabase, SAML SSO must be enabled on the project (Pro plan feature) or
// these endpoints return 404 — surfaced to the UI as `saml_disabled`.

/** An account on a provider's domains that a single sign-on does not open. */
export type IamUnlinkedAccount = {
  id: string;
  email: string;
  created_at: string | null;
  last_sign_in_at: string | null;
};

export type IamSsoProvider = {
  id: string;
  entity_id: string | null;
  metadata_url: string | null;
  domains: string[];
  created_at: string | null;
  /** Accounts nobody has proven the address of (at most 200 of them), and how many there are. */
  unlinked: IamUnlinkedAccount[];
  unlinked_total: number;
};

type GotrueSsoProvider = {
  id: string;
  created_at?: string;
  saml?: { entity_id?: string; metadata_url?: string };
  domains?: { domain: string }[];
};

async function gotrueAdminSso(
  path: string,
  init?: RequestInit,
): Promise<{ ok: true; body: unknown } | { ok: false; error: string; saml_disabled?: boolean }> {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) return { ok: false, error: "Server is missing Supabase configuration" };
  const res = await fetch(`${base}/auth/v1/admin/sso/providers${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    if (res.status === 404) {
      return {
        ok: false,
        saml_disabled: true,
        error:
          "SAML SSO is not enabled on this Supabase project. Enable it in the Supabase dashboard " +
          "(Authentication → Sign In / Up → SSO with SAML — requires the Pro plan on hosted " +
          "Supabase), then retry.",
      };
    }
    let message = text.slice(0, 300);
    try {
      const parsed = JSON.parse(text) as { msg?: string; message?: string; error?: string };
      message = parsed.msg || parsed.message || parsed.error || message;
    } catch {
      /* keep raw */
    }
    return { ok: false, error: `SSO admin API error (${res.status}): ${message}` };
  }
  try {
    return { ok: true, body: text ? JSON.parse(text) : {} };
  } catch {
    return { ok: true, body: {} };
  }
}

/**
 * After a provider is saved: every account on its domains whose address was
 * proven signs in through it into that account, not a second one
 * (20270109000000, 20270110000000; the database also does it by itself where it
 * may put a trigger on Auth's table). How many accounts sign in through it
 * then, for the admin to read; null when it could not be said.
 */
async function linkSsoAccounts(providerId: string): Promise<number | null> {
  const { data, error } = await supabaseAdmin.rpc("sso_link_accounts", { p_provider: providerId });
  if (error) {
    console.warn(`[sso] accounts not linked to ${providerId}: ${error.message}`);
    return null;
  }
  return typeof data === "number" ? data : 0;
}

/**
 * The accounts on a provider's domains that signed themselves up with an
 * address nothing proves is theirs: a single sign-on does not open them until
 * an admin says so (iamLinkSsoAccounts).
 */
async function unlinkedAccounts(
  providerId: string,
): Promise<Pick<IamSsoProvider, "unlinked" | "unlinked_total">> {
  const { data, error } = await supabaseAdmin.rpc("sso_unlinked_accounts", {
    p_provider: providerId,
  });
  if (error) {
    console.warn(`[sso] unlinked accounts of ${providerId} not read: ${error.message}`);
    return { unlinked: [], unlinked_total: 0 };
  }
  const rows = data ?? [];
  return {
    unlinked: rows.map((r) => ({
      id: r.id,
      email: r.email,
      created_at: r.created_at,
      last_sign_in_at: r.last_sign_in_at,
    })),
    unlinked_total: Number(rows[0]?.total ?? 0),
  };
}

function mapSsoProvider(p: GotrueSsoProvider): IamSsoProvider {
  return {
    id: p.id,
    entity_id: p.saml?.entity_id ?? null,
    metadata_url: p.saml?.metadata_url ?? null,
    domains: (p.domains ?? []).map((d) => d.domain),
    created_at: p.created_at ?? null,
    unlinked: [],
    unlinked_total: 0,
  };
}

export const iamListSsoProviders = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(
    async ({
      data,
    }): Promise<
      (IamError & { saml_disabled?: boolean }) | { ok: true; providers: IamSsoProvider[] }
    > => {
      const guard = await requireSuperadmin(data.access_token);
      if (!guard.ok) return guard;
      const res = await gotrueAdminSso("");
      if (!res.ok) return res;
      const items = ((res.body as { items?: GotrueSsoProvider[] }).items ?? []).map(mapSsoProvider);
      const providers = await Promise.all(
        items.map(async (p) => ({ ...p, ...(await unlinkedAccounts(p.id)) })),
      );
      return { ok: true, providers };
    },
  );

/** An admin says these accounts belong to the people their addresses name. */
export const iamLinkSsoAccounts = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        provider_id: z.string().uuid(),
        user_ids: z.array(z.string().uuid()).min(1).max(1000),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true; linked: number }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { data: linked, error } = await supabaseAdmin.rpc("sso_vouch_accounts", {
      p_users: data.user_ids,
    });
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId: guard.userId,
      action: "iam.sso.link",
      resourceType: "sso_provider",
      resourceId: data.provider_id,
      detail: { user_ids: data.user_ids, linked },
    });
    return { ok: true, linked: linked ?? 0 };
  });

export const iamCreateSsoProvider = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        metadata_url: z.string().url().optional(),
        metadata_xml: z.string().min(1).optional(),
        domains: z.array(z.string().min(3).max(255)).min(1).max(50),
      })
      .refine((v) => v.metadata_url || v.metadata_xml, {
        message: "Provide a metadata URL or paste the metadata XML",
      })
      .parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<
      | (IamError & { saml_disabled?: boolean })
      | { ok: true; provider: IamSsoProvider; linked: number | null }
    > => {
      const guard = await requireSuperadmin(data.access_token);
      if (!guard.ok) return guard;
      const res = await gotrueAdminSso("", {
        method: "POST",
        body: JSON.stringify({
          type: "saml",
          ...(data.metadata_url ? { metadata_url: data.metadata_url } : {}),
          ...(data.metadata_xml ? { metadata_xml: data.metadata_xml } : {}),
          domains: data.domains,
          // Names, from whichever attributes the provider sends them in.
          attribute_mapping: SSO_ATTRIBUTE_MAPPING,
        }),
      });
      if (!res.ok) return res;
      const provider = mapSsoProvider(res.body as GotrueSsoProvider);
      const linked = await linkSsoAccounts(provider.id);
      auditEvent({
        userId: guard.userId,
        action: "iam.sso.create",
        resourceType: "sso_provider",
        resourceId: provider.id,
        detail: { domains: data.domains, linked },
      });
      return { ok: true, provider, linked };
    },
  );

export const iamUpdateSsoProvider = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        provider_id: z.string().uuid(),
        metadata_url: z.string().url().optional(),
        metadata_xml: z.string().min(1).optional(),
        domains: z.array(z.string().min(3).max(255)).min(1).max(50),
      })
      .parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<(IamError & { saml_disabled?: boolean }) | { ok: true; linked: number | null }> => {
      const guard = await requireSuperadmin(data.access_token);
      if (!guard.ok) return guard;
      const res = await gotrueAdminSso(`/${data.provider_id}`, {
        method: "PUT",
        body: JSON.stringify({
          ...(data.metadata_url ? { metadata_url: data.metadata_url } : {}),
          ...(data.metadata_xml ? { metadata_xml: data.metadata_xml } : {}),
          domains: data.domains,
          attribute_mapping: SSO_ATTRIBUTE_MAPPING,
        }),
      });
      if (!res.ok) return res;
      const linked = await linkSsoAccounts(data.provider_id);
      auditEvent({
        userId: guard.userId,
        action: "iam.sso.update",
        resourceType: "sso_provider",
        resourceId: data.provider_id,
        detail: { domains: data.domains, linked },
      });
      return { ok: true, linked };
    },
  );

export const iamDeleteSsoProvider = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), provider_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<(IamError & { saml_disabled?: boolean }) | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const res = await gotrueAdminSso(`/${data.provider_id}`, { method: "DELETE" });
    if (!res.ok) return res;
    auditEvent({
      userId: guard.userId,
      action: "iam.sso.delete",
      resourceType: "sso_provider",
      resourceId: data.provider_id,
    });
    return { ok: true };
  });

// --- SCIM provisioning tokens ----------------------------------------------
// The IdP pushes users and groups to /api/scim/v2 with one of these as a
// bearer token. The plaintext is returned once from create and never
// stored; the list shows a stub and when the IdP last synced.

export type IamScimToken = {
  id: string;
  label: string;
  token_prefix: string;
  created_at: string;
  last_used_at: string | null;
  use_count: number;
  revoked_at: string | null;
};

export const iamListScimTokens = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<IamError | { ok: true; tokens: IamScimToken[] }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { data: rows, error } = await supabaseAdmin
      .from("iam_scim_tokens")
      .select("id, label, token_prefix, created_at, last_used_at, use_count, revoked_at")
      .order("created_at", { ascending: false });
    if (error) return { ok: false, error: error.message };
    return {
      ok: true,
      tokens: (rows ?? []).map((r) => ({ ...r, use_count: Number(r.use_count ?? 0) })),
    };
  });

export const iamCreateScimToken = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), label: z.string().min(1).max(80) }).parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true; id: string; token: string }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const token = generateScimToken();
    const { data: row, error } = await supabaseAdmin
      .from("iam_scim_tokens")
      .insert({
        label: data.label.trim(),
        token_hash: await hashScimToken(token),
        token_prefix: scimTokenPrefix(token),
        created_by: guard.userId,
      })
      .select("id")
      .single();
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId: guard.userId,
      actorEmail: guard.email,
      action: "iam.scim.token.create",
      resourceType: "scim_token",
      resourceId: row.id,
      resourceName: data.label.trim(),
    });
    return { ok: true, id: row.id, token };
  });

export const iamRevokeScimToken = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), token_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<IamError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { error } = await supabaseAdmin
      .from("iam_scim_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", data.token_id)
      .is("revoked_at", null);
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId: guard.userId,
      actorEmail: guard.email,
      action: "iam.scim.token.revoke",
      resourceType: "scim_token",
      resourceId: data.token_id,
    });
    return { ok: true };
  });
