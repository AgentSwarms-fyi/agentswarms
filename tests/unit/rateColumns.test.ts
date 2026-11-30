// R570: a rate the name alone cannot tell from an amount is read from its values.
//
// FOUND IN R569's UI test: Explore data on the sales sample's "Largest orders"
// totalled DISCOUNT 162.68, the sum of 0 to 0.8 off each order line. The table
// skipped columns named as rates (rate, ratio, pct, share, margin), and
// "discount" names $20 off as often as 20% off. The same sum reached the AI's
// facts ("total=162.68"), a pivot's cells, and a ranked narrative's members.
//
// FOUND writing this: R569 counted `num` as an id, and the samples write a
// yes/no as a number under it. `Exited Num` sums to the leavers.
//
// FOUND IN R570's UI test: the People sample's monthly table totalled
// ATTRITION PCT to 110.6. The rate words were matched between underscores
// only, and the samples name "Attrition Pct", "On Time Pct", "Damage Pct" and
// "Avg Transit Days" with spaces.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WidgetDataTable } from "@/components/bi/BiDataTable";
import { describeResultFacts } from "@/lib/biAgent";
import { isPreAggregated, namesARate, namesNotAnAmount, rateColumns } from "@/lib/biColumnKinds";
import { computeInsight, measureKindFor } from "@/lib/biInsights";
import { buildPivot, pivotTotalKind } from "@/lib/biPivot";

describe("a name that allows a rate", () => {
  it.each([
    "discount",
    "Discount",
    "DISCOUNT",
    "line_discount",
    "salesTax",
    "vat",
    "commission",
    "customer_churn",
    "conversion",
    "crop_yield",
    "revenue_growth",
    "return",
    "roi",
    "model_accuracy",
  ])("%s", (name) => {
    expect(namesARate(name)).toBe(true);
  });

  it.each([
    "discounts",
    "taxes",
    "discount_amount",
    "discount_code",
    "sales",
    "profit",
    "weight_kg",
    "returns",
    "growth_target",
  ])("not %s", (name) => {
    expect(namesARate(name)).toBe(false);
  });
});

describe("the columns that hold rates", () => {
  const cols = (rows: Record<string, unknown>[], c: string[]) => [...rateColumns(rows, c)].sort();

  it("are named as one and hold fractions", () => {
    const rows = [
      { discount: 0.2, tax: 0.08, sales: 0.5 },
      { discount: 0, tax: 0.08, sales: 0.25 },
    ];
    // sales holds fractions too, and its name says amount.
    expect(cols(rows, ["discount", "tax", "sales"])).toEqual(["discount", "tax"]);
  });

  it("are not a discount in money", () => {
    expect(cols([{ discount: 20 }, { discount: 0.5 }], ["discount"])).toEqual([]);
    expect(cols([{ discount: 20 }, { discount: 5 }], ["discount"])).toEqual([]);
  });

  it("read a change that falls as well as rises", () => {
    expect(cols([{ growth: -0.12 }, { growth: 0.3 }], ["growth"])).toEqual(["growth"]);
  });

  it("say nothing of a column of zeros and ones", () => {
    // No discounts given, or a yes/no: neither is a rate by its values.
    expect(cols([{ discount: 0 }, { discount: 0 }], ["discount"])).toEqual([]);
    expect(cols([{ conversion: 1 }, { conversion: 0 }], ["conversion"])).toEqual([]);
  });

  it("read text numbers and skip blanks", () => {
    const rows = [{ discount: "0.15" }, { discount: null }, { discount: "" }, { discount: "0.3" }];
    expect(cols(rows, ["discount"])).toEqual(["discount"]);
  });

  it("need rows to say so", () => {
    expect(cols([], ["discount"])).toEqual([]);
  });
});

