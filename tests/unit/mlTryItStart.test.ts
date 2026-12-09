// R656: Try it started a numeric feature on String(median), so a median
// computed in floating point showed as 429.00880000000006.
import { describe, expect, it } from "vitest";

import { tidyNumber, tryItStartValue } from "@/lib/mlTryIt";
import type { MlFeatureSchemaEntry } from "@/utils/ml/types";

const f = (over: Partial<MlFeatureSchemaEntry>): MlFeatureSchemaEntry => ({
  name: "x",
  dtype: "numeric",
  role: "feature",
  ...over,
});

describe("tidyNumber", () => {
  it("drops floating-point noise", () => {
    expect(tidyNumber(429.00880000000006)).toBe("429.0088");
    expect(tidyNumber(0.1 + 0.2)).toBe("0.3");
  });

  it("keeps every digit a real value has", () => {
    expect(tidyNumber(1234567.891)).toBe("1234567.891");
    expect(tidyNumber(-42)).toBe("-42");
    expect(tidyNumber(0)).toBe("0");
    expect(tidyNumber(1e-7)).toBe("1e-7");
  });

  it("leaves non-finite values as they are", () => {
    expect(tidyNumber(Number.NaN)).toBe("NaN");
  });
});

describe("tryItStartValue", () => {
  const today = "2026-12-09";

  it("starts a number on its median, tidied, then its minimum, then 0", () => {
    expect(tryItStartValue(f({ median: 429.00880000000006 }), today)).toBe("429.0088");
    expect(tryItStartValue(f({ median: null, min: 3 }), today)).toBe("3");
    expect(tryItStartValue(f({}), today)).toBe("0");
  });

  it("starts the other kinds as before", () => {
    expect(tryItStartValue(f({ dtype: "categorical", categories: ["APAC", "EMEA"] }), today)).toBe(
      "APAC",
    );
    expect(tryItStartValue(f({ dtype: "categorical" }), today)).toBe("");
    expect(tryItStartValue(f({ dtype: "boolean" }), today)).toBe("true");
    expect(tryItStartValue(f({ dtype: "datetime" }), today)).toBe(today);
  });
});

describe("cellText (the Semantic Layer's query runner)", () => {
  it("tidies numbers and leaves the rest alone", async () => {
    const { cellText } = await import("@/lib/tidyNumber");
    expect(cellText(1043887.0149999963)).toBe("1043887.015");
    expect(cellText("EMEA")).toBe("EMEA");
    expect(cellText(null)).toBe("");
    expect(cellText(undefined)).toBe("");
    expect(cellText(true)).toBe("true");
  });
});
