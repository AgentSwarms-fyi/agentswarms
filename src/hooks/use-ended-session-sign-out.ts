import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AUTH_REFUSED_EVENT, signOutIfSessionEnded } from "@/lib/endedSession";

/** How often an open, visible tab asks Auth whether its session still stands. */
export const SESSION_CHECK_INTERVAL_MS = 60_000;
/** Refused requests come in bursts; one question per this long is enough. */
export const SESSION_CHECK_MIN_GAP_MS = 5_000;

/**
 * Sign this browser out once its session has ended elsewhere (a password
 * change, "Sign out of all devices", the account deleted;
 * src/lib/endedSession.ts): as soon as the signed-in app opens, within a
 * minute while it stays open, at once when the tab comes back into view, and
 * right after any request Supabase refuses. Mounted once, by the signed-in
 * layout.
 *
 * The check on opening matters for a deleted account: a browser that opens the
 * app after the account was deleted elsewhere holds a token that still looks
 * good, and used to show the app, empty, until the first minute was up.
 */
export function useEndedSessionSignOut(): void {
  useEffect(() => {
    let last = 0;
    let busy = false;
    let done = false;
    const check = async () => {
      if (busy || done || document.visibilityState === "hidden") return;
      if (Date.now() - last < SESSION_CHECK_MIN_GAP_MS) return;
      busy = true;
      last = Date.now();
      try {
        done = await signOutIfSessionEnded({
          hasSession: async () => !!(await supabase.auth.getSession()).data.session,
          sessionEmail: async () =>
            (await supabase.auth.getSession()).data.session?.user.email ?? null,
          // caller-lookup: only Auth's "session gone" answer acts; any other,
          // a failed check included, leaves the person signed in.
          userError: async () => (await supabase.auth.getUser()).error,
          signOutHere: async () => {
            await supabase.auth.signOut({ scope: "local" });
          },
          toLogin: () => window.location.replace("/login"),
        });
      } finally {
        busy = false;
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    const onRefused = () => void check();
    window.addEventListener(AUTH_REFUSED_EVENT, onRefused);
    window.addEventListener("focus", onRefused);
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(() => void check(), SESSION_CHECK_INTERVAL_MS);
    // Once now, on opening, not only after the first interval.
    void check();
    return () => {
      window.removeEventListener(AUTH_REFUSED_EVENT, onRefused);
      window.removeEventListener("focus", onRefused);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, []);
}
