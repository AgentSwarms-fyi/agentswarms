// The notebook pages ask the server whether a kernel can start.
//
// FOUND BY TESTERS on AWS, where the deployment sets NOTEBOOK_RUNTIME_ENABLED:
// the pages read the saved switch, which the environment wins over, and every
// notebook said "Server runtime required" beside a preflight that passed.
import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

describe("whether notebooks can run", () => {
  it("no page reads the saved switch for itself", () => {
    const dir = "src/routes/_authenticated";
    const pages = readdirSync(dir).filter((f) => f.startsWith("notebooks") && f.endsWith(".tsx"));
    expect(pages.length).toBeGreaterThanOrEqual(3);
    const asking = pages.filter((f) =>
      readFileSync(`${dir}/${f}`, "utf8").includes("useRuntimeAvailable()"),
    );
    expect(asking).toHaveLength(3);
    for (const f of pages)
      expect(readFileSync(`${dir}/${f}`, "utf8"), f).not.toContain("server_runtime_enabled");
  });

  it("the answer is the one a kernel start uses", () => {
    const fn = readFileSync("src/utils/notebookRuntime/availability.functions.ts", "utf8");
    expect(fn).toContain("(await getRuntimeSettings()).enabled");
    expect(fn).toContain("requireSupabaseAuth");
  });
});
