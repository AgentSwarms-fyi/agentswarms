// The questions the Monitoring page asks the log store (observability O4).
//
// Built from fixed pieces: a range, a service and a stream picked from lists,
// and a search term that only ever goes in as literal text. No query text a
// person types reaches the store as query syntax.
//
// LogsQL, as VictoriaLogs reads it: `_time:` for the range, `field:=value` for
// an exact match, `~"…"` for a regular expression on the message.
//
// The search is a regular expression of the typed text with every
// metacharacter escaped, and (?i) in front: so it finds part of a word in any
// case ("catal" finds "Catalog"). LogsQL's phrase filter would not: it matches
// whole words only, and `i()` takes no substring form (both measured on
// VictoriaLogs 1.55.0).
import { METRIC_WINDOWS, type MetricWindow } from "@/lib/metricsQueries";

/** Lines read per page. */
export const LOG_PAGE = 200;

/** The longest search a page sends. */
export const LOG_SEARCH_MAX = 200;

/** A time as the store writes it: UTC, up to nanoseconds. */
export const LOG_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;

/** A Compose service name, as the shipper labels lines with it. */
export const LOG_SERVICE_RE = /^[a-z0-9][a-z0-9_.-]{0,62}$/;

export type LogStream = "stdout" | "stderr";

export type LogFilters = {
  window: MetricWindow;
  service?: string;
  stream?: LogStream;
  search?: string;
  /** Read lines older than this (ISO time): the next page back. */
  before?: string;
};

/** One line of a service's output, as the page lists it. */
export type LogEntry = {
  time: string;
  service: string;
  stream: string;
  component: string | null;
  level: string | null;
  message: string;
};

/**
 * A string as a double-quoted LogsQL literal. JSON's escaping is the subset of
 * Go's that LogsQL reads: quotes, backslashes and control characters escaped.
 */
export function quoteLogsQl(text: string): string {
  return JSON.stringify(text);
}

/** Text as a regular expression that matches it literally (RE2 syntax). */
export function escapeRegex(text: string): string {
  return text.replace(/[\\.+*?()|[\]{}^$]/g, "\\$&");
}

/** The search term as it is sent: control characters out, trimmed, capped. */
export function cleanSearch(search: string | undefined): string {
  // Control characters (a pasted newline, a tab) become spaces.
  return Array.from(search ?? "", (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? " " : ch;
  })
    .join("")
    .trim()
    .slice(0, LOG_SEARCH_MAX);
}

/** Where the range picked starts, now. Older pages never read past it. */
export function rangeStart(window: MetricWindow, now: number): string {
  return new Date(now - METRIC_WINDOWS[window].seconds * 1000).toISOString();
}

/**
 * Whether there is anything older to read: a cursor at or before the start
 * of the range has nothing left inside it.
 */
export function olderInRange(f: LogFilters, now: number): boolean {
  if (!f.before) return true;
  return new Date(f.before).getTime() > new Date(rangeStart(f.window, now)).getTime();
}

export function logsQuery(f: LogFilters, now: number = Date.now()): string {
  const parts: string[] = [];
  const seconds = METRIC_WINDOWS[f.window].seconds;
  if (f.before) {
    // Older lines, still inside the range picked: from its start up to where
    // the page before stopped. The end is the store's own time text,
    // nanoseconds and all: rounded to a millisecond, lines of that millisecond
    // older than the cursor would be skipped.
    if (!LOG_TIME_RE.test(f.before)) throw new Error("before: not a time");
    parts.push(`_time:[${rangeStart(f.window, now)}, ${f.before})`);
  } else {
    parts.push(`_time:${seconds}s`);
  }
  if (f.service) {
    if (!LOG_SERVICE_RE.test(f.service)) throw new Error("service: not a service name");
    parts.push(`service:=${quoteLogsQl(f.service)}`);
  }
  if (f.stream) parts.push(`stream:=${f.stream}`);
  const search = cleanSearch(f.search);
  if (search) parts.push(`~${quoteLogsQl(`(?i)${escapeRegex(search)}`)}`);
  return (
    `${parts.join(" ")}` +
    ` | sort by (_time desc) limit ${LOG_PAGE}` +
    ` | fields _time, _msg, service, stream, component, level`
  );
}

/**
 * A line's time as the list shows it: the clock to the second, and the day
 * too when the line is not from today (a 24-hour or 7-day range spans days).
 */
export function logClock(
  iso: string,
  now: Date = new Date(),
): { day: string | null; time: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { day: null, time: iso };
  const time = d.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const today = d.toDateString() === now.toDateString();
  return {
    day: today ? null : d.toLocaleDateString(undefined, { day: "numeric", month: "short" }),
    time,
  };
}

/** What an empty list says: what was asked for, in words. */
export function noLinesText(asked: {
  service?: string;
  stream?: LogStream;
  search?: string;
  window: string;
}): string {
  const what =
    asked.stream === "stderr"
      ? "error lines"
      : asked.stream === "stdout"
        ? "output lines"
        : "lines";
  const from = asked.service ? ` from ${asked.service}` : "";
  const matching = asked.search ? ` matching "${asked.search}"` : "";
  return `No ${what}${from}${matching} in the last ${asked.window}.`;
}

/** The store's answer (one JSON object per line) as entries, newest first. */
export function entriesFromLines(body: string): LogEntry[] {
  const out: LogEntry[] = [];
  for (const line of body.split("\n")) {
    if (!line.trim()) continue;
    let row: Record<string, unknown>;
    try {
      row = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const text = (k: string) => (typeof row[k] === "string" && row[k] ? (row[k] as string) : null);
    out.push({
      time: text("_time") ?? "",
      service: text("service") ?? "",
      stream: text("stream") ?? "",
      component: text("component"),
      level: text("level"),
      message: text("_msg") ?? "",
    });
  }
  return out;
}
