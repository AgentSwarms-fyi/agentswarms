// The fixed questions the System page asks the metrics store
// (observability round O2): src/lib/metricsQueries.ts.
import { describe, expect, it } from "vitest";

import {
  METRIC_CHARTS,
  METRIC_WINDOWS,
  chartQuery,
  isMetricChart,
  isMetricWindow,
  rateRange,
  seriesFromRange,
} from "@/lib/metricsQueries";

describe("the questions asked of the store", () => {
  it("accepts only its own charts and windows", () => {
    expect(isMetricWindow("1h")).toBe(true);
    expect(isMetricWindow("1y")).toBe(false);
    expect(isMetricWindow("constructor")).toBe(false);
    expect(isMetricChart("memory")).toBe(true);
    expect(isMetricChart("up) or vector(1")).toBe(false);
  });

  it("looks back at least a minute, and two steps on long windows", () => {
    expect(rateRange("15m")).toBe("60s");
    expect(rateRange("6h")).toBe("240s");
    expect(rateRange("7d")).toBe("3600s");
  });

  it("asks for one series per service, of the scope asked", () => {
    expect(chartQuery("memory", "1h", "platform")).toBe(
      'sum by (service) (agentswarms_container_memory_bytes{kind="platform"})',
    );
    expect(chartQuery("cpu", "15m", "sandbox")).toBe(
      'sum by (service) (rate(agentswarms_container_cpu_seconds_total{kind="sandbox"}[60s]))' +
        ' or sum by (service) (agentswarms_container_cpu_cores{kind="sandbox"})' +
        " or on() (0 * group(agentswarms_containers_read > 0))",
    );
    for (const chart of Object.keys(METRIC_CHARTS) as (keyof typeof METRIC_CHARTS)[]) {
      for (const w of Object.keys(METRIC_WINDOWS) as (keyof typeof METRIC_WINDOWS)[]) {
        expect(chartQuery(chart, w, "platform")).toMatch(/^(sum|count) by \(service\) /);
      }
    }
  });

  it("reads no sandboxes as 0 where the collector looked, and a platform gap as a gap", () => {
    // FOUND ON 8080. With nothing running, the sandbox charts had no series,
    // and the page drew "1 running, last collected 07:42 PM" for hours after
    // the last one ended. No sandbox is 0; the 0 is there only where the
    // collector read Docker or the cluster (a scrape that read some), so a
    // stopped store or app is still a gap.
    for (const chart of Object.keys(METRIC_CHARTS) as (keyof typeof METRIC_CHARTS)[]) {
      expect(chartQuery(chart, "1h", "sandbox")).toMatch(
        / or on\(\) \(0 \* group\(agentswarms_containers_read > 0\)\)$/,
      );
      expect(chartQuery(chart, "1h", "platform")).not.toMatch(/ or on\(\)/);
    }
  });
});

describe("reading the store's answer", () => {
  it("reads each series's points, oldest first, and drops what is not a number", () => {
    const series = seriesFromRange({
      status: "success",
      data: {
        resultType: "matrix",
        result: [
          {
            metric: { service: "minio" },
            values: [
              [1700000000, "1.5"],
              [1700000015, "NaN"],
              [1700000030, "+Inf"],
              [1700000045, "2"],
            ],
          },
          { metric: { service: "agentswarms" }, values: [[1700000000, "0.25"]] },
        ],
      },
    });
    expect(series).toEqual([
      { service: "agentswarms", points: [[1700000000, 0.25]] },
      {
        service: "minio",
        points: [
          [1700000000, 1.5],
          [1700000045, 2],
        ],
      },
    ]);
  });

  it("reads an error or another shape as no series", () => {
    expect(seriesFromRange({ status: "error", error: "bad query" })).toEqual([]);
    expect(seriesFromRange({ data: { resultType: "vector", result: [] } })).toEqual([]);
    expect(seriesFromRange(null)).toEqual([]);
  });
});
