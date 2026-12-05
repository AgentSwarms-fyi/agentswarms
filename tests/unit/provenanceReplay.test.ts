// Replay asks two questions that look like one, and the whole value of the
// feature is in keeping them apart:
//
//   IS THE RECORD FAITHFUL?  Re-run against the snapshot in force at the time.
//   The lake at a snapshot is immutable, so this MUST reproduce the digest
//   stored on the audit row. A mismatch means our record and the data disagree.
//
//   DOES THE ANSWER STILL HOLD?  Re-run against today's data. A mismatch here
//   is the world moving on, not a fault.
//
// Collapsing these into one "replay ok" would hide an integrity failure behind
// an ordinary data update, so every test below checks that they stay separate.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resultDigest } from "@/utils/provenance/canonical";

const ROWS_THEN = [
  ["north", 100],
  ["south", 90],
];
const ROWS_NOW = [
  ["north", 175],
  ["south", 90],
];
const COLS = ["region", "amount"];
const DIGEST_THEN = resultDigest(COLS, ROWS_THEN);

const chain = vi.fn();
const runStatement = vi.fn();
const audited = vi.fn();

vi.mock("@/utils/provenance/decision.server", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getDecisionChain: (...a: unknown[]) => chain(...a),
}));
vi.mock("@/utils/lakehouse/core.server", () => ({
  runLakehouseStatement: (...a: unknown[]) => runStatement(...a),
}));
vi.mock("@/utils/audit.server", () => ({ auditEvent: (...a: unknown[]) => audited(...a) }));

const lakeRead = (detail: Record<string, unknown>) => ({
  id: "e1",
  action: "warehouse.query",
  resource_type: "warehouse",
  resource_name: "lake",
  detail,
  created_at: "2026-09-03T02:05:12.000Z",
});

function makeChain(events: unknown[], snapshot: string | null = "167") {
  return {
    decision: {
      id: "dd3a53e5-1111-4222-8333-444444444444",
      user_id: "u1",
      kind: "chat_turn",
      root_ref: null,
      lakehouse_snapshot_id: snapshot,
      created_at: "2026-09-03T02:05:15.000Z",
    },
    traces: [],
    events,
    reproducible: snapshot !== null,
  };
}

async function subject() {
  return import("@/utils/provenance/replay.server");
}

beforeEach(() => {
  chain.mockReset();
  runStatement.mockReset();
  audited.mockReset();
});

