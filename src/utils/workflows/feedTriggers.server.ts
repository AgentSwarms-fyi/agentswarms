// Starting workflows whose change feed has new rows (SQL round 4,
// 2026-12-13). Rides the shared scheduler pass, after the due schedules.
//
// Each due workflow is claimed by moving its next check (a conditional
// UPDATE, so two replicas cannot both start a run from one check), then the
// owner's feed is looked at: changes waiting → a run, trigger "change_feed";
// none → nothing, and the check is noted. The run's own SQL step consumes
// the feed (changes(feed => …) in a write), which moves it on; the sweep
// never moves a feed itself.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import { feedTriggerOf, nextFeedCheckAt, type FeedNote } from "@/lib/workflowFeeds";
import { deletedOwnerIds, notDeletedOwners } from "@/utils/accountDeletion.server";

const MISSING_COLUMN = /feed_trigger|schema cache|does not exist/i;
const PER_SWEEP = 20;
let warned = false;

/** How many changes a feed has waiting, or a reason it cannot be read. */
export async function feedWaiting(
  userId: string,
  feedName: string,
): Promise<
  { ok: true; waiting: number; position: number; latest: number } | { ok: false; reason: string }
> {
  const { data: feed, error } = await supabaseAdmin
    .from("lakehouse_change_feeds")
    .select("id, schema_name, table_name")
    .eq("owner_id", userId)
    .eq("name", feedName)
    .maybeSingle();
  if (error) return { ok: false, reason: error.message };
  if (!feed) return { ok: false, reason: `There is no change feed named "${feedName}" any more.` };
  const [core, feeds] = await Promise.all([
    import("@/utils/lakehouse/core.server"),
    import("@/utils/lakehouse/changeFeeds.server"),
  ]);
  const c = await core.lakehouseConnection();
  try {
    const position = await feeds.feedPosition(c, feed.id);
    if (position === null)
      return { ok: false, reason: `The change feed "${feedName}" has lost its place.` };
    const since = await feeds.tableSince(c, feed.schema_name, feed.table_name);
    if (since === null) {
      return {
        ok: false,
        reason: `The table ${feed.schema_name}.${feed.table_name} no longer exists.`,
      };
    }
    const latest = await feeds.latestSnapshot(c);
    const from = Math.max(position + 1, since);
    if (from > latest) return { ok: true, waiting: 0, position, latest };
    const counted = await (
      await c.run(
        `SELECT count(*)::BIGINT FROM ${feeds.readerSql(feed.schema_name, feed.table_name, String(from), String(latest))}`,
      )
    ).getRows();
    return { ok: true, waiting: Number(counted[0]?.[0] ?? 0), position, latest };
  } finally {
    c.closeSync();
  }
}

/** One pass: start every due workflow whose feed has changes waiting. Returns runs started. */
export async function processFeedTriggeredWorkflows(force = false): Promise<number> {
  const now = new Date();
  let query = supabaseAdmin
    .from("workflows")
    .select("*")
    .eq("is_active", true)
    .not("feed_trigger", "is", null)
    .order("feed_next_check_at", { ascending: true, nullsFirst: true })
    .limit(PER_SWEEP);
  if (!force)
    query = query.or(`feed_next_check_at.is.null,feed_next_check_at.lte.${now.toISOString()}`);
  const { data: due, error } = await notDeletedOwners(query, await deletedOwnerIds());
  if (error) {
    if (!MISSING_COLUMN.test(error.message) && !warned) {
      warned = true;
      console.warn(`[workflow-feed] could not read workflows: ${error.message}`);
    }
    return 0;
  }
  const { startWorkflowRun } = await import("./run.server");
  let started = 0;
  for (const w of due ?? []) {
    const trigger = feedTriggerOf(w.feed_trigger);
    if (!trigger) continue;
    // The claim: only the pass that still sees the old next check wins it.
    let claim = supabaseAdmin
      .from("workflows")
      .update({ feed_next_check_at: nextFeedCheckAt(trigger, now) })
      .eq("id", w.id);
    claim =
      w.feed_next_check_at == null
        ? claim.is("feed_next_check_at", null)
        : claim.eq("feed_next_check_at", w.feed_next_check_at);
    const { data: won } = await claim.select("id");
    if (!won?.length) continue;

    const note = (n: Omit<FeedNote, "at">) =>
      supabaseAdmin
        .from("workflows")
        .update({ feed_last: { at: now.toISOString(), ...n } as unknown as Json })
        .eq("id", w.id);
    const look = await feedWaiting(w.user_id, trigger.feed).catch(
      (e): { ok: false; reason: string } => ({ ok: false, reason: (e as Error).message }),
    );
    if (!look.ok) {
      await note({ waiting: null, started: false, reason: look.reason });
      continue;
    }
    if (look.waiting === 0) {
      await note({ waiting: 0, started: false, reason: "Nothing new in the feed." });
      continue;
    }
    const res = await startWorkflowRun(w as never, "change_feed", {
      triggerDetail: {
        feed: trigger.feed,
        waiting: look.waiting,
        position: look.position,
        latest: look.latest,
      },
    });
    if (res.ok) {
      started++;
      await note({ waiting: look.waiting, started: true, run_id: res.runId });
    } else {
      await note({ waiting: look.waiting, started: false, reason: res.error });
    }
  }
  return started;
}
