// The rules for a person's first and last name and their organization: what
// the welcome dialog and the Account page let a person save, and what SCIM
// keeps from a company's identity provider.
//
// Nothing bounded them: a name took any length and any character, so a pasted
// paragraph or an emoji row became the greeting, the sidebar's name, a row in
// the IAM user list and the actor in the audit log. Spaces were trimmed only
// at the ends, so "Ada   Lovelace" kept its gap, and a zero-width space (which
// trim() does not remove) made a name that looks blank.
//
// Letters are any language's, with their combining marks: the vowel signs of
// Hindi, Tamil or Bengali are marks, and a name such as "नितेश" needs them.
// The joiners U+200C/U+200D are kept too: Persian, Hindi and Malayalam spell
// with them. The database holds the lengths
// (20261221000000_profile_name_max_length).

/** The longest first or last name, in characters. */
export const PERSON_NAME_MAX_LENGTH = 50;
/** The longest organization name, in characters. */
export const ORGANIZATION_MAX_LENGTH = 100;

// Invisible format characters (zero-width space, word joiner, byte-order mark,
// the bidi controls that reorder what follows them), except the two joiners.
const INVISIBLE = /(?![\u200C\u200D])\p{Cf}/gu;
// Control characters other than the whitespace ones, which become a space.
const CONTROL = /(?![\t\n\v\f\r])\p{Cc}/gu;

/**
 * `s` as it should be saved: invisible characters dropped, every run of
 * whitespace (tabs, line breaks, no-break and full-width spaces) made one
 * space, the ends trimmed, and accents in one form (NFC).
 */
export function tidyName(s: string): string {
  return s
    .normalize("NFC")
    .replace(INVISIBLE, "")
    .replace(CONTROL, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/** Length as Postgres's char_length counts it: an emoji is one, not two. */
function charLength(s: string): number {
  return Array.from(s).length;
}

/** `s` cut to `max` characters, never through the middle of one. */
export function clipName(s: string, max: number): string {
  return charLength(s) > max ? Array.from(s).slice(0, max).join("").trimEnd() : s;
}

// The joiners sit outside the brackets: inside, one reads as gluing its
// neighbours together.
const NAME_CHARS = /^(?:[\p{L}\p{M} '\u2019.-]|\u200C|\u200D)+$/u;
const NAME_MARKS = /['\u2019.-]{2,}/u;
const ORG_CHARS = /^(?:[\p{L}\p{M}\p{N} &.,'\u2019"()/+!*:#@-]|\u200C|\u200D)+$/u;

/**
 * Why `raw` cannot be saved as a first or last name, as a sentence to show,
 * or null when it can. `field` is "first name" or "last name". The value is
 * tidied first, so spaces at the ends never count against it.
 */
export function personNameProblem(raw: string, field: "first name" | "last name"): string | null {
  const name = tidyName(raw);
  const n = charLength(name);
  if (n === 0) return `Enter your ${field}`;
  if (n > PERSON_NAME_MAX_LENGTH) {
    return `Keep your ${field} to ${PERSON_NAME_MAX_LENGTH} characters (it has ${n})`;
  }
  if (!NAME_CHARS.test(name)) {
    return `Use only letters, spaces, hyphens (-), apostrophes (') and dots (.) in your ${field}`;
  }
  if (!/\p{L}/u.test(name)) return `Your ${field} needs at least one letter`;
  if (/^[-.]/.test(name)) return `Your ${field} can't start with "${name[0]}"`;
  if (name.endsWith("-")) return `Your ${field} can't end with "-"`;
  const pair = name.match(NAME_MARKS);
  if (pair) return `Your ${field} has "${pair[0]}": use one mark at a time`;
  return null;
}

/**
 * The name an identity provider sent with a sign-in, from the account's
 * metadata. `sent` is true when the first and the last name each arrived as a
 * field of their own and both can be saved as they are: then there is nothing
 * to ask the person. A name sent whole is split at its first space, which is a
 * guess ("Maria del Carmen Ruiz"), so it is offered, never saved unasked.
 *
 * FOUND WITH A REAL OKTA ORG (2026-12-21): Okta sends firstName and lastName
 * and no whole name, and only the whole name was read, so a person whose name
 * had just arrived was asked to type it.
 */
export function nameFromProvider(
  meta: Record<string, unknown>,
  displayName?: string | null,
): { first: string; last: string; sent: boolean } {
  const text = (v: unknown) => (typeof v === "string" ? tidyName(v) : "");
  const given = text(meta.given_name);
  const family = text(meta.family_name);
  if (given || family) {
    return {
      first: clipName(given, PERSON_NAME_MAX_LENGTH),
      last: clipName(family, PERSON_NAME_MAX_LENGTH),
      sent: !personNameProblem(given, "first name") && !personNameProblem(family, "last name"),
    };
  }
  // An account signed up with only an email has that as its display name: not a
  // first name to offer.
  const whole = text(meta.full_name) || text(meta.name) || text(displayName);
  if (!whole || whole.includes("@")) return { first: "", last: "", sent: false };
  const [first = "", ...rest] = whole.split(" ");
  return {
    first: clipName(first, PERSON_NAME_MAX_LENGTH),
    last: clipName(rest.join(" "), PERSON_NAME_MAX_LENGTH),
    sent: false,
  };
}

/** Why `raw` cannot be saved as an organization, or null when it can. Empty is fine. */
export function organizationProblem(raw: string): string | null {
  const org = tidyName(raw);
  const n = charLength(org);
  if (n === 0) return null;
  if (n > ORGANIZATION_MAX_LENGTH) {
    return `Keep the organization to ${ORGANIZATION_MAX_LENGTH} characters (it has ${n})`;
  }
  if (!ORG_CHARS.test(org)) {
    return `Use only letters, numbers, spaces and & . , ' " - ( ) / + ! * : # @ in the organization`;
  }
  if (!/[\p{L}\p{N}]/u.test(org)) return "The organization needs at least one letter or number";
  return null;
}