describe("the result fingerprint", () => {
  // FOUND FROM THE UI, and the reason the digest takes columns + rows rather
  // than "whatever the caller is holding". executeWarehouseQuery returns rows
  // as OBJECTS keyed by column name (toObjects); runLakehouseStatement returns
  // ARRAYS of cells. The tool recorded one shape and replay computed the other,
  // so every lakehouse read replayed as "does NOT match the record" — a false
  // accusation of tampering, on data nothing had touched.
  //
  // These mocks agree by construction, so only a test on the REAL function can
  // catch a disagreement between the two shapes.
  it("is the same whether rows arrive as objects or as arrays", async () => {
    const { resultDigest } = await import("@/utils/provenance/canonical");
    const cols = ["id", "region", "amount"];
    const asArrays = [
      [1, "north", 100],
      [2, "south", 90],
    ];
    const asObjects = [
      { id: 1, region: "north", amount: 100 },
      { id: 2, region: "south", amount: 90 },
    ];
    expect(resultDigest(cols, asObjects)).toBe(resultDigest(cols, asArrays));
  });

  it("still notices the data actually changing", async () => {
    // The guard above must not have been bought by making everything equal.
    const { resultDigest } = await import("@/utils/provenance/canonical");
    const cols = ["id", "amount"];
    expect(resultDigest(cols, [[1, 100]])).not.toBe(resultDigest(cols, [[1, 101]]));
    expect(resultDigest(cols, [[1, 100]])).not.toBe(
      resultDigest(cols, [
        [1, 100],
        [2, 5],
      ]),
    );
  });

  it("treats a column rename as a different answer", async () => {
    const { resultDigest } = await import("@/utils/provenance/canonical");
    expect(resultDigest(["region"], [["north"]])).not.toBe(resultDigest(["area"], [["north"]]));
  });

  it("stamps its format, so an old digest is unknown rather than a mismatch", async () => {
    const { resultDigest, isComparableDigest } = await import("@/utils/provenance/canonical");
    expect(resultDigest(["a"], [[1]])).toMatch(/^v2:[0-9a-f]{16}$/);
    expect(isComparableDigest("abc123")).toBe(false);
    expect(isComparableDigest("v9:0123456789abcdef")).toBe(false);
    expect(isComparableDigest(null)).toBe(false);
    expect(isComparableDigest(resultDigest(["a"], [[1]]))).toBe(true);
  });

  // R614, FOUND FROM THE UI: `GROUP BY customer` with no ORDER BY answered
  // Initech, Globex, Acme for the agent and Acme, Initech, Globex a minute
  // later, on a table nobody had touched.
  it("takes the rows as a set, not in the order they came back", async () => {
    const { resultDigest } = await import("@/utils/provenance/canonical");
    const cols = ["customer", "total"];
    const then = [
      ["Initech", 310],
      ["Globex", 75],
      ["Acme", 160.5],
    ];
    const reordered = [then[2], then[0], then[1]];
    expect(resultDigest(cols, reordered)).toBe(resultDigest(cols, then));
    // Still a change when a value, a row or a duplicate changes.
    expect(resultDigest(cols, [then[0], ["Globex", 80], then[2]])).not.toBe(
      resultDigest(cols, then),
    );
    expect(resultDigest(cols, then.slice(0, 2))).not.toBe(resultDigest(cols, then));
    expect(resultDigest(cols, [...then, then[1]])).not.toBe(resultDigest(cols, then));
    // A value moving to another row is a different answer, not a reorder.
    expect(
      resultDigest(cols, [
        ["Initech", 75],
        ["Globex", 310],
        ["Acme", 160.5],
      ]),
    ).not.toBe(resultDigest(cols, then));
  });

  it("still checks a read recorded before that, by the rules it was taken under", async () => {
    // Recorded on 8080 on 5 Dec 2026, before v2: the Orders analyst's read.
    // The v1 bytes must never change, or every read recorded before would turn
    // from comparable to a mismatch at once.
    const { digestLike } = await import("@/utils/provenance/canonical");
    const cols = ["customer_id", "total_order_amount"];
    const then = [
      ["Initech", 310],
      ["Globex", 75],
      ["Acme", 160.5],
    ];
    const recorded = "v1:3aa0e2a538a6804e";
    expect(digestLike(recorded, cols, then)).toBe(recorded);
    // The v1 bytes counted the order, and still do: compareWithRecord, below,
    // is what decides whether that order means anything.
    expect(digestLike(recorded, cols, [then[2], then[0], then[1]])).not.toBe(recorded);
    expect(digestLike("deadbeefdeadbeef", cols, then)).toBeNull();
  });
});

