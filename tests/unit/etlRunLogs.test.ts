// R607: an ETL run's log tells each attempt's story once. Found running the
// "Incremental load with watermark" sample on 8080 for the ETL tutorial: both
// runs' logs opened with "[etl] installing 5 package(s)" twice, because the
// live stream left the attempt's partial output in the log and the end of the
// attempt appended the full output to it. A retried run lost its earlier
// attempts to the same stream. And Run now with the Runs tab open did not
// show the run it started.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { attemptMark, logsBeforeAttempt, logsWithAttempt } from "@/utils/etl/runLogs";

const CAP = 200_000;
const INSTALL = "[etl] installing 5 package(s)\n";
const FIRST = `${INSTALL}[etl] {"rows_loaded": 308, "previous_watermark": "1970-01-01T00:00:00Z", "new_watermark": "2026-08-27T22:34:00Z", "source_rows_seen": 308}\n`;
const count = (text: string, part: string) => text.split(part).length - 1;
const failed = (n: number, why: string) =>
  `\n\n===== attempt ${n} failed at 2026-12-05T09:00:0${n}.000Z =====\n${why}\n`;

describe("one attempt", () => {
  it("a streamed run's opening line is in its log once", () => {
    // What 8080 stored: the partial, then the full output appended to it.
    const before = `${INSTALL}\n${FIRST}`;
    expect(count(before, INSTALL)).toBe(2);

    let logs: string | null = null;
    logs = logsWithAttempt(logs, 1, INSTALL, CAP); // the stream's tick
    logs = logsWithAttempt(logs, 1, FIRST, CAP); // the result
    expect(logs).toBe(FIRST);
    expect(count(logs, INSTALL)).toBe(1);
  });

  it("each tick replaces the one before it", () => {
    let logs = logsWithAttempt(null, 1, "a\n", CAP);
    logs = logsWithAttempt(logs, 1, "a\nb\n", CAP);
    expect(logs).toBe("a\nb\n");
    expect(logsWithAttempt(logs, 1, "a\nb\nc\n", CAP)).toBe("a\nb\nc\n");
  });

  it("a failed first attempt keeps its output once, then its header", () => {
    const logs = logsWithAttempt(INSTALL, 1, FIRST, CAP, failed(1, "boom"));
    expect(logs).toBe(FIRST + failed(1, "boom"));
  });

  it("attempt 1 has nothing before it: whatever the log holds is its own tail", () => {
    expect(logsBeforeAttempt("anything at all", 1)).toBe("");
    expect(logsBeforeAttempt(null, 1)).toBe("");
    expect(attemptMark(1)).toBe("");
  });
});

describe("a retried run", () => {
  const out1 = "attempt one says hello\nTraceback: boom\n";
  const out2 = "attempt two says hello\n";
  const full2 = `${out2}[etl] {"rows_loaded": 0}\n`;

  it("keeps attempt 1's output and header while attempt 2 streams, and after it ends", () => {
    let logs = logsWithAttempt("attempt one says hello\n", 1, out1, CAP, failed(1, "boom"));
    // Attempt 2 streams twice, then succeeds.
    logs = logsWithAttempt(logs, 2, out2, CAP);
    expect(logs).toBe(`${out1}${failed(1, "boom")}${attemptMark(2)}${out2}`);
    logs = logsWithAttempt(logs, 2, `${out2}more\n`, CAP);
    logs = logsWithAttempt(logs, 2, full2, CAP);
    expect(logs).toBe(`${out1}${failed(1, "boom")}\n\n===== attempt 2 =====\n${full2}`);
    for (const once of [out1, "attempt 1 failed", "===== attempt 2 =====", out2])
      expect(count(logs, once), once).toBe(1);
  });

  it("an attempt that never started adds its header and no mark", () => {
    const after1 = out1 + failed(1, "boom");
    const after2 = logsWithAttempt(after1, 2, "", CAP, failed(2, "runtime down"));
    expect(after2).toBe(after1 + failed(2, "runtime down"));
    expect(after2).not.toContain(attemptMark(2));
    // Attempt 3 then streams after both.
    expect(logsWithAttempt(after2, 3, "three\n", CAP)).toBe(`${after2}${attemptMark(3)}three\n`);
  });

  it("output that prints the mark's own line does not move the attempt's start", () => {
    const echo = `starting${attemptMark(2)}still attempt two\n`;
    let logs = logsWithAttempt(`${out1}${failed(1, "boom")}`, 2, echo, CAP);
    logs = logsWithAttempt(logs, 2, `${echo}done\n`, CAP);
    expect(logs).toBe(`${out1}${failed(1, "boom")}${attemptMark(2)}${echo}done\n`);
    expect(count(logs, "starting")).toBe(1);
  });

  it("an earlier attempt's mark does not stand for a later attempt's start", () => {
    const logs = `${out1}${failed(1, "x")}${attemptMark(2)}two\n${failed(2, "y")}`;
    expect(logsBeforeAttempt(logs, 3)).toBe(logs);
    expect(logsBeforeAttempt(logs, 2)).toBe(`${out1}${failed(1, "x")}`);
  });
});

