// An analysis answered on an assumption says so.
//
// When a question cannot be answered well as asked, the analyst stops and asks,
// offering the assumption it would otherwise make; "Go with the assumption"
// asks again with that assumption appended. R586, on the 8080 stack: asked
// for "the headcount in each department" over sales data that has neither,
// the user went ahead on "departments are the Segment column", and the
// findings read "The headcount in each department is as follows: SMB has 52
// unique customers…" with no word of the assumption, beside a "Check passed"
// that called the customer counts headcount. These helpers keep the question
// and the assumption apart, so every surface can show what was assumed.

/** The phrase a question carries once the user has accepted an assumption. */
export const ASSUMPTION_MARK = "Proceed with this assumption:";

/**
 * The assumption as a plain statement. Asked for "what you would assume if
 * told to proceed", models echo the request: measured, "If told to proceed, I
 * would assume 'departments' refers to the 'Segment' dimension in the schema."
 * Asked for "one plain statement", one still began "The assumption is that
 * 'department' corresponds to the 'Segment' column."
 */
export function plainAssumption(text: string): string {
  const said = text.trim();
  const t = said
    .replace(
      /^if\s+(?:i\s+am\s+|i[’']m\s+)?(?:told|asked|instructed)\s+to\s+(?:proceed|go\s+ahead|continue)(?:\s+anyway)?\s*,?\s*/i,
      "",
    )
    .replace(/^(?:(?:the|my)\s+)?assumption\s+(?:is|would\s+be)\s*:?\s*(?:that\s+)?/i, "")
    .replace(
      /^(?:i\s+would|i\s+will|i[’']d|i[’']ll)\s+(?:assume|take\s+it)\s*,?\s*(?:that\s+)?/i,
      "",
    )
    .replace(/^(?:assuming|assume)\s+(?:that\s+)?/i, "")
    .trim();
  // What the model wrote is left as written; only a sentence whose lead-in
  // was cut starts again with a capital.
  return t === said || !t ? t : t[0].toUpperCase() + t.slice(1);
}

/** The question asked again with the analyst's assumption accepted. */
export function withAcceptedAssumption(question: string, assumption: string): string {
  return `${question}\n\n${ASSUMPTION_MARK} ${plainAssumption(assumption)}`;
}

/**
 * The question as the user asked it, and the assumption they told the analyst
 * to go ahead on (several, if it asked more than once), or null.
 */
export function splitAssumption(question: string): { asked: string; assumed: string | null } {
  const at = question.indexOf(ASSUMPTION_MARK);
  if (at < 0) return { asked: question, assumed: null };
  const asked = question.slice(0, at).trim();
  const assumed = question
    .slice(at)
    .split(ASSUMPTION_MARK)
    .map(plainAssumption)
    .filter(Boolean)
    .join("; ");
  return { asked: asked || question.trim(), assumed: assumed || null };
}
