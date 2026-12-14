// The profile's other fields on the Account page: display name, current role,
// designation and bio, and where the picture's file lives. First and last
// name and organization are in personName.ts.
//
// These took any length: a role or a bio of any size went to the profile, the
// user list and the IAM pages. The table holds the same limits for role,
// designation and bio (20261223000000_profile_fields_max_length). The display
// name is limited here only: the signup trigger fills it from the provider's
// full name or the email, and a limit in the table could fail a signup.
import { PERSON_NAME_MAX_LENGTH, clipName, tidyName } from "@/lib/personName";

/** Room for a first name, a space and a last name. */
export const DISPLAY_NAME_MAX_LENGTH = PERSON_NAME_MAX_LENGTH * 2 + 1;
/** A current role or a designation, in characters. */
export const JOB_TITLE_MAX_LENGTH = 100;
/** The short bio, in characters. */
export const BIO_MAX_LENGTH = 300;

const charLength = (s: string) => Array.from(s).length;

// Invisible format characters other than the two joiners (see personName.ts),
// and control characters other than the line break a bio may hold.
const INVISIBLE = /(?![‌‍])\p{Cf}/gu;
const CONTROL = /(?![\n])\p{Cc}/gu;

/**
 * A bio as it should be saved: lines kept, each line's spaces tidied, at most
 * one empty line in a row, and nothing invisible.
 */
export function tidyText(s: string): string {
  return s
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(INVISIBLE, "")
    .replace(CONTROL, "")
    .split("\n")
    .map((line) => line.replace(/\s+/gu, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The display name made from a first and a last name. */
export function composedDisplayName(first: string, last: string): string {
  return clipName(
    [tidyName(first), tidyName(last)].filter(Boolean).join(" "),
    DISPLAY_NAME_MAX_LENGTH,
  );
}

// The joiners sit outside the brackets (see personName.ts).
const DISPLAY_CHARS = /^(?:[\p{L}\p{M}\p{N} '’.()-]|‌|‍)+$/u;
const TITLE_CHARS = /^(?:[\p{L}\p{M}\p{N} &/,.'’()+#:-]|‌|‍)+$/u;

/** Why `raw` cannot be the display name, or null. Empty is fine: it follows the name. */
export function displayNameProblem(raw: string): string | null {
  const name = tidyName(raw);
  const n = charLength(name);
  if (n === 0) return null;
  if (n > DISPLAY_NAME_MAX_LENGTH) {
    return `Keep the display name to ${DISPLAY_NAME_MAX_LENGTH} characters (it has ${n})`;
  }
  if (!DISPLAY_CHARS.test(name)) {
    return "Use only letters, numbers, spaces and - ' . ( ) in the display name";
  }
  if (!/\p{L}/u.test(name)) return "The display name needs at least one letter";
  return null;
}

/** Why `raw` cannot be the current role or designation, or null. Empty is fine. */
export function jobTitleProblem(raw: string, field: "current role" | "designation"): string | null {
  const title = tidyName(raw);
  const n = charLength(title);
  if (n === 0) return null;
  if (n > JOB_TITLE_MAX_LENGTH) {
    return `Keep the ${field} to ${JOB_TITLE_MAX_LENGTH} characters (it has ${n})`;
  }
  if (!TITLE_CHARS.test(title)) {
    return `Use only letters, numbers, spaces and & / , . ' ( ) + # : - in the ${field}`;
  }
  if (!/\p{L}/u.test(title)) return `The ${field} needs at least one letter`;
  return null;
}

/** Why `raw` cannot be the bio, or null. Empty is fine. */
export function bioProblem(raw: string): string | null {
  const n = charLength(tidyText(raw));
  return n > BIO_MAX_LENGTH ? `Keep the bio to ${BIO_MAX_LENGTH} characters (it has ${n})` : null;
}

/** The file name ending for each picture type the avatars bucket takes. */
export const AVATAR_EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

/**
 * The avatars bucket's path of `url` when it is this person's own uploaded
 * picture (`<user id>/…`), else null: a picture from a sign-in provider, or
 * anything else, is not ours to delete.
 */
export function ownAvatarPath(url: string | null | undefined, userId: string): string | null {
  if (!url) return null;
  const marker = "/storage/v1/object/public/avatars/";
  const at = url.indexOf(marker);
  if (at < 0) return null;
  let path: string;
  try {
    path = decodeURIComponent(url.slice(at + marker.length).split(/[?#]/)[0]);
  } catch {
    return null;
  }
  if (!path.startsWith(`${userId}/`) || path.includes("..") || path.length <= userId.length + 1) {
    return null;
  }
  return path;
}
