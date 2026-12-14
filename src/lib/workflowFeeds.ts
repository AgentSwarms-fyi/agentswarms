// Starting a workflow when a change feed has new rows (SQL round 4,
// 2026-12-13): the trigger's shape, read the same way by the editor, the save
// and the sweep (utils/workflows/feedTriggers.server.ts).
import { z } from "zod";

/** A change feed's name: lower-case, letter first (not a table name: tables may start with _). */
export const CHANGE_FEED_NAME_RE = /^[a-z][a-z0-9_]{0,62}$/;

export const FEED_CHECK_DEFAULT_MINUTES = 5;
export const FEED_CHECK_MAX_MINUTES = 1440;

/** Which of the owner's change feeds starts the workflow, and how often to look. */
export type FeedTrigger = { feed: string; everyMinutes: number };

/** What a run a feed started records: the feed and what was waiting. */
export type FeedRunDetail = { feed: string; waiting: number; position: number; latest: number };

/** The last check, for "why did it not start?" on the page. */
export type FeedNote = {
  at: string;
  waiting: number | null;
  started: boolean;
  run_id?: string;
  reason?: string;
};

export const FEED_TRIGGER_SCHEMA = z.object({
  feed: z.string().regex(CHANGE_FEED_NAME_RE, {
    message: "Change feed: pick one of your change feeds.",
  }),
  everyMinutes: z
    .number()
    .int({ message: "Check every: a whole number of minutes." })
    .min(1, { message: "Check every: at least 1 minute." })
    .max(FEED_CHECK_MAX_MINUTES, { message: "Check every: at most 1,440 minutes (a day)." }),
});

/** A stored trigger, or null for none or one that does not read as a trigger. */
export function feedTriggerOf(v: unknown): FeedTrigger | null {
  const parsed = FEED_TRIGGER_SCHEMA.safeParse(v);
  return parsed.success ? parsed.data : null;
}

/** The next check after `from`. */
export function nextFeedCheckAt(trigger: FeedTrigger, from: Date): string {
  return new Date(from.getTime() + trigger.everyMinutes * 60_000).toISOString();
}
