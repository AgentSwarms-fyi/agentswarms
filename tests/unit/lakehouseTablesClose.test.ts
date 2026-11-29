// R562: the tables a user may read (the ML wizard's source picker, Data Prep's
// palette, the Feature views list) are read on an engine connection that was
// never closed, unlike every other caller's. It is closed now, also when the
// read fails.
import { beforeEach, describe, expect, it, vi } from "vitest";

const closeSync = vi.fn();
let fail = false;

vi.mock("@/utils/lakehouse/core.server", () => ({
  lakehouseEnabled: () => true,
  accessibleSchemas: async () => [{ name: "analytics", user_id: "u1" }],
  lakehouseConnection: async () => ({
    run: async () => {
      if (fail) throw new Error("engine went away");
      return {
        getRows: () => [
          ["analytics", "orders", "order_id", "BIGINT"],
          ["analytics", "orders", "amount", "DOUBLE"],
        ],
      };
    },
    closeSync,
  }),
}));

const { listLakehouseTablesForUser } = await import("@/utils/lakehouse/tables.server");

describe("listLakehouseTablesForUser", () => {
  beforeEach(() => {
    closeSync.mockClear();
    fail = false;
  });

  it("closes its connection once it has the columns", async () => {
    const out = await listLakehouseTablesForUser("u1");
    expect(out.tables).toEqual([
      {
        schema: "analytics",
        table: "orders",
        columns: [
          { name: "order_id", type: "BIGINT" },
          { name: "amount", type: "DOUBLE" },
        ],
      },
    ]);
    expect(closeSync).toHaveBeenCalledTimes(1);
  });

  it("closes it when the read fails too", async () => {
    fail = true;
    await expect(listLakehouseTablesForUser("u1")).rejects.toThrow("engine went away");
    expect(closeSync).toHaveBeenCalledTimes(1);
  });
});
