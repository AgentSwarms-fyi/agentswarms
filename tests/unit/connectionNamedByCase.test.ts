// A connection named in another case is still that connection.
//
// FOUND BY TESTERS: "lakehouse" for "Lakehouse" answered "Warehouse connection
// not found" in three of the eleven questions that reached for it, and the
// agent told its user it could not see the data.
import { describe, expect, it } from "vitest";

import { matchName } from "@/lib/matchName";
import { loadWarehouseConnection } from "@/utils/warehouse/connections.server";

const OWNER = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
type Row = { id: string; name: string; user_id: string; is_active?: boolean };

function client(rows: Row[]) {
  const from = () => {
    const tests: ((r: Row) => boolean)[] = [];
    const hits = () => rows.filter((r) => tests.every((t) => t(r)));
    const q = {
      select: () => q,
      order: () => q,
      eq: (c: keyof Row, v: unknown) => {
        tests.push((r) => (c === "is_active" ? (r.is_active ?? true) : r[c]) === v);
        return q;
      },
      maybeSingle: async () => ({ data: hits()[0] ?? null, error: null }),
      then: (done: (v: unknown) => void) => done({ data: hits(), error: null }),
    };
    return q;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { from } as any;
}

// A row with no stored credentials stops right after it was found, by name.
const reached = (name: string) => new RegExp(`"${name}" has no stored credentials|is disabled`);

describe("loading a connection by name", () => {
  const rows: Row[] = [
    { id: "1", name: "Lakehouse", user_id: OWNER, is_active: true },
    { id: "2", name: "Sales", user_id: OWNER, is_active: true },
    { id: "3", name: "sales", user_id: OWNER, is_active: true },
    { id: "4", name: "Payroll", user_id: OTHER, is_active: true },
  ];
  const load = (name: string) => loadWarehouseConnection(client(rows), { name }, OWNER);

  it("finds the one that differs only by case or spaces", async () => {
    await expect(load("lakehouse")).rejects.toThrow(reached("Lakehouse"));
    await expect(load(" LAKEHOUSE ")).rejects.toThrow(reached("Lakehouse"));
  });

  it("takes the exact name first, and guesses between none", async () => {
    await expect(load("sales")).rejects.toThrow(reached("sales"));
    await expect(load("SALES")).rejects.toThrow(/not found: "SALES"/);
  });

  it("never reaches, or names, a connection that is not the caller's", async () => {
    const e = await load("payroll").catch((x: Error) => x.message);
    expect(e).toMatch(/not found: "payroll"\. The connections are "Lakehouse", "Sales", "sales"\./);
  });

  it("matchName: one entry or none", () => {
    expect(matchName([{ name: "A b" }], "a  B")?.name).toBe("A b");
    expect(matchName([{ name: "A" }, { name: "a" }], "a")?.name).toBe("a");
    expect(matchName([{ name: "X" }], "Y")).toBeNull();
  });
});
