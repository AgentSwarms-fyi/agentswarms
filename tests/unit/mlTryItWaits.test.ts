// R659, found on 8080 while taking the docs shot of Try it: the first
// prediction after a rebuild started a cold sandbox and took 2m 35s. Try it
// gave up at 90 s with a red "Still scoring", and the answer was never shown:
// the run's row under Score a whole table says "1 row(s)", not what was
// predicted. The card now waits on the same run through awaitRowsPrediction.
//
// The real awaitRowsPrediction runs here against an in-memory ml_predictions.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));

function from(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  const run = async () => {
    const out = table === "ml_predictions" ? db.rows.filter((r) => filters.every((f) => f(r))) : [];
    return { data: out[0] ? { ...out[0] } : null, error: null };
  };
  const b = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    maybeSingle: () => b,
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve().then(run).then(res, rej),
  };
  return b;
}

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from, rpc: async () => ({ data: null, error: null }) },
}));
vi.mock("@/utils/notebookRuntime/service.server", () => ({
  startSession: async () => {
    throw new Error("not started in this test");
  },
  stopSession: async () => {},
  refreshSession: async (s: unknown) => s,
}));
vi.mock("@/utils/notebookRuntime/config.server", () => ({
  getPlatformResources: async () => ({}),
  getRuntimeSettings: async () => ({}),
}));
vi.mock("@/utils/notebookRuntime/egressApply.server", () => ({
  ensurePlatformEgress: async () => ({ applied: true }),
}));
vi.mock("@/utils/etl/service.server", () => ({
  etlPrelude: () => "",
  scrubSecrets: (s: string) => s,
}));
vi.mock("@/utils/provenance/decision.server", () => ({ beginDecision: () => {} }));
vi.mock("@/utils/audit.server", () => ({ auditEvent: () => {} }));
vi.mock("@/utils/notify.server", () => ({ notifyUser: async () => {} }));

const { awaitRowsPrediction } = await import("@/utils/ml/predict.server");

const RUN = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  db.rows = [];
});

describe("waiting on a Try it run that outlived its first wait", () => {
  it("answers with the prediction once the run has landed", async () => {
    db.rows.push({
      id: RUN,
      user_id: "user-1",
      kind: "rows",
      status: "succeeded",
      session_id: null,
      result: {
        columns: ["prediction", "probability"],
        sample: [["pro", 0.91]],
        algorithm: "random_forest",
        warnings: [],
        elapsed_seconds: 155,
      },
    });
    const r = await awaitRowsPrediction(RUN, "user-1", 5_000);
    expect(r).toMatchObject({
      ok: true,
      predictionId: RUN,
      columns: ["prediction", "probability"],
      rows: [["pro", 0.91]],
      elapsedSeconds: 155,
      served: "sandbox",
    });
  });

  it("says the run failed when it did", async () => {
    db.rows.push({
      id: RUN,
      user_id: "user-1",
      kind: "rows",
      status: "failed",
      session_id: null,
      error: "The sandbox finished without returning predictions.",
    });
    const r = await awaitRowsPrediction(RUN, "user-1", 5_000);
    expect(r).toEqual({
      ok: false,
      error: "The sandbox finished without returning predictions.",
      predictionId: RUN,
    });
  });

  it("is still pending, on the same run, when it has not landed yet", async () => {
    db.rows.push({ id: RUN, user_id: "user-1", kind: "rows", status: "running", session_id: null });
    const r = await awaitRowsPrediction(RUN, "user-1", 10);
    expect(r).toMatchObject({ ok: false, pending: true, predictionId: RUN });
  });

  it("is refused for someone else's run, without waiting on it", async () => {
    db.rows.push({ id: RUN, user_id: "user-2", kind: "rows", status: "succeeded", result: {} });
    const t0 = Date.now();
    const r = await awaitRowsPrediction(RUN, "user-1", 5_000);
    expect(r).toEqual({ ok: false, error: "Prediction not found" });
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  it("is refused for a table run, whose answer is a table and not a row", async () => {
    db.rows.push({ id: RUN, user_id: "user-1", kind: "batch", status: "succeeded", result: {} });
    expect(await awaitRowsPrediction(RUN, "user-1", 5_000)).toEqual({
      ok: false,
      error: "Prediction not found",
    });
  });

  it("is refused for a run that does not exist", async () => {
    expect(await awaitRowsPrediction(RUN, "user-1", 5_000)).toEqual({
      ok: false,
      error: "Prediction not found",
    });
  });
});

describe("the Try it card", () => {
  const PANEL = readFileSync("src/components/ml/PredictionsPanel.tsx", "utf8").replace(/\s+/g, " ");
  const FNS = readFileSync("src/utils/ml.functions.ts", "utf8").replace(/\s+/g, " ");

  it("keeps waiting on the same run instead of showing Still scoring as an error", () => {
    expect(PANEL).toContain(
      "while (!r.ok && r.pending && r.predictionId && Date.now() < giveUpAt) {",
    );
    expect(PANEL).toContain(
      "r = await awaitFn({ data: { access_token: token, prediction_id: r.predictionId } });",
    );
    expect(PANEL).toContain("Still scoring: the sandbox is starting.");
  });

  it("waits through a server function that checks who is asking", () => {
    expect(FNS).toContain("export const mlAwaitRowsPrediction = createServerFn");
    expect(FNS).toContain(
      "const userId = await resolveCaller(data.access_token); return awaitRowsPrediction(data.prediction_id, userId);",
    );
  });
});
