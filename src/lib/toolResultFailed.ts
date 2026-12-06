/**
 * Whether a tool's result says the call failed, though the tool returned.
 *
 * FOUND IN R618. Most tools answer a failure as JSON rather than throwing:
 * `{"error": "Binder Error: …"}` from a query, `{"error": "Unknown MCP server:
 * …"}` from the MCP tools, a JSON-RPC error or an `isError` result from the
 * MCP server itself. The badge a person reads in the inspector and in Traces
 * was set only by whether the handler threw, so each of those read **ok** over
 * a result that said otherwise (the Logs & traces tutorial had to tell readers
 * to "read the result, not the badge"), and the failed call's sources were
 * still listed under the answer.
 *
 * Read only for the badge and the sources: the model is given the result as
 * it is either way, which is how it learns what went wrong and tries again.
 */
export function toolResultFailed(result: string): boolean {
  const text = result.trimStart();
  if (!text.startsWith("{")) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const obj = parsed as Record<string, unknown>;

  // Our own tools: a non-empty error string, beside data or not.
  if (typeof obj.error === "string") return obj.error.trim().length > 0;
  // A JSON-RPC error, as an MCP server sends one: { error: { code, message } }.
  if (obj.error && typeof obj.error === "object" && "message" in obj.error) return true;
  // An MCP tool that ran and reported failure: { result: { isError: true } }.
  const inner = obj.result;
  if (inner && typeof inner === "object" && (inner as { isError?: unknown }).isError === true) {
    return true;
  }
  return false;
}
