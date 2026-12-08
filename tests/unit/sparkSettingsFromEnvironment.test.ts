// R653: the server's Spark variables reach runs, and the Admin page says so.
//
// spark_provider was NOT NULL DEFAULT 'static' on a settings row the first
// runtime migration always creates, so `row ?? SPARK_PROVIDER ?? 'static'`
// never reached the variable: scripts/setup-k8s.sh sets SPARK_PROVIDER=k8s,
// and those installs ran a shared endpoint they did not have. The page also
// showed built-in sizes and an empty Spark Connect URL ("Leave it empty and the
// engine picker says Spark is unavailable") while the environment's values
// ran every pipeline.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ row: null as Record<string, unknown> | null }));

vi.mock("@/integrations/supabase/client.server", () => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: db.row, error: null }),
  };
  return { supabaseAdmin: { from: () => chain } };
});

import {
  maskConnectToken,
  resolveSparkProvider,
  sparkClusterSettings,
  sparkEnvView,
} from "@/utils/etl/sparkCluster.server";
import {
  ENV_BACKED_SETTINGS,
  resolvePlatformResources,
  settingEnvName,
  settingSources,
} from "@/utils/notebookRuntime/config.server";

const rd = (p: string) => readFileSync(p, "utf8");

const VARS = [
  "SPARK_PROVIDER",
  "SPARK_CONNECT_URL",
  "SPARK_IMAGE",
  "SPARK_EXECUTORS",
  "SPARK_EXECUTOR_CORES",
  "SPARK_EXECUTOR_MEM_MB",
  "SPARK_DRIVER_MEM_MB",
];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  db.row = null;
  for (const v of VARS) {
    saved[v] = process.env[v];
    delete process.env[v];
  }
});
afterEach(() => {
  for (const v of VARS) {
    if (saved[v] === undefined) delete process.env[v];
    else process.env[v] = saved[v];
  }
});

describe("where a run's cluster comes from", () => {
  it("nothing chosen in Admin: SPARK_PROVIDER decides", () => {
    expect(resolveSparkProvider(null, { SPARK_PROVIDER: "k8s" })).toBe("k8s");
    expect(resolveSparkProvider(undefined, { SPARK_PROVIDER: " k8s " })).toBe("k8s");
  });

  it("a choice saved in Admin wins over the variable", () => {
    expect(resolveSparkProvider("static", { SPARK_PROVIDER: "k8s" })).toBe("static");
    expect(resolveSparkProvider("k8s", { SPARK_PROVIDER: "static" })).toBe("k8s");
  });

  it("neither: a shared endpoint; anything but k8s reads as one", () => {
    expect(resolveSparkProvider(null, {})).toBe("static");
    expect(resolveSparkProvider(null, { SPARK_PROVIDER: "kubernetes" })).toBe("static");
  });

  it("a run reads it the same way, with the sizes the page shows", async () => {
    process.env.SPARK_PROVIDER = "k8s";
    process.env.SPARK_EXECUTORS = "6";
    db.row = { spark_provider: null, spark_executor_mem_mb: 8192 };
    const s = await sparkClusterSettings();
    expect(s.provider).toBe("k8s");
    expect(s.executors).toBe(6);
    expect(s.executorMemMb).toBe(8192);
    expect(s.executorCores).toBe(1);
    expect(s.driverMemMb).toBe(2048);
  });

  it("before the migration the row still says static, and static is what runs", async () => {
    process.env.SPARK_PROVIDER = "k8s";
    db.row = { spark_provider: "static" };
    expect((await sparkClusterSettings()).provider).toBe("static");
  });
});

