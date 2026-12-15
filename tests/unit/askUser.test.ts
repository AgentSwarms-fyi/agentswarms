// An agent's clarifying question in Agent Chat (src/lib/askUser.ts): what a
// model's call must hold to be shown, the words the turn is saved with, and
// the rule that an agent never asks twice in a row.
import { describe, expect, it } from "vitest";
import {
  ASK_LIMITS,
  askedLastTurn,
  askFromJson,
  askOf,
  askText,
  goAheadText,
  looksLikeAQuestion,
  readAsk,
  withoutToolName,
} from "@/lib/askUser";

const good = {
  question: "Which regions should the report cover?",
  options: ["EMEA", "Americas", "All regions"],
  assumption: "All regions, the last 12 months.",
};

describe("a question the model asked", () => {
  it("is shown as asked, its spacing tidied", () => {
    const r = readAsk({
      question: "  Which   regions should\nthe report cover? ",
      options: [" EMEA ", "Americas", "All regions"],
      assumption: "All regions, the last 12 months.",
    });
    expect(r).toEqual({ ok: true, ask: good });
  });

  it("keeps each suggested answer once, and at most four", () => {
    const r = readAsk({ ...good, options: ["EMEA", "emea", "APAC", "LATAM", "NA", "Africa"] });
    expect(r.ok && r.ask.options).toEqual(["EMEA", "APAC", "LATAM", "NA"]);
  });

  it.each([
    "The user needs to specify a time frame for the sales report.",
    "The report will be for the selected time period.",
    "The person is asking about a specific announcement related to a policy.",
    "The user is preparing a budget for one of the specified departments.",
  ])("goes ahead on the first answer when its assumption leaves the choice open: %s", (said) => {
    const r = readAsk({ ...good, assumption: said });
    expect(r.ok && r.ask.assumption).toBe("EMEA");
  });

  it("keeps an assumption that makes the choice", () => {
    for (const said of [
      "Preparing the budget for the Marketing department.",
      "A product launch next quarter.",
    ]) {
      const r = readAsk({ ...good, assumption: said });
      expect(r.ok && r.ask.assumption).toBe(said);
    }
  });

  it("states the assumption plainly, not as the model echoed the request", () => {
    const r = readAsk({ ...good, assumption: "If told to proceed, I would assume all regions." });
    expect(r.ok && r.ask.assumption).toBe("All regions.");
  });

  it.each([
    [{ ...good, question: "  " }, /needs the question/],
    [{ ...good, question: "x".repeat(ASK_LIMITS.question + 1) }, /at most 300/],
    [{ ...good, options: ["EMEA"] }, /2 to 4 different suggested answers/],
    [{ ...good, options: ["EMEA", "EMEA "] }, /2 to 4 different/],
    [{ ...good, options: "EMEA, APAC" }, /2 to 4 different/],
    [{ ...good, options: ["EMEA", "y".repeat(ASK_LIMITS.option + 1)] }, /a few words/],
    [{ ...good, assumption: "" }, /assumption you would make/],
    [{ ...good, assumption: "z".repeat(ASK_LIMITS.assumption + 1) }, /at most 300/],
    [null, /needs the question/],
  ])("is refused, in words the model can act on: %#", (args, why) => {
    const r = readAsk(args);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(why);
  });
});

describe("a saved reply", () => {
  it("names its question only when it holds one that can be shown", () => {
    expect(askOf({ ask: good })).toEqual(good);
    expect(askOf({ citations: [] })).toBeNull();
    expect(askOf(null)).toBeNull();
    expect(askOf({ ask: { question: "Which?" } })).toBeNull();
  });

  it("carries the question, its answers and the assumption in its words", () => {
    // The model reads a conversation back as text only.
    expect(askText(good)).toBe(
      "Which regions should the report cover?\n\n" +
        "Suggested answers: EMEA · Americas · All regions\n" +
        "Otherwise I'll assume: All regions, the last 12 months.",
    );
    expect(goAheadText(good)).toBe(
      "Go ahead with your assumption: All regions, the last 12 months.",
    );
  });
});

describe("a question written in prose", () => {
  it("is a short reply with a question near its start", () => {
    expect(looksLikeAQuestion("What type of launch?\n- Product\n- Store")).toBe(true);
    expect(looksLikeAQuestion("Here is the plan.\n\n" + "Step. ".repeat(200))).toBe(false);
    expect(looksLikeAQuestion("Run this:\n```sql\nselect 1; -- why?\n```")).toBe(false);
    expect(looksLikeAQuestion("Done. Sales rose 8%.")).toBe(false);
  });

  it("loses the tool's name where a model wrote it", () => {
    expect(withoutToolName("Which period? \n\nask_user ")).toBe("Which period?");
    expect(withoutToolName("Which period?\n`ask_user`")).toBe("Which period?");
    expect(withoutToolName("Which period? ask_user({})")).toBe("Which period?");
  });

  it("is read back from the reading's JSON, fenced or not, or not at all", () => {
    expect(askFromJson(JSON.stringify(good))).toEqual(good);
    expect(askFromJson("```json\n" + JSON.stringify(good) + "\n```")).toEqual(good);
    expect(askFromJson('{"none": true}')).toBeNull();
    expect(askFromJson("not json")).toBeNull();
    expect(askFromJson(JSON.stringify({ ...good, options: ["one"] }))).toBeNull();
  });
});

describe("never two questions in a row", () => {
  const asked = { role: "assistant", metadata: { ask: good } };
  const answered = { role: "assistant", metadata: { citations: [] } };
  const user = { role: "user", metadata: null };

  it("follows the latest reply, whatever the person wrote after it", () => {
    expect(askedLastTurn([user, asked, user])).toBe(true);
    expect(askedLastTurn([user, asked, user, answered, user])).toBe(false);
    expect(askedLastTurn([user])).toBe(false);
    expect(askedLastTurn([])).toBe(false);
  });
});
