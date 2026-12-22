// An analysis outlives the page it was asked on.
//
// FOUND BY THE TEST TEAM (2026-12-22): leaving the AI Analyst while it worked
// and coming back showed no question, no steps and no sign of the run.
import { readFileSync } from "node:fs";

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { AnalystTurn } from "@/lib/aiAnalyst";
import {
  analystRunOf,
  cutOffQuestion,
  forgetQuestion,
  startAnalystRun,
  useAnalystRun,
} from "@/lib/analystRuns";
import { closePage, renderHook, stubPage } from "../fixtures/renderHook";

const turn = (status: AnalystTurn["status"]) =>
  ({ question: "q", steps: [], status, at: "" }) as AnalystTurn;
const start = (analystId = "a") =>
  startAnalystRun("u", { analystId, threadId: "t1", question: "Which region grew?" });
/** Whether the tab asks before it closes. */
const asks = () => {
  const e = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
};
beforeEach(() => void stubPage());
afterEach(closePage);

describe("a question being worked on", () => {
  it("is there for the page that comes back, and gone when it is answered", () => {
    const going = start();
    const first = renderHook(() => useAnalystRun("u", "a"));
    act(() => going.update(turn("planning")));
    first.unmount();
    going.update(turn("querying" as AnalystTurn["status"]));
    // The page is opened again, by somebody who left while it ran.
    const again = renderHook(() => useAnalystRun("u", "a"));
    expect(again.result.current).toMatchObject({
      threadId: "t1",
      question: "Which region grew?",
      turn: { status: "querying" },
    });
    // Another analyst, and another person on this browser, see nothing.
    expect(analystRunOf("u", "b")).toBeNull();
    expect(analystRunOf("someone-else", "a")).toBeNull();
    act(() => going.end());
    expect(again.result.current).toBeNull();
  });

  it("shows the question from the moment it is asked, before any step", () => {
    const going = start();
    expect(analystRunOf("u", "a")?.turn).toMatchObject({
      question: "Which region grew?",
      steps: [],
      status: "planning",
    });
    going.end();
  });

  it("makes the tab ask before it closes, for as long as one runs", () => {
    expect(asks()).toBe(false);
    const a = start("a");
    const b = start("b");
    a.end();
    expect(asks()).toBe(true);
    b.end();
    expect(asks()).toBe(false);
  });

  it("is offered again after a reload, and not once answered or dismissed", () => {
    // What a reload leaves: the stored question, with nothing running.
    sessionStorage.setItem("analyst-question:u:a", "Which region grew?");
    expect(cutOffQuestion("u", "a")).toBe("Which region grew?");
    const going = start();
    expect(cutOffQuestion("u", "a")).toBeNull();
    going.end();
    expect(cutOffQuestion("u", "a")).toBeNull();
    sessionStorage.setItem("analyst-question:u:a", "again");
    forgetQuestion("u", "a");
    expect(cutOffQuestion("u", "a")).toBeNull();
  });
});

describe("the analyst page", () => {
  const page = readFileSync("src/routes/_authenticated/ai-analyst.tsx", "utf8");
  it("shows what is held, in the analysis it was asked in", () => {
    expect(page).toContain("const run = useAnalystRun(user?.id, selectedId);");
    expect(page).toContain("run.threadId === (thread?.id ?? null) ? run.turn : null");
    expect(page).toMatch(/onUpdate: going\.update,/);
    expect(page).toMatch(/\} finally \{\s*going\.end\(\);\s*\}/);
  });
  it("takes the question before it loads the data, and gives it back when it cannot", () => {
    const ask = page.slice(
      page.indexOf("const askQuestion = useSingleFlight"),
      page.indexOf("const ask = useCallback"),
    );
    const taken = ask.indexOf("const going = startAnalystRun(");
    expect(taken).toBeGreaterThan(0);
    expect(ask.indexOf("await resolveScope()")).toBeGreaterThan(taken);
    expect(ask).toMatch(/if \(!scope\) \{[^}]*setQuestion\(\(typed\) => typed \|\| q\);\s*return;/);
  });
  it("offers a cut-off question beside the box, where a long analysis cannot hide it", () => {
    const composer = page.indexOf('<div className="border-t border-border p-3">');
    expect(composer).toBeGreaterThan(page.indexOf("<div ref={threadRef}"));
    expect(page.indexOf('data-testid="analyst-cut-off"')).toBeGreaterThan(composer);
  });
  it("leaves the screen alone when the answer belongs to another analysis", () => {
    expect(page).toContain("if (showing()) setThread(updated);");
    expect(page).toContain("if (showing()) setThread(created);");
  });
});
