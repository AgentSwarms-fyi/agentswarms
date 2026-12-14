/**
 * A statement run from the Lakehouse editor (R699): what the page and the
 * server agree on about one that may outlast a request.
 *
 * The editor ran each statement inside the page's request and interrupted it
 * at 60 s, so a CREATE TABLE ... AS over a large table could not be built from
 * it at all. Now the server runs the statement on its own; the page waits a
 * few seconds for a quick answer and then checks on it until it ends. These
 * are the pure parts of that, shared by both sides and tested on their own.
 */

import { isTimeZone } from "@/lib/timeZones";

export type StatementRunStatus = "running" | "succeeded" | "failed" | "cancelled" | "lost";

/** How long the page's first request waits before it hands back the run's id. */
export const STATEMENT_HANDBACK_MS = 12_000;

/** How often the worker running a statement says so, and reads a Cancel. */
export const STATEMENT_HEARTBEAT_MS = 3_000;

/** Silence after which a running statement is taken to have lost its worker. */
export const STATEMENT_LOST_AFTER_MS = 45_000;

/** Statements one person may have running at once. */
export const STATEMENT_MAX_LIVE_PER_USER = 3;

/** Days a finished run is kept, for a page that comes back to it. */
export const STATEMENT_KEEP_DAYS = 7;

/** "45 seconds", "10 minutes", "1 minute 30 seconds", "2 hours", "1 hour 30 minutes". */
export function durationWords(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const unit = (n: number, one: string) =>
    `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
  if (s < 60) return unit(s, "second");
  if (s < 3600) {
    const m = Math.floor(s / 60);
    const rest = s % 60;
    return rest ? `${unit(m, "minute")} ${unit(rest, "second")}` : unit(m, "minute");
  }
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return m ? `${unit(h, "hour")} ${unit(m, "minute")}` : unit(h, "hour");
}

/** "8 s", "1 min 12 s", "2 h 05 min": the clock beside a running statement. */
export function elapsedWords(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/**
 * How long the page waits before checking again, by how long the statement
 * has been running: often while an answer may be seconds away, rarely once it
 * is plainly a long build. Each check is one read of one row.
 */
export function nextCheckMs(elapsedMs: number): number {
  if (elapsedMs < 30_000) return 1_000;
  if (elapsedMs < 5 * 60_000) return 2_000;
  return 5_000;
}

/** A running statement whose worker has been silent too long. */
export function isLost(
  status: StatementRunStatus,
  heartbeatAt: string | null,
  now: number = Date.now(),
): boolean {
  if (status !== "running" || !heartbeatAt) return false;
  const beat = Date.parse(heartbeatAt);
  return Number.isFinite(beat) && now - beat > STATEMENT_LOST_AFTER_MS;
}

/** What the page says when the worker running a statement went quiet. */
export const LOST_MESSAGE =
  "The server running this statement stopped before it reported back, most likely because it restarted. " +
  "A write is applied whole or not at all, so look at the table to see which, then run it again if it is not there.";

/**
 * Why a statement was stopped, in words. A write that is stopped rolls back,
 * so nothing of it is applied; a read simply has no answer.
 */
export function stoppedMessage(
  why: "timeout" | "cancel",
  kind: "select" | "dml" | "ddl",
  limitSeconds: number,
  where?: string,
): string {
  const write = kind !== "select";
  if (why === "cancel") {
    return write ? "Cancelled. Nothing from this statement was applied." : "Cancelled.";
  }
  const what = write ? "a write" : "a query";
  const after = `Stopped after ${durationWords(limitSeconds)}, the longest ${what} may run here.`;
  const rolled = write ? " Nothing from it was applied." : "";
  return `${after}${rolled}${where ? ` ${where}` : ""}`;
}

/** Where an admin changes the editor's limits; named in the stop message. */
export const EDITOR_LIMIT_WHERE =
  "An admin can change the limit under Admin → Developer runtime → Data platform.";

/** The run a Query editor follows, kept in the browser so leaving the tab does not lose it. */
export type LiveRun = {
  id: string;
  /** Whose run it is: a browser shared by two people never follows the other's. */
  userId: string;
  startedAt: number;
  sql: string;
  /** Known once the server hands the run back: when it will be stopped. */
  limitSeconds?: number;
  /** The zone it runs in, when not UTC, so a tab that picks it up says so. */
  timeZone?: string;
};

export const LIVE_RUN_KEY = "lakehouse.liveRun";

/** A remembered run, when it is this person's and could still be running. */
export function parseLiveRun(
  raw: string | null,
  userId: string,
  now: number = Date.now(),
): LiveRun | null {
  if (!raw || !userId) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  if (
    typeof r.id !== "string" ||
    typeof r.userId !== "string" ||
    typeof r.startedAt !== "number" ||
    typeof r.sql !== "string"
  ) {
    return null;
  }
  if (r.userId !== userId) return null;
  // Nothing runs longer than a day, the most either limit can be set to.
  if (now - r.startedAt > 25 * 3_600_000) return null;
  return {
    id: r.id,
    userId: r.userId,
    startedAt: r.startedAt,
    sql: r.sql,
    limitSeconds: typeof r.limitSeconds === "number" ? r.limitSeconds : undefined,
    timeZone: typeof r.timeZone === "string" && isTimeZone(r.timeZone) ? r.timeZone : undefined,
  };
}

/**
 * Whether a request failed without any answer: the connection dropped, or the
 * page was going away. The statement it started may still be running, so the
 * page follows it by its id instead of calling it failed. An answer that is a
 * refusal (the live-run cap, a bad statement) is a plain Error and not this.
 * FOUND IN THE R699 UI TEST: a reload in a statement's first 12 seconds cut
 * its first reply, the page took that for the statement failing and forgot the
 * run, and the reloaded page showed nothing running.
 */
export function isNoAnswer(e: unknown): boolean {
  if (!(e instanceof TypeError)) return false;
  return /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(
    e.message,
  );
}

/** How long a page that got no answer keeps asking for a run the server has no row for yet. */
export const NO_ANSWER_GRACE_MS = 6_000;

/** Said when the connection dropped and the server never got the statement. */
export const NO_ANSWER_NOTHING_RAN =
  "The statement did not reach the server: the connection dropped as it was sent. Nothing ran; run it again.";

/**
 * A run's id, made in the page. crypto.randomUUID exists only in a secure
 * context, and a self-hosted install is often opened over plain http on a LAN
 * address; getRandomValues exists in both.
 */
export function newRunId(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
