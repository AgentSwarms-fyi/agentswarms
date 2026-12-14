// `changes(...)` in a lakehouse statement: a table's row changes between two
// snapshots, or what a change feed has not consumed yet (SQL round 2,
// 2026-12-13).
//
//   SELECT * FROM changes('sales.orders', 120, 135)
//   SELECT * FROM changes('sales.orders', since => 120)            -- to now
//   SELECT * FROM changes('sales.orders', since => TIMESTAMPTZ '2026-12-01 00:00:00+00')
//   SELECT * FROM changes(table => 'sales.orders', since => 120, until => 135)
//   MERGE INTO sales.orders_copy t USING changes(feed => 'orders_feed') s ON …
//
// The engine's own change reader is a table function the statement guard
// refuses (it names any catalog, schema and table it is given). So the server
// finds each `changes(` call here, checks that the reader may read that table,
// and replaces the call with the reader over the lakehouse catalog. This
// module only finds and parses the calls; it touches no database. Positions
// are into the statement as written: a call inside a string literal, a quoted
// name or a comment is not a call.

import { CHANGE_FEED_NAME_RE } from "@/lib/workflowFeeds";

/** A snapshot bound: a snapshot number, or a point in time. */
export type ChangesBound = { snapshot: number } | { at: string };

export type ChangesArgs =
  | {
      kind: "table";
      schema: string;
      table: string;
      since: ChangesBound;
      until: ChangesBound | null;
    }
  | { kind: "feed"; feed: string };

export type ChangesCall = {
  /** Offset of the `c` of `changes`. */
  start: number;
  /** Offset just past the closing `)`. */
  end: number;
  args: ChangesArgs;
};

/** How a call is written, for messages. */
export const CHANGES_USAGE =
  "changes() takes a table and snapshots, changes('sales.orders', 120, 135) or changes('sales.orders', since => 120), or a change feed, changes(feed => 'orders_feed').";

const TABLE_RE = /^([a-z_][a-z0-9_]{0,62})\.([a-z_][a-z0-9_]{0,62})$/;
const FEED_RE = CHANGE_FEED_NAME_RE;

type Token =
  | { t: "str"; v: string }
  | { t: "num"; v: string }
  | { t: "word"; v: string }
  | { t: "arrow" }
  | { t: "comma" };

/** Skip a quoted run starting at `i` (the opening quote), honouring a doubled quote. Returns the index past it. */
function skipQuoted(sql: string, i: number, quote: string): number {
  let j = i + 1;
  while (j < sql.length) {
    if (sql[j] === quote && sql[j + 1] === quote) {
      j += 2;
      continue;
    }
    if (sql[j] === quote) return j + 1;
    j++;
  }
  return sql.length;
}

/** The index past a comment starting at `i`, or `i` when none starts there. */
function skipComment(sql: string, i: number): number {
  if (sql[i] === "-" && sql[i + 1] === "-") {
    const nl = sql.indexOf("\n", i);
    return nl === -1 ? sql.length : nl + 1;
  }
  if (sql[i] === "/" && sql[i + 1] === "*") {
    const close = sql.indexOf("*/", i + 2);
    return close === -1 ? sql.length : close + 2;
  }
  return i;
}

/** Tokenize the inside of a call: `'sales.orders', since => 120`. */
function tokenize(inner: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < inner.length) {
    const ch = inner[i]!;
    const after = skipComment(inner, i);
    if (after !== i) {
      i = after;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
    } else if (ch === "'") {
      const end = skipQuoted(inner, i, "'");
      out.push({ t: "str", v: inner.slice(i + 1, end - 1).replace(/''/g, "'") });
      i = end;
    } else if (ch === ",") {
      out.push({ t: "comma" });
      i++;
    } else if ((ch === "=" || ch === ":") && inner[i + 1] === (ch === "=" ? ">" : "=")) {
      // `name => value`, or the engine's other spelling, `name := value`.
      out.push({ t: "arrow" });
      i += 2;
    } else if (ch === '"') {
      // A quoted argument name: `"table" => 'sales.orders'` (see
      // quoteChangesNames: the engine's parser reserves the bare word).
      const end = skipQuoted(inner, i, '"');
      out.push({ t: "word", v: inner.slice(i + 1, end - 1).replace(/""/g, '"') });
      i = end;
    } else if (/[0-9]/.test(ch)) {
      const m = /^[0-9]+/.exec(inner.slice(i))!;
      out.push({ t: "num", v: m[0] });
      i += m[0].length;
    } else if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(inner.slice(i))!;
      out.push({ t: "word", v: m[0] });
      i += m[0].length;
    } else {
      throw new Error(CHANGES_USAGE);
    }
  }
  return out;
}

