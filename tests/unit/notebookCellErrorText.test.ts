// A cell's error reads as text, not terminal colour codes (R649).
//
// FOUND IN R649, on 8080 during the R646 after-test. IPython colours a
// traceback with ANSI escape sequences for a terminal; the gateway passed them
// through and the page showed them: `[31m---…[39m` around every frame, and
// the line saying what went wrong among them.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { errorText, plainText } from "../../services/notebook-gateway/output.mjs";

const ESC = "\u001b";

// The shape IPython sends, taken from the 8080 cell (abridged).
const TRACEBACK = [
  `${ESC}[31m---------------------------------------------------------------------------${ESC}[39m`,
  `${ESC}[31mRuntimeError${ESC}[39m                              Traceback (most recent call last)`,
  `${ESC}[36mCell${ESC}[36m ${ESC}[39m${ESC}[32mIn[2]${ESC}[39m${ESC}[32m, line 1${ESC}[39m`,
  `${ESC}[32m----> ${ESC}[39m${ESC}[32m1${ESC}[39m ${ESC}[38;5;28;01mawait${ESC}[39;00m agentswarms.run_swarm(...)`,
  `${ESC}[31mRuntimeError${ESC}[39m: Stopped at human-approval step "Approval" (run 9f779e73)`,
];

describe("a cell's error text", () => {
  it("keeps every line and drops the colour codes", () => {
    const text = errorText({ ename: "RuntimeError", evalue: "x", traceback: TRACEBACK });
    expect(text).not.toContain(ESC);
    expect(text).not.toMatch(/\[\d+(;\d+)*m/);
    expect(text.split("\n")).toEqual([
      "---------------------------------------------------------------------------",
      "RuntimeError                              Traceback (most recent call last)",
      "Cell In[2], line 1",
      "----> 1 await agentswarms.run_swarm(...)",
      'RuntimeError: Stopped at human-approval step "Approval" (run 9f779e73)',
    ]);
  });

  it("falls back to the name and value with no traceback", () => {
    expect(errorText({ ename: "ValueError", evalue: "bad", traceback: [] })).toBe(
      "ValueError: bad",
    );
    expect(errorText({ ename: "KeyError", evalue: "'a'" })).toBe("KeyError: 'a'");
  });

  it("leaves text with no escape sequences, square brackets included, as it is", () => {
    expect(plainText("rows[3] = [1, 2]\n")).toBe("rows[3] = [1, 2]\n");
    expect(plainText(undefined)).toBe("");
  });

  it("drops cursor moves and line erases from printed output too", () => {
    expect(plainText(`50%${ESC}[2K${ESC}[1G100%${ESC}[0m\n`)).toBe("50%100%\n");
  });
});

describe("the gateway", () => {
  const gateway = readFileSync("services/notebook-gateway/index.mjs", "utf8");

  it("sends errors and printed output through it", () => {
    expect(gateway).toContain('send({ type: "error", id: p.browserId, text: errorText(c) });');
    expect(gateway).toContain(
      'send({ type: "stream", id: p.browserId, text: plainText(c.text) });',
    );
    expect(gateway).not.toContain('(c.traceback || []).join("\\n")');
  });

  it("ships the module in its image", () => {
    expect(readFileSync("services/notebook-gateway/Dockerfile", "utf8")).toMatch(
      /^COPY index\.mjs kernels\.mjs cellTimeout\.mjs output\.mjs \.\/$/m,
    );
  });
});
