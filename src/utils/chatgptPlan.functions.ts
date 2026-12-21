// Client-safe server-function wrappers for Sign in with ChatGPT.
// OAuth tokens remain server-side; these handlers return only URLs, profile
// metadata, and model ids.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const connectionId = z.object({ connectionId: z.string().uuid() });

export const startChatGPTPlanSignIn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z.object({ connectionId: z.string().uuid().optional() }).parse(input ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { startChatGPTPlanAuthorization } = await import("./chatgptPlan.server");
    return startChatGPTPlanAuthorization(context.userId, data.connectionId);
  });

export const getChatGPTPlanConnections = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { listChatGPTPlanConnections } = await import("./chatgptPlan.server");
    return { connections: await listChatGPTPlanConnections(context.userId) };
  });

export const selectChatGPTPlanConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => connectionId.parse(input))
  .handler(async ({ data, context }) => {
    const { selectChatGPTPlanConnection } = await import("./chatgptPlan.server");
    await selectChatGPTPlanConnection(context.userId, data.connectionId);
    return { ok: true as const };
  });

export const disconnectChatGPTPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => connectionId.parse(input))
  .handler(async ({ data, context }) => {
    const { revokeAndDeleteChatGPTPlanConnection } = await import("./chatgptPlan.server");
    return revokeAndDeleteChatGPTPlanConnection(context.userId, data.connectionId);
  });

export const listChatGPTPlanModels = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { listChatGPTPlanModels } = await import("./chatgptPlan.server");
    return { models: await listChatGPTPlanModels(context.userId) };
  });
