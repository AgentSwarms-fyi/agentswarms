// The Monitoring page's usage history (observability round O3): what the
// store's per-service answer becomes on screen, src/lib/metricsHistory.ts, and
// the server function that asks for it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  chartSummary,
  formatMetric,
  serviceLabel,
  serviceRows,
  totalOverTime,
} from "@/lib/metricsHistory";
import { METRIC_CHARTS, METRIC_WINDOWS } from "@/lib/metricsQueries";

describe("the total over time", () => {
  it("adds the services up at each step", () => {
    const total = totalOverTime(
      [
        {
          service: "a",
          points: [
            [100, 1],
            [115, 2],
          ],
        },
        {
          service: "b",
          points: [
            [100, 0.5],
            [115, 0.25],
          ],
        },
      ],
      100,
      115,
      15,
    );
    expect(total).toEqual([
      { t: 100, v: 1.5 },
      { t: 115, v: 2.25 },
    ]);
  });

  it("leaves a step nothing reported as a gap, never as zero", () => {
    // The store was down at 115: drawing 0 there would claim nothing was used.
    const total = totalOverTime(
      [
        {
          service: "a",
          points: [
            [100, 3],
            [130, 4],
          ],
        },
      ],
      100,
      130,
      15,
    );
    expect(total).toEqual([
      { t: 100, v: 3 },
      { t: 115, v: null },
      { t: 130, v: 4 },
    ]);
  });

  it("keeps a point off the grid on its own time", () => {
    const total = totalOverTime([{ service: "a", points: [[107, 1]] }], 100, 115, 15);
    expect(total.map((p) => p.t)).toEqual([100, 107, 115]);
  });

  it("draws nothing for a bad grid", () => {
    expect(totalOverTime([], 100, 50, 15)).toEqual([]);
    expect(totalOverTime([], 100, 200, 0)).toEqual([]);
  });
});

describe("the table under the chart", () => {
  it("lists the busiest service first, by its newest value, with its peak", () => {
    const rows = serviceRows([
      {
        service: "minio",
        points: [
          [1, 9],
          [2, 1],
        ],
      },
      {
        service: "agentswarms",
        points: [
          [1, 2],
          [2, 3],
        ],
      },
      { service: "docgen", points: [] },
    ]);
    expect(rows.map((r) => [r.service, r.label, r.now, r.peak])).toEqual([
      ["agentswarms", "Application server", 3, 3],
      ["minio", "Object store (SeaweedFS)", 1, 9],
    ]);
  });

  it("never passes an old value off as now, and lists what still reports first", () => {
    // FOUND ON 8080: with nothing running, the Sandboxes table read "Pipeline
    // and job runs 141 MB" under Now, hours after the run ended.
    const rows = serviceRows(
      [
        { service: "sandbox:batch", points: [[100, 141]] },
        { service: "sandbox:interactive", points: [[900, 72]] },
        { service: "sandbox:service", points: [[400, 75]] },
      ],
      800,
    );
    expect(rows.map((r) => [r.service, r.live])).toEqual([
      ["sandbox:interactive", true],
      // No longer reporting: most recently seen first, whatever its value.
      ["sandbox:service", false],
      ["sandbox:batch", false],
    ]);
  });

  it("leaves out the 0 a sandbox chart carries for none running", () => {
    // A series with no service: what the store answers where no sandbox ran.
    const series = [
      {
        service: "",
        points: [
          [100, 0],
          [115, 0],
        ] as [number, number][],
      },
      { service: "sandbox:batch", points: [[115, 2]] as [number, number][] },
    ];
    expect(serviceRows(series).map((r) => r.service)).toEqual(["sandbox:batch"]);
    // In the total it is a 0, so a step with none running is 0, not a gap.
    expect(totalOverTime(series, 100, 115, 15)).toEqual([
      { t: 100, v: 0 },
      { t: 115, v: 2 },
    ]);
  });

  it("names services as the Monitoring page does, and sandboxes by what they run", () => {
    expect(serviceLabel("metrics")).toBe("Metrics store");
    expect(serviceLabel("minio-init")).toBe("Object store setup");
    expect(serviceLabel("sandbox:interactive")).toBe("Notebook kernels");
    expect(serviceLabel("sandbox:batch")).toBe("Pipeline and job runs");
    expect(serviceLabel("sandbox:service")).toBe("MCP servers and model scorers");
    expect(serviceLabel("sandbox:other")).toBe("Other sandboxes (other)");
    expect(serviceLabel("something-new")).toBe("something-new");
  });
});

describe("values in the chart's own unit", () => {
  it("counts CPU in cores, as Docker and Kubernetes do", () => {
    expect(formatMetric("cpu", 0)).toBe("0 cores");
    expect(formatMetric("cpu", 0.004)).toBe("<0.01 cores");
    expect(formatMetric("cpu", 0.031)).toBe("0.03 cores");
    expect(formatMetric("cpu", 1)).toBe("1.00 cores");
    expect(formatMetric("cpu", 12.34)).toBe("12.3 cores");
  });

  it("gives memory in bytes, network per second and sandboxes as a count", () => {
    expect(formatMetric("memory", 1.5 * 1024 * 1024)).toBe("1.5 MB");
    expect(formatMetric("network_in", 2048)).toBe("2.0 KB/s");
    expect(formatMetric("containers", 2.6)).toBe("3");
    expect(formatMetric("memory", Number.NaN)).toBe("—");
  });

  it("sums a chart up in words, saying so when nothing was collected", () => {
    expect(
      chartSummary("CPU", "1 hour", "cpu", [
        { t: 1, v: 0.5 },
        { t: 2, v: null },
        { t: 3, v: 0.25 },
      ]),
    ).toBe("CPU over the last 1 hour: 0.25 cores now, peak 0.50 cores.");
    expect(chartSummary("CPU", "1 hour", "cpu", [{ t: 1, v: null }])).toBe(
      "CPU over the last 1 hour: nothing collected yet.",
    );
  });
});

describe("the server function behind it", () => {
  const src = readFileSync("src/utils/monitoring.functions.ts", "utf8");
  const fn = src.slice(src.indexOf("export const usageHistory"));

  it("is for superadmins, like the rest of the page", () => {
    expect(fn).toContain("const guard = await requireSuperadmin(data.access_token);");
    expect(fn.indexOf("requireSuperadmin")).toBeLessThan(fn.indexOf("readChart("));
  });

  it("takes only the page's own charts and ranges, never query text", () => {
    const list = (name: string): string[] => {
      const found = new RegExp(`${name}: z\\.enum\\(\\[([^\\]]*)\\]`).exec(fn)?.[1] ?? "";
      return JSON.parse(`[${found.replace(/'/g, '"').replace(/,\s*$/, "")}]`) as string[];
    };
    expect(list("chart").sort()).toEqual(Object.keys(METRIC_CHARTS).sort());
    expect(list("window").sort()).toEqual(Object.keys(METRIC_WINDOWS).sort());
    expect(list("scope").sort()).toEqual(["platform", "sandbox"]);
    expect(fn).not.toMatch(/query: z\./);
  });
});
