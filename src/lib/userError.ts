// What a person is told when something failed: the app's own words, never the
// raw text a database, a driver, the browser or a crashed server wrote.
//
// WHY. Many screens show whatever an error carried: `error.message` from a
// Supabase read, or the message a server function threw. That text is written
// for a developer, not for the person using the app:
//
//   relation "public.data_incidents" does not exist
//   permission denied for table sql_models
//   TypeError: Failed to fetch
//   Cannot read properties of undefined (reading 'rows')
//   duplicate key value violates unique constraint "agents_name_key"
//
// It tells them nothing they can act on, and it shows table names and other
// internals. The messages the app writes itself ("Organisation-wide figures
// are available to superadmins only.") are meant to be read, and stay.
//
// HOW. userErrorMessage(err, fallback) looks at the error's code and text.
// Raw text it knows (network, session, permission, missing table, timeout,
// busy server, duplicate, bad value) becomes one plain sentence for that
// case; any other raw text (a crash, an HTML error page, a stack, a long dump)
// becomes `fallback`; anything else is the app's own message and is kept.
// The raw error still belongs in the console for whoever debugs it: log it
// where you catch it, and show this.
//
// NOT FOR SQL A PERSON WROTE. In a SQL editor the engine's own error ("Binder
// Error: column x not found") is the feedback the author needs; do not pass
// it through here.
//
// Pure and dependency-free apart from the validator helper, so the browser and
// the server use the same rules.

import { validatorErrorText, validatorIssues } from "./validatorError";

export type ErrorKind =
  | "offline"
  | "session"
  | "permission"
  | "notSetUp"
  | "timeout"
  | "busy"
  | "duplicate"
  | "invalid"
  | "server";

/** The sentence for each kind; "server" uses the caller's fallback instead. */
export const KIND_TEXT: Record<Exclude<ErrorKind, "server">, string> = {
  offline: "Could not reach the server. Check your connection and try again.",
  session: "Your session has ended. Sign in again to continue.",
  permission: "You don't have permission for this.",
  notSetUp:
    "This feature is not set up on this server yet. Ask your administrator to apply the latest update.",
  timeout: "This took too long and was stopped. Try again in a moment.",
  busy: "The server is busy right now. Wait a moment and try again.",
  duplicate: "Something with the same name already exists.",
  invalid: "Some values are not valid. Check them and try again.",
};

/** Used when the caller gives no fallback of its own. */
export const GENERIC_ERROR_TEXT = "Something went wrong. Try again in a moment.";

/**
 * Database and PostgREST error codes, by kind. P0001 (RAISE EXCEPTION) is
 * deliberately missing: the app's own SQL functions raise worded refusals with
 * it ("It is not in your trash"), and those are meant to be read.
 */
const CODE_KIND: Record<string, ErrorKind> = {
  "42501": "permission",
  "42P01": "notSetUp",
  "42883": "notSetUp",
  "42703": "notSetUp",
  "3F000": "notSetUp",
  PGRST200: "notSetUp",
  PGRST202: "notSetUp",
  PGRST204: "notSetUp",
  PGRST205: "notSetUp",
  PGRST301: "session",
  PGRST302: "session",
  PGRST303: "session",
  "57014": "timeout",
  "53300": "busy",
  "53200": "busy",
  "55P03": "busy",
  "40P01": "busy",
  "23505": "duplicate",
  "23502": "invalid",
  "23503": "invalid",
  "23514": "invalid",
  "22P02": "invalid",
  "22001": "invalid",
  "22003": "invalid",
  "22007": "invalid",
  "22008": "invalid",
};

