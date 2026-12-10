// A field a server function refuses is said in words, in every dialog (R676).
//
// FOUND FROM THE UI. Lakehouse → Shares → Add a table you own, Shared as
// "Q3 revenue" → Add table: the toast was the validator's issue array as JSON,
// `[ { "origin": "string", "code": "invalid_format", ... } ]`. A validator
// throws a ZodError, whose message is that JSON, and the transport carries the
// message alone. Most dialogs show `e.message`, so each one showed the JSON.
//
// Registered once in src/start.ts, this runs in the browser around every
// server-function call: an error that is a validator's issue array comes back
// as a ValidatorRefusal (its sentences, the issues kept on it); anything else,
// redirects included, is thrown as it was. On the server nothing changes.
import { createMiddleware } from "@tanstack/react-start";

import { ValidatorRefusal, validatorIssues } from "./validatorError";

/** A validator's error as its sentences; any other error, the same object. */
export function toReadableError(e: unknown): unknown {
  if (e instanceof ValidatorRefusal) return e;
  const issues = validatorIssues(e);
  return issues ? new ValidatorRefusal(issues) : e;
}

export const readableValidatorErrors = createMiddleware({ type: "function" }).client(
  async ({ next }) => {
    try {
      return await next();
    } catch (e) {
      throw toReadableError(e);
    }
  },
);