/** One argument: an optional `name =>`, then a value. */
type Arg = { name: string | null; value: Token[] };

function splitArgs(tokens: Token[]): Arg[] {
  const args: Arg[] = [];
  let cur: Token[] = [];
  const flush = () => {
    if (!cur.length) throw new Error(CHANGES_USAGE);
    if (cur.length >= 2 && cur[0]!.t === "word" && cur[1]!.t === "arrow") {
      args.push({ name: (cur[0] as { v: string }).v.toLowerCase(), value: cur.slice(2) });
    } else {
      args.push({ name: null, value: cur });
    }
    cur = [];
  };
  for (const tok of tokens) {
    if (tok.t === "comma") flush();
    else cur.push(tok);
  }
  if (cur.length || args.length) flush();
  return args;
}

function bound(value: Token[], which: string): ChangesBound | null {
  if (value.length === 1 && value[0]!.t === "num") {
    const n = Number(value[0]!.v);
    if (!Number.isSafeInteger(n)) throw new Error(`changes(): ${which} must be a snapshot number.`);
    return { snapshot: n };
  }
  if (value.length === 1 && value[0]!.t === "word" && value[0]!.v.toUpperCase() === "NULL") {
    return null;
  }
  // TIMESTAMPTZ '…' / TIMESTAMP '…': a point in time, checked by the engine.
  if (
    value.length === 2 &&
    value[0]!.t === "word" &&
    /^TIMESTAMP(TZ)?$/i.test(value[0]!.v) &&
    value[1]!.t === "str"
  ) {
    const at = value[1]!.v;
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}([ T][0-9:.]+)?([+-][0-9:]+|Z)?$/.test(at)) {
      throw new Error(
        `changes(): ${which} must be a snapshot number or a timestamp like TIMESTAMPTZ '2026-12-01 00:00:00+00'.`,
      );
    }
    return { at };
  }
  throw new Error(
    `changes(): ${which} must be a snapshot number or a timestamp like TIMESTAMPTZ '2026-12-01 00:00:00+00'.`,
  );
}

/** Parse one call's arguments. */
export function parseChangesArgs(inner: string): ChangesArgs {
  const args = splitArgs(tokenize(inner));
  const feedArg = args.find((a) => a.name === "feed");
  if (feedArg) {
    if (args.length !== 1) {
      throw new Error(
        "changes(feed => …) takes the feed's name alone: the feed knows its table and where it is.",
      );
    }
    const v = feedArg.value;
    if (v.length !== 1 || v[0]!.t !== "str" || !FEED_RE.test(v[0]!.v)) {
      throw new Error(
        "changes(feed => …): the feed's name goes in single quotes, lower case: changes(feed => 'orders_feed').",
      );
    }
    return { kind: "feed", feed: v[0]!.v };
  }
  const named = new Map<string, Token[]>();
  const positional: Token[][] = [];
  for (const a of args) {
    if (a.name === null) {
      if (named.size) throw new Error(CHANGES_USAGE);
      positional.push(a.value);
    } else if (["table", "since", "until"].includes(a.name)) {
      if (named.has(a.name)) throw new Error(`changes(): ${a.name} is given twice.`);
      named.set(a.name, a.value);
    } else {
      throw new Error(`changes() has no argument "${a.name}". ${CHANGES_USAGE}`);
    }
  }
  const [p0, p1, p2, ...rest] = positional;
  if (rest.length) throw new Error(CHANGES_USAGE);
  const tableTok = named.get("table") ?? p0;
  const sinceTok = named.get("since") ?? p1;
  const untilTok = named.get("until") ?? p2;
  if ((named.has("table") && p0) || (named.has("since") && p1) || (named.has("until") && p2)) {
    throw new Error(CHANGES_USAGE);
  }
  if (!tableTok || tableTok.length !== 1 || tableTok[0]!.t !== "str") {
    throw new Error(
      `changes(): the table goes first, in single quotes, as schema.table. ${CHANGES_USAGE}`,
    );
  }
  const m = TABLE_RE.exec(tableTok[0]!.v);
  if (!m) {
    throw new Error(
      `changes(): "${tableTok[0]!.v}" is not a lakehouse table name; write it as schema.table, lower case.`,
    );
  }
  if (!sinceTok) {
    throw new Error(
      "changes(): say where to start, a snapshot number or a time: changes('sales.orders', since => 120).",
    );
  }
  const since = bound(sinceTok, "since");
  if (!since) throw new Error("changes(): since cannot be NULL; give the first snapshot to read.");
  const until = untilTok ? bound(untilTok, "until") : null;
  return { kind: "table", schema: m[1]!, table: m[2]!, since, until };
}