describe("a v1 record, held up against rows in another order", () => {
  // FOUND ON 8080 after v2. The Orders analyst's answer recorded in v1 replayed
  // as "does NOT match the record" against its own snapshot while today's run
  // of the same query, on the same values, read "unchanged since the answer
  // was given": the as-of run had answered in another order.
  const cols = ["customer_id", "total_order_amount"];
  const recorded = "v1:3aa0e2a538a6804e"; // Initech 310, Globex 75, Acme 160.5
  const asOfRun = [
    ["Acme", 160.5],
    ["Initech", 310],
    ["Globex", 75],
  ];

  it("is the same rows when some order of them is what was recorded", async () => {
    const { compareWithRecord } = await import("@/utils/provenance/canonical");
    expect(compareWithRecord(recorded, cols, asOfRun, { orderFixed: false })).toEqual({
      matches: true,
      orderUnknown: false,
      countsOrder: false,
    });
    // An ORDER BY does not change it: the same rows are the same rows.
    expect(compareWithRecord(recorded, cols, asOfRun, { orderFixed: true }).matches).toBe(true);
  });

  it("is a measured difference when no order of them is", async () => {
    const { compareWithRecord } = await import("@/utils/provenance/canonical");
    const changed = [asOfRun[0], asOfRun[1], ["Globex", 80]];
    expect(compareWithRecord(recorded, cols, changed, { orderFixed: false }).matches).toBe(false);
    // A missing row, or one too many, is a difference too.
    expect(
      compareWithRecord(recorded, cols, asOfRun.slice(0, 2), { orderFixed: false }).matches,
    ).toBe(false);
    expect(
      compareWithRecord(recorded, cols, [...asOfRun, asOfRun[0]], { orderFixed: false }).matches,
    ).toBe(false);
  });

  it("assembles each order exactly as the fingerprint does", async () => {
    // The every-order search builds the v1 bytes by hand, to serialise each
    // row once. Held against the real v1 digest of every order of rows with
    // awkward values, so the two cannot drift apart.
    const { compareWithRecord, digestLike } = await import("@/utils/provenance/canonical");
    const c = ["a", "b"];
    const rows: unknown[][] = [
      ['x"y', null],
      ["é", 1.5],
      [undefined, -0],
      ["z", { k: 1 }],
    ];
    const orders = [
      [3, 2, 1, 0],
      [1, 3, 0, 2],
      [2, 0, 3, 1],
    ];
    for (const o of orders) {
      const v1 = digestLike(
        "v1:0000000000000000",
        c,
        o.map((i) => rows[i]),
      ) as string;
      expect(compareWithRecord(v1, c, rows, { orderFixed: false }).matches).toBe(true);
    }
  });

  it("tries every order of the most rows it promises to, and no more", async () => {
    const { compareWithRecord, digestLike, V1_ORDER_SEARCH_MAX_ROWS } =
      await import("@/utils/provenance/canonical");
    const c = ["n"];
    const most = Array.from({ length: V1_ORDER_SEARCH_MAX_ROWS }, (_, i) => [i]);
    const reversed = [...most].reverse();
    const v1 = digestLike("v1:0000000000000000", c, reversed) as string;
    const started = Date.now();
    expect(compareWithRecord(v1, c, most, { orderFixed: false }).matches).toBe(true);
    // Every order tried, none matching: the worst case stays quick.
    expect(compareWithRecord(v1, c, [...most.slice(1), [99]], { orderFixed: false }).matches).toBe(
      false,
    );
    expect(Date.now() - started).toBeLessThan(3000);

    // One row more is too many to try. Without an ORDER BY the order meant
    // nothing, so a difference cannot be told from a reshuffle.
    const many = Array.from({ length: V1_ORDER_SEARCH_MAX_ROWS + 1 }, (_, i) => [i]);
    const v1Many = digestLike("v1:0000000000000000", c, [...many].reverse()) as string;
    expect(compareWithRecord(v1Many, c, many, { orderFixed: false })).toEqual({
      matches: null,
      orderUnknown: true,
      countsOrder: false,
    });
    // With one, the order was part of the answer, and is compared as recorded.
    expect(compareWithRecord(v1Many, c, many, { orderFixed: true })).toEqual({
      matches: false,
      orderUnknown: false,
      countsOrder: true,
    });
    expect(compareWithRecord(v1Many, c, [...many].reverse(), { orderFixed: false }).matches).toBe(
      true,
    );
  });

  it("leaves a v2 record and an unknown one as they were", async () => {
    const { compareWithRecord } = await import("@/utils/provenance/canonical");
    const v2 = resultDigest(cols, asOfRun);
    expect(
      compareWithRecord(v2, cols, [asOfRun[2], asOfRun[0], asOfRun[1]], { orderFixed: false }),
    ).toEqual({ matches: true, orderUnknown: false, countsOrder: false });
    expect(
      compareWithRecord(v2, cols, [["Globex", 80], asOfRun[0], asOfRun[1]], { orderFixed: false })
        .matches,
    ).toBe(false);
    expect(
      compareWithRecord("deadbeefdeadbeef", cols, asOfRun, { orderFixed: false }).matches,
    ).toBe(null);
    expect(compareWithRecord(null, cols, asOfRun, { orderFixed: false }).matches).toBe(null);
  });
});

