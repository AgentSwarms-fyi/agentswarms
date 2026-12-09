/**
 * The address the server calls a connected MCP server at.
 *
 * R665: an sse:// endpoint is called as https://. The connection probe and the
 * bearer-token check already did that, and agents alone refused it, so a server
 * the page showed as connected failed every call. Only Streamable HTTP is
 * spoken either way: a server that speaks nothing but the older SSE transport
 * does not connect. Null: not callable from the server (stdio:// and the like,
 * which run on someone's own machine).
 */
export function mcpCallUrl(endpoint: string): string | null {
  if (/^https?:\/\//i.test(endpoint)) return endpoint;
  if (/^sse:\/\//i.test(endpoint)) return endpoint.replace(/^sse:\/\//i, "https://");
  return null;
}
