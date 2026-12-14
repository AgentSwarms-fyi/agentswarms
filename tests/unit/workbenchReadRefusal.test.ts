// The in-browser Workbench refuses anything but one read with the shared
// guard's own reason (SQL round 1, UI test 2026-12-13).
//
// The guard (sqlSafety.ts) accepts FROM-first reads and, for a keyword used as
// a name, says to double-quote it. The Workbench ran that guard but threw its
// own fixed sentence, "Only read-only SELECT (or WITH … SELECT) queries are
// allowed in the playground", which named neither and used a word the page
// does not. The engine itself is never reached for a refused statement.
import { beforeEach, describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({ ran: [] as string[] }));

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/lib/browserDuckdb", () => ({
  dropBrowserTable: vi.fn(),
  isBrowserTableRegistered: () => true,
  prewarmBrowserEngine: vi.fn(),
  registerBrowserTables: vi.fn(),
  runBrowserSql: async (sql: string) => {
    engine.ran.push(sql);
    return { columns: ["n"], rows: [{ n: 1 }] };
  },
}));

const { runQuery, runQueryUnlimited } = await import("@/lib/sqlEngine");

beforeEach(() => {
  engine.ran = [];
});

describe("a refused statement", () => {
  it("says which keyword it found and how to use it as a name", async () => {
    await expect(runQuery("SELECT race, round AS update FROM gp_schedule LIMIT 2")).rejects.toThrow(
      /found "UPDATE"\. A column with that name goes in double quotes: "update"\./,
    );
    await expect(runQueryUnlimited("DELETE FROM gp_schedule", 10)).rejects.toThrow(
      /Only read-only queries/,
    );
    expect(engine.ran).toEqual([]);
  });

  it("no longer talks about a playground", async () => {
    const message = await runQuery("DROP TABLE gp_schedule").catch((e: Error) => e.message);
    expect(message).not.toMatch(/playground/i);
  });
});

describe("a read", () => {
  it("runs, FROM-first included", async () => {
    await runQuery("SELECT 1 AS n");
    await runQuery("FROM gp_schedule SELECT round LIMIT 3");
    expect(engine.ran).toHaveLength(2);
  });
});
