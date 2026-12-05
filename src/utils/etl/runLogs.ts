// One ETL run's log: every attempt's output, top to bottom, each line once.
//
// FOUND IN R607, running the "Incremental load with watermark" sample on
// 8080 for the ETL tutorial. Its log read
//
//   [etl] installing 5 package(s)
//
//   [etl] installing 5 package(s)
//   [etl] {"rows_loaded": 308, ...}
//
// The live stream (appendPartialLogs) REPLACES the run's log with what the
// running attempt has printed so far, and the end of the attempt (finalize,
// or failOrRetry) APPENDS the attempt's full output to the run's log, taking
// that to be earlier attempts' output. It was the attempt's own partial, so
// every run longer than one stream tick repeated its opening lines. Worse, on
// a retried run the first partial of attempt 2 replaced attempts 1's output
// and its "===== attempt 1 failed =====" header, and nothing put them back:
// the story the append was there to keep was gone.
//
// Here, a run's log is the earlier attempts' part, then the running
// attempt's part, opened (from attempt 2 on) by a line that marks where it
// starts. Every writer replaces only the running attempt's part.

/** The line that opens attempt N's output in a retried run's log; attempt 1 has none. */
export function attemptMark(attempt: number): string {
  return attempt > 1 ? `\n\n===== attempt ${attempt} =====\n` : "";
}

/**
 * What the run's log held before the running attempt printed anything:
 * earlier attempts' output and their failure headers. Attempt 1 has nothing
 * before it, so whatever its log holds is its own live tail.
 */
export function logsBeforeAttempt(logs: string | null | undefined, attempt: number): string {
  if (attempt <= 1) return "";
  const all = logs ?? "";
  const at = all.indexOf(attemptMark(attempt));
  return at === -1 ? all : all.slice(0, at);
}

/**
 * The run's log with the running attempt's output (so far, or in full) in
 * place of whatever of it was there before, then `after` (a failure header),
 * kept to `cap` characters. An attempt that printed nothing, such as one that
 * never started, adds no mark.
 *
 * The cap cuts from the front, earlier attempts first. It never cuts the
 * running attempt's mark: without it the next write could not tell where
 * that attempt starts, and would repeat it again.
 */
export function logsWithAttempt(
  logs: string | null | undefined,
  attempt: number,
  attemptLogs: string,
  cap: number,
  after = "",
): string {
  if (after.length >= cap) return after.slice(after.length - cap);
  const mark = attemptLogs ? attemptMark(attempt) : "";
  const tail = (text: string, n: number) =>
    n <= 0 ? "" : text.slice(Math.max(0, text.length - n));
  const own = tail(attemptLogs, cap - mark.length - after.length);
  const before = tail(
    logsBeforeAttempt(logs, attempt),
    cap - mark.length - own.length - after.length,
  );
  return `${before}${mark}${own}${after}`;
}