/**
 * An engine error from a statement whose `changes(...)` calls were rewritten.
 * Its `LINE n:` excerpt quotes the rewrite, not what was written, so its line
 * and caret point at text the user never typed: that part goes, and the
 * engine's reader is called by the name the user wrote, changes.
 */
export function changesErrorInWords(message: string): string {
  const cut = message.split(/\n\s*LINE \d+:/)[0]!.trimEnd();
  return cut.replace(/\bducklake_table_(changes|insertions|deletions)\b/g, "changes");
}

/**
 * The statement with every bare `table =>` inside a `changes(...)` call
 * written `"table" =>`. TABLE is a reserved word to the engine's parser, so
 * `changes(table => 'sales.orders', since => 120)` would fail to parse before
 * the call is ever expanded; quoted, it parses, and the call reads the same.
 * Nothing outside a call, or inside a literal or comment, is touched.
 */
export function quoteChangesNames(sql: string): string {
  let calls: ChangesCall[];
  try {
    calls = findChangesCalls(sql);
  } catch {
    // A call that does not parse is refused in words later; leave it as written.
    return sql;
  }
  let out = sql;
  for (const call of [...calls].reverse()) {
    const text = out.slice(call.start, call.end);
    let rebuilt = "";
    let i = 0;
    while (i < text.length) {
      const ch = text[i]!;
      const afterComment = skipComment(text, i);
      if (afterComment !== i) {
        rebuilt += text.slice(i, afterComment);
        i = afterComment;
        continue;
      }
      if (ch === "'" || ch === '"') {
        const end = skipQuoted(text, i, ch);
        rebuilt += text.slice(i, end);
        i = end;
        continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i))![0];
        const rest = text.slice(i + word.length);
        const isName = /^\s*(=>|:=)/.test(rest);
        rebuilt += word.toLowerCase() === "table" && isName ? '"table"' : word;
        i += word.length;
        continue;
      }
      rebuilt += ch;
      i++;
    }
    out = out.slice(0, call.start) + rebuilt + out.slice(call.end);
  }
  return out;
}

/**
 * Every `changes(` call in a statement, outside literals, quoted names and
 * comments. A name qualified with a dot (`lake.changes(`) is not one.
 */
export function findChangesCalls(sql: string): ChangesCall[] {
  const calls: ChangesCall[] = [];
  let i = 0;
  let prevSignificant = "";
  while (i < sql.length) {
    const ch = sql[i]!;
    const afterComment = skipComment(sql, i);
    if (afterComment !== i) {
      i = afterComment;
      continue;
    }
    if (ch === "'" || ch === '"') {
      i = skipQuoted(sql, i, ch);
      prevSignificant = ch;
      continue;
    }
    if (ch === "$" && sql[i + 1] === "$") {
      const close = sql.indexOf("$$", i + 2);
      i = close === -1 ? sql.length : close + 2;
      prevSignificant = "$";
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i))!;
      const word = m[0];
      const wordEnd = i + word.length;
      if (word.toLowerCase() === "changes" && prevSignificant !== ".") {
        let j = wordEnd;
        while (j < sql.length && /\s/.test(sql[j]!)) j++;
        if (sql[j] === "(") {
          // The matching `)`, past literals, quoted names and nested parentheses.
          let depth = 0;
          let k = j;
          for (; k < sql.length; k++) {
            const c2 = sql[k]!;
            if (c2 === "'" || c2 === '"') {
              k = skipQuoted(sql, k, c2) - 1;
            } else if (c2 === "(") depth++;
            else if (c2 === ")") {
              depth--;
              if (depth === 0) break;
            }
          }
          if (k >= sql.length) throw new Error(`changes( is not closed. ${CHANGES_USAGE}`);
          calls.push({ start: i, end: k + 1, args: parseChangesArgs(sql.slice(j + 1, k)) });
          i = k + 1;
          prevSignificant = ")";
          continue;
        }
      }
      i = wordEnd;
      prevSignificant = "w";
      continue;
    }
    if (!/\s/.test(ch)) prevSignificant = ch;
    i++;
  }
  return calls;
}

/** The statement with each call replaced by its expansion (same order as the calls). */
export function replaceChangesCalls(
  sql: string,
  calls: ChangesCall[],
  expansions: string[],
): string {
  let out = "";
  let from = 0;
  calls.forEach((call, n) => {
    out += sql.slice(from, call.start) + expansions[n]!;
    from = call.end;
  });
  return out + sql.slice(from);
}