/** Raw text, by kind, checked in this order. */
const RAW_TEXT: [RegExp, ErrorKind][] = [
  [
    /failed to fetch|networkerror when attempting to fetch|^load failed$|\bfetch failed\b|network request failed|\b(econnrefused|econnreset|enotfound|eai_again|ehostunreach|enetunreach)\b|socket hang up|getaddrinfo/i,
    "offline",
  ],
  [
    /\bjwt expired\b|\bjwserror\b|\binvalid jwt\b|\bjwt malformed\b|invalid refresh token|refresh_token_not_found|auth session missing|^unauthorized\b/i,
    "session",
  ],
  [
    /\bpermission denied\b|violates row-level security|insufficient_privilege|^forbidden\b/i,
    "permission",
  ],
  [
    /relation "[^"]+" does not exist|column "?[\w.]+"? (of relation "[^"]+" )?does not exist|function [\w.]+\(.*\) does not exist|could not find the (table|function|relation|column)|in the schema cache|schema "[^"]+" does not exist/i,
    "notSetUp",
  ],
  [
    /canceling statement due to statement timeout|\betimedout\b|connecttimeouterror|und_err_\w+_timeout|operation was aborted due to timeout|\btimeouterror\b/i,
    "timeout",
  ],
  [
    /too many connections|remaining connection slots|deadlock detected|could not obtain lock|\b429 too many requests\b/i,
    "busy",
  ],
  [/duplicate key value violates unique constraint/i, "duplicate"],
  [
    /invalid input syntax for|violates (check|not-null|foreign key) constraint|null value in column|value too long for type|out of range for type|invalid input value for enum/i,
    "invalid",
  ],
  [
    /\b(typeerror|referenceerror|syntaxerror|rangeerror|evalerror|urierror)\b|cannot read propert(y|ies) of (undefined|null)|cannot set propert(y|ies) of (undefined|null)|(^|\s)[\w$.]+ is not a function\b|^[a-z_$][\w$]* is not defined$|undefined is not an object|unexpected token .{0,40}json|unexpected end of json|is not valid json|internal server error|bad gateway|service unavailable|gateway time-?out|<!doctype|<html|\bpgrst\d{3}\b|\bsqlstate\b|syntax error at or near|^\s*at .+:\d+:\d+\)?$|\b(binder|parser|catalog|conversion|serialization|dependency|out of memory|internal) error:|^\[object \w+\]$|^(error|undefined|null)$|^http \d{3}$/im,
    "server",
  ],
];

/** Longer than this, a message is a dump, not a sentence someone wrote. */
const MAX_WORDED = 500;

function codeOf(err: unknown): string {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === "string" ? code : "";
  }
  return "";
}

function textOf(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    const message = (err as { message?: unknown }).message;
    return typeof message === "string" ? message : "";
  }
  return "";
}

/** A JSON object or array is data, not a sentence. */
function isJson(text: string): boolean {
  const t = text.trim();
  if (!/^[[{]/.test(t)) return false;
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
}

/**
 * What kind of raw error this is, or null when its message is the app's own
 * words (or a validator's refusal) and can be shown as it is.
 */
export function errorKind(err: unknown): ErrorKind | null {
  if (validatorIssues(err)) return null;
  const code = codeOf(err);
  if (Object.hasOwn(CODE_KIND, code)) return CODE_KIND[code]!;
  const text = textOf(err).trim();
  for (const [pattern, kind] of RAW_TEXT) if (pattern.test(text)) return kind;
  // Any other PostgREST or SQLSTATE code is the database talking (P0001 is
  // the app's own SQL, raising words meant for the reader).
  if (
    /^PGRST\d+$/.test(code) ||
    (/^[0-9A-Z]{5}$/.test(code) && /\d/.test(code) && code !== "P0001")
  ) {
    return "server";
  }
  if (!text || text.length > MAX_WORDED || isJson(text)) return "server";
  return null;
}

/** Whether the error's text was written by a machine rather than for a person. */
export function isRawError(err: unknown): boolean {
  return errorKind(err) !== null;
}

/**
 * The message to show for `err`: the app's own words when that is what it
 * carries, one plain sentence for raw text of a known kind, and `fallback`
 * for any other raw text.
 */
export function userErrorMessage(err: unknown, fallback: string = GENERIC_ERROR_TEXT): string {
  const kind = errorKind(err);
  if (kind === null) {
    return validatorIssues(err) ? validatorErrorText(err) : textOf(err).trim();
  }
  return kind === "server" ? fallback : KIND_TEXT[kind];
}
