// R642: which swarm runs are still kept.
//
// FOUND ON 8080: an evaluation result keeps its run's id for good, but the run
// does not last as long. It goes when the trace retention window an admin sets
// reaches it, and before 20261113000000 a 30-day database purge removed it
// whatever that window said. Every result from 30 September led, through
// "Open trace", to a page saying "Run not found." with nothing else.
//
// The page asks once which of its results' runs are still there, and offers
// the link only for those.

/** How many ids one read carries. 100 UUIDs keep the request URL near 4 KB. */
export const RUN_ID_CHUNK = 100;

export type RunIdReader = (
  ids: string[],
) => PromiseLike<{ data: { id: string }[] | null; error: { message: string } | null }>;

/**
 * Of `ids`, the runs that are no longer kept, and the ids the reads settled.
 *
 * A failed read settles nothing: its ids are in neither set, so the page keeps
 * the link for them and asks again next time. "Gone" is a claim about the
 * database, and a read that failed has not established it.
 */
export async function runsNoLongerKept(
  ids: readonly string[],
  read: RunIdReader,
): Promise<{ gone: Set<string>; settled: Set<string> }> {
  const unique = [...new Set(ids.filter(Boolean))];
  const gone = new Set<string>();
  const settled = new Set<string>();
  for (let i = 0; i < unique.length; i += RUN_ID_CHUNK) {
    const chunk = unique.slice(i, i + RUN_ID_CHUNK);
    const { data, error } = await read(chunk);
    if (error || !data) continue;
    const found = new Set(data.map((r) => r.id));
    for (const id of chunk) {
      settled.add(id);
      if (!found.has(id)) gone.add(id);
    }
  }
  return { gone, settled };
}

/** The Swarm Traces subtitle. It used to promise deletion after 30 days, which
 *  stopped being true when the 30-day purge was removed (20261113000000):
 *  runs are now kept until an admin's trace retention window says otherwise,
 *  and with none set they are kept for good. What the list shows is a window
 *  of its own, which its headline already names. */
export const SWARM_TRACES_DESCRIPTION =
  "Click a run to see what each agent in it did. Runs are kept until the trace retention an admin sets removes them; with none set, they are kept for good.";

/** What the run page says when no run with that id can be opened. */
export const RUN_NOT_KEPT_TEXT =
  "No run with this id is here. A run is removed once it is older than the trace retention an admin sets, and a run another account started is never shown to you.";
