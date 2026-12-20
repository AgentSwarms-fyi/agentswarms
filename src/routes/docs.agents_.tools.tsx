import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  DocLink,
  DocsHeader,
  FieldList,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Steps,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/agents_/tools")({
  head: () => ({
    meta: [
      { title: "Choosing an agent's tools — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Give an agent the tools its job needs: the steps, every tool and what it reaches, what an empty allow-list means for each, and the workflow engines it can call.",
      },
      { property: "og:title", content: "Choosing an agent's tools — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Every tool, and what an empty allow-list means for each.",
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
        title="Choosing an agent's tools"
        description="A tool is an action the model may take in the middle of a turn: search the web, query a table, score a row with a model, call another system. The model decides when; you decide which it has, and what each may reach."
      />
      <P>
        Part of the <DocLink to="/docs/agents">Agent Builder</DocLink> guide. Give an agent the two
        or three tools its job needs: each one more is another choice it can get wrong.
      </P>

      <H2 id="tools-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            For SQL: tables in the <DocLink to="/docs/data">Data Catalog</DocLink>. For semantic
            metrics, ontologies or ML predictions: a semantic model, an ontology or a trained model
            to allow.
          </>,
          <>
            For MCP: a server connected under <DocLink to="/docs/mcp">MCP servers</DocLink>. For
            notifications: a channel under <strong>Integrations → Notifications</strong>.
          </>,
          <>
            For web search or browsing with your own account: the provider&apos;s key. Without one,
            the built-in services are used.
          </>,
        ]}
      />

      <H2 id="tools-steps">Choose them</H2>
      <Steps
        items={[
          {
            title: "Open the Tools tab",
            body: (
              <>
                Edit the agent and select <strong>Tools</strong>. The tools are grouped by what they
                reach, with the number switched on at the top.
              </>
            ),
          },
          {
            title: "Switch on what the job needs",
            body: "Each tool is a switch. A tool that needs something set (a key, a list of tables, the models it may use) shows those fields once it is on.",
          },
          {
            title: "Narrow what each may reach",
            body: (
              <>
                For SQL, semantic metrics, ontologies, ML predictions and MCP, pick what this agent
                may use. An empty list does not mean the same for each: see{" "}
                <DocLink to="/docs/agents/tools" hash="allowed-tables">
                  what an empty list means
                </DocLink>
                .
              </>
            ),
          },
          {
            title: "Save, and watch it use them",
            body: (
              <>
                Select <strong>Update agent</strong>. In Agent Chat, the <strong>Inspector</strong>{" "}
                button counts the tool calls of the answer, and its <strong>Tools</strong> tab lists
                each call and its result as it happens; the trace keeps them.
              </>
            ),
          },
        ]}
      />

      <H3 id="tools-inactive">Switched on, with nothing behind it</H3>
      <P>
        Some tools need something to work on: a trained model, a semantic model picked for the
        agent, a connected n8n. Until it is there, the tool&apos;s card says{" "}
        <strong>Nothing to use yet</strong> and what it needs, and the agent is told the same. Asked
        for a prediction with no model, it says predictions are not available instead of making one
        up.
      </P>
      <P>
        A tool call that fails twice in the same words is not made a third time: the agent is told
        to change it or to say what it could not find out.
      </P>

      {/* ── TOOLS ── */}
      <H2 id="tools">The tools</H2>
      <Shot
        src="/docs-shots/agents/tools.png"
        alt="The Tools tab: built-in tools grouped as Search and retrieval, Knowledge and Data, each with a switch: Web search, Web browser, Knowledge base search set to Auto, Knowledge graph search, SQL query and Semantic metrics; a count of tools enabled at the top"
        width={672}
        height={544}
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
            "Nothing, or a provider's key",
            <>
              Live web search, with what this app is set up with (Bedrock AgentCore on AWS,
              Firecrawl or Tavily) or a provider of the agent&apos;s own: see{" "}
              <DocLink key="ws" to="/docs/agents/tools" hash="web-settings">
                Web search and Web browser settings
              </DocLink>
              . With no key anywhere it only looks up DuckDuckGo&apos;s encyclopedia entries; a
              question those do not answer comes back as <em>web search is not set up</em>, and the
              agent says so instead of answering from memory.
            </>,
          ],
          [
            <>
              Web browser <C key="b">web_browse</C>
            </>,
            "Nothing, or a Firecrawl or ScrapingBee key",
            "Fetch one URL as clean markdown. Works with no key via the built-in reader, which does not run JavaScript — a client-rendered page comes back flagged as thin. A Firecrawl or ScrapingBee key adds JavaScript rendering. Private and link-local addresses are refused.",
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
            "Multi-hop search over entity relationships. Build the graph in Knowledge → Graph first: until one of the agent's knowledge bases has a graph, the agent is not given the tool, and the switch says so.",
          ],
          [
            <>
              SQL query <C key="e">sql_query</C>
            </>,
            "Allowed tables and connections",
            "Read-only SELECT over your uploaded tables and, when you have any, your warehouse connections and the lakehouse (as list_warehouse_tables and warehouse_query). Writes and DDL are rejected before execution.",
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
              Data health <C key="dh">data_health</C>
            </>,
            "Nothing",
            <>
              Whether a table is fresh, complete and trustworthy, from your{" "}
              <DocLink key="dm" to="/docs/data-monitors">
                data monitors
              </DocLink>{" "}
              and their open incidents.
            </>,
          ],
          [
            <>
              ML predictions <C key="mp">ml_predict</C>
            </>,
            "Models it may use",
            <>
              Score rows with trained models from{" "}
              <DocLink key="ml" to="/docs/ml/predictions" hash="agents">
                ML Models
              </DocLink>
              , yours and those shared with you. It lists the models and their inputs, then
              predicts; every prediction is audited.
            </>,
          ],
          [
            <>
              Propose ML models <C key="mt">ml_train</C>
            </>,
            "Nothing",
            "Suggest a model to train on a lakehouse table. Nothing trains until you approve the proposal in your approvals inbox.",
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
          [
            <>
              Send notification <C key="sn">send_notification</C>
            </>,
            "A connected channel",
            "Post a message to your connected Slack, Teams, Discord or webhook channels.",
          ],
        ]}
      />

      <H3 id="web-settings">Web search and Web browser settings</H3>
      <P>
        Switching either on shows its settings under the switch. A swarm&apos;s agent node has the
        same two fields in its inspector.
      </P>
      <FieldList
        items={[
          {
            name: "Provider",
            required: true,
            default: "This app's own",
            body: (
              <>
                For Web search: <strong>This app&apos;s own</strong>,{" "}
                <strong>Firecrawl (custom API key)</strong>, <strong>Brave Search</strong>,{" "}
                <strong>SerpAPI</strong> or <strong>Tavily</strong>. For Web browser: this
                app&apos;s own, Firecrawl with your own key, or <strong>ScrapingBee</strong>, which
                renders JavaScript. The app&apos;s own takes no key here. It searches with Bedrock
                AgentCore on an AWS deployment, then with Firecrawl or Tavily: the key the server is
                set up with, or else the one the person running the agent saved under{" "}
                <DocLink to="/docs/integrations" hash="websearch">
                  Integrations → Web search
                </DocLink>
                . Each person saves their own, so a shared agent searches with the key of whoever is
                chatting (the owner, on a schedule). With none of them, search answers from
                DuckDuckGo&apos;s instant answers. Pages are read by Firecrawl where there is a key,
                and by the app&apos;s own reader where there is not.
              </>
            ),
          },
          {
            name: "API key",
            required: false,
            body: (
              <>
                Shown for every provider but this app&apos;s own. Pick a secret holding the key, or
                make one: it is sent only to that provider&apos;s own host (
                <C>api.search.brave.com</C>, <C>api.tavily.com</C>, <C>serpapi.com</C>,{" "}
                <C>api.firecrawl.dev</C>, <C>app.scrapingbee.com</C>), and a secret someone shared
                with you works only if they allowed that host. Until a key is picked, the tool uses
                what the app is set up with, and the line under the field says so.
              </>
            ),
          },
        ]}
      />

      <H3 id="allowed-tables">What an empty list means</H3>
      <P>
        Five tools take a list of what this agent may reach. They do not all treat an empty list the
        same way, so read the line under each picker before saving:
      </P>
      <Table
        headers={["Tool", "Picker", "Nothing picked means", "The picker says"]}
        rows={[
          [
            "SQL query",
            "Allowed tables, and Allowed connections when you have any",
            <strong key="a">Every table and every connection you can read</strong>,
            "No selection: the agent can query every table and every connection you can read.",
          ],
          [
            "MCP tool",
            "Allowed MCP servers",
            <strong key="b">Every connected server</strong>,
            "No selection — any connected server is allowed.",
          ],
          [
            "Semantic metrics",
            "Allowed semantic models",
            "None: the tool is not offered to the model",
            "No models selected — this tool is inactive and costs the agent nothing.",
          ],
          [
            "Enterprise Ontology",
            "Ontologies this agent may use",
            "None: the tool is not offered to the model",
            "No ontologies selected — this tool is inactive and costs the agent nothing.",
          ],
          [
            "ML predictions",
            "Models this agent may predict with",
            "Every model you can use, until you change the selection; after that, exactly what is picked, and none if you clear it",
            "No models selected — this agent cannot predict. (Allow every model again restores the first.)",
          ],
        ]}
      />
      <Callout kind="warn" title="An empty table list is the widest, not the narrowest">
        An agent with SQL query on and nothing picked can query every table its owner can read,
        including any shared with them, and every warehouse connection they have made, the lakehouse
        among them. For anything other people talk to, pick what it may read. The same holds for MCP
        servers.
      </Callout>
      <P>
        Tables and connections are one pick. Once anything is ticked the agent reads exactly what is
        ticked: tick two tables and no connection, and it can query those two tables and no
        warehouse; tick only <strong>Lakehouse</strong>, and it can query the lakehouse and no
        uploaded table. The line under the picker says which, for example{" "}
        <em>The agent will only see 1 table, and no connection.</em> A connection the agent was not
        given is refused if the model names it anyway, with the names it may use. A swarm&apos;s
        agent node has the same two lists in its inspector, and a node that ticks either replaces
        both of its agent&apos;s lists for that run.
      </P>

      <H2 id="workflow-engines">Workflow and automation engines</H2>
      <P>
        Below the tools, <strong>Workflow &amp; automation platforms</strong> lists ten engines,
        each with a switch and its own settings. When the agent runs, only <strong>n8n</strong> is
        called, through the <C>n8n_run_workflow</C> tool, at its <strong>Webhook URL</strong> and
        limited to the <strong>Allowed workflow IDs</strong> when you list any. The other nine
        (Activepieces, Node-RED, Windmill, Temporal, Apache Airflow, Huginn, Zapier, Make and a
        custom webhook) are saved with the agent and listed when it is exported as code, and nothing
        calls them yet; the section says so.
      </P>
      <P>
        <strong>Quick n8n webhook (legacy)</strong>, at the bottom, is different: after every
        answer, it posts the question, the answer, the model and the time taken to the URL you give,
        for an n8n flow to act on.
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
