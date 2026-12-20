// Tools that are switched on and have nothing behind them.
//
// FOUND BY TESTERS: with no trained model, an agent with ML predictions on was
// simply not given the tool. Nothing said so, on the screen or to the model,
// and it answered as if a prediction were possible. A tool that cannot be used
// is named, with what it needs, in both places.
//
// Pure: the registry, the agent builder and the tests share it.

/** For each switch: the functions any one of which makes it usable, and what it needs. */
export const TOOL_NEEDS: Record<
  string,
  { functions: readonly string[]; name: string; needs: string }
> = {
  kb_search: {
    functions: ["kb_search"],
    name: "Knowledge base search",
    needs: "a knowledge base linked to this agent",
  },
  kb_graph_search: {
    functions: ["kb_graph_search"],
    name: "Knowledge graph search",
    needs: "a knowledge base linked to this agent, with its graph built",
  },
  sql_query: {
    functions: ["sql_query", "warehouse_query"],
    name: "SQL query",
    needs: "a data table, a warehouse connection or the lakehouse that this agent may read",
  },
  metric_query: {
    functions: ["metric_query"],
    name: "Semantic metrics",
    needs: "a semantic model picked for this agent",
  },
  ontology_query: {
    functions: ["ontology_query"],
    name: "Enterprise Ontology",
    needs: "an ontology picked for this agent",
  },
  data_health: {
    functions: ["data_health"],
    name: "Data health",
    needs: "a data monitor",
  },
  ml_predict: {
    functions: ["ml_predict"],
    name: "ML predictions",
    needs: "a trained model that is yours or shared with you",
  },
  ml_train: {
    functions: ["ml_propose_model"],
    name: "Propose ML models",
    needs: "a lakehouse table to train on",
  },
  n8n_run_workflow: {
    functions: ["n8n_run_workflow"],
    name: "n8n workflow",
    needs: "an active n8n connection under Integrations",
  },
  mcp_call_tool: {
    functions: ["mcp_call_tool"],
    name: "MCP tools",
    needs: "an active MCP server this agent may use",
  },
  send_notification: {
    functions: ["send_notification"],
    name: "Notifications",
    needs: "a notification channel under Integrations",
  },
};

export type InactiveTool = { id: string; name: string; needs: string };

/** Of the tools asked for, the ones that came to nothing. */
export function inactiveTools(
  asked: readonly string[] | undefined,
  offered: readonly string[],
): InactiveTool[] {
  const have = new Set(offered);
  return [...new Set(asked ?? [])].flatMap((id) => {
    const t = TOOL_NEEDS[id];
    return t && !t.functions.some((f) => have.has(f)) ? [{ id, name: t.name, needs: t.needs }] : [];
  });
}

/** What the model is told, so it says what is missing instead of making do. */
export function inactiveToolsNote(inactive: readonly InactiveTool[]): string {
  if (inactive.length === 0) return "";
  return (
    "SWITCHED ON BUT NOT AVAILABLE — these are enabled for this assistant and cannot be used yet:\n" +
    inactive.map((t) => `- ${t.name}: needs ${t.needs}.`).join("\n") +
    "\nIf the question needs one of them, say that it is not available and what it needs. Do not " +
    "estimate, predict or answer from memory in its place, and do not offer to do it."
  );
}
