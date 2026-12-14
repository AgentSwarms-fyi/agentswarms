// Reading the metrics store back (observability round O2):
// src/utils/metricsStore.server.ts.
import { afterEach, describe, expect, it } from "vitest";

import { NO_METRICS_STORE, readChart } from "@/utils/metricsStore.server";

afterEach(() => {
  delete process.env.METRICS_STORE_URL;
});

describe("reading a chart", () => {
  it("says there is no store when none is configured", async () => {
    expect(await readChart("cpu", "1h", "platform")).toEqual({
      ok: false,
      reason: NO_METRICS_STORE,
    });
  });

  it("asks the fixed question over the window, aligned to its step", async () => {
    process.env.METRICS_STORE_URL = "http://metrics:8428/";
    let asked = "";
    const r = await readChart("memory", "1h", "platform", {
      now: 1_700_000_017_000,
      fetcher: (async (url: string) => {
        asked = url;
        return new Response(
          JSON.stringify({
            status: "success",
            data: {
              resultType: "matrix",
              result: [{ metric: { service: "agentswarms" }, values: [[1699996410, "123"]] }],
            },
          }),
        );
      }) as unknown as typeof fetch,
    });
    const u = new URL(asked);
    expect(u.origin + u.pathname).toBe("http://metrics:8428/api/v1/query_range");
    expect(u.searchParams.get("query")).toBe(
      'sum by (service) (agentswarms_container_memory_bytes{kind="platform"})',
    );
    // 1_700_000_017 s, aligned down to the 30 s step.
    expect(u.searchParams.get("end")).toBe("1700000010");
    expect(u.searchParams.get("start")).toBe(String(1700000010 - 3600));
    expect(u.searchParams.get("step")).toBe("30s");
    expect(r).toEqual({
      ok: true,
      series: [{ service: "agentswarms", points: [[1699996410, 123]] }],
      start: 1700000010 - 3600,
      end: 1700000010,
      step: 30,
    });
  });

  it("says in words when the store is down, slow or refuses", async () => {
    process.env.METRICS_STORE_URL = "http://metrics:8428";
    const down = await readChart("cpu", "15m", "platform", {
      fetcher: (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
    });
    expect(down).toEqual({
      ok: false,
      reason: "The metrics store could not be reached (fetch failed). Is its container running?",
    });
    const slow = await readChart("cpu", "15m", "platform", {
      fetcher: (async () => {
        throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
      }) as unknown as typeof fetch,
    });
    expect(slow).toEqual({ ok: false, reason: "The metrics store did not answer within 10 s." });
    const refused = await readChart("cpu", "15m", "platform", {
      fetcher: (async () =>
        new Response(JSON.stringify({ status: "error", error: "parse error" }), {
          status: 422,
        })) as unknown as typeof fetch,
    });
    expect(refused).toEqual({
      ok: false,
      reason: "The metrics store refused the question (422: parse error).",
    });
  });
});
