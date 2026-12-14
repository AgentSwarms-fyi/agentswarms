// The SQL reference's examples (SQL feature gap analysis, 2026-12-13).
//
// One list, read by two things: the docs page that shows them
// (docs.lakehouse_.sql.tsx) and the test that runs every one through the
// lakehouse's own statement guard and its engine
// (tests/unit/sqlReference.test.ts). An example that the guard refuses or the
// engine cannot run fails the build, so the page never shows SQL that does not
// work in the Query tab.
//
// Each example is ONE statement, as the Query tab runs one statement per run,
// and names tables as schema.table. They read the tables SQL_REFERENCE_SETUP
// creates, which the page describes.

export type SqlGroup =
  "joins" | "aggregation" | "windows" | "queries" | "semi" | "changes" | "time" | "nulls";

export type SqlExample = {
  id: string;
  group: SqlGroup;
  title: string;
  sql: string;
  /** One or two sentences: what it does, and anything to know. */
  note: string;
  /**
   * Reads changes(...), which only the lakehouse expands (changeFeeds.server.ts):
   * the test checks it with the guard, then runs it over a stand-in table of
   * the change reader's columns.
   */
  usesChanges?: boolean;
};

/** The tables the examples read, as a statement per table (the test creates them; the page lists them). */
export const SQL_REFERENCE_TABLES: { name: string; columns: string; create: string }[] = [
  {
    name: "sales.orders",
    columns:
      "id, customer, region, ordered_on (DATE), amount (DECIMAL), status, payload (JSON), updated_at (TIMESTAMPTZ)",
    create:
      "CREATE TABLE sales.orders (id INTEGER, customer VARCHAR, region VARCHAR, ordered_on DATE, amount DECIMAL(12,2), status VARCHAR, payload JSON, updated_at TIMESTAMPTZ)",
  },
  {
    name: "sales.orders_staging",
    columns: "the same columns as sales.orders: the latest batch to load",
    create: "CREATE TABLE sales.orders_staging AS SELECT * FROM sales.orders WHERE false",
  },
  {
    name: "sales.orders_copy",
    columns: "id, customer, status, amount: a copy kept in step by a change feed",
    create:
      "CREATE TABLE sales.orders_copy (id INTEGER, customer VARCHAR, status VARCHAR, amount DECIMAL(12,2), deleted BOOLEAN)",
  },
  {
    name: "sales.customers",
    columns: "code, name, tier, updated_at (TIMESTAMPTZ)",
    create:
      "CREATE TABLE sales.customers (code VARCHAR, name VARCHAR, tier VARCHAR, updated_at TIMESTAMPTZ)",
  },
  {
    name: "sales.customers_history",
    columns:
      "code, name, tier, valid_from, valid_to, is_current: one row per version of a customer",
    create:
      "CREATE TABLE sales.customers_history (code VARCHAR, name VARCHAR, tier VARCHAR, valid_from TIMESTAMPTZ, valid_to TIMESTAMPTZ, is_current BOOLEAN)",
  },
  {
    name: "sales.staff",
    columns: "id, manager_id, name",
    create: "CREATE TABLE sales.staff (id INTEGER, manager_id INTEGER, name VARCHAR)",
  },
];