describe("the Spark sizes resolve with the other settings", () => {
  const SPARK = [
    "spark_executors",
    "spark_executor_cores",
    "spark_executor_mem_mb",
    "spark_driver_mem_mb",
  ] as const;

  it("each one says where its value comes from, under its own variable", () => {
    for (const c of SPARK) expect(ENV_BACKED_SETTINGS).toContain(c);
    expect(SPARK.map(settingEnvName)).toEqual([
      "SPARK_EXECUTORS",
      "SPARK_EXECUTOR_CORES",
      "SPARK_EXECUTOR_MEM_MB",
      "SPARK_DRIVER_MEM_MB",
    ]);
  });

  it("saved, then the environment, then built in", () => {
    process.env.SPARK_EXECUTORS = "4";
    process.env.SPARK_DRIVER_MEM_MB = "nope";
    const r = resolvePlatformResources({ spark_executor_cores: 3 });
    expect([
      r.sparkExecutors,
      r.sparkExecutorCores,
      r.sparkExecutorMemMb,
      r.sparkDriverMemMb,
    ]).toEqual([4, 3, 2048, 2048]);
    const src = settingSources({ spark_executor_cores: 3 });
    expect(src.spark_executors).toBe("env");
    expect(src.spark_executor_cores).toBe("saved");
    expect(src.spark_driver_mem_mb).toBe("default");
  });
});

describe("what the page is told the environment sets", () => {
  it("each value only where nothing is saved on the page", () => {
    const env = {
      SPARK_PROVIDER: "k8s",
      SPARK_CONNECT_URL: "sc://spark-connect:15002",
      SPARK_IMAGE: "registry.example.com/spark:4.1.4",
    };
    expect(sparkEnvView(null, env)).toEqual({
      provider: "k8s",
      connectUrl: "sc://spark-connect:15002",
      image: "registry.example.com/spark:4.1.4",
    });
    expect(
      sparkEnvView(
        { spark_provider: "static", spark_connect_url: "sc://mine:15002", spark_image: "x:1" },
        env,
      ),
    ).toEqual({ provider: null, connectUrl: null, image: null });
    // A URL or image cleared on the page is stored empty: the variable applies again.
    expect(sparkEnvView({ spark_connect_url: "  ", spark_image: "" }, env).connectUrl).toBe(
      "sc://spark-connect:15002",
    );
  });

  it("an unset or empty variable is not shown", () => {
    expect(sparkEnvView(null, { SPARK_CONNECT_URL: "", SPARK_IMAGE: " " })).toEqual({
      provider: null,
      connectUrl: null,
      image: null,
    });
  });

  it("a token in the address is never shown", () => {
    const token = ["tok", "en-value-123"].join("");
    expect(maskConnectToken(`sc://h:15002;token=${token}`)).toBe("sc://h:15002;token=…");
    expect(maskConnectToken(`sc://h:15002/;use_ssl=true;token=${token};x=1`)).toBe(
      "sc://h:15002/;use_ssl=true;token=…;x=1",
    );
    expect(
      sparkEnvView(null, { SPARK_CONNECT_URL: `sc://h:1;token=${token}` }).connectUrl,
    ).not.toContain(token);
  });
});

describe("wired through", () => {
  it("the migration lets the provider be unset and clears only rows that could not have chosen", () => {
    const m = rd("supabase/migrations/20261217000000_spark_provider_from_environment.sql");
    expect(m).toMatch(/ALTER COLUMN spark_provider DROP NOT NULL/);
    expect(m).toMatch(/ALTER COLUMN spark_provider DROP DEFAULT/);
    expect(m).toMatch(
      /SET spark_provider = NULL\s+WHERE spark_provider = 'static'\s+AND coalesce\(btrim\(spark_connect_url\), ''\) = ''/,
    );
    expect(m).not.toMatch(/\bDROP COLUMN\b|\bRENAME\b/i);
  });

  it("the page shows what the server sets, and the sizes say where they come from", () => {
    const tab = rd("src/components/admin/RuntimeTab.tsx");
    expect(tab).toContain("(SPARK_PROVIDER), which runs use until a choice is saved here.");
    expect(tab).toContain("(SPARK_CONNECT_URL), which runs use until a URL is saved here.");
    expect(tab).toContain("(SPARK_IMAGE), which runs use until an image is saved here.");
    expect(tab).not.toContain("Leave it empty and the engine picker says Spark is unavailable");
    const admin = rd("src/utils/notebookRuntimeAdmin.functions.ts");
    expect(admin).toContain("sparkEnv: sparkEnvView(row),");
  });
});
