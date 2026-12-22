// Reading what the Sheets assistant's model sent.
//
// FOUND BY THE TEST TEAM (2026-12-22). Asked to highlight rows, the model sent
// a complete answer whose proposal named its colour "light red", where the
// protocol has red, yellow and green. The reply was checked as a whole, so one
// word it did not know threw away the answer with it: the panel printed the
// JSON and offered nothing to apply. A long summary sheet went the same way.
//
// So each proposal is read by itself, and read for what it means: a shade is
// its colour, a null is a part left out, a number in quotes is a number. The
// ones that hold are kept. One that does not goes back to the model with the
// reason (AssistPanel), and is said in words if it still does not. Protocol
// JSON is never shown to the person.
import {
  assistActionSchema,
  assistToolSchema,
  CHART_KINDS,
  MAX_TOOL_CALLS,
  type AssistAction,
  type AssistReply,
} from "@/lib/sheets/assist";

export const MAX_ACTIONS = 10;
const MAX_TEXT = 4000;

type Obj = Record<string, unknown>;
type Unread = { what: string; why: string };
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** The JSON objects standing in a text, outermost ones, and whether it stops inside one. */
export function jsonObjects(text: string): { objects: Obj[]; cut: boolean } {
  const objects: Obj[] = [];
  let depth = 0;
  let start = -1;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (depth > 0 && quoted) {
      if (ch === "\\") i++;
      else if (ch === '"') quoted = false;
      continue;
    }
    if (ch === '"') quoted = depth > 0;
    else if (ch === "{") {
      if (depth++ === 0) start = i;
    } else if (ch === "}" && depth > 0 && --depth === 0) {
      const found = parseLoosely(text.slice(start, i + 1));
      if (isObj(found)) objects.push(found);
    }
  }
  return { objects, cut: depth > 0 };
}

/** JSON as models write it: a line break inside a text, a comma before a bracket. */
function parseLoosely(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    const mended = json
      .replace(/"(?:[^"\\]|\\[\s\S])*"/g, (s) => s.replace(/\r?\n/g, "\\n").replace(/\t/g, "\\t"))
      .replace(/,(\s*[}\]])/g, "$1");
    try {
      return JSON.parse(mended);
    } catch {
      return null;
    }
  }
}

/** A colour's name or code as one of the three the highlights come in. */
export function highlightColor(v: unknown): "red" | "yellow" | "green" | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.toLowerCase();
  if (/green|lime|mint|teal/.test(s)) return "green";
  if (/yellow|amber|orange|gold/.test(s)) return "yellow";
  if (/red|pink|rose|salmon/.test(s)) return "red";
  const hex = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(s.trim());
  if (!hex) return undefined;
  const [r, g, b] = hex.slice(1).map((h) => parseInt(h, 16));
  if (g > r && g > b) return "green";
  return r - g < g - b ? "yellow" : "red";
}

const KIND_OF_CHART: Record<string, (typeof CHART_KINDS)[number]> = {
  donut: "doughnut",
  histogram: "column",
  spider: "radar",
};
function chartKind(v: unknown): unknown {
  const s = String(v ?? "").toLowerCase();
  return (
    CHART_KINDS.find((k) => s.includes(k)) ??
    Object.entries(KIND_OF_CHART).find(([k]) => s.includes(k))?.[1] ??
    v
  );
}

/** A cell the model described rather than wrote: {"formula": "=A1"} or {"value": 3}. */
const cellOf = (v: unknown): unknown =>
  isObj(v) ? (v.formula ?? v.value ?? v.v ?? v.text ?? null) : v;

const wholeNumber = (v: unknown): unknown =>
  typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : v;

/** One proposal or lookup with its loose ends tidied; its meaning is left alone. */
function tidy(raw: Obj): Obj {
  const o: Obj = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== null));
  if (typeof o.kind === "string") o.kind = o.kind.trim().toLowerCase();
  // "Sheet1!A2:B9" in the range, where the sheet has a field of its own.
  for (const at of ["range", "cell"]) {
    const m = typeof o[at] === "string" ? /^(?:'((?:[^']|'')+)'|([^'!]+))!(.+)$/.exec(o[at]) : null;
    if (!m) continue;
    o[at] = m[3];
    o.sheet ??= (m[1] ?? m[2]).replace(/''/g, "'");
  }
  if (typeof o.title === "string") o.title = o.title.slice(0, 200);
  if ("fill_to_row" in o) o.fill_to_row = wholeNumber(o.fill_to_row);
  if (o.kind === "add_chart") o.chart = chartKind(o.chart ?? o.type);
  if (o.kind === "highlight") {
    const color = highlightColor(o.color ?? o.colour);
    if (color) o.color = color;
    else delete o.color;
  }
  if ("values" in o) {
    const rows = Array.isArray(o.values) ? o.values : [o.values];
    // One row given without the list around it is one row.
    const table = rows.some(Array.isArray) ? rows : [rows];
    o.values = table.map((r) => (Array.isArray(r) ? r.map(cellOf) : [cellOf(r)]));
  }
  return o;
}