export const SQL_GROUPS: { id: SqlGroup; title: string; intro: string }[] = [
  {
    id: "joins",
    title: "Joins",
    intro:
      "Inner, left, right and full joins work as in any SQL database, and so do semi and anti joins (rows that have, or have no, match) and as-of joins (each row to the latest earlier match).",
  },
  {
    id: "aggregation",
    title: "Aggregation and grouping",
    intro:
      "GROUP BY with HAVING, and the grouping extensions that compute several levels of totals in one pass.",
  },
  {
    id: "windows",
    title: "Window functions",
    intro:
      "Ranking, the row before or after, running totals and moving averages, over a partition and an order. QUALIFY filters on a window function the way HAVING filters on an aggregate.",
  },
  {
    id: "queries",
    title: "CTEs and subqueries",
    intro:
      "Named subqueries (WITH), recursive ones for hierarchies, correlated subqueries and LATERAL.",
  },
  {
    id: "semi",
    title: "Semi-structured data",
    intro:
      "JSON columns and values, structs (objects), lists (arrays), maps and VARIANT values: parse text, follow a path, and turn a nested value into rows.",
  },
  {
    id: "changes",
    title: "Changing data: merges, loads and history",
    intro:
      "MERGE applies a batch of changes in one statement. With it: upserts (SCD type 1), incremental loads that also take late-arriving rows, deduplication, change feeds, and a history table (SCD type 2) in two statements.",
  },
  {
    id: "time",
    title: "Dates, times and time zones",
    intro:
      "Date arithmetic, truncation, formatting and parsing, and time zones. A statement runs in UTC unless you choose a zone with the Time zone control next to Run.",
  },
  {
    id: "nulls",
    title: "NULLs and type conversions",
    intro:
      "NULL follows standard SQL: it equals nothing, not even NULL. Conversions fail loudly with CAST and quietly, as NULL, with TRY_CAST.",
  },
];

