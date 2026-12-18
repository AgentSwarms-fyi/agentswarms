// R642: a link to a swarm run says when the run is gone.
//
// FOUND ON 8080: every evaluation result from 30 September carried a run id
// whose run the old 30-day purge had removed, and "Open trace" opened a page
// that said only "Run not found." Swarm Traces itself promised "runs are
// deleted after 30 days", which stopped being true when that purge went: runs
// are kept until an admin's trace retention removes them.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  RUN_ID_CHUNK,
  RUN_NOT_KEPT_TEXT,
  SWARM_TRACES_DESCRIPTION,
  runsNoLongerKept,
  type RunIdReader,
} from "@/lib/swarmRunsKept";

const read = (p: string) => readFileSync(p, "utf8");
const flat = (s: string) =>
  s
    .replace(/\{" "\}/g, " ")
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ");

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** A reader over a fixed set of kept ids, recording every chunk it was asked. */
function keptReader(kept: string[], failChunk?: number) {
  const asked: string[][] = [];
  const reader: RunIdReader = async (ids) => {
    asked.push(ids);
    if (failChunk !== undefined && asked.length - 1 === failChunk) {
      return { data: null, error: { message: "permission denied" } };
    }
    return { data: ids.filter((x) => kept.includes(x)).map((x) => ({ id: x })), error: null };
  };
  return { reader, asked };
}

describe("runsNoLongerKept", () => {
  it("names the runs that are gone and settles every id it read", async () => {
    const { reader } = keptReader([id(1), id(3)]);
    const { gone, settled } = await runsNoLongerKept([id(1), id(2), id(3), id(4)], reader);
    expect([...gone].sort()).toEqual([id(2), id(4)]);
    expect(settled.size).toBe(4);
  });

  it("asks once per id, however often a result repeats it", async () => {
    const { reader, asked } = keptReader([]);
    await runsNoLongerKept([id(1), id(1), "", id(2)], reader);
    expect(asked).toEqual([[id(1), id(2)]]);
  });

  it("reads in chunks so the request stays short", async () => {
    const ids = Array.from({ length: RUN_ID_CHUNK * 2 + 5 }, (_, i) => id(i));
    const { reader, asked } = keptReader(ids);
    const { gone, settled } = await runsNoLongerKept(ids, reader);
    expect(asked.map((c) => c.length)).toEqual([RUN_ID_CHUNK, RUN_ID_CHUNK, 5]);
    expect(gone.size).toBe(0);
    expect(settled.size).toBe(ids.length);
  });

  it("a failed read calls nothing gone and leaves its ids unsettled", async () => {
    const ids = Array.from({ length: RUN_ID_CHUNK + 3 }, (_, i) => id(i));
    const { reader } = keptReader([], 0);
    const { gone, settled } = await runsNoLongerKept(ids, reader);
    // The first chunk failed: none of its ids may read as gone.
    for (const x of ids.slice(0, RUN_ID_CHUNK)) {
      expect(gone.has(x)).toBe(false);
      expect(settled.has(x)).toBe(false);
    }
    expect([...gone].sort()).toEqual(ids.slice(RUN_ID_CHUNK).sort());
  });

  it("no ids, no read", async () => {
    const { reader, asked } = keptReader([]);
    const { gone } = await runsNoLongerKept([], reader);
    expect(asked).toEqual([]);
    expect(gone.size).toBe(0);
  });
});

describe("the pages", () => {
  const list = read("src/routes/_authenticated/analytics_.observability.tsx");
  const detail = read("src/routes/_authenticated/analytics_.observability.$runId.tsx");
  const evals = read("src/routes/_authenticated/evaluations.tsx");

  it("Swarm Traces no longer promises deletion after 30 days", () => {
    expect(list).not.toMatch(/deleted after 30 days/);
    expect(list).toContain("description={SWARM_TRACES_DESCRIPTION}");
    expect(SWARM_TRACES_DESCRIPTION).toMatch(/trace retention an admin sets/);
    expect(SWARM_TRACES_DESCRIPTION).not.toMatch(/30 days/);
  });

  it("the run page says why a run can be missing, with a way back", () => {
    expect(detail).not.toMatch(/"Run not found\."/);
    expect(detail).toContain("RUN_NOT_KEPT_TEXT");
    expect(RUN_NOT_KEPT_TEXT).toMatch(/trace retention an admin sets/);
    expect(RUN_NOT_KEPT_TEXT).toMatch(/another account/);
    const at = detail.indexOf("if (!run)");
    const notFound = detail.slice(at, detail.indexOf("RUN_NOT_KEPT_TEXT", at));
    expect(notFound).toContain('to="/analytics/observability"');
  });

  it("an evaluation result offers its trace only while the run is kept", () => {
    expect(evals).toContain("runsNoLongerKept(");
    expect(evals).toMatch(/\.from\("swarm_runs"\)\.select\("id"\)\.in\("id", ids\)/);
    expect(evals).toMatch(/goneRuns\.has\(r\.swarm_run_id\) && \(/);
    expect(evals).toMatch(/!goneRuns\.has\(r\.swarm_run_id\) && \(\s*<Link/);
    expect(flat(evals)).toContain("This case's trace is no longer kept.");
  });
});

describe("the docs", () => {
  it("say what the list holds and what removes a run", () => {
    const d = flat(read("src/routes/docs.debugging.tsx"));
    expect(d).toContain("The list holds your runs from the last 30 days");
    // Since 20261222000000 runs are kept 7 days by default, set in one place.
    expect(d).toContain("Admin → IAM → Settings → Data retention");
    expect(d).toContain("are removed only by retention: 7 days by default");
  });

  it("say what an evaluation result shows once its run is gone", () => {
    const d = flat(read("src/routes/docs.swarms_.running.tsx"));
    expect(d).toContain("This case's trace is no longer kept");
  });

  it("agree with the retention default the analytics page documents", () => {
    const d = flat(read("src/routes/docs.analytics.tsx"));
    expect(d).toMatch(/"Traces and runs", "AI calls, and swarm runs with their steps\.", "7 days"/);
    // Query history has its own rule since 20261231010000: 7 days, up to 90.
    expect(d).toMatch(/"Query history", "Every query run, [^"]*", "7 days", "1 – 90 days"/);
  });
});
