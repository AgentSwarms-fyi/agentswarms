// What a column's NAME, and its values, say about it. Pure and
// dependency-free, so both the BI agent and the table widget (loaded by public
// pages) use it.

/**
 * Is this column already an average, rate or ratio — something whose values
 * must not be added together?
 *
 * Judged from the column NAME because that is what the result carries: by the
 * time rows come back, `AVG(x) AS avg_salary` and `SUM(x) AS total_salary` are
 * both just a numeric column, and the aggregate that produced them is gone.
 *
 * Deliberately conservative. A false positive costs a sum nobody wanted; a
 * false negative is the bug this exists to stop, where a meaningless total is
 * offered as authoritative and then read out as "the average".
 *
 * Read word by word (R570): "Attrition Pct", `onTimePct` and attrition_pct
 * are one name. Only underscores used to count, and the bundled samples'
 * "Attrition Pct", "On Time Pct" and "Avg Transit Days" were totalled.
 *
 * A `%` anywhere is a percentage (R572): the samples' "Win %" and "OTIF %"
 * are averages, and the word reading drops the sign. A `rating` is never an
 * amount, where `ratings` counts them.
 *
 * An `expectancy` is an average by definition (R573): the Global Health
 * sample's country table totalled 45 countries' life expectancy as 3.5k.
 */
export function isPreAggregated(column: string): boolean {
  if (column.includes("%")) return true;
  const c = snakeName(column);
  return (
    /(^|_)(avg|average|mean|median|expectancy)($|_)/.test(c) ||
    /(^|_)(rate|ratio|pct|percent|percentage|share|margin|score|rating|index)($|_)/.test(c) ||
    /_per_/.test(c) ||
    /(^|_)per_/.test(c)
  );
}

/**
 * Is this column a running total, whose last value is the total so far (R512)?
 * By name: running, cumulative, cum, ytd, mtd, qtd, wtd, to_date. Adding one
 * up counts every earlier step again, so a narrative takes its latest value.
 */
export function isRunningTotal(column: string): boolean {
  const c = column.toLowerCase().replace(/[\s-]+/g, "_");
  return /(^|_)(running|cumulative|cum|cume|ytd|mtd|qtd|wtd|to_date|todate)($|_)/.test(c);
}

/**
 * Whether a percent format's numbers are ratios (R512), read from the values:
 * every present value between -1 and 1, with a fraction among them. A margin
 * returned as 0.14 printed "0.14%" under a Percent format. A column of 0s and
 * 1s says nothing either way and is left as written.
 */
export function readsAsRatios(rows: Record<string, unknown>[], columns: string[]): boolean {
  let seen = false;
  let fraction = false;
  for (const r of rows) {
    for (const c of columns) {
      const v = r[c];
      const n =
        typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
      if (!Number.isFinite(n)) continue;
      seen = true;
      if (Math.abs(n) > 1) return false;
      if (!Number.isInteger(n)) fraction = true;
    }
  }
  return seen && fraction;
}

/** The last word of a column name that says it holds a year. */
const YEAR_WORDS = new Set(["year", "yr", "yyyy", "season", "fy", "vintage"]);
/**
 * Names that start with the year and say what happened in it, and the name
 * the engine gives `year(order_date)` written without an alias.
 */
const YEAR_OF =
  /^(year|yr)_((of_[a-z]+|built|founded|established|born|opened|started|ended)|([a-z0-9_]*_)?(date|time|timestamp|ts))$/;

/**
 * Does the column's NAME say it holds years (R567)? The last word decides, as
 * for personal data (R558): `season`, `order_year`, `modelYear`, `fy` do;
 * `season_points` and `yr_sales` name a measure and do not. A few names lead
 * with the year and say what happened in it (`year_built`, `year_of_birth`),
 * or of what (`year(order_date)`).
 */
export function namesAYear(column: string): boolean {
  const name = snakeName(column);
  if (YEAR_OF.test(name)) return true;
  const last = lastWord(name);
  return YEAR_WORDS.has(last) || (last.length > 4 && last.endsWith("year"));
}