describe("what can be replayed", () => {
  it("refuses a read with no recorded query, and says why", async () => {
    // Reads from before query recording shipped are permanently in this state.
    // Saying so is the point: an examiner counting reads must see the ones we
    // cannot check, rather than finding them silently absent.
    const { replayability } = await subject();
    const r = replayability(lakeRead({ provider: "lakehouse" }) as never);
    expect(r.sql).toBeNull();
    expect(r.reason).toMatch(/nothing can backfill them/);
  });

  it("refuses a store with no snapshot history, and names it", async () => {
    const { replayability } = await subject();
    const r = replayability(lakeRead({ provider: "postgres", sql: "SELECT 1" }) as never);
    expect(r.reason).toContain("postgres");
    expect(r.reason).toMatch(/no snapshot history/);
    // The sql is still surfaced -- it is evidence even when the record itself
    // cannot be checked.
    expect(r.sql).toBe("SELECT 1");
  });

  it("re-runs an external warehouse against today, and says what that cannot show", async () => {
    // Half the question, answered honestly, beats none: "does this answer still
    // hold?" is what someone acting on an old number needs. What it cannot do
    // is verify the record, and the reason must say so rather than letting a
    // green tick imply it.
    const { replayability } = await subject();
    const r = replayability(lakeRead({ provider: "postgres", sql: "SELECT 1" }) as never);
    expect(r.mode).toBe("current-only");
    expect(r.reason).toContain("postgres");
    expect(r.reason).toMatch(/record itself cannot be verified/);
    // And it must not pretend a difference is decisive.
    expect(r.reason).toMatch(/not deterministic/);
  });

  it("refuses to guess an executor for a store it does not know", async () => {
    // Running a recorded query against the wrong system would be worse than
    // not running it.
    const { replayability } = await subject();
    const r = replayability({
      id: "e9",
      action: "dataset.query",
      resource_type: "dataset",
      resource_name: "orders",
      detail: { sql: "SELECT 1" },
      created_at: "2026-09-03T02:05:12.000Z",
    } as never);
    expect(r.mode).toBeNull();
    expect(r.reason).toMatch(/no wired executor/);
  });

  it("accepts a lakehouse read", async () => {
    const { replayability } = await subject();
    const r = replayability(lakeRead({ provider: "lakehouse", sql: "SELECT 1" }) as never);
    expect(r.reason).toBeNull();
    expect(r.mode).toBe("time-travel");
  });
});

