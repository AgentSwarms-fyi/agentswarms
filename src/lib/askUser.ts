// A clarifying question an agent puts to the person in Agent Chat.
//
// Asked 2026-12-12: the chat "just does the work, it does not ask back any
// clarifying questions". An agent in Agent Chat may now call ask_user: one
// question, two to four suggested answers, and the assumption it would take
// if told to go ahead. The turn ends there and the question waits on a card;
// the person's answer is their next message. Only Agent Chat offers the tool
// (it is the one surface with a person reading who can answer), and never two
// turns in a row. Shared by the server (the tool and the stream) and the page
// (the card), so both read a question the same way.
import { plainAssumption } from "./analystAssumption";

export const ASK_USER_TOOL = "ask_user";

export type AskUser = {
  question: string;
  /** Two to four short answers the person can pick. */
  options: string[];
  /** What the agent takes as given if told to go ahead, as one plain statement. */
  assumption: string;
};

export const ASK_LIMITS = {
  question: 300,
  option: 80,
  assumption: 300,
  minOptions: 2,
  maxOptions: 4,
};

const oneLine = (v: unknown): string =>
  typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";

/**
 * The tool's arguments as a question that can be shown, or what is wrong with
 * them in words the model can act on: a refused call goes back to the model
 * as the tool's result, and it may ask again properly or go ahead.
 */
export function readAsk(args: unknown): { ok: true; ask: AskUser } | { ok: false; error: string } {
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  const question = oneLine(a.question);
  if (!question) return { ok: false, error: "ask_user needs the question to ask." };
  if (question.length > ASK_LIMITS.question)
    return {
      ok: false,
      error: `The question is ${question.length} characters; ask it in at most ${ASK_LIMITS.question}.`,
    };
  const seen = new Set<string>();
  const options: string[] = [];
  for (const raw of Array.isArray(a.options) ? a.options : []) {
    const o = oneLine(raw);
    if (!o || seen.has(o.toLowerCase())) continue;
    if (o.length > ASK_LIMITS.option)
      return {
        ok: false,
        error: `A suggested answer is ${o.length} characters; keep each to a few words (at most ${ASK_LIMITS.option}).`,
      };
    seen.add(o.toLowerCase());
    options.push(o);
  }
  if (options.length < ASK_LIMITS.minOptions)
    return {
      ok: false,
      error: `Give ${ASK_LIMITS.minOptions} to ${ASK_LIMITS.maxOptions} different suggested answers the person can pick.`,
    };
  const assumption = plainAssumption(oneLine(a.assumption));
  if (!assumption)
    return {
      ok: false,
      error: "Say the assumption you would make if the person tells you to go ahead.",
    };
  if (assumption.length > ASK_LIMITS.assumption)
    return {
      ok: false,
      error: `The assumption is ${assumption.length} characters; state it in at most ${ASK_LIMITS.assumption}.`,
    };
  const offered = options.slice(0, ASK_LIMITS.maxOptions);
  // "Go with this assumption" must go somewhere: one that leaves the choice
  // to the person goes with the first suggested answer instead.
  const taken = defersTheChoice(assumption) ? offered[0] : assumption;
  return { ok: true, ask: { question, options: offered, assumption: taken } };
}

/**
 * An "assumption" that only says the choice is the person's. Measured on 8080
 * (2026-12-16), from gpt-4o-mini: "The user needs to specify a time frame for
 * the sales report.", "The report will be for the selected time period.", "The
 * person is asking about a specific announcement related to a policy."
 */
export function defersTheChoice(assumption: string): boolean {
  return /\b(?:the (?:user|person|requester)|specif(?:y|ied|ies)|selected|chosen|one of the|clarif(?:y|ies|ied)|to choose|to decide)\b/i.test(
    assumption,
  );
}

/** A saved message's question, or null when it asked none. */
export function askOf(metadata: unknown): AskUser | null {
  const ask = (metadata && typeof metadata === "object" ? metadata : {}) as { ask?: unknown };
  if (!ask.ask) return null;
  const read = readAsk(ask.ask);
  return read.ok ? read.ask : null;
}

/**
 * The turn's words. The model reads a conversation back as text only, so the
 * question, its answers and the assumption are all in it: a reply such as
 * "the second one" still makes sense on the next turn, and so does the
 * conversation wherever it is read without the card.
 */
export function askText(ask: AskUser): string {
  return [
    ask.question,
    "",
    `Suggested answers: ${ask.options.join(" · ")}`,
    `Otherwise I'll assume: ${ask.assumption}`,
  ].join("\n");
}

