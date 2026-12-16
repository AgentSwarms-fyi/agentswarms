// Admin → Licence: what the installation holds, who has a seat, applying a
// key. Superadmins only; the rules are in src/utils/license.server.ts.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import type { LicensePayload } from "@/lib/license/format";
import type { Banner, LicenseStatus } from "@/lib/license/rules";
import { auditEvent } from "@/utils/audit.server";
import { requireSuperadmin } from "@/utils/iam.server";

export type SeatHolder = { userId: string; email: string; name: string | null; since: string };

export type LicensePage =
  | {
      ok: true;
      installId: string;
      status: LicenseStatus;
      banner: Banner;
      key: LicensePayload | null;
      keyProblem: string | null;
      settingProblem: string | null;
      otherUsers: number;
      seatsUsed: number;
      holders: SeatHolder[];
      appliedAt: string | null;
      reminderSentAt: string | null;
      mailer: boolean;
      /** The caller is the root admin (free, never a seat). */
      youAreRoot: boolean;
    }
  | { ok: false; error: string };

export const getLicense = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<LicensePage> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    try {
      const { licenseView } = await import("@/utils/license.server");
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { isMailerConfigured } = await import("@/lib/email/mailer.server");
      const view = await licenseView();
      const { data: holders, error } = await supabaseAdmin.rpc("license_seat_holders");
      if (error) return { ok: false, error: `Could not list who holds a seat: ${error.message}` };
      return {
        ok: true,
        installId: view.installId,
        status: view.status,
        banner: view.banner,
        key: view.key,
        keyProblem: view.keyProblem,
        settingProblem: view.settingProblem,
        otherUsers: view.otherUsers,
        seatsUsed: view.seatsUsed,
        holders: (holders ?? []).map((h) => ({
          userId: h.user_id,
          email: h.email,
          name: h.display_name,
          since: h.since,
        })),
        appliedAt: view.appliedAt,
        reminderSentAt: view.reminderSentAt,
        mailer: isMailerConfigured(),
        youAreRoot: view.rootUserId === guard.userId,
      };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });

export const applyLicense = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        key: z
          .string()
          .min(1, "Paste a licence key first")
          .max(4000, "That is longer than any licence key"),
      })
      .parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; license: LicensePayload } | { ok: false; error: string }> => {
      const guard = await requireSuperadmin(data.access_token);
      if (!guard.ok) return guard;
      const { applyLicenseKey } = await import("@/utils/license.server");
      const r = await applyLicenseKey(data.key, guard.userId);
      auditEvent({
        userId: guard.userId,
        action: r.ok ? "license.apply" : "license.apply.refused",
        resourceType: "license",
        resourceId: r.ok ? r.license.id : undefined,
        resourceName: r.ok ? r.license.licensee : undefined,
        detail: r.ok
          ? { kind: r.license.kind, seats: r.license.seats, expires_at: r.license.expiresAt }
          : { reason: r.error },
      });
      return r;
    },
  );

/** The admins' banner, for the app's frame; null for everyone else. */
export const getLicenseBanner = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        // The reader's IANA zone, for the banner's dates; checked by use.
        time_zone: z.string().max(64).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ banner: Banner }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return { banner: null };
    try {
      const { licenseView } = await import("@/utils/license.server");
      return { banner: (await licenseView(new Date(), data.time_zone)).banner };
    } catch {
      return { banner: null };
    }
  });
