// Registers global server-fn middleware. Without `attachSupabaseAuth`,
// every protected serverFn call goes out without an Authorization header
// and `requireSupabaseAuth` rejects it with 401 — which silently breaks
// embedding, memory, traces, etc.
//
// Note: any future middleware added here runs on ALL server functions.
// Keep only concerns every call shares here (signing the call, and how its
// refusals read); per-route logic belongs in the individual `createServerFn`
// chain.
//
// First: Zod must be told before any schema is built (src/lib/zodNoEval.ts).
import "@/lib/zodNoEval";
import { createCsrfMiddleware, createStart } from "@tanstack/react-start";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";
import { readableValidatorErrors } from "@/lib/readableValidatorErrors";

// Server functions are same-origin RPC, so a call from another site is
// refused with 403 (R359). With no start instance TanStack applies this check
// itself; an instance that sets no requestMiddleware, as this one did, gets no
// check at all, and the warning about it prints only in development, so
// production never said. A browser call passes on Sec-Fetch-Site (or Origin,
// or Referer); a call with none of them is refused too. Nothing calls a
// server function over HTTP but the app's own pages. API routes (/api/…:
// health, the AI gateway, MCP) are not server functions and are not filtered.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

// A validator's refusal reaches the browser as its issue array in JSON, which
// most dialogs show as it is; readableValidatorErrors turns it into the
// issues' sentences for every call (R676).
export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware],
  functionMiddleware: [attachSupabaseAuth, readableValidatorErrors],
}));