/** What "Go with your assumption" sends, in the person's name. */
export function goAheadText(ask: AskUser): string {
  return `Go ahead with your assumption: ${ask.assumption}`;
}

/**
 * Whether the conversation's latest reply was a question. The next turn is
 * not offered the tool: an agent never asks twice in a row, whether the
 * person answered or wrote something else.
 */
export function askedLastTurn(
  history: ReadonlyArray<{ role: string; metadata?: unknown }>,
): boolean {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === "assistant") return askOf(history[i].metadata) !== null;
  }
  return false;
}

/**
 * The standing rule an agent gets with the tool. Ask rarely, and only what
 * nothing at hand can answer; otherwise do the work and say what was assumed.
 */
export const ASK_USER_RULE =
  "ASKING THE PERSON — ask_user puts one question to the person reading this chat, as a card " +
  "they answer with a click; your turn ends there and their answer comes as their next " +
  "message.\n" +
  "- Whenever you would ask the person something, call ask_user instead of writing the " +
  "question. Never put a question to them in your reply, not even with options listed under " +
  "it: a question in text has no answers to click and no assumption to go ahead on.\n" +
  '  Example: for "Plan the launch.", do not reply "What kind of launch? - Product - Store ' +
  'opening"; call the tool, with the question "Which launch is this plan for?", the options ' +
  '"Product launch", "Store opening" and "Marketing campaign", and the assumption "A product ' +
  "launch next quarter\". Never write the tool's name in your reply.\n" +
  "- Ask only when the request could reasonably mean different things and the answer would " +
  "change what you produce, or before work that is costly or hard to undo.\n" +
  "- Never ask what the conversation, your memory, the knowledge base or your tools can tell " +
  "you: look first. Never ask permission to do what was asked, or to confirm what was said.\n" +
  "- One short, specific question, with 2 to 4 suggested answers of a few words each, and the " +
  "assumption you would otherwise make: the concrete reading you would act on, usually one of " +
  "the suggested answers, never the question restated.\n" +
  "- Call ask_user on its own and write nothing else; the question is your whole reply.\n" +
  "- When it is not worth asking, do the work on the most reasonable reading and say in one " +
  "sentence what you assumed.";

/**
 * A reply that may be a question written in prose rather than asked with the
 * tool: short, no code, a question mark near its start. Measured on 8080
 * (2026-12-16): gpt-4o-mini, given the tool and the rule, wrote about half
 * its clarifying questions as text ("What type of launch are you referring
 * to? - Product launch - …"), once ending with the tool's name as a word.
 * Such a reply is read once more for its question (ASK_FROM_REPLY_PROMPT);
 * anything longer is an answer and is left alone.
 */
export function looksLikeAQuestion(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 700 || t.includes("```")) return false;
  return t.slice(0, 400).includes("?");
}

/** The reply without the tool's name, which a model sometimes writes as a word. */
export function withoutToolName(text: string): string {
  return text
    .replace(/[`*_]*\bask_user\b[`*_]*(\([^)]*\))?/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Reads a prose reply for the question it asks, as the tool would have carried it. */
export const ASK_FROM_REPLY_PROMPT =
  "The text below is an assistant's reply in a chat. Decide whether its purpose is to ask the " +
  "person a clarifying question about their request before doing the work.\n" +
  'If it is, return ONLY this JSON: {"question": "…", "options": ["…", "…"], "assumption": "…"}: ' +
  "the question it asks, 2 to 4 short answers (the ones it lists, or the obvious ones), and the " +
  "assumption it states or the most likely reading, as a concrete statement.\n" +
  'Otherwise return ONLY {"none": true}. A reply that does any of the work (an answer, a draft, ' +
  "a plan, results), a greeting, an offer of help, or an offer of more after the work is done " +
  '("Want me to…?") is not a clarifying question.';

/** The question in that reading's answer, or null when there is none to show. */
export function askFromJson(content: string): AskUser | null {
  const body = content
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(body.slice(start, end + 1)) as Record<string, unknown>;
    if (parsed.none) return null;
    const read = readAsk(parsed);
    return read.ok ? read.ask : null;
  } catch {
    return null;
  }
}

/** Said on the turn after a question, when the tool is not offered. */
export const NO_SECOND_ASK_RULE =
  "You asked the person a question last turn, so do not ask another now: act on their reply " +
  "and on the most reasonable reading of anything still open, and say in one sentence what " +
  "you assumed.";