/** `fastestLapRank`, `FASTEST_LAP_RANK` and "Fastest lap rank" all read fastest_lap_rank. */
function snakeName(column: string): string {
  return column
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

const lastWord = (name: string) => name.slice(name.lastIndexOf("_") + 1);

/**
 * The last word of a column that names, orders or counts off rather than
 * measures: ids and keys, positions and ranks, rounds, laps and grid slots,
 * sequence and row numbers, and the parts of a date (a `month` of 1 to 12
 * totalled 78). The plural is the count: `laps`, `days`, `hours` add up.
 *
 * Not `num` (R570): the bundled samples write a yes/no as a number under it,
 * `Exited Num` and `On Time Num`, and the people sample's semantic model
 * counts exits as the SUM of `Exited Num`.
 */
const NOT_AN_AMOUNT = new Set([
  "id",
  "ids",
  "key",
  "code",
  "uuid",
  "guid",
  "number",
  "no",
  "nr",
  "seq",
  "sequence",
  "idx",
  "pos",
  "position",
  "rank",
  "ranking",
  "round",
  "lap",
  "grid",
  "year",
  "season",
  "quarter",
  "month",
  "week",
  "day",
  "hour",
]);

/**
 * Is this column's number one that does not add up (R569): a rank, a round, a
 * position, an id? Explore data's totals row added up a Grand Prix's rounds
 * (440), finishing positions (253) and car numbers (718); the narratives had
 * refused to rank by those since R500, by a list of their own.
 *
 * The last word decides, as for years. `fastest_lap` is a lap number and
 * `laps` a count of laps; `finish_position` is a place and `positions_gained`
 * a change that adds up. `index` counts only on its own: a row index, where
 * `price_index` is a measure, and already one `isPreAggregated` keeps out of
 * a total.
 */
export function namesNotAnAmount(column: string): boolean {
  const name = snakeName(column);
  return name === "index" || NOT_AN_AMOUNT.has(lastWord(name));
}

/**
 * The columns that hold years (R567): named as one (`namesAYear`), and every
 * present value a whole number from 1000 to 9999, the reading parseDateValue,
 * the paginated report and the insight facts take of 2026.
 *
 * Both, not either. A table prints a year whole and leaves it out of the
 * totals, and by values alone a small "revenue by region" table, every figure
 * in the thousands, would lose its total. By name alone, a `year` column of
 * offsets (1, 2, 3) would be read as dates.
 */
export function yearColumns(rows: Record<string, unknown>[], columns: string[]): Set<string> {
  const out = new Set<string>();
  for (const c of columns) {
    if (!namesAYear(c)) continue;
    let seen = false;
    let years = true;
    for (const r of rows) {
      const v = r[c];
      if (v === null || v === undefined || v === "") continue;
      const n =
        typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
      if (!Number.isInteger(n) || n < 1000 || n > 9999) {
        years = false;
        break;
      }
      seen = true;
    }
    if (seen && years) out.add(c);
  }
  return out;
}

/**
 * The last word of a column that holds a rate as often as an amount: a
 * `discount` is 0.2 off or $20 off, a `tax` 8% or $8, a `yield` 4% or 40
 * tonnes. Words that only ever name a rate (rate, ratio, pct, share, margin…)
 * are `isPreAggregated`'s, and need no values to decide.
 */
const RATE_WORDS = new Set([
  "discount",
  "markdown",
  "commission",
  "tax",
  "vat",
  "churn",
  "attrition",
  "conversion",
  "retention",
  "utilisation",
  "utilization",
  "occupancy",
  "yield",
  "growth",
  "return",
  "roi",
  "interest",
  "apr",
  "apy",
  "accuracy",
  "precision",
  "recall",
  "coverage",
  "completion",
  "efficiency",
]);

/** Does the column's NAME allow a rate (R570)? The last word decides. */
export function namesARate(column: string): boolean {
  return RATE_WORDS.has(lastWord(snakeName(column)));
}

/**
 * The columns that hold rates (R570): named as one that can be
 * (`namesARate`), and every present value a fraction from -1 to 1
 * (`readsAsRatios`). Their sum is not a figure anyone can use: the sales
 * sample's DISCOUNT, 0 to 0.8 off each order line, totalled "162.68".
 *
 * Both, not either, as for years. A `discount` of $20 an order adds up to the
 * money given away, and by values alone a small table of fractional amounts
 * (weights in tonnes, holdings in millions) would lose its total.
 * A rate written as a whole percentage (20 for 20%) reads as an amount here:
 * only a Percent format says so.
 */
export function rateColumns(rows: Record<string, unknown>[], columns: string[]): Set<string> {
  const out = new Set<string>();
  for (const c of columns) if (namesARate(c) && readsAsRatios(rows, [c])) out.add(c);
  return out;
}

/**
 * The last word of a column that holds a rating as often as an amount (R572):
 * a `performance` of 3 out of 5 or a quarter's sales performance, an
 * `engagement` score of 7.4 or a post's 1,200 engagements. Words that only
 * ever name one (rating, score) are `isPreAggregated`'s.
 */
const RATING_WORDS = new Set([
  "performance",
  "engagement",
  "satisfaction",
  "sentiment",
  "csat",
  "quality",
  "grade",
  "happiness",
  "morale",
  "wellbeing",
  "mood",
]);

/** Does the column's NAME allow a rating (R572)? The last word decides. */
export function namesARating(column: string): boolean {
  return RATING_WORDS.has(lastWord(snakeName(column)));
}

/**
 * Every present value on a rating scale: a number from 0 to 10, and not only
 * 0s and 1s, which are a yes or no and add up to how many said yes.
 */
function readsAsScale(rows: Record<string, unknown>[], column: string): boolean {
  let seen = false;
  let between = false;
  for (const r of rows) {
    const v = r[column];
    if (v === null || v === undefined || v === "") continue;
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
    if (!Number.isFinite(n) || n < 0 || n > 10) return false;
    seen = true;
    if (n !== 0 && n !== 1) between = true;
  }
  return seen && between;
}

/**
 * The columns that hold ratings (R572): named as one that can be
 * (`namesARating`), and every value on a scale from 0 to 10 (`readsAsScale`).
 * The People sample's roster totalled PERFORMANCE, 2 to 4 out of 5, as 1.1k
 * and ENGAGEMENT, 5.2 to 8.8 out of 10, as 2.8k; its matrix of average
 * engagement by department and level added seven averages of about 7.6 into
 * a department total of 53.5.
 *
 * Both, not either, as for rates. A post's engagements in the hundreds add
 * up, and by values alone a column of quantities from 1 to 9 would lose its
 * total.
 */
export function ratingColumns(rows: Record<string, unknown>[], columns: string[]): Set<string> {
  const out = new Set<string>();
  for (const c of columns) if (namesARating(c) && readsAsScale(rows, c)) out.add(c);
  return out;
}

/**
 * The last word of a column that holds a level at a date, not an amount over
 * a span (R571): the people on the payroll, the money in an account, the
 * units on a shelf. Most of one month's headcount is the next month's too, so
 * twelve months added together count each person twelve times. Hires and
 * exits happen within the month, and add up.
 *
 * Not `employees`, `subscribers`, `members` or `seats`: as often the new ones
 * in a period as all of them.
 */
const STOCK_WORDS = new Set([
  "headcount",
  "fte",
  "ftes",
  "balance",
  "inventory",
  "stock",
  "onhand",
  "backlog",
  "population",
  "aum",
  "outstanding",
]);
/** Words a stock's name can carry after it: population_m, balance_usd, headcount_eom. */
const STOCK_TAILS = new Set([
  "m",
  "mn",
  "mm",
  "k",
  "bn",
  "thousands",
  "millions",
  "billions",
  "usd",
  "eur",
  "gbp",
  "units",
  "qty",
  "count",
  "total",
  "value",
  "amount",
  "level",
  "eom",
  "eop",
  "eoy",
  "eod",
]);
/** A first word that makes the rest a level: open_tickets, active_users, outstanding_loans. */
const STOCK_LEADS = new Set(["open", "active", "outstanding"]);
/** …unless the rest is time spent, which adds up: active_minutes, open_days. */
const TIME_SPENT = new Set([
  "seconds",
  "secs",
  "minutes",
  "mins",
  "hours",
  "hrs",
  "days",
  "weeks",
  "months",
  "years",
  "time",
  "duration",
]);

/** Does the column's NAME say it holds a level at a date (R571)? */
export function namesAStock(column: string): boolean {
  const words = snakeName(column)
    .replace(/(^|_)on_hand(?=_|$)/g, "$1onhand")
    .replace(/(^|_)head_count(?=_|$)/g, "$1headcount")
    .split("_")
    .filter(Boolean);
  if (words.length === 0) return false;
  const last = words[words.length - 1];
  if (words.length > 1 && STOCK_LEADS.has(words[0]) && !TIME_SPENT.has(last)) return true;
  let i = words.length - 1;
  while (i > 0 && STOCK_TAILS.has(words[i])) i--;
  return STOCK_WORDS.has(words[i]);
}

/** The last word of a column that dates a row. */
const PERIOD_WORDS = new Set([
  "date",
  "day",
  "week",
  "month",
  "quarter",
  "year",
  "yr",
  "fy",
  "season",
  "period",
  "timestamp",
  "datetime",
  "ts",
  "dt",
  "snapshot",
  "asof",
  "yearmonth",
  "yyyymm",
]);
/** 2025-06, 2025-06-30, 2025-06-30T12:00, 2025-Q2, 2025-W26. */
const ISO_PERIOD = /^\d{4}-(\d{2}|q[1-4]|w\d{2})(-\d{2})?([ t].*)?$/i;

/**
 * A period's place in time, for finding the latest: a Date's time, a number,
 * or an ISO date's text (which sorts as its date does). Null for a label
 * such as "Jan", which says when but not in what order.
 */
export function periodOrder(v: unknown): number | string | null {
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (ISO_PERIOD.test(s)) return s.toUpperCase();
  return s !== "" && Number.isFinite(Number(s)) ? Number(s) : null;
}

const present = (v: unknown) => v !== null && v !== undefined && v !== "";

/**
 * Does this column date its rows? Every value an ISO date or month, or the
 * name says so (`Month`, `snapshot_date`, `fy`) and every value is a whole
 * number (2025, 202506) or a label (Jan, Q2). Two dates at least.
 */
function datesRows(rows: Record<string, unknown>[], column: string): boolean {
  const named = PERIOD_WORDS.has(lastWord(snakeName(column)));
  const seen = new Set<string>();
  for (const r of rows) {
    const v = r[column];
    if (!present(v)) continue;
    if (v instanceof Date) {
      seen.add(String(v.getTime()));
      continue;
    }
    if (typeof v === "string" && ISO_PERIOD.test(v.trim())) {
      seen.add(v.trim());
      continue;
    }
    if (!named) return false;
    if (typeof v !== "number" && typeof v !== "string") return false;
    const n = Number(v);
    // A duration (lap_time 72.689) is not a date.
    if (Number.isFinite(n) && !Number.isInteger(n)) return false;
    seen.add(String(v));
  }
  return seen.size >= 2;
}

/** Every present value a number: a measure, unless its name says it names or orders things. */
function holdsAmounts(rows: Record<string, unknown>[], column: string): boolean {
  if (namesNotAnAmount(column)) return false;
  let seen = false;
  for (const r of rows) {
    const v = r[column];
    if (!present(v)) continue;
    if (typeof v === "number" ? !Number.isFinite(v) : !Number.isFinite(Number(v))) return false;
    if (typeof v !== "number" && typeof v !== "string") return false;
    seen = true;
  }
  return seen;
}

/**
 * The column that dates the rows, when the same thing appears at more than
 * one date (R571): Engineering in each of eighteen months. The rest of the
 * row, less its amounts, says what the thing is. An account opened on its
 * own date is in the rows once, so a column of opening dates says nothing
 * about adding its balances up. Null when no column does.
 */
export function periodColumn(rows: Record<string, unknown>[]): string | null {
  if (rows.length < 2) return null;
  const columns = Object.keys(rows[0] ?? {});
  for (const p of columns) {
    if (!datesRows(rows, p)) continue;
    const what = columns.filter((c) => c !== p && !holdsAmounts(rows, c));
    const firstAt = new Map<string, string>();
    for (const r of rows) {
      const at = r[p];
      if (!present(at)) continue;
      const when = at instanceof Date ? String(at.getTime()) : String(at);
      const key = JSON.stringify(what.map((c) => r[c] ?? null));
      const first = firstAt.get(key);
      if (first === undefined) firstAt.set(key, when);
      else if (first !== when) return p;
    }
  }
  return null;
}

/**
 * The columns that hold a level repeated across dates (R571): named as one
 * (`namesAStock`), in rows where the same thing appears at more than one date
 * (`periodColumn`, returned too). The People sample's monthly table totalled
 * HEADCOUNT as 6.0k, eighteen months of about 340 people added together.
 *
 * Both, not either. One month's headcounts by department add up to the
 * company's. And by the rows alone, hires by month would lose their total.
 */
export function stockColumns(
  rows: Record<string, unknown>[],
  columns: string[],
): { stocks: Set<string>; period: string | null } {
  const named = columns.filter(namesAStock);
  if (named.length === 0) return { stocks: new Set(), period: null };
  const period = periodColumn(rows);
  if (!period) return { stocks: new Set(), period: null };
  return { stocks: new Set(named.filter((c) => c !== period)), period };
}

/**
 * The latest value of a period column, as written, or undefined when its
 * values do not sort (labels such as "Jan", or numbers mixed with dates).
 */
export function latestPeriod(rows: Record<string, unknown>[], period: string): unknown {
  let best: number | string | null = null;
  let raw: unknown;
  for (const r of rows) {
    const v = r[period];
    if (!present(v)) continue;
    const at = periodOrder(v);
    if (at === null || (best !== null && typeof at !== typeof best)) return undefined;
    if (best === null || at > best) {
      best = at;
      raw = v;
    }
  }
  return best === null ? undefined : raw;
}

/**
 * The columns a table writes whole and leaves out of its totals: years
 * (R567), and numbers that name or order things (R569). An order id of 12345
 * read "12.3k" as a season of 2026 read "2.0k".
 */
export function wholeColumns(rows: Record<string, unknown>[], columns: string[]): Set<string> {
  const out = yearColumns(rows, columns);
  for (const c of columns) if (namesNotAnAmount(c)) out.add(c);
  return out;
}

/** A number as it is written: 2026 and 12345, never "2.0k" or "12.3k". */
export function wholeText(v: unknown): string {
  return String(typeof v === "string" ? v.trim() : v);
}

/**
 * Whether such a column is still written whole under the format its author
 * chose: a currency, a percent or set decimals say it is a quantity after all.
 */
export function keepsWhole(format?: { format?: string; decimals?: number }): boolean {
  return (
    format?.format !== "currency" && format?.format !== "percent" && format?.decimals === undefined
  );
}
