// What Admin → IAM says when Auth refuses a user an admin adds.
//
// THE REPORT. With public sign-up off, every Add user failed (the sign-up
// policy refused admin-added users; fixed in 20270103000000), and the dialog
// blamed the licence: "No seat was free for this user" on an install with a
// 25-seat key and no seat used. A database refusal was called a seat problem
// whatever it was.
import { describe, expect, it } from "vitest";

import {
  addUserRefusal,
  isDatabaseRefusal,
  NO_SEAT_REFUSAL,
  SIGNUP_POLICY_REFUSAL,
} from "@/lib/addUserRefusal";

describe("addUserRefusal", () => {
  it("names the sign-up policy, not the licence, for signups_disabled", () => {
    // What GoTrue 2.197's admin API answers (deploy/ci/signup-policy/run.sh).
    const said = addUserRefusal("signups_disabled", null, "Create failed");
    expect(said).toBe(SIGNUP_POLICY_REFUSAL);
    expect(said).toContain("20270103000000_signup_policy_at_commit.sql");
    expect(said).not.toMatch(/seat/i);
  });

  it("says no seat only when the database says so, or the licence does now", () => {
    expect(addUserRefusal("license_no_seat", null, "Create failed")).toBe(NO_SEAT_REFUSAL);
    expect(addUserRefusal("sso_account_already", null, "Create failed")).toMatch(
      /already has an account, which signs in with single sign-on/,
    );
    const all = "All 25 seats are taken. Deactivate or delete a user to free one, …";
    expect(addUserRefusal("Database error creating new user", all, "Create failed")).toBe(all);
  });

  it("says a generic refusal is the database's, with a seat free", () => {
    for (const message of [
      "Database error creating new user",
      "Unexpected failure, please check server logs for more information",
    ]) {
      const said = addUserRefusal(message, null, "Create failed");
      expect(said).toContain("The database refused to create this user");
      expect(said).toContain(message);
      expect(said).toContain("not the licence");
    }
  });

  it("passes any other answer through, or the fallback when there is none", () => {
    expect(
      addUserRefusal("A user with this email address has already been registered", null, "x"),
    ).toBe("A user with this email address has already been registered");
    expect(addUserRefusal(undefined, null, "Invite failed")).toBe("Invite failed");
    expect(isDatabaseRefusal("Password should be at least 8 characters")).toBe(false);
  });
});
