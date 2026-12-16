// Where an installation stands with its licence, in words a person can act
// on. Pure: the server works out the inputs (the verified key, the grace
// date, who holds a seat) and the Licence page and the banner read this.
//
// The rules (decided 2026-12-12 and 12-16):
// - The root admin, who installed it, is free forever and never a seat. A
//   one-user install has nothing to do with licences and sees nothing.
// - Every other user is a seat: an admin-added one from when they are added,
//   anyone else (single sign-on, SCIM, sign-up) from their first sign-in.
// - At expiry everyone but the root admin is refused at sign-in; nothing is
//   deleted or revoked, so a renewal lets them straight back in.
// - An install that already had several users when licensing arrived has two
//   months' grace to get a key.
// - Reminders go to the admins every week from 60 days before the end.
import type { LicenseKind, LicensePayload } from "./format";

export const REMIND_FROM_DAYS = 60;
export const REMIND_EVERY_DAYS = 7;
export const TRIAL_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

export type KeySummary = {
  id: string;
  kind: LicenseKind;
  licensee: string;
  seats: number;
  expiresAt: string;
};

export type LicenseStatus =
  /** No key, nobody but the root admin: free, and nothing to show. */
  | { state: "free" }
  /** No key yet on an install that had users before licensing: everything works until graceUntil. */
  | { state: "grace"; graceUntil: string; otherUsers: number }
  /** No key, grace over (or never), other users exist: only the root admin gets in. */
  | { state: "admin_only"; otherUsers: number }
  | { state: "active"; key: KeySummary; seatsUsed: number }
  | { state: "expired"; key: KeySummary };

export function summarise(p: LicensePayload): KeySummary {
  return { id: p.id, kind: p.kind, licensee: p.licensee, seats: p.seats, expiresAt: p.expiresAt };
}

export function licenseStatus(input: {
  /** The stored key, if its signature checks, whether or not it has ended. */
  key: LicensePayload | null;
  graceUntil: string | null;
  /** Users other than the root admin who are not deactivated. */
  otherUsers: number;
  seatsUsed: number;
  now: Date;
}): LicenseStatus {
  const now = input.now.getTime();
  if (input.key) {
    const key = summarise(input.key);
    return Date.parse(key.expiresAt) > now
      ? { state: "active", key, seatsUsed: input.seatsUsed }
      : { state: "expired", key };
  }
  if (input.graceUntil && Date.parse(input.graceUntil) > now)
    return { state: "grace", graceUntil: input.graceUntil, otherUsers: input.otherUsers };
  return input.otherUsers > 0
    ? { state: "admin_only", otherUsers: input.otherUsers }
    : { state: "free" };
}

/** Whole days from now until `iso`, never below zero. */
export function daysUntil(iso: string, now: Date): number {
  return Math.max(0, Math.ceil((Date.parse(iso) - now.getTime()) / DAY));
}

/** The date the install stops letting other users in, when there is one coming. */
export function endsAt(s: LicenseStatus): string | null {
  if (s.state === "active") return s.key.expiresAt;
  if (s.state === "grace") return s.graceUntil;
  return null;
}

export type Banner = { tone: "warning" | "critical"; text: string } | null;

/**
 * A date as the reader's calendar has it. The banner is worded on the server,
 * whose clock is UTC: a key ending at 21:21 UTC on 15 January ends on the 16th
 * in Asia, and the Licence page beside it (worded in the browser) said so.
 * Measured on 8080, 2026-12-17. So the browser sends its time zone, and an
 * unknown one falls back to UTC rather than failing the banner.
 */
const date = (iso: string, timeZone?: string) => {
  const opts = { day: "numeric", month: "long", year: "numeric" } as const;
  try {
    return new Date(iso).toLocaleDateString("en-GB", { ...opts, timeZone: timeZone || "UTC" });
  } catch {
    return new Date(iso).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });
  }
};

/** What the admins' banner says; null when there is nothing to do. */
export function bannerFor(s: LicenseStatus, now: Date, timeZone?: string): Banner {
  switch (s.state) {
    case "free":
      return null;
    case "active": {
      const days = daysUntil(s.key.expiresAt, now);
      if (days > REMIND_FROM_DAYS) return null;
      const what = s.key.kind === "trial" ? "The trial" : "The licence";
      return {
        tone: days <= 14 ? "critical" : "warning",
        text: `${what} ends on ${date(s.key.expiresAt, timeZone)}, in ${days} day${days === 1 ? "" : "s"}. After that only you can sign in until a new key is applied.`,
      };
    }
    case "grace":
      return {
        tone: daysUntil(s.graceUntil, now) <= 14 ? "critical" : "warning",
        text: `AgentSwarms is free for one user. The ${s.otherUsers} other user${s.otherUsers === 1 ? "" : "s"} here can sign in until ${date(s.graceUntil, timeZone)}; after that they need a licence or a trial.`,
      };
    case "admin_only":
      return {
        tone: "critical",
        text: `${s.otherUsers} user${s.otherUsers === 1 ? "" : "s"} cannot sign in: AgentSwarms is free for one user, and a licence or a trial adds more.`,
      };
    case "expired":
      return {
        tone: "critical",
        text: `${s.key.kind === "trial" ? "The trial" : "The licence"} ended on ${date(s.key.expiresAt, timeZone)}. Only you can sign in until a new key is applied; everyone's work is kept.`,
      };
  }
}

/** Whether the weekly reminder email is due now. */
export function reminderDue(s: LicenseStatus, sentAt: string | null, now: Date): boolean {
  const end = s.state === "expired" ? s.key.expiresAt : (endsAt(s) ?? null);
  if (!end) return false;
  if (Date.parse(end) - now.getTime() > REMIND_FROM_DAYS * DAY) return false;
  return !sentAt || now.getTime() - Date.parse(sentAt) >= REMIND_EVERY_DAYS * DAY;
}
