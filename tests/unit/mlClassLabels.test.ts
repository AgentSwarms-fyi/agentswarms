// R663, seen on 8080 on the revenue_facts plan classifier: Try it answered
// "(unknown)" and labelled that same class's bar "_unknown_", the scorer's
// cleaned-up column name. The bars now carry the class names.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { probaBars, probaSuffix, trainedClasses } from "@/lib/mlClassLabels";

describe("the scorer's column suffix", () => {
  it("collapses each run of other characters to one _ and cuts at 40", () => {
    expect(probaSuffix("(unknown)")).toBe("_unknown_");
    expect(probaSuffix("Enterprise plan")).toBe("Enterprise_plan");
    expect(probaSuffix("a -- b")).toBe("a_b");
    expect(probaSuffix("pro")).toBe("pro");
    expect(probaSuffix("x".repeat(50))).toHaveLength(40);
    expect(probaSuffix("café")).toBe("caf_");
  });

  it("is the rule the scorer writes the columns with", () => {
    const py = readFileSync("src/utils/ml/pyTrain.ts", "utf8");
    expect(py).toContain(
      "out['proba_' + _re.sub(r'[^0-9A-Za-z_]+', '_', str(c))[:40]] = proba[:, j]",
    );
  });
});

describe("the classes a version was trained on", () => {
  it("are read from its confusion matrix's labels", () => {
    expect(
      trainedClasses({ accuracy: 0.8, confusion_matrix: { labels: ["(unknown)", "free", 3] } }),
    ).toEqual(["(unknown)", "free", "3"]);
  });

  it("are none when the metrics do not hold them", () => {
    expect(trainedClasses(null)).toEqual([]);
    expect(trainedClasses({ accuracy: 0.8 })).toEqual([]);
    expect(trainedClasses({ confusion_matrix: { labels: "free" } })).toEqual([]);
  });
});

describe("Try it's probability bars", () => {
  const columns = [
    "prediction",
    "probability",
    "proba__unknown_",
    "proba_enterprise",
    "proba_free",
    "proba_pro",
  ];
  const row = ["(unknown)", 0.777, 0.777, 0.191, 0.023, 0.009];

  it("are named by the classes the version was trained on", () => {
    expect(
      probaBars(columns, row, ["(unknown)", "enterprise", "free", "pro"], "(unknown)"),
    ).toEqual([
      { label: "(unknown)", p: 0.777 },
      { label: "enterprise", p: 0.191 },
      { label: "free", p: 0.023 },
      { label: "pro", p: 0.009 },
    ]);
  });

  it("name the predicted class's own bar as the answer is named, without a class list", () => {
    const bars = probaBars(columns, row, [], "(unknown)");
    expect(bars[0]).toEqual({ label: "(unknown)", p: 0.777 });
    expect(bars[1]).toEqual({ label: "enterprise", p: 0.191 });
  });

  it("keep a column's suffix when no known class matches it", () => {
    expect(probaBars(["proba_Gold_tier"], [0.5], ["Silver tier"], null)).toEqual([
      { label: "Gold_tier", p: 0.5 },
    ]);
  });

  it("name a shared column after the later class, whose probability the scorer kept", () => {
    expect(probaBars(["proba_a_b"], [0.4], ["a b", "a-b"], "a b")).toEqual([
      { label: "a-b", p: 0.4 },
    ]);
  });

  it("read nothing from a row that is missing", () => {
    expect(probaBars(["proba_free"], null, ["free"], null)).toEqual([{ label: "free", p: 0 }]);
  });
});

describe("Try it", () => {
  it("draws its bars from probaBars", () => {
    const panel = readFileSync("src/components/ml/PredictionsPanel.tsx", "utf8").replace(
      /\s+/g,
      " ",
    );
    expect(panel).toContain("? probaBars( result.columns, pred, trainedClasses(version.metrics),");
    expect(panel).not.toContain("label: c.slice(6)");
  });
});
