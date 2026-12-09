// What the sign-in page shows, by what the browser knows about the session.
//
// FOUND: a signed-in user who opened /login (typed it, a bookmark, the
// footer's "Sign in" link, the Back button after signing in) got the sign-in
// form again, as if signed out. The app's pages send a signed-out visitor to
// /login (src/routes/_authenticated.tsx); nothing sent a signed-in one the
// other way.
//
// The session lives in the browser, so the server cannot tell; the page
// learns it a moment after it loads. Until then it shows neither the form
// (a signed-in user would see it flash) nor the dashboard (a signed-out one
// would be sent away and back).

export type LoginGate =
  /** The session is still being read: show that, not the form. */
  | "checking"
  /** Signed out: show the sign-in form. */
  | "form"
  /** Signed in, now or a moment ago: go to the dashboard. */
  | "leave";

export function loginGate(auth: { loading: boolean; signedIn: boolean }): LoginGate {
  if (auth.loading) return "checking";
  return auth.signedIn ? "leave" : "form";
}
