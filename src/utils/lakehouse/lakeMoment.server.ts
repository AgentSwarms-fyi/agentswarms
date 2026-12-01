// One moment of the lake for a whole dashboard refresh (R578).
//
// A refresh used to read each widget's table as it was when that widget's
// query ran. With rows landing all the time, a dashboard of a row count and
// a total by region could disagree with itself: the second query saw rows
// the first did not. The lake keeps every snapshot, so a refresh now reads
// the snapshot that was current when its first lake-backed widget asked, and
// every other lake-backed widget reads that same one.
//
// Two paths refresh a dashboard:
// - On the server (a schedule, a delivery): one `LakeMoment` for the run.
// - In the editor's Refresh all, widget by widget from the browser. The first
//   lake query of the refresh asks for a pin; the server reads the snapshot,
//   answers at it, and hands back the pin signed for that user. The rest of
//   the refresh sends the pin back.
//
// The pin is signed, and lives half an hour, because a snapshot is a way into
// the past: rows deleted since (to honour a request to erase them, say) are
// still in an older snapshot. A browser can read only a moment the server
// chose for it, recently.
import { createHmac, timingSafeEqual } from "node:crypto";

import { internalRunSecret } from "@/utils/internalOrigin.server";

/** The snapshot a refresh reads, read once, when first asked. */
export type LakeMoment = { snapshot: () => Promise<string | null> };

/**
 * Null when the lakehouse is not configured or cannot say which snapshot is
 * current: the widgets then read the lake as it is, one by one, as before.
 */
export function lakeMoment(read?: () => Promise<string | null>): LakeMoment {
  const reader =
    read ?? (async () => (await import("@/utils/lakehouse/core.server")).lakehouseSnapshotId());
  let at: Promise<string | null> | null = null;
  return {
    snapshot: () => (at ??= reader().catch(() => null)),
  };
}

/** How long a pin handed to a browser stands. */
export const LAKE_PIN_TTL_MS = 30 * 60_000;

/** The label the pin key is derived under, so it is no other secret's. */
const PIN_LABEL = "agentswarms/lake-pin/v1";

const PIN_RE = /^(\d{1,20})\.(\d{13})\.([A-Za-z0-9_-]{43})$/;

function pinKey(): Buffer | null {
  const secret = internalRunSecret();
  return secret ? createHmac("sha256", secret).update(PIN_LABEL).digest() : null;
}

function signature(key: Buffer, userId: string, snapshot: string, issuedAt: string): string {
  return createHmac("sha256", key)
    .update(`${userId}\n${snapshot}\n${issuedAt}`)
    .digest("base64url");
}

/**
 * A pin for `userId` to read the lake at `snapshot`; null when this server
 * has no secret to sign with, and then a refresh reads widget by widget.
 */
export function signLakePin(snapshot: string, userId: string, now = Date.now()): string | null {
  const key = pinKey();
  if (!key || !/^\d{1,20}$/.test(snapshot)) return null;
  const issuedAt = String(now);
  if (issuedAt.length !== 13) return null;
  return `${snapshot}.${issuedAt}.${signature(key, userId, snapshot, issuedAt)}`;
}

export type LakePinRead =
  | { ok: true; snapshot: string }
  /** Issued to someone else, altered, or not one of ours. */
  | { ok: false; reason: "invalid" }
  /** Ours, but older than LAKE_PIN_TTL_MS: a new moment is read instead. */
  | { ok: false; reason: "expired" };

export function readLakePin(pin: unknown, userId: string, now = Date.now()): LakePinRead {
  const key = pinKey();
  const m = typeof pin === "string" ? PIN_RE.exec(pin) : null;
  if (!key || !m) return { ok: false, reason: "invalid" };
  const [, snapshot, issuedAt, sig] = m;
  const want = Buffer.from(signature(key, userId, snapshot, issuedAt));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) {
    return { ok: false, reason: "invalid" };
  }
  const age = now - Number(issuedAt);
  // A pin from the future was not issued by this clock.
  if (age < -60_000) return { ok: false, reason: "invalid" };
  if (age > LAKE_PIN_TTL_MS) return { ok: false, reason: "expired" };
  return { ok: true, snapshot };
}

/**
 * The moment one query of the editor's Refresh all reads, from the pin its
 * request carries: "new" for the refresh's first lake query, then the pin
 * the server handed back. Another provider reads as it is and gets no pin;
 * so does a lakehouse that cannot say which snapshot is current.
 */
export async function lakePinFor(
  requested: unknown,
  provider: string,
  userId: string,
  read: () => Promise<string | null> = lakeMoment().snapshot,
  now = Date.now(),
): Promise<{ asOfSnapshot?: string; pin?: string }> {
  if (requested === undefined || requested === null || provider !== "lakehouse") return {};
  if (requested !== "new") {
    const held = readLakePin(requested, userId, now);
    if (held.ok) return { asOfSnapshot: held.snapshot, pin: requested as string };
    // A pin this server did not give this user is refused, not swapped for a
    // new one: whoever sent it should learn the refresh did not hold.
    if (held.reason === "invalid") {
      throw new Error("This refresh's moment of the lake could not be read back. Refresh again.");
    }
    // Older than a refresh should take: a new moment from here on.
  }
  const snapshot = await read();
  const pin = snapshot ? signLakePin(snapshot, userId, now) : null;
  return snapshot && pin ? { asOfSnapshot: snapshot, pin } : {};
}
