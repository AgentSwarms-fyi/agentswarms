// What a server log keeps of a failure.
//
// A failure is said to the person in words (userErrorMessage, chatFailure.ts)
// and kept in the server log for whoever debugs it. The log used to get the
// whole error. FOUND IN REVIEW (PR 214): a database error's `details` and
// `hint` can carry the row's own values (a failed foreign key names the agent
// id it refused), and a web service's error is its whole response body. The
// log needs only which operation failed and how, so it gets this instead.
//
// Pure, so the server files and their tests share it
// (tests/unit/playgroundFriendlyErrors.test.ts).

/**
 * The database's code and message (a SQLSTATE such as 42501, or PostgREST's
 * PGRST…), or a thrown error's name and message. Never `details` or `hint`.
 */
export function failureForLog(error: unknown): { code?: string; message: string } {
  if (error instanceof Error) return { code: error.name, message: error.message };
  if (error && typeof error === "object") {
    const e = error as { code?: unknown; message?: unknown };
    return {
      ...(typeof e.code === "string" && e.code ? { code: e.code } : {}),
      message: typeof e.message === "string" ? e.message : "(no message)",
    };
  }
  return { message: String(error) };
}
