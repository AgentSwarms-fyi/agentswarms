// The cell limit an admin saves is the one the gateway enforces (R645).
//
// FOUND IN R645. Admin → Developer runtime → Cell timeout saved
// notebook_runtime_settings.cell_timeout_seconds, and nothing read it to stop
// a cell: the gateway, which interrupts a cell's kernel, read
// NOTEBOOK_CELL_TIMEOUT_SECONDS alone, and Compose always passed that variable
// (`:-120`). Raising the field left every cell cut at 120 s.
//
// The resolver runs here for real against a fake settings read and clock.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import {
  CELL_TIMEOUT_CACHE_MS,
  DEFAULT_CELL_TIMEOUT_SECONDS,
  cellTimeoutResolver,
  positiveSeconds,
  runLimit,
  SETUP_LIMIT_SECONDS,
} from "../../services/notebook-gateway/cellTimeout.mjs";

const read = (p: string) => readFileSync(p, "utf8");

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("positiveSeconds", () => {
  it("takes whole seconds above zero and nothing else", () => {
    expect(positiveSeconds("600")).toBe(600);
    expect(positiveSeconds(" 90 ")).toBe(90);
    expect(positiveSeconds(45.9)).toBe(45);
    for (const v of [undefined, null, "", "  ", "abc", "0", "-5", 0]) {
      expect(positiveSeconds(v)).toBeNull();
    }
  });
});