// Order lines in the shape of saas_sales.
const lines = [
  {
    Product: "FinanceHub",
    Region: "EMEA",
    Sales: 731.94,
    Quantity: 3,
    Discount: 0,
    Profit: 219.58,
  },
  { Product: "FinanceHub", Region: "AMER", Sales: 14.62, Quantity: 2, Discount: 0.2, Profit: 6.87 },
  {
    Product: "Site Analytics",
    Region: "EMEA",
    Sales: 957.58,
    Quantity: 5,
    Discount: 0.45,
    Profit: -383.03,
  },
  {
    Product: "Site Analytics",
    Region: "EMEA",
    Sales: 22.37,
    Quantity: 2,
    Discount: 0.2,
    Profit: 2.52,
  },
];
const cols = Object.keys(lines[0]);

const footOf = (html: string) => {
  const foot = html.slice(html.indexOf("<tfoot"), html.indexOf("</tfoot>"));
  return [...foot.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
};
const totals = (columns: string[], rows: Record<string, unknown>[]) => {
  const foot = footOf(renderToStaticMarkup(createElement(WidgetDataTable, { columns, rows })));
  return (c: string) => foot[columns.indexOf(c)];
};

describe("a table's totals row", () => {
  it("leaves the discount rate blank and adds up the amounts", () => {
    const at = totals(cols, lines);
    expect(at("Discount")).toBe("");
    expect(at("Quantity")).toBe("12");
    expect(at("Sales")).toBe("1.7k");
    expect(at("Profit")).toBe("-154.06");
    // 0.85 is what the rates summed to.
    expect(
      footOf(renderToStaticMarkup(createElement(WidgetDataTable, { columns: cols, rows: lines }))),
    ).not.toContain("0.85");
  });

  it("adds up a discount given in money", () => {
    const at = totals(
      ["order", "discount"],
      [
        { order: "A", discount: 20 },
        { order: "B", discount: 12.5 },
      ],
    );
    expect(at("discount")).toBe("32.5");
  });

  it("adds up a yes/no written as a number: the leavers", () => {
    // hr_roster: Exited Num is 1 for each employee who left.
    expect(namesNotAnAmount("Exited Num")).toBe(false);
    expect(namesNotAnAmount("on_time_num")).toBe(false);
    const at = totals(
      ["Employee", "Exited Num"],
      [
        { Employee: "a", "Exited Num": 1 },
        { Employee: "b", "Exited Num": 0 },
        { Employee: "c", "Exited Num": 1 },
      ],
    );
    expect(at("Exited Num")).toBe("2");
  });
});

describe("the AI's facts", () => {
  const result = (rows: Record<string, unknown>[]) =>
    ({ columns: Object.keys(rows[0]), rows, row_count: rows.length }) as never;

  it("give a rate's average and say why there is no total", () => {
    const facts = describeResultFacts(result(lines));
    const discount = facts.split("\n").find((l) => l.startsWith("Discount:")) ?? "";
    expect(discount).toContain("avg=0.21");
    expect(discount).not.toContain("total=");
    expect(discount).toMatch(/sum omitted — adding up a rate/);
    expect(facts.split("\n").find((l) => l.startsWith("Sales:"))).toContain("total=1726.51");
  });

  it("total a discount given in money", () => {
    const facts = describeResultFacts(
      result([
        { order: "A", discount: 20 },
        { order: "B", discount: 12.5 },
      ]),
    );
    expect(facts).toContain("discount: total=32.5");
  });
});

describe("a pivot", () => {
  const pv = buildPivot(lines, {
    rowField: "Product",
    colField: "Region",
    valueField: "Discount",
    extraMeasures: ["Sales"],
  });

  it("does not add up a rate where several rows meet", () => {
    // Two Site Analytics lines in EMEA, 0.45 and 0.2 off.
    expect(pv.cell("Site Analytics", "EMEA", "Discount")).toBeNull();
    expect(pv.rowTotal("FinanceHub", "Discount")).toBeNull();
    expect(pv.grand("Discount")).toBeNull();
    // One row is its own value.
    expect(pv.cell("FinanceHub", "AMER", "Discount")).toBe(0.2);
  });

  it("still adds up the amounts beside it", () => {
    expect(pv.cell("Site Analytics", "EMEA", "Sales")).toBeCloseTo(979.95, 2);
    expect(pv.grand("Sales")).toBeCloseTo(1726.51, 2);
  });
});

describe("a ranked narrative", () => {
  const f = { value: (n: number) => n.toFixed(3) };
  const spec = { kind: "top" as const, valueField: "Discount", categoryField: "Product", topN: 2 };

  it("ranks by the average rate, with no share of a total", () => {
    expect(measureKindFor(spec, f, lines)).toBe("average");
    const r = computeInsight(spec, lines, f);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const items = (r.items ?? []).map((p) => p.map((x) => x.text).join(""));
    // Site Analytics: (0.45 + 0.2) / 2; FinanceHub: (0 + 0.2) / 2.
    expect(items).toEqual(["Site Analytics 0.325", "FinanceHub 0.100"]);
    expect(r.tokens.total).toBe("0.213");
  });

  it("adds up a discount given in money", () => {
    const money = lines.map((l) => ({ ...l, Discount: l.Discount * 100 }));
    expect(measureKindFor(spec, f, money)).toBe("sum");
  });

  it("keeps its name-only reading without rows", () => {
    expect(measureKindFor(spec, f)).toBe("sum");
    expect(measureKindFor({ ...spec, valueField: "discount_rate" }, f)).toBe("average");
  });

  it("lets the author's choice win", () => {
    expect(measureKindFor({ ...spec, measureIs: "sum" }, f, lines)).toBe("sum");
  });
});

describe("a rate named with spaces or in camelCase", () => {
  it.each([
    "Attrition Pct",
    "ATTRITION PCT",
    "On Time Pct",
    "Damage Pct",
    "Avg Transit Days",
    "onTimePct",
    "avgElo",
    "Revenue per Employee",
    "Market Share",
    "attrition_pct",
  ])("%s is not added up", (name) => {
    expect(isPreAggregated(name)).toBe(true);
  });

  it.each(["Freight Cost", "Shipments", "Exited Num", "Tenure Months", "Coverage", "Percentile"])(
    "%s still is",
    (name) => {
      expect(isPreAggregated(name)).toBe(false);
    },
  );

  // Rows in the shape of supply_carrier_scorecard.
  const carriers = [
    {
      Carrier: "Northwind",
      Shipments: 8,
      "On Time Pct": 87.5,
      "Avg Transit Days": 4.2,
      "Freight Cost": 12040,
    },
    {
      Carrier: "Blue Ridge",
      Shipments: 5,
      "On Time Pct": 60,
      "Avg Transit Days": 6.8,
      "Freight Cost": 9310,
    },
  ];
  const carrierCols = Object.keys(carriers[0]);

  it("gets no total in a table", () => {
    const at = totals(carrierCols, carriers);
    expect(at("On Time Pct")).toBe("");
    expect(at("Avg Transit Days")).toBe("");
    expect(at("Shipments")).toBe("13");
    expect(at("Freight Cost")).toBe("21.4k");
  });

  it("gets no total in a pivot", () => {
    expect(pivotTotalKind("Attrition Pct")).toBe("none");
    expect(pivotTotalKind("onTimePct")).toBe("none");
    expect(pivotTotalKind("Freight Cost")).toBe("sum");
  });

  it("gets an average in the AI's facts", () => {
    const facts = describeResultFacts({
      columns: carrierCols,
      rows: carriers,
      row_count: carriers.length,
    } as never);
    const onTime = facts.split("\n").find((l) => l.startsWith("On Time Pct:")) ?? "";
    expect(onTime).toContain("avg=73.75");
    expect(onTime).not.toContain("total=");
    expect(facts.split("\n").find((l) => l.startsWith("Shipments:"))).toContain("total=13");
  });

  it("is ranked by its average in a narrative", () => {
    const f = { value: (n: number) => String(n) };
    const spec = { kind: "top" as const, valueField: "Attrition Pct", categoryField: "Dept" };
    expect(measureKindFor(spec, f)).toBe("average");
  });
});
