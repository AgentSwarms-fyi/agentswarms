// R572: a rating is not added up.
//
// FOUND IN R570's UI test: Explore data on the People sample's roster
// totalled PERFORMANCE, 2 to 4 out of 5, as 1.1k and ENGAGEMENT, 5.2 to 8.8
// out of 10, as 2.8k. FOUND starting this round: the sample's own matrix,
// "Engagement · department × level", ran ROUND(AVG(Engagement),1) AS
// "Engagement" and added seven levels' averages of about 7.6 into a
// department total of 53.5, and a grand total of 322.3.
//
// FOUND listing the samples' aliases: "Win %", "OTIF %" and "Damage %" are
// averages whose names the word reading cannot see, since it drops the sign.
import fs from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WidgetDataTable } from "@/components/bi/BiDataTable";
import { describeResultFacts } from "@/lib/biAgent";
import { isPreAggregated, namesARating, ratingColumns } from "@/lib/biColumnKinds";
import { computeInsight, measureKindFor } from "@/lib/biInsights";
import { buildPivot } from "@/lib/biPivot";

type Row = Record<string, unknown>;

/** hr_roster as the engine returns it: numbers as numbers, blanks as null. */
const roster: Row[] = (() => {
  const [head, ...lines] = fs
    .readFileSync("src/assets/sample-data/hr_roster.csv", "utf8")
    .trim()
    .split(/\r?\n/);
  const cols = head.split(",");
  return lines.map((line) => {
    const cells = line.split(",");
    return Object.fromEntries(
      cols.map((c, i) => {
        const v = cells[i] ?? "";
        return [c, v === "" ? null : /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v];
      }),
    );
  });
})();
const rosterCols = Object.keys(roster[0]);

const footOf = (columns: string[], rows: Row[]) => {
  const html = renderToStaticMarkup(createElement(WidgetDataTable, { columns, rows }));
  const foot = html.slice(html.indexOf("<tfoot"), html.indexOf("</tfoot>"));
  const cells = [...foot.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
  return (c: string) => cells[columns.indexOf(c)];
};

describe("a name that is always an average", () => {
  it.each(["Win %", "OTIF %", "Damage %", "% of total", "credit_rating", "Star Rating"])(
    "%s",
    (name) => {
      expect(isPreAggregated(name)).toBe(true);
    },
  );

  it.each(["ratings", "num_ratings", "Salary USD", "Exited Num"])("not %s", (name) => {
    expect(isPreAggregated(name)).toBe(false);
  });
});

describe("a name that allows a rating", () => {
  it.each([
    "Performance",
    "Engagement",
    "customer_satisfaction",
    "csat",
    "sentiment",
    "build_quality",
    "grade",
    "teamMorale",
  ])("%s", (name) => {
    expect(namesARating(name)).toBe(true);
  });

  it.each(["engagements", "performance_bonus", "sales", "ratings", "quality_issues"])(
    "not %s",
    (name) => {
      expect(namesARating(name)).toBe(false);
    },
  );
});

describe("the columns that hold ratings", () => {
  const cols = (rows: Row[], c: string[]) => [...ratingColumns(rows, c)].sort();

  it("are the roster's performance and engagement", () => {
    expect(cols(roster, rosterCols)).toEqual(["Engagement", "Performance"]);
  });

  it("are not a post's engagements in the hundreds", () => {
    expect(cols([{ engagement: 1200 }, { engagement: 4 }], ["engagement"])).toEqual([]);
  });

  it("are not a yes or no", () => {
    // Engaged or not: the sum is how many were.
    expect(cols([{ engagement: 1 }, { engagement: 0 }], ["engagement"])).toEqual([]);
  });

  it("are not below zero", () => {
    expect(cols([{ sentiment: -0.4 }, { sentiment: 0.6 }], ["sentiment"])).toEqual([]);
  });

  it("read text numbers and skip blanks", () => {
    const rows = [{ grade: "3" }, { grade: null }, { grade: "" }, { grade: "4.5" }];
    expect(cols(rows, ["grade"])).toEqual(["grade"]);
  });

  it("need rows to say so", () => {
    expect(cols([], ["performance"])).toEqual([]);
  });
});

describe("a table's totals row", () => {
  it("leaves the roster's ratings blank and adds up the rest", () => {
    const at = footOf(rosterCols, roster);
    expect(at("Performance")).toBe("");
    expect(at("Engagement")).toBe("");
    expect(at("Exited Num")).toBe("59");
    expect(at("Salary USD")).toBe("55.17M");
  });
});

describe("the AI's facts", () => {
  const facts = describeResultFacts({
    columns: rosterCols,
    rows: roster,
    row_count: roster.length,
  } as never);
  const line = (c: string) => facts.split("\n").find((l) => l.startsWith(`${c}:`)) ?? "";

  it("give a rating's average and say why there is no total", () => {
    expect(line("Engagement")).toContain("avg=7.42");
    expect(line("Engagement")).not.toContain("total=");
    expect(line("Engagement")).toMatch(/sum omitted — adding up a rating/);
    expect(line("Performance")).toContain("avg=2.98");
  });

  it("still total the salaries", () => {
    expect(line("Salary USD")).toContain("total=55165531");
  });
});

describe("the sample's matrix of average engagement", () => {
  // What its query returns: ROUND(AVG(Engagement),1) by department and level,
  // active staff only.
  const cells = new Map<string, { sum: number; n: number }>();
  for (const r of roster) {
    if (r.Status !== "Active" || typeof r.Engagement !== "number") continue;
    const key = `${r.Department}\0${r.Level}`;
    const c = cells.get(key) ?? { sum: 0, n: 0 };
    cells.set(key, { sum: c.sum + r.Engagement, n: c.n + 1 });
  }
  const rows = [...cells].map(([key, c]) => {
    const [Department, Level] = key.split("\0");
    return { Department, Level, Engagement: Math.round((c.sum / c.n) * 10) / 10 };
  });
  const pv = buildPivot(rows, {
    rowField: "Department",
    colField: "Level",
    valueField: "Engagement",
  });

  it("shows each cell's average", () => {
    const one = rows.find((r) => r.Department === "Engineering" && r.Level === "IC3");
    expect(pv.cell("Engineering", "IC3", "Engagement")).toBe(one?.Engagement);
  });

  it("totals no department, level or grand total", () => {
    expect(pv.rowTotal("Engineering", "Engagement")).toBeNull();
    expect(pv.colTotal("IC3", "Engagement")).toBeNull();
    expect(pv.grand("Engagement")).toBeNull();
    expect(pv.whyBlank("Engagement")).toBe(
      "Not totalled: averages, rates, ratings and percentages do not add up",
    );
  });
});

describe("a ranked narrative", () => {
  const f = { value: (n: number) => n.toFixed(2) };
  const spec = {
    kind: "top" as const,
    valueField: "Engagement",
    categoryField: "Department",
    topN: 2,
  };

  it("ranks departments by their average engagement, with no share of a total", () => {
    expect(measureKindFor(spec, f, roster)).toBe("average");
    const r = computeInsight(spec, roster, f);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const items = (r.items ?? []).map((p) => p.map((x) => x.text).join(""));
    expect(items).toEqual(["People 7.52", "Engineering 7.50"]);
  });

  it("adds up salaries, and lets the author's choice win", () => {
    expect(measureKindFor({ ...spec, valueField: "Salary USD" }, f, roster)).toBe("sum");
    expect(measureKindFor({ ...spec, measureIs: "sum" }, f, roster)).toBe("sum");
  });
});
