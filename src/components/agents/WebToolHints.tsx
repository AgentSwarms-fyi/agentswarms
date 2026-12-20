// What a web tool uses for its key, said under its provider picker (R681).
//
// FOUND READING THE TOOLS TAB AGAINST THE TOOL. The agent form said "Connect
// Firecrawl once in Connectors and every agent using built-in Firecrawl will
// share it", and a swarm agent node "Uses the workspace Firecrawl key from
// Connectors". There is no Connectors page: a Firecrawl key is saved under
// Integrations → Web search, and it is the saver's own (R668), so a run uses
// the key of the person running the agent, after the one the server is set up
// with (registry.server.ts resolveFirecrawlKey). With neither, search answers
// from DuckDuckGo's instant answers and browsing from the built-in reader,
// which neither hint said. And a provider that takes a key, picked with none,
// quietly ran as built-in Firecrawl.
//
// One component for both forms, so the two cannot drift again.

type WebTool = "web_search" | "web_browse";

/** Under "This app's own": what a run uses, and what happens with nothing set up. */
export function BuiltInWebToolHint({ tool, className }: { tool: WebTool; className: string }) {
  const where = <span className="font-medium text-foreground">Integrations → Web search</span>;
  return tool === "web_search" ? (
    <p className={className}>
      No key here. A run searches with what this app is set up with: Bedrock AgentCore on AWS, then
      Firecrawl or Tavily, with the server&apos;s key or the one the person running the agent saved
      under {where}. With none of them, search answers from DuckDuckGo&apos;s instant answers:
      encyclopedia entries, not web results.
    </p>
  ) : (
    <p className={className}>
      No key here. Pages are read by the app&apos;s own reader, which does not run JavaScript, or by
      Firecrawl where this server has a key for it or the person running the agent saved one under{" "}
      {where}.
    </p>
  );
}

/** Under a provider's API key while none is picked. */
export function MissingWebToolKeyHint({ className }: { className: string }) {
  return (
    <p className={className}>
      No key picked yet. Until one is, this tool uses what the app is set up with.
    </p>
  );
}