describe("the cell limit the gateway enforces", () => {
  it("is the saved value when the variable is not set", async () => {
    const readSaved = vi.fn(async () => 600);
    const limit = cellTimeoutResolver({ env: {}, readSaved, now: clock().now });
    expect(await limit()).toEqual({ seconds: 600, source: "settings" });
    expect(readSaved).toHaveBeenCalledTimes(1);
  });

  it("is the variable when an operator sets it, and the saved value is never read", async () => {
    const readSaved = vi.fn(async () => 600);
    const limit = cellTimeoutResolver({
      env: { NOTEBOOK_CELL_TIMEOUT_SECONDS: "900" },
      readSaved,
      now: clock().now,
    });
    expect(await limit()).toEqual({ seconds: 900, source: "env" });
    expect(readSaved).not.toHaveBeenCalled();
  });

  it("treats an empty variable, as Compose now passes it, as not set", async () => {
    const limit = cellTimeoutResolver({
      env: { NOTEBOOK_CELL_TIMEOUT_SECONDS: "" },
      readSaved: async () => 300,
      now: clock().now,
    });
    expect(await limit()).toEqual({ seconds: 300, source: "settings" });
  });

  it("is 120 s with no settings row", async () => {
    const limit = cellTimeoutResolver({ env: {}, readSaved: async () => null, now: clock().now });
    expect(await limit()).toEqual({ seconds: DEFAULT_CELL_TIMEOUT_SECONDS, source: "default" });
    expect(DEFAULT_CELL_TIMEOUT_SECONDS).toBe(120);
  });

  it("reads the saved value at most once every 30 s, then picks up a change", async () => {
    let saved = 600;
    const readSaved = vi.fn(async () => saved);
    const c = clock();
    const limit = cellTimeoutResolver({ env: {}, readSaved, now: c.now });
    await limit();
    saved = 1200;
    c.advance(CELL_TIMEOUT_CACHE_MS - 1);
    expect((await limit()).seconds).toBe(600);
    expect(readSaved).toHaveBeenCalledTimes(1);
    c.advance(1);
    expect((await limit()).seconds).toBe(1200);
    expect(readSaved).toHaveBeenCalledTimes(2);
  });

  it("keeps the last value it had when the settings cannot be read, and says so", async () => {
    let fail = false;
    const onError = vi.fn();
    const c = clock();
    const limit = cellTimeoutResolver({
      env: {},
      readSaved: async () => {
        if (fail) throw new Error("settings read answered 503");
        return 600;
      },
      now: c.now,
      onError,
    });
    expect((await limit()).seconds).toBe(600);
    fail = true;
    c.advance(CELL_TIMEOUT_CACHE_MS);
    expect(await limit()).toEqual({ seconds: 600, source: "settings" });
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe("the gateway, Compose and the Admin page", () => {
  const gateway = read("services/notebook-gateway/index.mjs");

  it("uses the resolver, once per connection, for both the timer and the message", () => {
    expect(gateway).not.toMatch(/\bCELL_TIMEOUT\b/);
    expect(gateway).toContain("cellTimeoutResolver({");
    expect(gateway).toContain("notebook_runtime_settings?select=cell_timeout_seconds&id=eq.true");
    const connect = gateway.indexOf("const limit = await cellTimeout();");
    expect(connect).toBeGreaterThan(gateway.indexOf("[gateway] session ok"));
    expect(connect).toBeLessThan(gateway.indexOf('browser.on("message"'));
    // Each run's own limit: the cell limit, or the setup limit for the
    // Libraries cell (runLimit, below), which is derived from it.
    expect(gateway).toContain("const runFor = runLimit(limit,");
    expect(gateway).toContain("}, runFor.seconds * 1000);");
    expect(gateway).toContain(
      "Cell timed out after ${limit.seconds}s, the cell limit ${limitSource}.",
    );
  });

  it("is copied into the gateway image", () => {
    expect(read("services/notebook-gateway/Dockerfile")).toMatch(
      /^COPY index\.mjs kernels\.mjs cellTimeout\.mjs( \S+\.mjs)* \.\/$/m,
    );
  });

  it("is passed by Compose only when an operator sets it", () => {
    const compose = read("docker-compose.yml");
    expect(compose).toContain(
      "NOTEBOOK_CELL_TIMEOUT_SECONDS: ${NOTEBOOK_CELL_TIMEOUT_SECONDS:-}\n",
    );
    expect(compose).not.toContain("${NOTEBOOK_CELL_TIMEOUT_SECONDS:-120}");
  });

  it("is named on the Admin field when the server's variable overrides it", () => {
    const admin = read("src/utils/notebookRuntimeAdmin.functions.ts");
    expect(admin).toContain("cellTimeoutEnvSeconds: envCellTimeoutSeconds(),");
    const tab = read("src/components/admin/RuntimeTab.tsx");
    const field = tab.slice(tab.indexOf('label="Cell timeout (s)"'));
    expect(field.slice(0, 900)).toContain("state?.cellTimeoutEnvSeconds");
    expect(field.slice(0, 900)).toContain("which cells keep while it is set.");
  });

  it("no longer documents the saved value as separate from what the gateway enforces", () => {
    expect(read("docs/DEVELOPER_WORKSPACE_RUNTIME.md")).not.toContain(
      "They are separate values — change one in the admin UI",
    );
    expect(read(".env.example")).not.toContain("is a separate value read by the app");
  });
});

describe("the Libraries cell's setup limit (found on 8080: 93 s of cold imports)", () => {
  const cell = { seconds: 120, source: "default" };

  it("gives the first setup run of a connection the setup limit, not the cell limit", () => {
    const state = { setupUsed: false };
    expect(runLimit(cell, { setup: true }, state)).toEqual({
      seconds: SETUP_LIMIT_SECONDS,
      setup: true,
    });
    expect(SETUP_LIMIT_SECONDS).toBeGreaterThan(cell.seconds);
  });

  it("cannot be claimed again, or after a cell has run: the cell limit stays the admin's", () => {
    const again = { setupUsed: false };
    runLimit(cell, { setup: true }, again);
    expect(runLimit(cell, { setup: true }, again)).toEqual({ seconds: 120, setup: false });
    const late = { setupUsed: false };
    runLimit(cell, { setup: false }, late);
    expect(runLimit(cell, { setup: true }, late)).toEqual({ seconds: 120, setup: false });
  });

  it("keeps an admin's longer cell limit for setup too", () => {
    expect(
      runLimit({ seconds: 900, source: "settings" }, { setup: true }, { setupUsed: false }),
    ).toEqual({ seconds: 900, setup: true });
  });

  it("is asked for by the page for the Libraries cell, and used by the gateway's timer", () => {
    const page = read("src/routes/_authenticated/notebooks.py.$pyNotebookId.tsx");
    expect(page).toMatch(/rt\.run\(\s*libs\.source,[\s\S]{0,120}\{ setup: true \}/);
    const runtime = read("src/lib/serverRuntime.ts");
    expect(runtime).toContain("...(opts.setup ? { setup: true } : {})");
    const gateway = read("services/notebook-gateway/index.mjs");
    expect(gateway).toContain("runLimit(limit, { setup: m.setup === true }, setupState)");
    expect(gateway).toContain("}, runFor.seconds * 1000);");
  });
});
