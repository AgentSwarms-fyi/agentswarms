import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  P,
  Shot,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/agents_/tools")({
  head: () => ({
    meta: [
      { title: "Agent Builder · Tools — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Every tool an agent can be given, what each one reads or does, and how to limit an agent to the tables and MCP servers it needs.",
      },
      { property: "og:title", content: "Agent Builder · Tools — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Every tool, and the tables and MCP servers an agent may use.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/agents/tools" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/agents/tools" }],
  }),
  component: AgentsToolsPage,
});

function AgentsToolsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Agent Builder · Tools"
        description="Every tool an agent can be given, what each one reads or does, and how to limit an agent to the tables and MCP servers it needs."
      />
      <P>
        Part of the <DocLink to="/docs/agents">Agent Builder</DocLink> guide. Give an agent the two
        or three tools its job needs: each one more is another choice it can get wrong.
      </P>

      {/* ── TOOLS ── */}
      <H2 id="tools">Tab 6 — Tools</H2>
      <Shot
        src="/docs-shots/agents/tools.jpg"
        alt="The Tools tab: built-in tools grouped as Search and retrieval, Knowledge and Data, each with a switch: Web search, Web browser, Knowledge base search set to Auto, Knowledge graph search, SQL query and Semantic metrics; a count of tools enabled at the top"
        width={524}
        height={442}
        caption="Tools are grouped by what they reach. Knowledge base search turns itself on when a collection is attached."
      />
      <P>Each tool is a toggle. The "Needs" column says what to configure once it is on.</P>
      <Table
        headers={["Tool", "Needs", "What the agent can do"]}
        rows={[
          [
            <>
              Web search <C key="a">web_search</C>
            </>,
            "Nothing (built-in Firecrawl), or your own key",
            "Live web search. Provider choice: built-in Firecrawl, your own Firecrawl, Brave, SerpAPI or Tavily — each exposes an API key field.",
          ],
          [
            <>
              Web browser <C key="b">web_browse</C>
            </>,
            "Nothing, or a ScrapingBee key",
            "Fetch one URL as clean markdown. Works with no key via the built-in fetcher, which does not run JavaScript — a client-rendered page comes back flagged as thin. A Firecrawl or ScrapingBee key adds JavaScript rendering. Private and link-local addresses are refused.",
          ],
          [
            <>
              Knowledge base search <C key="c">kb_search</C>
            </>,
            "A linked KB",
            "Semantic search over collections linked on the Knowledge tab. Auto-enabled when you link one.",
          ],
          [
            <>
              Knowledge graph search <C key="d">kb_graph_search</C>
            </>,
            "A KB with a built graph",
            "Multi-hop search over entity relationships. Build the graph in Knowledge → Graph first, or it returns nothing.",
          ],
          [
            <>
              SQL query <C key="e">sql_query</C>
            </>,
            "Allowed tables",
            "Read-only SELECT over the tables you list. Writes and DDL are rejected before execution.",
          ],
          [
            <>
              Enterprise Ontology <C key="o">ontology_query</C>
            </>,
            "Chosen ontologies",
            <>
              Ask about business objects, follow their links, read certified metrics and request
              changes through approved actions in an{" "}
              <DocLink key="eo" to="/docs/ontology">
                Enterprise Ontology
              </DocLink>
              . <strong>Deny by default</strong>, like Semantic metrics. Queries run as the person
              chatting (the owner on a scheduled run) with their share restrictions; an action
              request waits for a person unless the action type lets agents run it. Answers carry
              the ontology&apos;s trust envelope.
            </>,
          ],
          [
            <>
              Semantic metrics <C key="f">metric_query</C>
            </>,
            "Chosen semantic models",
            <>
              Query governed metrics from the{" "}
              <DocLink key="s" to="/docs/semantics">
                Semantic Layer
              </DocLink>
              . <strong>Deny by default</strong> — pick the models this agent may read; enabling the
              toggle alone gives it none, and the tool is not offered to the model at all until you
              do. The catalogue of selected models goes into the prompt on every call, so narrowing
              it is cheaper and more accurate as well as safer.
            </>,
          ],
          [
            <>
              Calculator <C key="g">calculator</C>
            </>,
            "Nothing",
            "Arithmetic, percentages, formulas. Enable on ANY agent that handles numbers.",
          ],
          [
            <>
              Date &amp; time <C key="h">datetime</C>
            </>,
            "Nothing",
            "Current date/time in any IANA timezone.",
          ],
          [
            <>
              Weather <C key="i">weather</C>
            </>,
            "Nothing",
            "Conditions and a 3-day forecast via Open-Meteo.",
          ],
          [
            <>
              n8n workflow <C key="j">n8n_run_workflow</C>
            </>,
            "Webhook URL",
            "Trigger a workflow on your n8n instance. Set the Webhook URL in the Workflows section below the toggles.",
          ],
          [
            <>
              MCP tool <C key="k">mcp_call_tool</C>
            </>,
            "Allowed MCP servers",
            <>
              Call tools on servers you allow-list — see{" "}
              <DocLink key="m" to="/docs/mcp">
                MCP servers
              </DocLink>
              .
            </>,
          ],
        ]}
      />

      <H3 id="allowed-tables">Allowed tables · Allowed MCP servers</H3>
      <P>
        These two multi-selects are the agent's data boundary. It can only query tables listed in{" "}
        <strong>Allowed tables</strong>, and only reach servers listed in{" "}
        <strong>Allowed MCP servers</strong>. Leaving either empty means that tool has nothing to
        work with.
      </P>
      <Callout kind="warn" title="Three tools is a good number; eight is not">
        The model chooses from tool descriptions on every turn. With a handful it chooses well; with
        many it pattern-matches on whichever description sounds richest and runs SQL against a table
        that cannot answer the question instead of searching the web. If an agent seems to need
        eight tools, it probably wants to be a <DocLink to="/docs/swarms">swarm</DocLink> of three
        narrow ones. Measured: the same twenty knowledge-base questions cost about 2,400 prompt
        tokens a turn with the knowledge base alone and 10,400 with thirteen tools enabled — the
        answers were identical, the bill was not — and a question with a percentage in it went round
        the calculator three times, four times the tokens and twice the wait. Most tools cost
        150–700 prompt tokens before they are called; SQL query is the exception, because its
        description carries your tables and their columns — budgeted at 4,000 characters (
        <C>SQL_TOOL_SCHEMA_MAX_CHARS</C>), the rest by name for <C>list_data_tables</C> to fill in.
      </Callout>

      <NextPrev current="/docs/agents/tools" />
    </>
  );
}
