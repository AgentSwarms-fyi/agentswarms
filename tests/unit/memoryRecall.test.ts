// What an agent remembered for a turn (src/lib/memoryRecall.ts).
//
// /api/chat says it in `event: memory_used` as { recalled, summaryUsed }; Agent
// Chat read { items, summary_used }, so its "Memory: N items recalled" chip never
// showed. Both sides are pinned here: the route's payload, and the page reading
// that payload through memoryRecallFrom.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { memoryRecallFrom } from "@/lib/memoryRecall";

const ROUTE = readFileSync("src/routes/api/chat.ts", "utf8");
const PAGE = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");

describe("the memory_used event", () => {
  it("is sent with the route's own field names", () => {
    const fn = ROUTE.slice(ROUTE.indexOf("function withMemoryUsedPreamble("));
    const body = fn.slice(0, fn.indexOf("\n}\n"));
    expect(body).toMatch(
      /const payload = \{\s*recalled: recalled\.map\(\(r\) => \(\{ id: r\.id, kind: r\.kind, content: r\.content \}\)\),\s*summaryUsed,\s*\};/,
    );
    expect(body).toContain("event: memory_used");
  });

  it("is read by Agent Chat in those names", () => {
    const branch = PAGE.slice(PAGE.indexOf('if (currentEvent === "memory_used") {'));
    const block = branch.slice(0, branch.indexOf("continue;"));
    expect(block).toContain("memoryRecallFrom(parsed)");
    expect(block).not.toMatch(/parsed\?\.items|summary_used/);
  });
});

describe("memoryRecallFrom", () => {
  it("gives the chip what the route sent", () => {
    const sent = {
      recalled: [
        { id: "m1", kind: "fact", content: "Prefers reports in EUR." },
        { id: "m2", kind: "preference", content: "Board meets on Thursdays." },
      ],
      summaryUsed: true,
    };
    expect(memoryRecallFrom(sent)).toEqual({ items: sent.recalled, summaryUsed: true });
  });

  it("keeps only items it can show, and says nothing was recalled otherwise", () => {
    expect(
      memoryRecallFrom({
        recalled: [{ id: "a", kind: "fact", content: "  " }, { kind: 3, content: "Kept." }, null],
        summaryUsed: "yes",
      }),
    ).toEqual({ items: [{ id: "", kind: "memory", content: "Kept." }], summaryUsed: false });
    // The names the page used to read are not the route's.
    expect(memoryRecallFrom({ items: [{ id: "x", content: "y" }], summary_used: true })).toEqual({
      items: [],
      summaryUsed: false,
    });
    expect(memoryRecallFrom(null)).toEqual({ items: [], summaryUsed: false });
  });
});
