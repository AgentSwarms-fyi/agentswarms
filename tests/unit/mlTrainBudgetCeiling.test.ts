// R654: a training run's time budget is held to the Admin limit, as its rows are.
//
// mlTrainConfig is the one place every training path pins a version's config
// (the page's wizard, a retrain, a schedule, the ML API, a model proposed in
// chat). It held max_rows to the operator's Training rows and passed
// time_budget_minutes through, so a run could ask for any number of minutes
// while Admin → Developer runtime said "default per run; the wizard can lower it".
import { describe, expect, it, vi } from "vitest";

const limits = vi.hoisted(() => ({ minutes: 20, rows: 1_000 }));

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/utils/notebookRuntime/config.server", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/utils/notebookRuntime/config.server")>();
  return {
    ...real,
    getPlatformResources: async () => ({
      ...real.resolvePlatformResources(null),
      mlTrainTimeBudgetMinutes: limits.minutes,
      mlTrainMaxRows: limits.rows,
    }),
  };
});

import { mlTrainConfig } from "@/utils/ml/api.server";

describe("the operator's limits are the ceiling", () => {
  it("a longer budget is held to the Admin limit", async () => {
    expect((await mlTrainConfig({ time_budget_minutes: 600 })).time_budget_minutes).toBe(20);
  });

  it("a shorter one is kept, and none asked for is the limit", async () => {
    expect((await mlTrainConfig({ time_budget_minutes: 5 })).time_budget_minutes).toBe(5);
    expect((await mlTrainConfig({})).time_budget_minutes).toBe(20);
  });

  it("rows were already held the same way", async () => {
    expect((await mlTrainConfig({ max_rows: 5_000 })).max_rows).toBe(1_000);
    expect((await mlTrainConfig({ max_rows: 200 })).max_rows).toBe(200);
  });
});