describe("the two questions", () => {
  it("separates 'the record is faithful' from 'the data has moved'", async () => {
    // The core case: as-of reproduces the record (we are honest), while today
    // returns something different (the world moved). Both are true at once and
    // must be reported as different things.
    runStatement.mockImplementation(async (_u, _s, opts) => ({
      rows: opts?.asOfSnapshot ? ROWS_THEN : ROWS_NOW,
      row_count: 2,
      duration_ms: 12,
      columns: COLS.map((name) => ({ name, type: "VARCHAR" })),
      truncated: false,
      kind: "select",
    }));
    chain.mockResolvedValue(
      makeChain([lakeRead({ provider: "lakehouse", sql: "SELECT 1", result_digest: DIGEST_THEN })]),
    );
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.summary.faithful).toBe(1);
    expect(res!.summary.unfaithful).toBe(0);
    expect(res!.summary.movedSince).toBe(1);
    expect(res!.reads[0].asOf!.matchesRecord).toBe(true);
    expect(res!.reads[0].current!.matchesRecord).toBe(false);
  });

  it("flags the serious case: history no longer matches the record", async () => {
    // An immutable snapshot returning something other than what we recorded
    // means the record cannot be trusted. This must never be reported as a
    // mere data change.
    runStatement.mockResolvedValue({
      rows: ROWS_NOW,
      row_count: 2,
      duration_ms: 9,
      columns: COLS.map((name) => ({ name, type: "VARCHAR" })),
      truncated: false,
      kind: "select",
    });
    chain.mockResolvedValue(
      makeChain([lakeRead({ provider: "lakehouse", sql: "SELECT 1", result_digest: DIGEST_THEN })]),
    );
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.summary.unfaithful).toBe(1);
    expect(res!.summary.faithful).toBe(0);
  });

  it("reads the past as of the snapshot, and the present without one", async () => {
    runStatement.mockResolvedValue({
      rows: ROWS_THEN,
      row_count: 2,
      duration_ms: 5,
      columns: [],
      truncated: false,
      kind: "select",
    });
    chain.mockResolvedValue(makeChain([lakeRead({ provider: "lakehouse", sql: "SELECT 1" })]));
    const { replayDecision } = await subject();
    await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    const asOf = runStatement.mock.calls.map((c) => c[2]?.asOfSnapshot);
    expect(asOf).toContain("167");
    expect(asOf).toContain(null);
    // A cached result would be checking our cache, not the data.
    for (const call of runStatement.mock.calls) expect(call[2]?.useCache).toBe(false);
  });

  it("measures non-determinism instead of blaming the record for it", async () => {
    // FOUND FROM THE UI. `SELECT random()` replayed as "does NOT match the
    // record" -- the tampering verdict -- against a snapshot that cannot
    // change. The record was faithful; the query just does not answer the same
    // way twice. So on a mismatch the as-of query is run AGAIN against the same
    // immutable snapshot: two runs disagreeing with each other prove the query,
    // not the record, is the problem.
    let n = 0;
    runStatement.mockImplementation(async () => ({
      rows: [[++n]],
      row_count: 1,
      duration_ms: 3,
      columns: [{ name: "r", type: "DOUBLE" }],
      truncated: false,
      kind: "select",
    }));
    chain.mockResolvedValue(
      makeChain([
        lakeRead({ provider: "lakehouse", sql: "SELECT random()", result_digest: DIGEST_THEN }),
      ]),
    );
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.reads[0].asOf!.nondeterministic).toBe(true);
    expect(res!.reads[0].asOf!.matchesRecord).toBeNull();
    expect(res!.summary.unfaithful).toBe(0);
    expect(res!.summary.nondeterministic).toBe(1);
    // Today's comparison is meaningless too, and must not read as "moved on".
    expect(res!.reads[0].current!.matchesRecord).toBeNull();
    expect(res!.summary.movedSince).toBe(0);
    expect(res!.reads[0].reason).toMatch(/does not return the same result twice/);
  });

  it("still calls a genuine disagreement what it is", async () => {
    // The determinism check must not become a blanket excuse. When the query IS
    // deterministic -- two runs agreeing with each other -- a difference from
    // the record is exactly the serious case this feature exists to surface.
    runStatement.mockResolvedValue({
      rows: ROWS_NOW,
      row_count: 2,
      duration_ms: 4,
      columns: COLS.map((name) => ({ name, type: "VARCHAR" })),
      truncated: false,
      kind: "select",
    });
    chain.mockResolvedValue(
      makeChain([lakeRead({ provider: "lakehouse", sql: "SELECT 1", result_digest: DIGEST_THEN })]),
    );
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.reads[0].asOf!.nondeterministic).toBeUndefined();
    expect(res!.summary.unfaithful).toBe(1);
    expect(res!.summary.nondeterministic).toBe(0);
  });

  it("pays for the determinism check only when something mismatched", async () => {
    // Two queries per read on the happy path would double the cost of every
    // replay for nothing.
    runStatement.mockResolvedValue({
      rows: ROWS_THEN,
      row_count: 2,
      duration_ms: 4,
      columns: COLS.map((name) => ({ name, type: "VARCHAR" })),
      truncated: false,
      kind: "select",
    });
    chain.mockResolvedValue(
      makeChain([lakeRead({ provider: "lakehouse", sql: "SELECT 1", result_digest: DIGEST_THEN })]),
    );
    const { replayDecision } = await subject();
    await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    // Exactly two: one current, one as-of. No confirmation run.
    expect(runStatement).toHaveBeenCalledTimes(2);
    expect(runStatement.mock.calls.some((c) => c[2]?.auditVia === "replay-determinism-check")).toBe(
      false,
    );
  });

  it("reports an unreadable fingerprint as unknown, not as tampering", async () => {
    // A digest format change would otherwise fire the loudest alarm this
    // system has on every historical read at once, for a reason that has
    // nothing to do with the data.
    runStatement.mockResolvedValue({
      rows: ROWS_THEN,
      row_count: 2,
      duration_ms: 5,
      columns: COLS.map((name) => ({ name, type: "VARCHAR" })),
      truncated: false,
      kind: "select",
    });
    chain.mockResolvedValue(
      makeChain([
        lakeRead({ provider: "lakehouse", sql: "SELECT 1", result_digest: "deadbeefdeadbeef" }),
      ]),
    );
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.reads[0].asOf!.matchesRecord).toBeNull();
    expect(res!.summary.unfaithful).toBe(0);
  });

  it("does not report a match when nothing was recorded to match against", async () => {
    // The vacuous pass. With no stored digest the honest answer is "unknown",
    // and reporting it as faithful would manufacture assurance from absence.
    runStatement.mockResolvedValue({
      rows: ROWS_THEN,
      row_count: 2,
      duration_ms: 5,
      columns: [],
      truncated: false,
      kind: "select",
    });
    chain.mockResolvedValue(makeChain([lakeRead({ provider: "lakehouse", sql: "SELECT 1" })]));
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.reads[0].asOf!.matchesRecord).toBeNull();
    expect(res!.summary.faithful).toBe(0);
    expect(res!.summary.unfaithful).toBe(0);
  });
});

