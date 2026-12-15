// Agent Chat's Sample / Full data switch, for a Visual BI chart's rows.
//
// FOUND WRITING THE COMPOSER DOCS (2026-12-15): Sample is the dashboards'
// snapshot cap (PUBLIC_BI_SNAPSHOT_ROWS_CAP, 500 by default, up to 100,000)
// and Full was a fixed 50,000, so an install that raised the cap past 50,000
// gave Full fewer rows than Sample.
import { describe, expect, it, vi } from "vitest";

const cap = vi.hoisted(() => ({ rows: 500 }));
vi.mock("@/lib/biDashboards", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/biDashboards")>()),
  widgetRowCap: () => cap.rows,
}));

import { FULL_SCOPE_ROWS, scopeRowCap } from "@/lib/chatBi";

describe("Full data is never fewer rows than Sample", () => {
  it("with the default cap: Sample 500, Full 50,000", () => {
    cap.rows = 500;
    expect(scopeRowCap("sample")).toBe(500);
    expect(scopeRowCap("full")).toBe(FULL_SCOPE_ROWS);
    expect(FULL_SCOPE_ROWS).toBe(50_000);
  });

  it("with the cap raised past 50,000: Full follows it", () => {
    cap.rows = 100_000;
    expect(scopeRowCap("sample")).toBe(100_000);
    expect(scopeRowCap("full")).toBe(100_000);
  });
});