describe("the size cap", () => {
  it("cuts earlier attempts first and keeps the running attempt whole", () => {
    const earlier = `${"e".repeat(80)}${failed(1, "x")}`;
    const logs = logsWithAttempt(earlier, 2, "n".repeat(50), 100);
    expect(logs.length).toBe(100);
    expect(logs.endsWith(`${attemptMark(2)}${"n".repeat(50)}`)).toBe(true);
  });

  it("an attempt longer than the cap keeps its mark, so the next tick still replaces it", () => {
    const big = "x".repeat(150);
    const once = logsWithAttempt("earlier\n", 2, big, 100);
    expect(once.length).toBe(100);
    expect(once.startsWith(attemptMark(2))).toBe(true);
    const twice = logsWithAttempt(once, 2, `${big}y`, 100);
    expect(twice.length).toBe(100);
    expect(twice.startsWith(attemptMark(2))).toBe(true);
    expect(twice.endsWith("xy")).toBe(true);
  });

  it("a failure header is never cut for the output before it", () => {
    const header = failed(1, "boom");
    const logs = logsWithAttempt(null, 1, "o".repeat(500), 120, header);
    expect(logs.length).toBe(120);
    expect(logs.endsWith(header)).toBe(true);
  });

  it("a header longer than the cap is kept from its end", () => {
    expect(logsWithAttempt("before", 2, "out", 10, "0123456789abc")).toBe("3456789abc");
  });

  it("the stored cap holds for every writer", () => {
    const logs = logsWithAttempt("p".repeat(CAP), 3, "q".repeat(CAP), CAP, failed(3, "z"));
    expect(logs.length).toBe(CAP);
  });
});

describe("the writers", () => {
  const SRC = readFileSync("src/utils/etl/service.server.ts", "utf8");
  const body = (start: string) => {
    const from = SRC.indexOf(start);
    expect(from, start).toBeGreaterThan(-1);
    const fn = SRC.slice(from);
    return fn.slice(0, fn.indexOf("\n}\n"));
  };

  it("the live stream replaces only the running attempt's part", () => {
    const fn = body("export async function appendPartialLogs");
    expect(fn).toContain('.select("id, pipeline_id, status, logs, attempt")');
    expect(fn).toMatch(/logsWithAttempt\(\s*run\.logs,\s*run\.attempt \?\? 1,/);
    expect(fn).not.toMatch(/update\(\{ logs: scrubSecrets/);
  });

  it("a finished attempt replaces its own tail, whether it succeeded or failed", () => {
    const fin = body("export async function finalizeEtlRun");
    expect(fin).toContain('.select("id, pipeline_id, user_id, status, logs, attempt")');
    expect(fin).toContain(
      "const logs = logsWithAttempt(run.logs, run.attempt ?? 1, attemptLogs, LOG_CAP);",
    );
    expect(fin).not.toContain("priorLogs");
    // The failed attempt's output goes as it is; the old call put a newline
    // in front of it, now the header's job.
    expect(fin).toMatch(/error \?\? "The run ended with an error\.",\s*attemptLogs,?\s*\);/);
    const fail = body("async function failOrRetry(");
    expect(fail).toContain(
      "const logs = logsWithAttempt(run.logs, run.attempt ?? 1, attemptLogs, LOG_CAP, attemptHeader);",
    );
    expect(fail).not.toContain("extraLogs");
  });
});

describe("Run now with the Runs tab open", () => {
  const page = readFileSync("src/routes/_authenticated/etl.tsx", "utf8");

  it("reloads the list, so the run it started shows", () => {
    expect(page).toMatch(
      /toast\.success\("Run started"\);\s*setRunsStarted\(\(n\) => n \+ 1\);\s*setTab\("runs"\);/,
    );
    expect(page).toContain("<RunsTab pipelineId={p.id} runsStarted={runsStarted} />");
    expect(page).toMatch(/void load\(\);\s*\}, \[load, runsStarted\]\);/);
  });
});

describe("a run that loaded one row", () => {
  const page = readFileSync("src/routes/_authenticated/etl.tsx", "utf8");
  // The page's own helper, run as written (a route file exports only its route).
  const body = /function countOf\(n: number, noun: string\): string \{([\s\S]*?)\n\}/.exec(
    page,
  )?.[1];
  const countOf = new Function("n", "noun", body ?? "throw new Error('countOf not found')") as (
    n: number,
    noun: string,
  ) => string;

  it("says 1 row, not 1 rows (found on 8080: the tutorial's one new order)", () => {
    expect(countOf(1, "row")).toBe("1 row");
    expect(countOf(0, "row")).toBe("0 rows");
    expect(countOf(308, "row")).toBe("308 rows");
    expect(countOf(1, "tick")).toBe("1 tick");
  });

  it("every count on the page goes through it", () => {
    expect(page).not.toMatch(/toLocaleString\(\)\} rows/);
    expect(page).not.toMatch(/\b(row|tick|target)\(s\)/);
    expect(page).toContain('countOf(metrics.rows_loaded, "row")');
    expect(page).toContain('countOf(r.rows_loaded, "row")');
  });
});