export const SQL_EXAMPLES: SqlExample[] = [
  // ── Joins ────────────────────────────────────────────────────────────────
  {
    id: "join-left",
    group: "joins",
    title: "Join two tables",
    sql: "SELECT o.id, o.amount, c.name, c.tier\nFROM sales.orders o\nLEFT JOIN sales.customers c ON c.code = o.customer",
    note: "Every order, with its customer's name and tier where one is known.",
  },
  {
    id: "join-anti",
    group: "joins",
    title: "Rows with no match (anti join)",
    sql: "SELECT c.code, c.name\nFROM sales.customers c\nANTI JOIN sales.orders o ON o.customer = c.code",
    note: "Customers who have never ordered. SEMI JOIN keeps the ones who have, each once.",
  },
  {
    id: "join-asof",
    group: "joins",
    title: "The version in force at the time (as-of join)",
    sql: "SELECT o.id, o.updated_at, h.tier\nFROM sales.orders o\nASOF JOIN sales.customers_history h\n  ON h.code = o.customer AND o.updated_at >= h.valid_from",
    note: "Each order with the customer's tier as it was when the order was last changed: the latest history row that started before it.",
  },
  // ── Aggregation ──────────────────────────────────────────────────────────
  {
    id: "group-having",
    group: "aggregation",
    title: "Group, then filter the groups",
    sql: "SELECT region, count(*) AS orders, sum(amount) AS revenue\nFROM sales.orders\nGROUP BY region\nHAVING sum(amount) > 1000\nORDER BY revenue DESC",
    note: "WHERE filters rows before grouping; HAVING filters the groups after.",
  },
  {
    id: "rollup",
    group: "aggregation",
    title: "Subtotals and a grand total (ROLLUP)",
    sql: "SELECT region, customer, sum(amount) AS revenue\nFROM sales.orders\nGROUP BY ROLLUP (region, customer)\nORDER BY region NULLS LAST, customer NULLS LAST",
    note: "One row per customer, one subtotal per region (customer NULL) and a grand total (both NULL).",
  },
  {
    id: "cube",
    group: "aggregation",
    title: "Every combination of totals (CUBE)",
    sql: "SELECT region, status, sum(amount) AS revenue\nFROM sales.orders\nGROUP BY CUBE (region, status)",
    note: "Totals by region and status, by region alone, by status alone, and overall.",
  },
  {
    id: "grouping-sets",
    group: "aggregation",
    title: "Choose the levels (GROUPING SETS)",
    sql: "SELECT region, customer, grouping(region, customer) AS level, sum(amount) AS revenue\nFROM sales.orders\nGROUP BY GROUPING SETS ((region), (customer), ())",
    note: "Only the levels listed. grouping() tells a subtotal's NULL from a real NULL: 1 marks a column rolled up.",
  },
  // ── Windows ──────────────────────────────────────────────────────────────
  {
    id: "ranking",
    group: "windows",
    title: "Rank rows (ROW_NUMBER, RANK, DENSE_RANK)",
    sql: "SELECT region, id, amount,\n  row_number() OVER w AS row_no,\n  rank() OVER w AS rank,\n  dense_rank() OVER w AS dense_rank\nFROM sales.orders\nWINDOW w AS (PARTITION BY region ORDER BY amount DESC)",
    note: "Ties share a RANK and leave a gap after; DENSE_RANK leaves none; ROW_NUMBER never ties.",
  },
  {
    id: "lag-lead",
    group: "windows",
    title: "The row before and after (LAG, LEAD)",
    sql: "SELECT customer, ordered_on, amount,\n  amount - lag(amount) OVER (PARTITION BY customer ORDER BY ordered_on) AS change,\n  lead(ordered_on) OVER (PARTITION BY customer ORDER BY ordered_on) AS next_order\nFROM sales.orders",
    note: "Change from the customer's previous order, and the date of their next one. LAG(x, n, default) looks n rows back.",
  },
  {
    id: "running-total",
    group: "windows",
    title: "Running total",
    sql: "SELECT customer, ordered_on, amount,\n  sum(amount) OVER (\n    PARTITION BY customer ORDER BY ordered_on\n    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW\n  ) AS running_total\nFROM sales.orders",
    note: "Each customer's spend to date, order by order.",
  },
  {
    id: "moving-average",
    group: "windows",
    title: "Moving average over a time window",
    sql: "SELECT ordered_on, amount,\n  avg(amount) OVER (\n    ORDER BY ordered_on\n    RANGE BETWEEN INTERVAL 6 DAY PRECEDING AND CURRENT ROW\n  ) AS avg_7_days\nFROM sales.orders",
    note: "A RANGE frame counts days, not rows, so a day with no orders does not stretch the window. ROWS BETWEEN 6 PRECEDING AND CURRENT ROW counts rows instead.",
  },
  {
    id: "qualify",
    group: "windows",
    title: "Keep the latest row per key (QUALIFY)",
    sql: "SELECT *\nFROM sales.orders\nQUALIFY row_number() OVER (PARTITION BY customer ORDER BY ordered_on DESC) = 1",
    note: "Each customer's most recent order, without a subquery.",
  },
  // ── CTEs and subqueries ──────────────────────────────────────────────────
  {
    id: "cte",
    group: "queries",
    title: "Name a step (WITH)",
    sql: "WITH by_region AS (\n  SELECT region, sum(amount) AS revenue FROM sales.orders GROUP BY region\n)\nSELECT region, revenue, revenue / sum(revenue) OVER () AS share\nFROM by_region",
    note: "Each region's share of revenue.",
  },
  {
    id: "recursive-cte",
    group: "queries",
    title: "Walk a hierarchy (WITH RECURSIVE)",
    sql: "WITH RECURSIVE chain (id, name, depth, path) AS (\n  SELECT id, name, 0, name FROM sales.staff WHERE manager_id IS NULL\n  UNION ALL\n  SELECT s.id, s.name, c.depth + 1, c.path || ' > ' || s.name\n  FROM sales.staff s JOIN chain c ON s.manager_id = c.id\n)\nSELECT * FROM chain ORDER BY path",
    note: "Everyone under the top of the tree, with how deep they sit and the chain above them.",
  },
  {
    id: "correlated",
    group: "queries",
    title: "Compare each row with its group (correlated subquery)",
    sql: "SELECT id, region, amount\nFROM sales.orders o\nWHERE amount > (SELECT avg(amount) FROM sales.orders p WHERE p.region = o.region)",
    note: "Orders above their own region's average. EXISTS and NOT EXISTS subqueries work the same way.",
  },
  {
    id: "lateral",
    group: "queries",
    title: "Top rows per group (LATERAL)",
    sql: "SELECT c.code, top.id, top.amount\nFROM sales.customers c,\nLATERAL (\n  SELECT id, amount FROM sales.orders o\n  WHERE o.customer = c.code ORDER BY amount DESC LIMIT 2\n) top",
    note: "Each customer's two largest orders.",
  },
  // ── Semi-structured ──────────────────────────────────────────────────────
  {
    id: "json-path",
    group: "semi",
    title: "Follow a path into JSON",
    sql: "SELECT id,\n  payload ->> '$.ship.city' AS city,\n  payload -> '$.tags' AS tags,\n  json_extract_string(payload, '$.sku') AS sku\nFROM sales.orders",
    note: "->> returns text, -> returns JSON. Paths are JSONPath ($.a.b, $.items[0]).",
  },
  {
    id: "parse-json",
    group: "semi",
    title: "Parse text as JSON",
    sql: "SELECT raw,\n  json_valid(raw) AS is_json,\n  TRY_CAST(raw AS JSON) AS parsed,\n  TRY_CAST(raw AS JSON) ->> '$.a' AS a\nFROM (VALUES ('{\"a\": 1}'), ('not json')) t(raw)",
    note: "CAST(x AS JSON) or json(x) parses and fails on bad input; TRY_CAST gives NULL instead.",
  },
  {
    id: "json-shape",
    group: "semi",
    title: "Turn JSON into typed columns",
    sql: 'SELECT id, s.sku, s.ship.city\nFROM (\n  SELECT id,\n    json_transform(payload, \'{"sku": "VARCHAR", "ship": {"city": "VARCHAR"}}\') AS s\n  FROM sales.orders\n)',
    note: "json_transform gives the JSON a structure; its fields are then read with dots.",
  },
  {
    id: "struct-list-map",
    group: "semi",
    title: "Structs, lists and maps",
    sql: "SELECT\n  {'sku': 'A1', 'qty': 2} AS item,\n  ({'sku': 'A1', 'qty': 2}).qty AS qty,\n  [10, 20, 30][2] AS second,\n  list_transform([1, 2, 3], x -> x * 10) AS tenfold,\n  MAP {'gold': 3, 'silver': 1}['gold'] AS gold_points",
    note: "A struct is an object with named fields, a list an array (counted from 1), a map a set of keys and values.",
  },
  {
    id: "flatten-unnest",
    group: "semi",
    title: "One row per element (unnest)",
    sql: "SELECT id, unnest(from_json(payload -> '$.tags', '[\"VARCHAR\"]')) AS tag\nFROM sales.orders",
    note: "unnest turns a list into rows; from_json reads a JSON array as a list. unnest(struct) turns a struct into columns.",
  },
  {
    id: "json-each",
    group: "semi",
    title: "One row per key or element (json_each)",
    sql: "SELECT o.id, j.key, j.value\nFROM sales.orders o, json_each(o.payload) j",
    note: "Every top-level key of each order's payload, with its value. json_tree goes all the way down.",
  },
  {
    id: "variant",
    group: "semi",
    title: "Values of any type (VARIANT)",
    sql: "SELECT v, variant_typeof(v) AS kind\nFROM (VALUES (42::VARIANT), ('text'::VARIANT), ([1, 2]::VARIANT)) t(v)",
    note: "A VARIANT holds a number, text, list or struct and remembers which.",
  },
  // ── Changing data ────────────────────────────────────────────────────────
  {
    id: "merge-upsert",
    group: "changes",
    title: "Upsert a batch (MERGE, SCD type 1)",
    sql: "MERGE INTO sales.customers AS t\nUSING (SELECT 'acme' AS code, 'Acme Inc' AS name, 'gold' AS tier, now() AS updated_at) AS s\nON t.code = s.code\nWHEN MATCHED THEN UPDATE SET name = s.name, tier = s.tier, updated_at = s.updated_at\nWHEN NOT MATCHED THEN INSERT BY NAME",
    note: "Changed customers are overwritten in place, new ones added, in one statement. WHEN MATCHED THEN DELETE removes instead.",
  },
  {
    id: "merge-incremental",
    group: "changes",
    title: "Load only what changed, including late arrivals",
    sql: "MERGE INTO sales.orders AS t\nUSING (\n  SELECT DISTINCT ON (id) * FROM sales.orders_staging\n  WHERE updated_at > (\n    SELECT coalesce(max(updated_at), TIMESTAMPTZ '1970-01-01 00:00:00+00') - INTERVAL 3 DAY\n    FROM sales.orders\n  )\n  ORDER BY id, updated_at DESC\n) AS s\nON t.id = s.id\nWHEN MATCHED AND s.updated_at > t.updated_at THEN UPDATE SET\n  status = s.status, amount = s.amount, payload = s.payload, updated_at = s.updated_at\nWHEN NOT MATCHED THEN INSERT BY NAME",
    note: "Reads the batch from three days before the newest row already loaded, so rows that arrive late are still taken; a row is only overwritten by a newer version of itself, so a late, older copy never wins. DISTINCT ON keeps one row per id from the batch: MERGE inserts every copy of a new row it is given.",
  },
  {
    id: "dedupe-read",
    group: "changes",
    title: "Read without duplicates",
    sql: "SELECT DISTINCT ON (id) *\nFROM sales.orders_staging\nORDER BY id, updated_at DESC",
    note: "One row per id, the newest. QUALIFY row_number() … = 1 does the same with any ordering.",
  },
  {
    id: "dedupe-table",
    group: "changes",
    title: "Rewrite a table without duplicates",
    sql: "CREATE OR REPLACE TABLE sales.orders_clean AS\nSELECT DISTINCT ON (id) *\nFROM sales.orders\nORDER BY id, updated_at DESC",
    note: "A new table with one row per id. The earlier version stays readable in the table's history.",
  },
  {
    id: "changes-read",
    group: "changes",
    title: "What changed in a table (changes)",
    sql: "SELECT snapshot_id, change_type, id, status, amount\nFROM changes('sales.orders', since => 1)\nORDER BY snapshot_id, rowid",
    note: "Every insert, delete and both sides of every update since snapshot 1, up to now. until => n stops earlier; a TIMESTAMPTZ works for either end.",
    usesChanges: true,
  },
  {
    id: "changes-feed-merge",
    group: "changes",
    title: "Keep a copy in step with a change feed",
    sql: "MERGE INTO sales.orders_copy AS t\nUSING (\n  SELECT * FROM changes(feed => 'orders_feed')\n  WHERE change_type IN ('insert', 'update_postimage', 'delete')\n  QUALIFY row_number() OVER (PARTITION BY id ORDER BY snapshot_id DESC, change_type) = 1\n) AS s\nON t.id = s.id\nWHEN MATCHED THEN UPDATE SET status = s.status, amount = s.amount,\n  deleted = (s.change_type = 'delete')\nWHEN NOT MATCHED AND s.change_type <> 'delete' THEN INSERT (id, customer, status, amount, deleted)\n  VALUES (s.id, s.customer, s.status, s.amount, false)",
    note: "Applies only what the feed has not consumed yet, each row's latest change, and moves the feed in the same transaction: run it on a schedule and the copy follows the table. A MERGE into a lakehouse table takes one WHEN MATCHED action, so a row deleted at the source is marked deleted in the same UPDATE; read the copy WHERE NOT deleted. Create the feed on the table's page, under Change feeds.",
    usesChanges: true,
  },
  {
    id: "scd2-close",
    group: "changes",
    title: "Keep history (SCD type 2), step 1: close changed rows",
    sql: "UPDATE sales.customers_history AS h\nSET valid_to = s.updated_at, is_current = false\nFROM sales.customers AS s\nWHERE h.code = s.code AND h.is_current\n  AND (h.name IS DISTINCT FROM s.name OR h.tier IS DISTINCT FROM s.tier)",
    note: "Marks the current version of every customer that changed as ended. Run step 2 straight after.",
  },
  {
    id: "scd2-open",
    group: "changes",
    title: "Keep history (SCD type 2), step 2: add the new versions",
    sql: "INSERT INTO sales.customers_history\nSELECT s.code, s.name, s.tier, s.updated_at, NULL, true\nFROM sales.customers AS s\nLEFT JOIN sales.customers_history AS h ON h.code = s.code AND h.is_current\nWHERE h.code IS NULL",
    note: "Adds a current row for every customer without one: new customers, and those step 1 just closed. IS DISTINCT FROM in step 1 treats NULL as a value, so a name that becomes NULL is a change.",
  },
  // ── Time ─────────────────────────────────────────────────────────────────
  {
    id: "date-functions",
    group: "time",
    title: "Truncate, add, compare and format dates",
    sql: "SELECT ordered_on,\n  date_trunc('month', ordered_on) AS month,\n  ordered_on + INTERVAL 30 DAY AS due,\n  date_diff('day', ordered_on, current_date) AS age_days,\n  last_day(ordered_on) AS month_end,\n  strftime(ordered_on, '%d %b %Y') AS label\nFROM sales.orders",
    note: "current_date follows the statement's time zone.",
  },
  {
    id: "time-zones",
    group: "time",
    title: "Convert between time zones",
    sql: "SELECT updated_at,\n  timezone('America/New_York', updated_at) AS new_york_wall_clock,\n  updated_at::DATE AS day_in_statement_zone,\n  TIMESTAMP '2026-03-01 09:00' AT TIME ZONE 'Europe/Paris' AS paris_nine_am\nFROM sales.orders",
    note: "A TIMESTAMPTZ is an instant; timezone(zone, ts) gives its wall-clock time in a zone, and AT TIME ZONE reads a wall-clock time as an instant there.",
  },
  {
    id: "date-spine",
    group: "time",
    title: "A row for every day, gaps included",
    sql: "SELECT d.day::DATE AS day, coalesce(sum(o.amount), 0) AS revenue\nFROM generate_series(DATE '2026-01-01', DATE '2026-01-31', INTERVAL 1 DAY) AS d(day)\nLEFT JOIN sales.orders o ON o.ordered_on = d.day::DATE\nGROUP BY 1 ORDER BY 1",
    note: "Days with no orders show 0 instead of disappearing.",
  },
  {
    id: "parse-dates",
    group: "time",
    title: "Read dates written as text",
    sql: "SELECT strptime('15/01/2026', '%d/%m/%Y')::DATE AS day,\n  TRY_CAST('2026-13-01' AS DATE) AS not_a_date,\n  epoch_ms(1767225600000) AS from_epoch",
    note: "strptime reads a format you give it; TRY_CAST gives NULL for an impossible date.",
  },
  // ── NULLs and conversions ────────────────────────────────────────────────
  {
    id: "null-semantics",
    group: "nulls",
    title: "How NULL behaves",
    sql: "SELECT\n  NULL = NULL AS equals,\n  NULL IS NOT DISTINCT FROM NULL AS same,\n  coalesce(NULL, 'fallback') AS first_non_null,\n  nullif(0, 0) AS zero_as_null,\n  count(*) AS all_rows,\n  count(amount) AS rows_with_amount\nFROM sales.orders",
    note: "NULL = NULL is NULL, not true; IS [NOT] DISTINCT FROM compares NULLs as values. count(column) skips NULLs; count(*) does not.",
  },
  {
    id: "conversions",
    group: "nulls",
    title: "Convert between types",
    sql: "SELECT\n  CAST('42' AS INTEGER) AS whole,\n  TRY_CAST('forty-two' AS INTEGER) AS not_a_number,\n  '12.50'::DECIMAL(10, 2) AS money,\n  typeof(amount) AS amount_type,\n  amount::VARCHAR AS amount_text\nFROM sales.orders\nLIMIT 1",
    note: "CAST stops the statement on a value it cannot convert; TRY_CAST returns NULL for that value and carries on.",
  },
];
