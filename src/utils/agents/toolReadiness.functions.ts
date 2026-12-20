// Which of an agent's switched-on tools have nothing behind them, for the
// agent builder to say beside each switch.
//
// The answer is the registry's own: the turn's tools are resolved as Agent Chat
// would resolve them for the person editing, and what came to nothing is named.
// A second set of rules here would be a second answer.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { InactiveTool } from "@/lib/inactiveTools";

const names = z.array(z.string().max(200)).max(500).optional();

export const agentToolReadiness = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    z
      .object({
        toggles: z.record(z.string().max(60), z.boolean()),
        knowledgeBaseIds: z.array(z.string().uuid()).max(100),
        sqlTables: names,
        sqlConnections: names,
        metricModels: names,
        ontologies: names,
        mlModels: names,
        webSearchProvider: z.string().max(60).optional(),
      })
      .parse(v),
  )
  .handler(async ({ data, context }): Promise<{ inactive: InactiveTool[] }> => {
    const { enabledToolsFromToggles } = await import("@/utils/tools/agentToggles");
    const { resolveAgentTools, webSearchIsSetUp } = await import("@/utils/tools/registry.server");
    const asked = enabledToolsFromToggles(data.toggles) ?? [];
    const ctx = { sb: context.supabase, userId: context.userId, agentId: null };
    const picked = (data.sqlTables?.length ?? 0) + (data.sqlConnections?.length ?? 0) > 0;
    const resolved = await resolveAgentTools(ctx, {
      enabledTools: asked,
      extraKbIds: data.knowledgeBaseIds,
      toolConfigs: {
        // Both empty is every table and connection, as the builder saves it.
        ...(picked
          ? {
              sql_table_names: data.sqlTables ?? [],
              sql_connection_names: data.sqlConnections ?? [],
            }
          : {}),
        metric_model_names: data.metricModels,
        ontology_names: data.ontologies,
        ml_model_names: data.mlModels,
      },
    });
    const inactive = [...resolved.inactive];
    if (asked.includes("web_search") && !(await webSearchIsSetUp(ctx, data.webSearchProvider)))
      inactive.push({
        id: "web_search",
        name: "Web search",
        needs:
          "a search provider key (Firecrawl under Integrations, or a Brave, Tavily or SerpAPI key below). Without one it only looks up encyclopedia entries",
      });
    return { inactive };
  });