const KINDS: Record<string, string> = {
  set_formula: "a formula",
  set_values: "values for some cells",
  add_chart: "a chart",
  highlight: "a highlight",
  new_sheet: "a new sheet",
  format: "a number format",
};

function readAction(raw: unknown): AssistAction | Unread {
  if (!isObj(raw)) return { what: "a change", why: "it was not described as one" };
  const o = tidy(raw);
  const what = KINDS[String(o.kind)];
  if (!what)
    return {
      what: "a change",
      why: `"${String(o.kind ?? "").slice(0, 40)}" is not something the assistant can do`,
    };
  const got = assistActionSchema.safeParse(o);
  if (got.success) return got.data;
  const issue = got.error.issues[0];
  const field = String(issue.path[0] ?? "");
  return {
    what,
    why: field in o ? `its ${field} could not be read` : `it did not say its ${field}`,
  };
}

function readReply(o: Obj): AssistReply | null {
  if (Array.isArray(o.calls) && o.type !== "answer") {
    const calls = o.calls
      .filter(isObj)
      .map((c) => assistToolSchema.safeParse(tidy(c)))
      .flatMap((r) => (r.success ? [r.data] : []))
      .slice(0, MAX_TOOL_CALLS);
    if (calls.length > 0) {
      const thought = typeof o.thought === "string" ? o.thought.slice(0, 500) : undefined;
      return { type: "tools", ...(thought ? { thought } : {}), calls };
    }
    return null;
  }
  const given = Array.isArray(o.actions)
    ? o.actions
    : isObj(o.actions)
      ? [o.actions]
      : typeof o.kind === "string" && o.kind.trim().toLowerCase() in KINDS
        ? [o]
        : [];
  const text = typeof o.text === "string" ? o.text.trim() : "";
  if (!text && given.length === 0) return null;
  const actions: AssistAction[] = [];
  const unread: Unread[] = [];
  for (const raw of given.slice(0, MAX_ACTIONS)) {
    const got = readAction(raw);
    if ("kind" in got) actions.push(got);
    else unread.push(got);
  }
  if (given.length > MAX_ACTIONS)
    unread.push({
      what: `${given.length - MAX_ACTIONS} more changes`,
      why: `one answer holds at most ${MAX_ACTIONS}`,
    });
  return {
    type: "answer",
    text: (text || "Here is what I would change.").slice(0, MAX_TEXT),
    ...(actions.length > 0 ? { actions } : {}),
    ...(unread.length > 0 ? { unread } : {}),
  };
}

/**
 * The model's reply as a protocol object: the JSON it was asked for, found
 * even inside a code fence or prose; plain text becomes an answer.
 */
export function parseAssistReply(text: string): AssistReply {
  const trimmed = text.trim();
  if (!trimmed)
    return {
      type: "answer",
      text: "The assistant gave no answer. Ask again, or for one part at a time.",
      unread: [{ what: "the reply", why: "it was empty" }],
    };
  const { objects, cut } = jsonObjects(trimmed);
  for (const o of objects) {
    const reply = readReply(o);
    if (reply) return reply;
  }
  // The protocol's JSON with its end missing, or in a shape nothing reads.
  if (/"(?:type|kind|actions|calls)"\s*:/.test(trimmed))
    return {
      type: "answer",
      text: cut
        ? "The assistant's answer stopped before its end, so there is nothing to apply. Ask for one part at a time."
        : "The assistant's answer could not be read. Ask again, or in other words.",
      unread: [
        {
          what: "the reply",
          why: cut
            ? "it stopped before its end: send a shorter one, with fewer cells or one sheet at a time"
            : "it was not in one of the two shapes",
        },
      ],
    };
  return { type: "answer", text: trimmed.slice(0, MAX_TEXT) };
}
