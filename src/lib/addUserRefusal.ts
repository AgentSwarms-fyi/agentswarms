// What to tell an admin when Auth refuses a user they add.
//
// A trigger on auth.users that says no reaches the admin API as the trigger's
// own word (`signups_disabled`, `license_no_seat`; measured on GoTrue 2.197
// by deploy/ci/signup-policy/run.sh), or, from other versions and paths, as a
// generic "Database error creating new user" / "Unexpected failure". Admin →
// IAM used to say "No seat was free for this user" for any database error, and
// showed the trigger's bare word otherwise. When the sign-up policy refused
// admin-added users (public sign-up off, fixed in 20270103000000), an install
// with 25 free seats either told its admin to buy more or said
// "signups_disabled", and the admin went looking at the licence.
//
// A missing seat is one reason (license_claim_on_create refuses when two adds
// race for the last seat), so for a generic refusal the caller asks the
// licence again and passes its answer here. With a seat free, the refusal is
// said as what it is.
//
// Pure, so the rule is tested without a server (tests/unit/addUserRefusal.test.ts).

export const NO_SEAT_REFUSAL =
  "No seat was free for this user, so they were not added. Free a seat or apply a licence with more users on Admin → Licence.";

export const SIGNUP_POLICY_REFUSAL =
  "Public sign-up is off, and the database refused this user as if they were signing up themselves, so they were not added. Apply migration 20270103000000_signup_policy_at_commit.sql, which lets users an admin adds through; until then, turn public sign-up on in Admin → IAM → Settings while you add users.";

export const SSO_ACCOUNT_REFUSAL =
  "This person already has an account, which signs in with single sign-on, so a second one was not made. Find it on the Users tab.";

/** For somebody signing up themselves, who is not told whether an account exists. */
export const SIGN_UP_REFUSED_MESSAGE =
  "An account could not be made for that address. If your organisation uses single sign-on, choose Continue with single sign-on; otherwise ask your administrator.";

/** Did Auth's answer come from the database refusing the new user? */
export function isDatabaseRefusal(message: string | undefined): boolean {
  return /signups_disabled|license_no_seat|sso_account_already|database error|unexpected failure/i.test(
    message ?? "",
  );
}

/**
 * The sentence for the admin. `licenceWhy` is whyNoUserCanBeAdded()'s answer
 * asked after a generic refusal: a reason when no seat is free now, else null.
 */
export function addUserRefusal(
  message: string | undefined,
  licenceWhy: string | null,
  fallback: string,
): string {
  if (!isDatabaseRefusal(message)) return message || fallback;
  if (/license_no_seat/i.test(message ?? "")) return NO_SEAT_REFUSAL;
  if (/signups_disabled/i.test(message ?? "")) return SIGNUP_POLICY_REFUSAL;
  if (/sso_account_already/i.test(message ?? "")) return SSO_ACCOUNT_REFUSAL;
  if (licenceWhy) return licenceWhy;
  return `The database refused to create this user, so they were not added (Auth said: "${message}"). The reason is in the Auth service's log. A seat is free, so it is not the licence.`;
}
