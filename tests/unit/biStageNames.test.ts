// Every BI model call says which step it is, so Traces & Logs can (R616).
//
// /api/bi has always named its trace rows from body.stage ("BI Agent: Plan",
// "BI Agent: SQL", …), and llmJson has passed the stage on since the report
// designer needed it. But the steps themselves sent none, so a Visual BI
// answer in Agent Chat showed up as four or five rows all called
// "BI Agent: Generic": the plan, the SQL, the chart and the sentence could not
// be told apart, nor their cost. Found writing the Agent Chat tutorial, whose
// step "Count the steps in Traces & Logs" had to explain the rows by order.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const AGENT = readFileSync("src/lib/biAgent.ts", "utf8");
const CHAT = readFileSync("src/lib/chatBi.ts", "utf8");
const ROUTE = readFileSync("src/routes/api/bi.ts", "utf8");

/** Each model call in `src`, from its `await` to the end of its argument object. */
function modelCalls(src: string): string[] {
  const calls: string[] = [];
  const re = /await (?:llmJson|ask|\(args\.llm \?\? llmJson\))</g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const end = src.indexOf("});", m.index);
    expect(end, `no end to the call at ${m.index}`).toBeGreaterThan(m.index);
    calls.push(src.slice(m.index, end));
  }
  return calls;
}

/** The body of `export async function name`, up to the next top-level function. */
function fn(src: string, name: string): string {
  const start = src.indexOf(`export async function ${name}(`);
  expect(start, `${name} moved`).toBeGreaterThan(-1);
  const next = src.indexOf("\nexport ", start + 1);
  return src.slice(start, next === -1 ? undefined : next);
}

describe("every BI model call names its step", () => {
  it("in the BI agent", () => {
    const calls = modelCalls(AGENT);
    expect(calls.length, "the call sites moved").toBeGreaterThanOrEqual(10);
    for (const call of calls) expect(call, call.slice(0, 80)).toMatch(/\n\s*stage: "[a-z]+",/);
  });

  it("in Visual BI's own question steps", () => {
    const calls = modelCalls(CHAT);
    expect(calls.length, "the split and the follow-up rewrite").toBe(2);
    for (const call of calls) expect(call).toContain('stage: "question"');
  });

  it("each step of a chat answer under its own name", () => {
    expect(fn(AGENT, "planQuestion")).toContain('stage: "plan"');
    expect(fn(AGENT, "generateSql")).toContain('stage: "sql"');
    expect(fn(AGENT, "suggestChart")).toContain('stage: "chart"');
    expect(fn(AGENT, "summarizeResult")).toContain('stage: "narrative"');
  });

  it("and the server knows every name the client sends", () => {
    const union = AGENT.match(/stage\?: ([^;]+);/)?.[1] ?? "";
    const stages = [...union.matchAll(/"([a-z]+)"/g)].map((x) => x[1]);
    expect(stages).toContain("question");
    for (const stage of stages) expect(ROUTE, stage).toContain(`case "${stage}":`);
    expect(ROUTE).toContain('return "BI Agent: Question"');
  });
});