describe("what it leaves alone", () => {
  it("replays data reads only, never the answer's own audit row", async () => {
    runStatement.mockResolvedValue({
      rows: [],
      row_count: 0,
      duration_ms: 1,
      columns: [],
      truncated: false,
      kind: "select",
    });
    chain.mockResolvedValue(
      makeChain([
        lakeRead({ provider: "lakehouse", sql: "SELECT 1" }),
        {
          id: "e2",
          action: "agent.chat",
          resource_type: "agent",
          resource_name: "a",
          detail: { sql: "SELECT 999" },
          created_at: "2026-09-03T02:05:15.000Z",
        },
      ]),
    );
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.reads).toHaveLength(1);
    expect(runStatement.mock.calls.every((c) => c[1] !== "SELECT 999")).toBe(true);
  });

  it("cannot check the past when no snapshot was recorded", async () => {
    runStatement.mockResolvedValue({
      rows: ROWS_NOW,
      row_count: 2,
      duration_ms: 3,
      columns: [],
      truncated: false,
      kind: "select",
    });
    chain.mockResolvedValue(
      makeChain([lakeRead({ provider: "lakehouse", sql: "SELECT 1" })], null),
    );
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.reads[0].asOf).toBeNull();
    expect(res!.reads[0].reason).toMatch(/only be run against today's data/);
  });

  it("reports an error as an answer instead of failing the replay", async () => {
    // A grant revoked since the decision is a real, reportable finding.
    runStatement.mockRejectedValue(new Error('Schema "analytics" is not accessible'));
    chain.mockResolvedValue(makeChain([lakeRead({ provider: "lakehouse", sql: "SELECT 1" })]));
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.reads[0].current!.error).toContain("not accessible");
    expect(res!.reads[0].current!.matchesRecord).toBeNull();
  });

  it("records the check without joining the chain it is checking", async () => {
    // Stamping the replay with the decision id would add rows to that
    // decision's own provenance -- inflating the very read count it verifies.
    runStatement.mockResolvedValue({
      rows: ROWS_THEN,
      row_count: 2,
      duration_ms: 4,
      columns: [],
      truncated: false,
      kind: "select",
    });
    chain.mockResolvedValue(makeChain([lakeRead({ provider: "lakehouse", sql: "SELECT 1" })]));
    const { replayDecision } = await subject();
    await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(audited).toHaveBeenCalledTimes(1);
    const arg = audited.mock.calls[0][0] as Record<string, unknown>;
    expect(arg.action).toBe("provenance.replay");
    expect(arg.decisionId).toBeUndefined();
  });

  it("returns null for a decision that is not the caller's", async () => {
    chain.mockResolvedValue(null);
    const { replayDecision } = await subject();
    expect(await replayDecision("u2", "dd3a53e5-1111-4222-8333-444444444444")).toBeNull();
  });
});

