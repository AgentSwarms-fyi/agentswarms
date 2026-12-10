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

/** Under "Built-in Firecrawl": whose key a run uses, and what happens with none. */
export function BuiltInWebToolHint({ tool, className }: { tool: WebTool; className: string }) {
  return (
    <p className={className}>
      No key here. A run uses the Firecrawl key this server is set up with, or else the one the
      person running the agent saved under{" "}
      <span className="font-medium text-foreground">Integrations → Web search</span>. With neither,{" "}
      {tool === "web_search"
        ? "search answers from DuckDuckGo's instant answers: encyclopedia entries, not web results."
        : "pages are read by the built-in reader, which does not run JavaScript."}
    </p>
  );
}

/** Under a provider's API key while none is picked. */
export function MissingWebToolKeyHint({ className }: { className: string }) {
  return (
    <p className={className}>
      No key picked yet. Until one is, this tool runs as built-in Firecrawl.
    </p>
  );
}
