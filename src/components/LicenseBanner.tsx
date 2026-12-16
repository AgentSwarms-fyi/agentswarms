// The admins' licence banner: shown to superadmins only, only when there is
// something to do (the licence ends within 60 days, the grace period runs,
// it has ended, or users cannot sign in), and gone for the session once
// dismissed. A one-user install never sees it. The words come from
// src/lib/license/rules.ts (bannerFor).
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, X } from "lucide-react";
import { useEffect, useState } from "react";

import { useAuth } from "@/hooks/use-auth";
import { useIsSuperadmin } from "@/hooks/use-iam";
import { useTokenRef } from "@/hooks/use-token-ref";
import type { Banner } from "@/lib/license/rules";
import { cn } from "@/lib/utils";
import { getLicenseBanner } from "@/utils/license.functions";

const DISMISSED = "agentswarms.license-banner-dismissed";
/** Fired on window when a licence key is applied, so the banner reads again. */
export const LICENSE_CHANGED = "agentswarms:license-changed";

export function LicenseBanner() {
  const { session } = useAuth();
  const isSuperadmin = useIsSuperadmin();
  const { tokenRef, signedIn } = useTokenRef(session?.access_token);
  const load = useServerFn(getLicenseBanner);
  const [banner, setBanner] = useState<Banner>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    try {
      setDismissed(window.sessionStorage.getItem(DISMISSED) === "1");
    } catch {
      // private mode: shown every time
    }
  }, []);

  // Read again when a key is applied: the banner sits above the Licence page,
  // and it went on saying "a key is needed" under a page that had one
  // (measured on 8080, 2026-12-17).
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    window.addEventListener(LICENSE_CHANGED, bump);
    return () => window.removeEventListener(LICENSE_CHANGED, bump);
  }, []);

  useEffect(() => {
    if (!signedIn || !isSuperadmin || !tokenRef.current) return;
    let cancelled = false;
    let timeZone: string | undefined;
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      // The server words it in UTC.
    }
    load({ data: { access_token: tokenRef.current, time_zone: timeZone } })
      .then((r) => !cancelled && setBanner(r.banner))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [signedIn, isSuperadmin, load, tokenRef, version]);

  if (!banner || dismissed) return null;
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-2 border-b px-4 py-2 text-sm",
        banner.tone === "critical"
          ? "border-destructive/30 bg-destructive/10 text-destructive"
          : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
      )}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        {banner.text}{" "}
        <Link to="/admin/license" className="font-medium underline underline-offset-2">
          Open Licence
        </Link>
      </p>
      <button
        type="button"
        aria-label="Hide the licence notice for this session"
        className="rounded p-0.5 opacity-70 hover:opacity-100"
        onClick={() => {
          setDismissed(true);
          try {
            window.sessionStorage.setItem(DISMISSED, "1");
          } catch {
            // private mode
          }
        }}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
