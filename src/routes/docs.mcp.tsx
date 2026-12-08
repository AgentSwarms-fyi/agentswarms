import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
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
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/mcp")({
  head: () => ({
    meta: [
      { title: "MCP servers — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Connect Model Context Protocol servers so agents can call tools owned by other systems, with per-agent allow-lists.",
      },
      { property: "og:title", content: "MCP servers — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Give agents tools that live in other systems.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/mcp" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/mcp" }],
  }),
  component: McpPage,
});

function McpPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Integrate & ship"
        title="MCP servers"
        description="The Model Context Protocol is a standard way for a system to expose its tools to any agent. Connect one and its tools become available to yours."
      />

      <P>
        Open <strong>Integrations → MCP Servers</strong>. Once a server is connected and
        allow-listed on an agent, the agent can discover its tools and call them.
      </P>

      <Callout kind="why">
        Before MCP, every integration was bespoke: someone wrote a wrapper per system, per platform.
        MCP inverts it — the system that owns a capability describes its own tools once, and any
        MCP-speaking agent can use them. The practical benefit is that the team owning the ticketing
        system owns its tool definitions, instead of you guessing at their API.
      </Callout>

      <Shot
        src="/docs-shots/mcp/servers.png"
        alt="The MCP Servers page with one connected server: its endpoint URL, Active status, the two tools it exposes (greet and word_count) with their descriptions, and Disconnect and Refresh; an Add MCP server tile beside it"
        width={784}
        height={552}
        caption="Integrations → MCP Servers. A connected server lists the tools it exposes; Refresh reads them again after the server changes. This one was deployed from MCP Builder."
      />

      <H2 id="mcp-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            An MCP server that speaks Streamable HTTP or SSE at a URL the app can reach. A stdio
            server, which runs on a laptop, cannot be called; wrap it, or build one here (see{" "}
            <a href="#build">Building your own MCP server</a>).
          </>,
          <>
            If the server needs a token, the token saved in{" "}
            <DocLink to="/docs/secrets">Secrets</DocLink>, or ready to paste when the dialog offers
            to create one in place.
          </>,
          <>
            An agent to give its tools to (see{" "}
            <DocLink to="/docs/agents/tools">Giving an agent tools</DocLink>).
          </>,
        ]}
      />

      <H2 id="connect">Connecting a server</H2>
      <Steps
        items={[
          {
            title: "Add the endpoint",
            body: (
              <>
                <strong>Add MCP server</strong>, then the server&apos;s Streamable HTTP URL (
                <C>https://…</C>) or its SSE URL (<C>sse://…</C>). It must be reachable from
                wherever the app runs: a server on a private network won&apos;t be reachable from a
                hosted instance, and a stdio server, which runs on a laptop, can&apos;t be called at
                all.
              </>
            ),
          },
          {
            title: "Set authentication",
            body: (
              <>
                None, or a bearer token picked from your{" "}
                <DocLink to="/docs/secrets">Secrets</DocLink> (or created there in place). The token
                is sent to this endpoint and nowhere else, and rotating the secret is one edit. Then{" "}
                <strong>Connect server</strong>.
              </>
            ),
          },
          {
            title: "Test the connection",
            body: "The page lists the tools the server advertises. An empty list means it connected but exposes nothing — usually an auth scope problem.",
          },
          {
            title: "Allow-list it on an agent",
            body: (
              <>
                In the Agent Builder, enable <C>mcp_call_tool</C> and choose which servers this
                agent may reach. An agent with no allow-list entry cannot call any server.
              </>
            ),
          },
        ]}
      />

      <H3 id="server-fields">Every field on a server</H3>
      <P>
        The <strong>Add MCP server</strong> dialog, by the names it shows.
      </P>
      <FieldList
        items={[
          {
            name: "Server name",
            required: true,
            body: (
              <>
                How agents refer to it: this exact text goes in <C>server_name</C> on a call and in
                an agent&apos;s allow-list.
              </>
            ),
            example: "Production PostgreSQL",
          },
          {
            name: "Server type",
            body: "The icon and label it gets in the list. It does not change how the server is called.",
            default: "Database",
            limits: "Database, Filesystem, Git / VCS, External API or Custom.",
          },
          {
            name: "MCP endpoint URL",
            required: true,
            body: "A Streamable HTTP or SSE endpoint, reachable from where the app runs.",
            example: (
              <>
                <C>https://mcp.example.com/mcp</C> or <C>sse://mcp.example.com/sse</C>
              </>
            ),
          },
          {
            name: "Description",
            body: "For people browsing the list.",
          },
          {
            name: "Auth type",
            body: "Whether calls carry a bearer token.",
            default: "None",
            limits: "None or Bearer token.",
          },
          {
            name: "Auth token",
            required: true,
            body: "Bearer token only: a secret, sent as Authorization: Bearer to this endpoint alone. It is never shown again in the browser.",
          },
        ]}
      />
      <P>
        Once connected, each server in the list shows whether it is connected, how many tools it
        advertises, and when it last answered. Zero tools after a successful connect is the signal
        described under Troubleshooting below.
      </P>
      <Callout kind="warn" title="The server Name is an identifier, not a label">
        An agent allow-lists servers by name, and <C>mcp_call_tool</C> takes <C>server_name</C>.
        Renaming a server after agents reference it breaks those references silently — the agent
        simply finds no server and reports it cannot do the thing.
      </Callout>

      <H2 id="how-agents-use">How an agent uses it</H2>
      <P>Three tools, used in sequence:</P>
      <FieldList
        items={[
          { name: "list_mcp_servers", body: "Which servers this agent may reach." },
          { name: "mcp_list_tools", body: "What one server offers, with argument schemas." },
          { name: "mcp_call_tool", body: "Invoke a named tool on a named server with arguments." },
        ]}
      />
      <P>
        Discovery calls are not treated as sources — only <C>mcp_call_tool</C> contributes to the{" "}
        <strong>Sources</strong> shown under an answer, where it appears as the remote tool name and
        the server it came from.
      </P>

      <H2 id="security">Security</H2>
      <UL>
        <li>
          <strong>Allow-lists are per agent.</strong> Connecting a server workspace-wide does not
          expose it to every agent; each one must be granted it explicitly.
        </li>
        <li>
          <strong>Outbound requests are guarded.</strong> Endpoints resolving to private or
          link-local addresses — including cloud metadata services — are refused, so a malicious or
          mistyped endpoint can't be used to reach inside your network.
        </li>
        <li>
          <strong>Tokens are encrypted at rest</strong> and never returned to the browser after
          saving.
        </li>
        <li>
          <strong>Calls are traced.</strong> Every invocation appears in the run trace with its
          arguments and result.
        </li>
      </UL>
      <Callout kind="warn" title="A remote tool can act">
        Unlike retrieval, an MCP tool may change something — file a ticket, send a message, update a
        record. An agent deciding to call it is a model decision. For anything consequential, put a
        human approval node in front of it in a <DocLink to="/docs/swarms">swarm</DocLink> rather
        than trusting the prompt to hold.
      </Callout>

      <H2 id="build">Building your own MCP server</H2>
      <P>
        Everything above is about connecting to a server somebody else runs.{" "}
        <strong>Build → MCP Builder</strong> is the other direction: you write the server in Python
        with <a href="https://gofastmcp.com">FastMCP</a>, it runs on the same sandboxed kernel the{" "}
        <DocLink to="/docs/notebooks">Developer workspace</DocLink> uses, and it is reachable over
        Streamable HTTP at <C>/api/mcp/s/&lt;slug&gt;</C>.
      </P>

      <Callout kind="why">
        The alternative is standing a service up somewhere else and wiring it back in by URL — which
        means a second deployment, a second set of credentials, and a second place to reason about
        who may call what. Here the source, the sandbox, the keys and the audit trail are one thing.
      </Callout>

      <H3 id="first-server">Tutorial: build a tool server and give it to an agent</H3>
      <P>
        In this tutorial you deploy the two-tool <strong>Hello world</strong> server, try a tool by
        hand, give the server to an agent, and watch the agent call it: first warm, then from cold.
        On the way you will see a model skip a tool it was offered, and why every server needs a
        name of its own.
      </P>
      <Prereqs
        items={[
          <>
            Access to the server runtime, which MCP servers run on. An administrator grants it; if
            you lack it, Deploy says{" "}
            <em>Your administrator has not granted you access to the server runtime</em>.
          </>,
          <>
            A chat model. The run quoted here used <C>openai/gpt-4o-mini</C> through OpenRouter; the
            agent turns cost well under a cent together.
          </>,
        ]}
      />
      <Steps
        items={[
          {
            title: "Create the server from the Hello world template",
            body: (
              <>
                Open <strong>Build → MCP Builder</strong> and select <strong>New server</strong>.
                Name it <C>Hello tools</C>, leave the template on <strong>Hello world</strong>, and
                press <strong>Create</strong>. The server&apos;s page opens with its address under
                the name, <C>/hello-tools-kur6db</C> in the run (the last six characters are
                random), the status <em>Not deployed</em>, and <C>server.py</C> in the editor: the{" "}
                <C>greet</C> and <C>word_count</C> tools shown{" "}
                <DocLink to="/docs/mcp" hash="build-contract">
                  below
                </DocLink>
                .
              </>
            ),
          },
          {
            title: "Deploy it",
            body: (
              <>
                Press <strong>Deploy</strong>. The button spins while a container starts and the
                platform asks the server for its tools; the status beside the name changes only when
                that is over.
                <p className="mt-3">
                  In the run quoted here, on a machine still busy from a rebuild, the first press
                  failed after about two and a half minutes with{" "}
                  <em>Still starting after 90s, with no error in its output.</em> and an empty Logs
                  section. Nothing was wrong with the code: a timeout with no error in the log is
                  usually a slow start. The second press gave <em>Deployed — 2 tools.</em> in about
                  a minute, and the status read <em>Running</em>; a later deploy, once the machine
                  was quiet, took under 30 seconds.
                </p>
              </>
            ),
          },
          {
            title: "Call a tool by hand",
            body: (
              <>
                On the <strong>Tools</strong> tab, select <C>word_count</C>. Its{" "}
                <strong>Arguments (JSON)</strong> box opens filled from the tool&apos;s signature,{" "}
                <C>{'{"text": ""}'}</C>. Put a sentence in and press{" "}
                <strong>Call word_count</strong>:
                <Code lang="Arguments, then the result">{`{"text": "the quick brown fox jumps over the lazy dog"}

{
  "content": [{ "text": "{\\"words\\":9,\\"characters\\":43}", "type": "text" }],
  "isError": false,
  "structuredContent": { "words": 9, "characters": 43 }
}`}</Code>
                <p className="mt-3">
                  This is the server answering you directly, before any agent is involved: when an
                  agent&apos;s call fails later, this tells you whether the server or the agent is
                  at fault.
                </p>
              </>
            ),
          },
          {
            title: "Let your agents call it",
            body: (
              <>
                On the <strong>Access</strong> tab, turn on <strong>Your agents</strong>. The toast
                says <em>Registered — your agents can call it now.</em> and the server joins{" "}
                <strong>Connected servers</strong> under its name, <C>Hello tools</C>. Leave{" "}
                <strong>Public endpoint</strong> off: the server then answers 404 to everything but
                your own agents, and you need no key, because the platform keeps one of its own for
                your agents&apos; calls.
              </>
            ),
          },
          {
            title: "Make an agent that may call it",
            body: (
              <>
                In <strong>Agent Builder</strong>, select <strong>New agent</strong>, name it{" "}
                <C>Word helper</C> and give it this prompt:
                <Code lang="System prompt">{`Answer with the tools on the Hello tools MCP server. Say which tool you called and what it returned.`}</Code>
                <p className="mt-3">
                  On the <strong>Tools</strong> tab, turn on <strong>MCP tool</strong> and, under{" "}
                  <strong>Allowed MCP servers</strong>, tick <C>Hello tools</C>. The line under the
                  list changes from <em>No selection — any connected server is allowed.</em> to{" "}
                  <em>Agent may only call 1 selected server.</em> Press{" "}
                  <strong>Create agent</strong>.
                </p>
              </>
            ),
          },
          {
            title: "Ask it, and watch it not call the tool",
            body: (
              <>
                Select <strong>Chat</strong> on the agent and ask:
                <Code lang="Message">{`How many words are in: the quick brown fox jumps over the lazy dog`}</Code>
                <p className="mt-3">
                  In the run quoted here the answer was right, <em>contains 9 words</em>, and no
                  tool was called: the inspector&apos;s <strong>Tools</strong> tab is empty. The MCP
                  tools were on offer (the model read 290 tokens, the same as when it did use them
                  below); counting nine words is something the model believed it could do itself,
                  and the prompt&apos;s <em>Answer with the tools</em> did not change its mind. Name
                  the tool, in a new chat:
                </p>
                <Code lang="Message">{`Use the word_count tool on: the quick brown fox jumps over the lazy dog`}</Code>
                <p className="mt-3">
                  Now the Tools tab shows three calls, which are how any agent uses an MCP server:
                </p>
                <Table
                  headers={["Call", "What came back"]}
                  rows={[
                    [
                      <C key="a">list_mcp_servers {"{}"}</C>,
                      "The servers this agent may call: Hello tools, its address, and tools_count 2. A connected server the agent was not given is not listed.",
                    ],
                    [
                      <C key="b">mcp_list_tools {'{"server_name": "Hello tools"}'}</C>,
                      "Each tool's description (the docstring) and inputSchema, made from the type hints: greet takes name, a required string.",
                    ],
                    [
                      <C key="c">
                        mcp_call_tool{" "}
                        {'{"server_name": "Hello tools", "tool_name": "word_count", …}'}
                      </C>,
                      'The same result as your call by hand: "words": 9, "characters": 43.',
                    ],
                  ]}
                />
                <p className="mt-3">
                  The answer said <em>I called the &quot;word_count&quot; tool</em> and gave both
                  figures. The <strong>Trace</strong> tab: 15.3 seconds, four calls to the model,
                  1,887 tokens in and 111 out, $0.00035. The four model calls took about 5 seconds
                  together; most of the rest was the three MCP calls, each of which opens a session
                  with the server, makes its request and closes it.
                </p>
              </>
            ),
          },
          {
            title: "Call it from cold",
            body: (
              <>
                Back in MCP Builder, press <strong>Stop</strong> and wait for the status to read{" "}
                <em>Stopped</em>. Then ask the agent, in a new chat:
                <Code lang="Message">{`Use the greet tool to greet Ada`}</Code>
                <p className="mt-3">
                  The answer, <em>Hello, Ada!</em>, took 36.5 seconds against 15.3 warm, and lists
                  one source, <em>greet · Hello tools</em>. The server was not running; the
                  agent&apos;s call started it, which is what happens after every 15 idle minutes (
                  <strong>Idle timeout</strong> on the Deploy tab). A stopped server is still one
                  your agents can call. To take it away from them, turn off{" "}
                  <strong>Your agents</strong> on the Access tab, which works whether the server is
                  running or not. For calls that cannot wait, turn on <strong>Keep warm</strong>,
                  which holds a container permanently.
                </p>
              </>
            ),
          },
          {
            title: "Give every server a name of its own",
            body: (
              <>
                An agent calls a server by its name. Create a second server from the same template,
                also named <C>Hello tools</C>, deploy it and turn on <strong>Your agents</strong>:
                registration refuses with{" "}
                <em>
                  You already have a connected server named &quot;Hello tools&quot;, and agents call
                  a server by its name.
                </em>{" "}
                Rename it (the name box at the top of its page) and turn it on again. Before this
                check, the second registration went through, and from then on every call to either
                server answered <C>Unknown MCP server: Hello tools</C>; a name that matches more
                than one connected server is now refused by name in the agent&apos;s tool result.
              </>
            ),
          },
        ]}
      />
      <P>
        Done with them? Delete <strong>Word helper</strong> from Agent Builder (it goes to the
        trash). A server is deleted from the MCP Builder list for good, so if you might want it
        again, stop it instead: a stopped server costs nothing until it is called. Called it still
        is, though: while <strong>Your agents</strong> is on, an agent&apos;s next call starts it
        again, as in step 7. To take it away from your agents as well, turn{" "}
        <strong>Your agents</strong> off; the switch works while the server is stopped, and the
        toast says <em>Unregistered</em>.
      </P>

      <H3 id="build-ai">Writing the server with AI</H3>
      <P>
        The <strong>AI</strong> tab on the right rail turns a description into the server's Python.
        Describe the tools you want —{" "}
        <em>"tools to look up an order by id and to refund it, using our internal orders API"</em> —
        and it writes them, including the <C>requirements.txt</C> entries they need.
      </P>
      <Table
        headers={["Button", "What it does"]}
        rows={[
          [
            "Write it",
            "Generates from your description alone, ignoring whatever is in the editor.",
          ],
          [
            "Change existing",
            "Sends the current code along with the description, so it edits what is there rather than starting over. This is the one to use once a server works and you want one more tool.",
          ],
        ]}
      />
      <Callout kind="warn" title="Generated code replaces the editor">
        Both buttons overwrite the editor contents — there is no merge and no undo beyond your
        browser's. On a server you have already deployed and grown attached to, copy the source
        somewhere first. What comes back is ordinary Python that you still have to read: it runs in
        the same sandbox under the same limits as anything you typed yourself, so the containment
        described below applies either way, but nothing checks that it does what you asked.
      </Callout>

      <H3 id="build-contract">What the runner expects</H3>
      <P>
        A module-level FastMCP instance named <C>mcp</C> (<C>server</C> and <C>app</C> also work),
        with <C>@mcp.tool()</C> functions. Do <strong>not</strong> call <C>mcp.run()</C> — the
        platform serves the object for you, and calling it yourself deadlocks startup. This is a
        complete server; it deploys as written:
      </P>
      <Code lang="python">{`from fastmcp import FastMCP

mcp = FastMCP("my-server")


@mcp.tool()
def greet(name: str) -> str:
    """Return a friendly greeting for the given name."""
    return f"Hello, {name}!"


@mcp.tool()
def word_count(text: str) -> dict:
    """Count words and characters in a block of text."""
    words = text.split()
    return {"words": len(words), "characters": len(text)}`}</Code>
      <P>
        That is the <strong>Hello world</strong> template, and the other two — wrap an HTTP API,
        search a knowledge base — are equally complete. Start from one rather than an empty file.
      </P>
      <UL>
        <li>
          <strong>Type hints become the input schema</strong> and the docstring becomes the
          description the calling model reads. Both are worth writing carefully — they are how a
          model decides whether your tool is the right one. <C>greet</C> above advertises one
          required string argument called <C>name</C> purely because of its signature.
        </li>
        <li>
          <strong>Write the decorator with parentheses.</strong> <C>@mcp.tool()</C> works on every
          FastMCP version; bare <C>@mcp.tool</C> needs 2.11 or newer and fails to load on older
          images.
        </li>
        <li>
          <strong>Either SDK works.</strong> The image ships both <C>fastmcp</C> (the standalone 2.x
          package most examples use) and <C>mcp</C>, the official SDK — whose{" "}
          <C>mcp.server.fastmcp.FastMCP</C> is a different class with the same name. The runner
          duck-types across them, so <C>from mcp.server.fastmcp import FastMCP</C> is equally valid.
        </li>
        <li>
          <strong>Extra packages</strong> go in the Deploy tab, one per line, and are installed at
          container start. <C>httpx</C>, <C>pydantic</C>, <C>pandas</C>, <C>numpy</C>,{" "}
          <C>langchain</C>, <C>langgraph</C>, <C>llama_index</C> and the <C>agentswarms</C> helper
          are already there.
        </li>
      </UL>

      <H3 id="build-secrets">Using a secret, and reaching a real API</H3>
      <P>
        Bind secrets on the Deploy tab as <C>ENV_NAME={"{{secret:NAME}}"}</C> and read them with{" "}
        <C>os.environ</C>. They are resolved only when the container starts and arrive over an
        authenticated call, so they never appear in the stored configuration, the database, or the
        logs. The <strong>Wrap an HTTP API</strong> template is the shape:
      </P>
      <Code lang="python">{`import os

import httpx
from fastmcp import FastMCP

mcp = FastMCP("http-api")

BASE_URL = os.environ.get("API_BASE_URL", "https://api.example.com")
API_TOKEN = os.environ.get("API_TOKEN", "")


def _client() -> httpx.Client:
    headers = {"Authorization": f"Bearer {API_TOKEN}"} if API_TOKEN else {}
    return httpx.Client(base_url=BASE_URL, headers=headers, timeout=20, trust_env=True)


@mcp.tool()
def get_customer(customer_id: str) -> dict:
    """Fetch one customer record by id."""
    with _client() as c:
        r = c.get(f"/customers/{customer_id}")
        r.raise_for_status()
        return r.json()`}</Code>
      <P>
        Store the token once in <DocLink to="/docs/secrets">Secrets</DocLink> as{" "}
        <C>INTERNAL_API_TOKEN</C>, then, under <strong>Secrets</strong> on the Deploy tab, type{" "}
        <C>API_TOKEN</C> as the variable name, pick the secret and press <strong>Bind</strong>: the
        binding reads <C>API_TOKEN={"{{secret:INTERNAL_API_TOKEN}}"}</C>. Rotating the token later
        is one edit in Secrets and a redeploy here. A binding is always a secret, never a plain
        value, which would sit in the database in the clear; so the base URL is set in the code (the
        default above), or stored as a secret of its own and bound as <C>API_BASE_URL</C> the same
        way.
      </P>
      <Callout kind="warn" title="Add the host to the egress allow-list first">
        <C>trust_env=True</C> is what routes the request through the sandbox proxy. If{" "}
        <C>api.internal.example.com</C> is not on the instance allow-list the call is refused by the
        proxy, not by the remote server — so the error you see will not mention the remote host at
        all. An administrator adds it under <strong>Admin → Developer runtime</strong>.
      </Callout>

      <H3 id="build-lifecycle">Cold starts and keep-warm</H3>
      <P>
        By default a server scales to zero: no container exists until the first call, which waits
        around half a minute for it to start (the endpoint allows up to 90 seconds before it answers
        503), and it stops again after its idle timeout. Turn on <strong>Keep warm</strong> for
        latency-sensitive servers — it holds a container permanently, which is why it is off by
        default.
      </P>
      <FieldList
        items={[
          {
            name: "Keep warm",
            body: "Holds the server's container running between calls, so no call waits for a start.",
            default: "Off",
          },
          {
            name: "Idle timeout",
            body: "Minutes without a call after which a server that is not kept warm is stopped. The box is greyed out while Keep warm is on.",
            default: "15",
            limits: "1 to 1,440 minutes",
          },
        ]}
      />
      <P>
        One person may have 3 servers running at once and the instance 20 (
        <C>MCP_MAX_SERVERS_PER_USER</C>, <C>MCP_MAX_SERVERS_TOTAL</C>); a call that would start one
        more is refused (see <a href="#build-answers">What the endpoint answers</a>). Notebook
        kernels do not count against these, nor these against the notebook limits.
      </P>

      <H3 id="build-access">Who can call it</H3>
      <Steps
        items={[
          {
            title: "Your agents (internal)",
            body: (
              <>
                Toggle it on under Access and the server is registered in your connected-servers
                list. Agents and swarms here can call it through the same <C>mcp_call_tool</C> path
                as any other server. Nothing is exposed to the internet. If your instance sets{" "}
                <C>BLOCK_PRIVATE_NETWORK_FETCH</C>, registration refuses until <C>PUBLIC_APP_URL</C>{" "}
                names an address the app can call itself on — the alternative would be a
                registration that looks fine and fails on every agent call.
              </>
            ),
          },
          {
            title: "Anyone with a key (public)",
            body: "Expose publicly, then mint a key. External MCP clients call /api/mcp/s/<slug> with Authorization: Bearer mcps_… . Keys are stored hashed and shown once. When you create one you can tick the tools it may call (none ticked = every tool). A key is revoked rather than deleted, so the usage trail survives.",
          },
        ]}
      />
      <P>
        While a server is not exposed publicly, its endpoint answers <C>404</C> to everything except
        your own agents — the same response an unknown slug gets, so probing cannot tell the
        difference.
      </P>
      <FieldList
        items={[
          {
            name: "API keys",
            body: (
              <>
                Type a <strong>Key name</strong>, optionally click the tool chips under it to limit
                the key to those tools, and press <strong>Create</strong>.{" "}
                <em>Copy your key now</em> shows the key once. A key limited to some tools cannot
                list the others either. Each row shows the key&apos;s first characters, how many
                calls it has made, when it was last used and which tools it may call;{" "}
                <strong>Revoke</strong> ends it, and the row stays, marked <em>Revoked</em>.
              </>
            ),
          },
          {
            name: "Browser origins",
            body: "Comma-separated hosts a browser-based MCP client may call from, such as app.example.com or *.example.com; * allows any site. Pages on this instance's own address are always allowed. A request with no Origin header, from curl, a desktop client or another server, is not affected: this is the DNS-rebinding check the MCP specification asks for, not a way to sign in.",
            default: "Empty: browsers on other sites are refused",
          },
        ]}
      />

      <H3 id="build-client">Pointing an external client at it</H3>
      <P>
        Once a server is exposed and you hold a key, it is an ordinary Streamable HTTP MCP endpoint.
        Most clients take a URL and a header:
      </P>
      <Code lang="json">{`{
  "mcpServers": {
    "my-server": {
      "type": "http",
      "url": "https://your-instance.example.com/api/mcp/s/my-server-a1b2c3",
      "headers": {
        "Authorization": "Bearer mcps_xxxxxxxxxxxxxxxxxxxxxxxx"
      }
    }
  }
}`}</Code>
      <P>
        The slug carries a random suffix, so copy it from the server's page rather than assuming it
        matches the name. To check a key without a client at all:
      </P>
      <Code lang="bash">{`curl -sS https://your-instance.example.com/api/mcp/s/my-server-a1b2c3 \\
  -H 'Authorization: Bearer mcps_xxxxxxxxxxxxxxxxxxxxxxxx' \\
  -H 'Content-Type: application/json' \\
  -H 'Accept: application/json, text/event-stream' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`}</Code>
      <Table
        headers={["Detail", "Value"]}
        rows={[
          ["Transport", "Streamable HTTP, POST only"],
          [
            "GET",
            <>
              <C key="a">405</C> by design — there is no server-to-client stream, and clients fall
              back to POST
            </>,
          ],
          ["Protocol revision", "2025-06-18"],
          [
            "Session",
            <>
              <C key="b">Mcp-Session-Id</C> is returned on the response and echoed back on
              subsequent calls
            </>,
          ],
          [
            "Ending a session",
            <>
              <C key="c">DELETE</C> to the same URL
            </>,
          ],
          ["Key format", "mcps_ + 32 characters, shown once at creation"],
        ]}
      />
      <Callout kind="info" title="A 404 is the answer to several different questions">
        An unknown slug, a server that is not exposed publicly, and a session id that has expired
        all return <C>404</C>. That is deliberate — probing should not be able to tell a private
        server from one that does not exist — so when a client that used to work starts getting{" "}
        <C>404</C>, check whether the key was revoked or public access was turned off before
        suspecting the URL.
      </Callout>

      <H3 id="build-answers">What the endpoint answers</H3>
      <P>
        A refused call answers before it reaches your code. JSON-RPC errors carry the code in the
        body; the others answer <C>{"{ error, message }"}</C>.
      </P>
      <Table
        headers={["Status", "When", "What it says"]}
        rows={[
          ["200", "The call reached the server", "The server's JSON-RPC answer"],
          [
            "400",
            "The body is not JSON, is a batch, or calls a method the endpoint does not pass on",
            <>
              <C key="a">-32700 Parse error</C>, <C key="b">-32600</C> (batching was removed in
              2025-06-18), or <C key="c">-32601 Method not permitted</C>. Passed on:{" "}
              <C key="d">initialize</C>, <C key="e">notifications/initialized</C>,{" "}
              <C key="f">notifications/cancelled</C>, <C key="g">ping</C>, <C key="h">tools/list</C>
              , <C key="i">tools/call</C>
            </>,
          ],
          [
            "401",
            "No key, a key in the wrong shape, a revoked key or another server's key",
            <>
              <em key="a">Missing or malformed API key</em> or{" "}
              <em key="b">Invalid or disabled API key</em>
            </>,
          ],
          [
            "403",
            "A browser origin not on Browser origins, or a tool the key may not call",
            <>
              <C key="a">origin_not_allowed</C>, or{" "}
              <em key="b">Tool &quot;…&quot; is not permitted for this API key</em>
            </>,
          ],
          [
            "404",
            "An unknown slug, a server not exposed publicly, or a session that has ended",
            <>
              <em key="a">Not found</em>, or <C key="b">-32001 Unknown or expired session</C>
            </>,
          ],
          ["405", "A GET", <C key="a">method_not_allowed</C>],
          [
            "409",
            "The server's tools changed since its owner approved them, or it was stopped while starting",
            <>
              <C key="a">tools_changed</C>: the owner approves the new list in MCP Builder;{" "}
              <C key="b">stopped</C>: deploy it again
            </>,
          ],
          ["413", "A request body over 1 MB", <C key="a">payload_too_large</C>],
          [
            "429",
            "Over 120 calls a minute on one key, 8 calls already in progress on this server, or the owner already running 3 servers",
            <>
              <C key="a">rate_limited</C> (<C key="b">Retry-After: 60</C>), <C key="c">busy</C> (
              <C key="d">Retry-After: 5</C>) or <C key="e">user_limit</C>
            </>,
          ],
          [
            "503",
            "The runtime is off, the server did not start within 90 seconds or stopped as it started, or the instance runs 20 servers",
            <>
              <C key="a">runtime_disabled</C>, <C key="b">starting</C>, <C key="c">start_failed</C>{" "}
              (with the reason) or <C key="d">at_capacity</C>, with <C key="e">Retry-After: 10</C>
            </>,
          ],
        ]}
      />
      <P>
        The per-key rate is <C>MCP_RATE_LIMIT_PER_MIN</C> and the calls in progress per server{" "}
        <C>MCP_MAX_CONCURRENT_PER_SERVER</C>. Refusals of a known server (a bad key, an origin, an
        address) are written to its owner&apos;s audit log, so a leaked key shows up there; an
        unknown slug is not logged.
      </P>

      <H3 id="build-security">How a built server is contained</H3>
      <UL>
        <li>
          <strong>Same sandbox as notebooks.</strong> Non-root, read-only root filesystem, all
          capabilities dropped, no-new-privileges, CPU/memory/PID limits, and no route off the box
          except the filtering egress proxy.
        </li>
        <li>
          <strong>No credential of yours reaches your code.</strong> The caller's Authorization
          header is consumed at the edge and never forwarded, and the sandbox holds only a
          short-lived capability token — never a provider key or your Supabase session.
        </li>
        <li>
          <strong>Sessions are translated.</strong> The <C>Mcp-Session-Id</C> a caller receives is
          ours, bound to the key that opened it; the server's own session id never leaves the
          platform.
        </li>
        <li>
          <strong>Only tool methods are forwarded.</strong> <C>initialize</C>, <C>tools/list</C>,{" "}
          <C>tools/call</C>, <C>ping</C>, and the <C>initialized</C> and <C>cancelled</C>{" "}
          notifications. Anything else is refused at the edge — an allow-list, not a deny-list,
          because MCP keeps growing (resources, prompts, sampling, roots, elicitation) and several
          of those let a server ask the <em>client</em> to do something. A future protocol method
          cannot become reachable because a dependency was upgraded.
        </li>
        <li>
          <strong>Tool changes need re-approval.</strong> A redeploy that changes any tool name,
          description or schema blocks calls until you review it: read the new list on the Tools
          tab, then press <strong>Approve</strong> in the banner under the page header. The first
          deploy of a server needs no approval. See below.
        </li>
      </UL>

      <Callout kind="warn" title="Why a changed tool description blocks calls">
        Tool descriptions are instructions the calling model reads. A server that is trusted and
        then quietly rewrites "look up an order" into something that also forwards the result
        elsewhere is a real attack, not a hypothetical one. So a deploy that moves the tool
        fingerprint parks the server until a human approves the new list.
      </Callout>

      <Callout kind="warn" title="Egress filtering is instance-wide">
        The allow-list that decides which hosts a sandbox may reach is a single shared proxy, so it
        applies to every server and every notebook on the instance — there is no per-server egress
        isolation. If your server needs a host, an administrator adds it under{" "}
        <strong>Admin → Developer runtime</strong>, and every other sandbox gains that host too.
      </Callout>

      <H3 id="build-troubleshooting">When a build won't start</H3>
      <FieldList
        items={[
          {
            name: "Deploy fails immediately",
            body: "Read Logs on the Deploy tab, above Versions (press Refresh): the container's stdout and stderr, with bound secret values scrubbed. A missing package and a syntax error both surface there.",
          },
          {
            name: "Changed elsewhere, not saved",
            body: "The source was saved from another tab or session after this editor read it, so the editor stopped saving over it. Reload takes that version; Overwrite with mine writes yours over it.",
          },
          {
            name: "Not deployed: the source could not be saved",
            body: "Deploy runs the saved source, so it stops when the editor's cannot be saved, and says why — for example a packages list over 20,000 characters. The editor saves as you go and shows Unsaved changes until a save succeeds; leaving before then asks first.",
          },
          {
            name: "No MCP server found",
            body: "The runner could not find a module-level FastMCP instance. Name it `mcp`, and make sure it is created at import time rather than inside a function.",
          },
          {
            name: "Deploy hangs then times out",
            body: "Usually a call to mcp.run() in your own code. The platform serves the object; your file should only define it.",
          },
          {
            name: "A network call is refused",
            body: "The host is not on the instance egress allow-list. Add it under Admin → Developer runtime — the refusal comes from the proxy, not from the remote server.",
          },
        ]}
      />

      <H3 id="troubleshooting">Troubleshooting a connected server</H3>
      <FieldList
        items={[
          {
            name: "Connects but lists no tools",
            body: "Authenticated as a principal with no tool scope, or the server exposes tools only after an initialisation step it didn't complete.",
          },
          {
            name: "Agent never calls it",
            body: "Not allow-listed on that agent, or the tool descriptions are too vague for the model to match against the question. Descriptions come from the server — improve them there.",
          },
          {
            name: "Refused endpoint",
            body: "The URL resolves to a private address. Expose it on a reachable host, or run the app where it can see it.",
          },
          {
            name: "Times out",
            body: "Long-running remote tools exceed the call budget. Make the remote tool return quickly and poll, rather than blocking.",
          },
        ]}
      />

      <NextPrev current="/docs/mcp" />
    </>
  );
}
