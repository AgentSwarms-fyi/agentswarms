// Server function for creating an MCP server row with its bearer token
// encrypted at rest. The browser used to insert mcp_servers directly (plaintext
// auth_token); it now posts here so the token is AES-GCM encrypted server-side
// and never stored in the clear. Imported by the client route, so the crypto
// helper is dynamically imported inside the handler.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const SaveSchema = z.object({
  name: z.string().min(1).max(120),
  type: z.enum(["database", "filesystem", "git", "api", "custom"]),
  endpoint: z.string().min(1).max(2000),
  description: z.string().max(2000).optional().default(""),
  auth_type: z.enum(["none", "token"]).default("none"),
  auth_token: z.string().max(4000).optional().default(""),
});

export const saveMcpServer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => SaveSchema.parse(input))
  .handler(
    async ({ data, context }): Promise<{ ok: true; id: string } | { ok: false; error: string }> => {
      const { supabase, userId } = context;

      // FOUND IN R617: agents call a server by its name, and two of one name
      // made every call to either answer "Unknown MCP server".
      const { data: clash, error: clashError } = await supabase
        .from("mcp_servers")
        .select("id")
        .eq("user_id", userId)
        .eq("name", data.name)
        .limit(1);
      if (clashError) {
        return {
          ok: false,
          error: `Could not check whether the name is in use: ${clashError.message}`,
        };
      }
      if (clash && clash.length > 0) {
        return {
          ok: false,
          error: `You already have a server named "${data.name}", and agents call a server by its name. Give this one another name.`,
        };
      }

      const { encryptMcpAuthToken } = await import("./auth.server");

      // Only encrypt+store a token when the server actually uses bearer auth.
      const enc =
        data.auth_type === "token" ? await encryptMcpAuthToken(data.auth_token, userId) : null;

      const { data: row, error } = await supabase
        .from("mcp_servers")
        .insert({
          user_id: userId,
          name: data.name,
          type: data.type,
          endpoint: data.endpoint,
          description: data.description || "Custom MCP server.",
          auth_type: data.auth_type,
          auth_token: null,
          auth_token_enc: enc,
          // R672 FOUND (8080, 800px): a new server was saved as connected and
          // checked a moment ago, before anything had checked it. For the
          // whole first check (up to two minutes on one that has to start)
          // its card read Active and "0s ago", the header counted it, its
          // button read a greyed Disconnect where the guide promises
          // Connecting…, and agents could call it. Disconnected is the one
          // status agents are refused (R665). The panel checks it straight
          // after this insert, and that check sets the status it earns.
          status: "disconnected",
          tools_count: 0,
          last_ping: null,
        })
        .select("id")
        .maybeSingle();

      if (error || !row) return { ok: false, error: error?.message ?? "Failed to add server" };
      return { ok: true, id: row.id };
    },
  );