describe("a read that went through the Lakehouse connection (R614)", () => {
  // FOUND FROM THE UI, on the Logs & traces tutorial. An agent summed order
  // amounts with warehouse_query on the Lakehouse connection; Replay, on a
  // table nobody had touched, said "does NOT match the record". The lake
  // returns a DECIMAL as text ("310.0000"); the warehouse layer turns numeric
  // text into numbers before the tool fingerprints it (310); replay
  // fingerprinted the text.
  //
  // So the record here is taken the way the tool takes it, through the REAL
  // executeWarehouseQuery, with the lake answering as it really does. Mocks
  // that hand both sides the same numbers agree by construction, which is how
  // the tests above all passed while every decimal read replayed as tampering.
  const SUMS = {
    columns: [
      { name: "customer", type: "VARCHAR" },
      { name: "total", type: "DECIMAL(38,4)" },
    ],
    rows: [
      ["Initech", "310.0000"],
      ["Globex", "75.0000"],
      ["Acme", "160.5000"],
    ],
    row_count: 3,
    duration_ms: 4,
    truncated: false,
    kind: "select",
  };
  const SQL = "SELECT customer, SUM(amount) AS total FROM tutorial.orders GROUP BY customer";

  /** The digest the agent tool stores, computed the way the tool computes it. */
  async function recordedByTheTool(): Promise<string> {
    const { executeWarehouseQuery } = await import("@/utils/warehouse/drivers.server");
    const res = await executeWarehouseQuery(
      { provider: "lakehouse", user_id: "u1" } as never,
      SQL,
      200,
      { userId: "u1" },
    );
    return resultDigest(
      res.columns.map((c) => c.name),
      res.rows,
    );
  }

  it("matches the record when the table has not changed", async () => {
    runStatement.mockResolvedValue(SUMS);
    const digest = await recordedByTheTool();
    // The bug, stated: the lake's own text fingerprints differently.
    expect(
      resultDigest(
        SUMS.columns.map((c) => c.name),
        SUMS.rows,
      ),
    ).not.toBe(digest);

    chain.mockResolvedValue(
      makeChain([
        lakeRead({ provider: "lakehouse", sql: SQL, result_digest: digest, row_cap: 200 }),
      ]),
    );
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.reads[0].asOf!.matchesRecord).toBe(true);
    expect(res!.reads[0].current!.matchesRecord).toBe(true);
    expect(res!.summary).toMatchObject({ faithful: 1, unfaithful: 0, movedSince: 0 });
  });

  it("still sees a changed amount", async () => {
    runStatement.mockResolvedValue(SUMS);
    const digest = await recordedByTheTool();
    // Today Globex's order is 80, not 75; the snapshot still says 75.
    runStatement.mockImplementation(async (_u, _s, opts) =>
      opts?.asOfSnapshot
        ? SUMS
        : {
            ...SUMS,
            rows: [
              ["Initech", "310.0000"],
              ["Globex", "80.0000"],
              ["Acme", "160.5000"],
            ],
          },
    );
    chain.mockResolvedValue(
      makeChain([lakeRead({ provider: "lakehouse", sql: SQL, result_digest: digest })]),
    );
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.reads[0].asOf!.matchesRecord).toBe(true);
    expect(res!.reads[0].current!.matchesRecord).toBe(false);
    expect(res!.summary).toMatchObject({ faithful: 1, unfaithful: 0, movedSince: 1 });
  });

  it("matches when the lake returns the same rows in another order", async () => {
    runStatement.mockResolvedValue(SUMS);
    const digest = await recordedByTheTool();
    runStatement.mockResolvedValue({ ...SUMS, rows: [SUMS.rows[2], SUMS.rows[0], SUMS.rows[1]] });
    chain.mockResolvedValue(
      makeChain([lakeRead({ provider: "lakehouse", sql: SQL, result_digest: digest })]),
    );
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.reads[0].asOf!.matchesRecord).toBe(true);
    expect(res!.summary).toMatchObject({ faithful: 1, unfaithful: 0, movedSince: 0 });
  });

  it("compares a v1 record in v1", async () => {
    // A read recorded before v2 is not left uncomparable: the re-run is
    // fingerprinted the old way, and matches when the rows match in order.
    const { executeWarehouseQuery } = await import("@/utils/warehouse/drivers.server");
    runStatement.mockResolvedValue(SUMS);
    const res0 = await executeWarehouseQuery(
      { provider: "lakehouse", user_id: "u1" } as never,
      SQL,
      200,
      { userId: "u1" },
    );
    const { digestLike } = await import("@/utils/provenance/canonical");
    const v1 = digestLike(
      "v1:0000000000000000",
      res0.columns.map((c) => c.name),
      res0.rows,
    );
    expect(v1).toMatch(/^v1:/);
    chain.mockResolvedValue(
      makeChain([lakeRead({ provider: "lakehouse", sql: SQL, result_digest: v1 })]),
    );
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.reads[0].asOf!.matchesRecord).toBe(true);
    expect(res!.reads[0].asOf!.digest).toBe(v1);
  });

  it("does not accuse a v1 record because the rows came back in another order", async () => {
    // Decision 801bda71 on 8080, replayed exactly: recorded in v1 as Initech,
    // Globex, Acme; the snapshot answered Acme, Initech, Globex, and today's
    // data answered in the recorded order. It read "does NOT match the record"
    // beside "unchanged since the answer was given".
    const SQL_8080 =
      "SELECT customer AS customer_id, SUM(amount) AS total_order_amount FROM tutorial.orders GROUP BY customer;";
    const cols = [
      { name: "customer_id", type: "VARCHAR" },
      { name: "total_order_amount", type: "DECIMAL(38,4)" },
    ];
    const recorded: Record<string, string[]> = {
      Initech: ["Initech", "310.0000"],
      Globex: ["Globex", "75.0000"],
      Acme: ["Acme", "160.5000"],
    };
    runStatement.mockImplementation(async (_u, _s, opts) => ({
      ...SUMS,
      columns: cols,
      rows: opts?.asOfSnapshot
        ? [recorded.Acme, recorded.Initech, recorded.Globex]
        : [recorded.Initech, recorded.Globex, recorded.Acme],
    }));
    chain.mockResolvedValue(
      makeChain([
        lakeRead({ provider: "lakehouse", sql: SQL_8080, result_digest: "v1:3aa0e2a538a6804e" }),
      ]),
    );
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.reads[0].asOf!.matchesRecord).toBe(true);
    expect(res!.reads[0].current!.matchesRecord).toBe(true);
    expect(res!.summary).toMatchObject({
      faithful: 1,
      unfaithful: 0,
      movedSince: 0,
      orderUnknown: 0,
    });
  });

  it("says a large v1 read with no ORDER BY cannot be checked, rather than guessing", async () => {
    const many = Array.from({ length: 9 }, (_, i) => [`c${i}`, `${i}.0000`]);
    const { digestLike } = await import("@/utils/provenance/canonical");
    const { toObjects } = await import("@/utils/warehouse/values");
    const v1 = digestLike(
      "v1:0000000000000000",
      ["customer", "total"],
      toObjects(SUMS.columns, [...many].reverse()),
    );
    runStatement.mockResolvedValue({ ...SUMS, rows: many, row_count: many.length });
    chain.mockResolvedValue(
      makeChain([lakeRead({ provider: "lakehouse", sql: SQL, result_digest: v1 })]),
    );
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    const read = res!.reads[0];
    expect(read.asOf).toMatchObject({ matchesRecord: null, orderUnknown: true });
    expect(read.current).toMatchObject({ matchesRecord: null, orderUnknown: true });
    expect(read.reason).toMatch(/counted the order/);
    expect(res!.summary).toMatchObject({
      faithful: 0,
      unfaithful: 0,
      movedSince: 0,
      orderUnknown: 1,
    });
    // Nothing to confirm: no mismatch was claimed.
    expect(runStatement).toHaveBeenCalledTimes(2);
  });

  it("leaves a read of the lake itself as the lake returned it", async () => {
    // lakehouse.select is recorded over the lake's own cells; shaping its
    // re-run like a warehouse read would break the match the other way.
    runStatement.mockResolvedValue(SUMS);
    const raw = resultDigest(
      SUMS.columns.map((c) => c.name),
      SUMS.rows,
    );
    chain.mockResolvedValue(
      makeChain([
        {
          id: "e3",
          action: "lakehouse.select",
          resource_type: "lakehouse",
          resource_name: "tutorial.orders",
          detail: { sql: SQL, result_digest: raw },
          created_at: "2026-09-03T02:05:12.000Z",
        },
      ]),
    );
    const { replayDecision } = await subject();
    const res = await replayDecision("u1", "dd3a53e5-1111-4222-8333-444444444444");
    expect(res!.reads[0].asOf!.matchesRecord).toBe(true);
  });
});
