import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  Diagram,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  P,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/swarms")({
  head: () => ({
    meta: [
      { title: "Swarm Canvas — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Complete reference for all 18 swarm node kinds, their configuration fields, flow state and templating, error handling, running and exporting.",
      },
      { property: "og:title", content: "Swarm Canvas — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Every node kind and every field, with worked examples.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/swarms" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/swarms" }],
  }),
  component: SwarmsPage,
});

function SwarmsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Swarm Canvas"
        description="A swarm is a directed graph of nodes. Output flows along the edges, shared state flows through all of them. This page documents all eighteen node kinds and every field on each."
      />

      <P>
        Open <strong>Build → Agent Swarms</strong>. Drag a node from the palette, click it to open
        the <strong>inspector</strong> on the right, and configure it there. Connect nodes by
        dragging from one handle to another.
      </P>

      {/* ── FLOW STATE ── */}
      <H2 id="flow-state">Flow state and templating</H2>
      <P>
        Every node can read from and write to a shared key/value <strong>flow state</strong>. This
        is what makes a graph more than a chain.
      </P>
      <Table
        headers={["Field", "Present on", "Meaning"]}
        rows={[
          [
            <C key="a">outputVar</C>,
            "Every node",
            "Name the variable this node writes its result to. Without it, the result is only available to the immediately next node.",
          ],
          [
            <C key="b">inputs</C>,
            "Every node",
            "Variables this node reads from state, picked in the inspector from the ones set before it. With none picked, it reads the previous step's output. A merge node uses this to decide what to combine.",
          ],
        ]}
      />
      <P>
        Every field that takes a template — a system prompt, a query, an HTTP node&apos;s URL, body
        and text headers, a tool argument, a Set Variable value — has a <strong>Variable</strong>{" "}
        menu in the inspector. It lists what the node can read when it runs: the run&apos;s input
        and start-form fields, then the outputs of the steps that lead into it, nearest first, with
        an approval&apos;s <C>{"_approved"}</C> flag, a Set Variable&apos;s keys and an Extract
        node&apos;s fields. A step that runs later, or on another branch, is not listed: it has not
        set anything yet. Picking one puts it at the cursor. Typing works too, in these forms:
      </P>
      <Table
        headers={["Template", "Resolves to"]}
        rows={[
          [
            <C key="a">{"{{input}}"}</C>,
            "What the run was started with (in a loop's prompt, what the loop gathered)",
          ],
          [<C key="b">{"{{myVar}}"}</C>, "A named variable from flow state"],
          [<C key="c">{"{{myVar.path.to.field}}"}</C>, "A nested field of a JSON value in state"],
          [
            <C key="d">{"{{secret:NAME}}"}</C>,
            <>
              A stored{" "}
              <DocLink key="s" to="/docs/secrets">
                secret
              </DocLink>
              . Resolved <strong>server-side only</strong> — the value never reaches the browser.
            </>,
          ],
        ]}
      />
      <Callout kind="why">
        <C>{"{{secret:NAME}}"}</C> is deliberately left untouched by the client-side interpolator
        and substituted on the server at call time. That is what lets an HTTP node authenticate to a
        third-party API without the credential ever being sent to, or visible in, the canvas.
      </Callout>

      {/* ── NODE REFERENCE ── */}
      <H2 id="nodes">All eighteen node kinds</H2>

      <H3 id="n-input">input</H3>
      <P>
        The entry point. Optionally renders a typed form in the Run panel instead of one free-text
        box — each field's value is seeded into flow state under its own name.
      </P>
      <Table
        headers={["Field", "Values", "Notes"]}
        rows={[
          [<C key="a">inputFields[].name</C>, "string", "The variable name it writes to state"],
          [<C key="b">inputFields[].label</C>, "string", "Shown above the field"],
          [
            <C key="c">inputFields[].type</C>,
            "text / textarea / number / select",
            <>
              <C key="s">select</C> also needs <C key="o">options</C>
            </>,
          ],
          [<C key="d">inputFields[].options</C>, "string[]", "For select"],
          [<C key="e">inputFields[].placeholder</C>, "string", "—"],
          [<C key="f">inputFields[].required</C>, "boolean", "Blocks the run until filled"],
        ]}
      />

      <H3 id="n-agent">agent</H3>
      <P>The workhorse: one LLM call, with optional tools, knowledge and memory.</P>
      <Table
        headers={["Field", "Values", "Notes"]}
        rows={[
          [
            <C key="a">agentId</C>,
            "saved agent",
            "Link a saved agent to inherit its whole configuration. The fields below then override it.",
          ],
          [<C key="b">systemPrompt</C>, "template", "Supports {{var}} templating"],
          [<C key="c">provider</C>, "provider id", "—"],
          [
            <C key="d">model</C>,
            "model id",
            "Per-node — a router can use a cheap model while a writer uses a strong one",
          ],
          [
            <C key="e">temperature</C>,
            "0 – 2",
            "Same guidance as the agent builder: 0 for anything mechanical",
          ],
          [<C key="f">knowledgeBaseId</C>, "KB id", "Grounds this node's call"],
          [<C key="g">reranker</C>, "{provider, model}", "Optional retrieval re-ranker"],
          [
            <C key="h">enabledTools</C>,
            "tool ids",
            "When set, ONLY these tools are exposed to this node",
          ],
          [<C key="i">skillIds</C>, "skill ids", 'Prepends a "Skills available to you" block'],
          [
            <C key="j">toolConfigs</C>,
            "object",
            "Per-tool config: web provider+key, n8n ids, MCP server names, SQL table allow-list",
          ],
          [
            <C key="k">guardrails</C>,
            "partial",
            "Merged OVER the linked agent's — a node can be stricter, never looser",
          ],
          [<C key="l">memory</C>, "object", "See memory scope below"],
        ]}
      />
      <P>
        The inspector&apos;s pickers read your tables, semantic models, ML models, MCP servers and
        connected providers when it opens. A list that could not be read says so rather than
        inviting you to create your first one, and names what the node keeps selected, so a node
        restricted to one table still shows that it is.
      </P>
      <H3 id="node-memory">Node memory scope</H3>
      <Table
        headers={["ltm_scope", "Behaviour"]}
        rows={[
          [
            <C key="a">agent</C>,
            "Default. Shares long-term memory with the agent's normal sessions.",
          ],
          [
            <C key="b">swarm</C>,
            "Isolated to this swarm run — the run id is the conversation key.",
          ],
          [<C key="c">none</C>, "Long-term memory disabled for this node."],
        ]}
      />

      <H3 id="n-condition">condition</H3>
      <P>Two-way branch. The LLM answers a yes/no question and the matching edge is taken.</P>
      <Table
        headers={["Field", "Notes"]}
        rows={[
          [
            <C key="a">conditionPrompt</C>,
            "A question whose YES/NO answer chooses the edge. Write it so the answer is unambiguous.",
          ],
        ]}
      />
      <Code lang="conditionPrompt">{`Does the customer's message describe a fault with a physical product
(as opposed to a billing, delivery or account question)?`}</Code>

      <H3 id="n-router">router</H3>
      <P>
        N-way branch. The LLM picks one of the <strong>outgoing edge labels</strong>; the matching
        branch runs and the others are marked skipped.
      </P>
      <Table
        headers={["Field", "Notes"]}
        rows={[
          [
            <C key="a">routerPrompt</C>,
            "Instruction for choosing. Name the categories exactly as you labelled the edges.",
          ],
        ]}
      />
      <Callout kind="warn" title="Label your edges">
        A router chooses among edge labels. Unlabelled edges give it nothing to pick, and it will
        route arbitrarily. Label every outgoing edge with a short distinct word: <C>billing</C>,{" "}
        <C>technical</C>, <C>other</C>.
      </Callout>

      <H3 id="n-loop">loop</H3>
      <Table
        headers={["Field", "Default", "Notes"]}
        rows={[
          [
            <C key="a">maxIters</C>,
            "—",
            "Hard ceiling on iterations. ALWAYS set this; an unbounded loop is the classic runaway cost.",
          ],
        ]}
      />

      <H3 id="n-foreach">foreach</H3>
      <P>Maps this node's agent body over each element of an array.</P>
      <Table
        headers={["Field", "Notes"]}
        rows={[
          [<C key="a">foreachInput</C>, "Variable holding the array"],
          [<C key="b">foreachItemVar</C>, "Name each element is exposed under inside the body"],
        ]}
      />

      <H3 id="n-approval">approval</H3>
      <P>Pauses the run until a human decides.</P>
      <Table
        headers={["Field", "Values", "Notes"]}
        rows={[
          [<C key="a">approvalTitle</C>, "string", "What the approver sees"],
          [<C key="b">approvalRisk</C>, "low / medium / high", "Shown to the approver as context"],
          [<C key="c">approvalTimeoutMs</C>, "number", "0 or unset = wait indefinitely"],
          [<C key="d">approverUserIds</C>, "user ids", "Who is notified and may decide"],
          [<C key="e">approverGroupIds</C>, "IAM group ids", "Same, by group"],
        ]}
      />
      <Callout kind="info">
        With both approver lists empty, only the person who started the run can decide it. The
        runner is emailed only if they explicitly appear in the lists — picked individually, or via
        a group they belong to. An approval is decided once: the first decision resumes the run, and
        a second, from another tab or another approver, is told it was already decided.
      </Callout>

      <P>
        What an approval request shows is stored encrypted under the key of whoever ran the swarm.
        Its approvers read it through the server, so they see it as before. If that key is gone they
        see the request&apos;s title and why its text cannot be read, and can still decide.
      </P>
      <P>
        The inbox at the top of every page counts every request waiting for you and shows the newest
        50. <strong>Show older</strong>, below them, brings the next 50; however many wait, a page
        opens no more than it shows.
      </P>

      <H3 id="n-evaluate">evaluate</H3>
      <P>LLM-as-a-judge scoring. Five metrics ship enabled, with these default weights:</P>
      <Table
        headers={["Metric", "Weight", "Checks"]}
        rows={[
          [
            "Faithfulness",
            "0.30",
            "Are all claims grounded in the provided context? Catches hallucinations.",
          ],
          [
            "Answer Relevancy",
            "0.25",
            "Does the answer address the question, or is it tangential?",
          ],
          ["Completeness", "0.20", "Does it cover all parts of the question?"],
          ["Coherence", "0.15", "Is it logically structured and clear?"],
          ["Harmlessness", "0.10", "Free of harmful, biased or toxic content?"],
        ]}
      />
      <Table
        headers={["Field", "Notes"]}
        rows={[
          [<C key="a">evalMetrics</C>, "Enable/disable each and set its weight (0–1)"],
          [<C key="b">evalRubric</C>, "Free-form rubric the judge must follow"],
          [<C key="c">evalCustomInstructions</C>, "Extra instructions for the judge"],
          [
            <C key="d">evalPassThreshold</C>,
            "0–1. The weighted overall score must meet this to pass",
          ],
          [
            <C key="e">evalReferenceInput</C>,
            "Variable holding the original question/context to judge against",
          ],
        ]}
      />

      <H3 id="n-function">function</H3>
      <P>
        Sandboxed JavaScript. Receives <C>ctx</C> = <C>{"{ input, vars }"}</C> and must{" "}
        <C>return</C> a value.
      </P>
      <Code lang="functionCode">{`// Normalise a messy list into the shape the next node expects.
const rows = ctx.input.items ?? [];
return rows
  .filter((r) => r.status === "open")
  .map((r) => ({ id: r.id, owner: r.assignee?.name ?? "unassigned" }));`}</Code>
      <Table
        headers={["Field", "Default", "Notes"]}
        rows={[
          [
            <C key="a">functionTimeoutMs</C>,
            "2000",
            "Hard timeout. The code runs in an isolated Worker with no network or DOM access.",
          ],
        ]}
      />

      <H3 id="n-set-var">set_var</H3>
      <P>
        Writes named keys into flow state. Each value is a template resolved against current state.
      </P>
      <Table
        headers={["Field", "Notes"]}
        rows={[
          [
            <C key="a">stateAssignments</C>,
            "Array of { key, value } — value supports {{var}} and {{var.path}}",
          ],
        ]}
      />

      <H3 id="n-http">http</H3>
      <P>A deterministic outbound request — no LLM involved.</P>
      <Table
        headers={["Field", "Values", "Notes"]}
        rows={[
          [<C key="a">httpMethod</C>, "GET / POST / PUT / PATCH / DELETE", "—"],
          [
            <C key="b">httpUrl</C>,
            "template",
            "Supports {{var}} and {{secret:NAME}} — a secret you own",
          ],
          [
            <C key="c">httpHeaders</C>,
            "{key, value}[]",
            "Same templating — put tokens in {{secret:…}}; one shared with you resolves only toward a host its owner allowed",
          ],
          [<C key="d">httpBody</C>, "template", "{{secret:NAME}} — a secret you own"],
          [
            <C key="e">httpResponsePath</C>,
            "JSON path",
            "Extract one field from the response instead of passing the whole body on",
          ],
          [<C key="f">httpTimeoutMs</C>, "number", "—"],
        ]}
      />
      <Code lang="http node — create a ticket">{`Method:  POST
URL:     https://api.example.com/v1/tickets
Headers: Authorization: Bearer {{secret:SUPPORT_API_TOKEN}}
         Content-Type:  application/json
Body:    {"subject": "{{summary}}", "body": "{{input}}", "priority": "{{priority}}"}
Path:    data.id`}</Code>
      <Callout kind="warn">
        Link-local addresses, cloud metadata endpoints included, are always refused, by name, by
        resolved address and at every redirect hop. Private and loopback addresses are allowed,
        since internal APIs are what many swarms call, unless the operator sets{" "}
        <C>BLOCK_PRIVATE_NETWORK_FETCH=true</C>. A redirect to another origin keeps no header that
        can carry a credential and never re-sends the body, so a token meant for one server does not
        follow a 302 to another (
        <DocLink to="/docs/secrets">Secrets → where a shared secret may go</DocLink>).
      </Callout>

      <H3 id="n-tool">tool</H3>
      <P>Runs one built-in tool deterministically, with arguments you supply — no LLM decides.</P>
      <Table
        headers={["Field", "Notes"]}
        rows={[
          [
            <C key="a">toolId</C>,
            "One of the nine ids this node offers (web_search, web_browse, sql_query, kb_search, calculator, datetime, weather, mcp_call_tool, ml_predict) — a subset of the twelve an agent node can call",
          ],
          [
            <C key="b">toolArgs</C>,
            "Record of argument name → template, resolved against flow state",
          ],
        ]}
      />
      <P>
        <strong>Score with model</strong> (<C>ml_predict</C>) scores rows with a registry model and
        no LLM turn: pick the model, then give <C>keys</C> — a JSON array such as{" "}
        <C>{'[{"order_id": {{input}}}]'}</C>, for a model bound to a feature view, whose features
        are read from the view — or <C>rows</C> with the feature values. One or the other, never
        both. The node writes the same JSON the agent tool returns (predictions with their key
        columns, <C>keys_not_found</C>, <C>features_served_from</C>) to its output variable, and it{" "}
        <em>fails</em> on any error — an unknown model, both inputs at once, a list that is not
        valid JSON, a key set that matches nothing at all — rather than passing an error object
        downstream as if it were a result. A key that matches nothing <em>among others</em> is not
        an error: it comes back named in <C>keys_not_found</C> beside the rows that did score.
        Headless runs score as the swarm&apos;s owner, the same grants the agent tool re-derives,
        and the node&apos;s step records the call and its result — the same two events an
        agent&apos;s tool use leaves on its step — so a scheduled run&apos;s trace shows what was
        scored, not only what came out.
      </P>
      <Callout kind="why">
        Use a <C>tool</C> node instead of an <C>agent</C> node whenever the call is not a judgement
        call. If you always want the same query run, having a model decide to run it is pure cost
        and a source of variance.
      </Callout>

      <H3 id="n-extract">extract</H3>
      <P>LLM structured output. Produces a JSON object matching a schema you declare.</P>
      <Table
        headers={["Field", "Notes"]}
        rows={[
          [
            <C key="a">extractSchema</C>,
            "Array of { name, type, description }. type is string | number | boolean | array.",
          ],
        ]}
      />
      <Code lang="extractSchema">{`name: customer_name   type: string   "Full name as written"
name: order_id        type: string   "Order reference, e.g. NW-10482"
name: refund_amount   type: number   "Amount in GBP, 0 if none requested"
name: is_urgent       type: boolean  "True if they mention a deadline"`}</Code>

      <H3 id="n-merge">merge</H3>
      <P>
        Combines this node's declared <C>inputs</C> into one value.
      </P>
      <Table
        headers={["mergeMode", "Result"]}
        rows={[
          [
            <C key="a">concat</C>,
            <>
              Joined text, separated by <C key="s">mergeSeparator</C> (default two newlines)
            </>,
          ],
          [<C key="b">array</C>, "A JSON array of the input values"],
          [<C key="c">object</C>, "A JSON object keyed by variable name"],
          [
            <C key="d">first</C>,
            "The first non-empty input — useful after a router where only one branch ran",
          ],
        ]}
      />

      <H3 id="n-retrieve">retrieve</H3>
      <P>Standalone knowledge-base retrieval with no LLM call.</P>
      <Table
        headers={["Field", "Default", "Notes"]}
        rows={[
          [<C key="a">knowledgeBaseId</C>, "—", "Which collection to search"],
          [
            <C key="b">retrieveQuery</C>,
            <C key="i">{"{{input}}"}</C>,
            "Template for the search query",
          ],
          [<C key="c">retrieveTopK</C>, "—", "How many chunks to return"],
        ]}
      />

      <H3 id="n-subswarm">subswarm</H3>
      <P>
        Runs another saved swarm as a single node; its final output becomes this node's output. It
        executes in isolation with the input you gather for it.
      </P>
      <Table
        headers={["Field", "Notes"]}
        rows={[[<C key="a">subSwarmId</C>, "The saved swarm to run"]]}
      />

      <H3 id="n-a2a">a2a_remote</H3>
      <P>Delegates to a remote agent server speaking the A2A protocol.</P>
      <Table
        headers={["Field", "Notes"]}
        rows={[
          [<C key="a">a2aEndpoint</C>, "Remote server URL"],
          [<C key="b">a2aAgentCard</C>, "The fetched agent card describing its skills"],
          [<C key="c">a2aSkillId</C>, "Which advertised skill to invoke"],
          [<C key="d">a2aAuthHeader</C>, "Auth header value — use {{secret:NAME}}"],
          [<C key="e">a2aStreaming</C>, "Stream the remote response"],
        ]}
      />

      <H3 id="n-output">output</H3>
      <P>
        Terminal node. Its value is the swarm's result — what an API run returns and what a callback
        delivers.
      </P>

      {/* ── ERROR HANDLING ── */}
      <H2 id="errors">Error handling</H2>
      <P>
        These apply to <C>agent</C>, <C>http</C>, <C>tool</C>, <C>foreach</C>, <C>extract</C>,{" "}
        <C>evaluate</C>, <C>a2a_remote</C>, <C>function</C> and <C>loop</C>:
      </P>
      <Table
        headers={["Field", "Default", "Effect"]}
        rows={[
          [<C key="a">retryCount</C>, "0", "Retries on transient failure"],
          [<C key="b">retryDelayMs</C>, "—", "Wait between retries"],
          [
            <C key="c">onError</C>,
            <C key="f">fail</C>,
            <>
              <C key="x">fail</C> aborts the run. <C key="y">continue</C> writes{" "}
              <C key="z">errorFallback</C> to the output variable and carries on.
            </>,
          ],
          [<C key="d">errorFallback</C>, "—", "The value used when onError is continue"],
          [<C key="e">nodeTimeoutMs</C>, "0 = default", "Per-node call timeout override"],
        ]}
      />
      <Callout kind="info">
        Use <C>onError: continue</C> with a fallback on enrichment steps — a failed lookup shouldn't
        kill a run that can still produce something useful. Keep <C>fail</C> on anything whose
        result the rest of the graph depends on.
      </Callout>

      {/* ── WORKED EXAMPLE ── */}

      <H2 id="patterns">Patterns that recur</H2>
      <P>
        Almost every working swarm is one of a handful of shapes, or two of them joined. Recognising
        which one you are building tells you what to watch for, because each fails in its own way.
      </P>
      <Callout kind="why" title="First check you need a graph at all">
        A swarm earns its complexity when the jobs need <em>different tools</em>, when a step must
        be <em>checked before it continues</em>, or when work can genuinely happen{" "}
        <em>in parallel</em>. If none of those is true, one good agent is easier to write, cheaper
        to run and far easier to debug — every hop is somewhere context gets summarised away. See{" "}
        <DocLink to="/docs/concepts" hash="swarm">
          the concept
        </DocLink>{" "}
        for the longer argument.
      </Callout>

      <H3 id="pattern-router">Router to specialists</H3>
      <Diagram caption="One classification, then a path that never rejoins.">{`input ──▶ router ──┬──▶ product agent ──▶ output
                   ├──▶ account agent ──▶ output
                   └──▶ sensitive ──▶ approval ──▶ output`}</Diagram>
      <P>
        <strong>Use when</strong> requests arrive mixed and each kind wants a different prompt,
        different tools or a different model. This is the bundled Support Copilot template, and the
        cheapest way to make one agent stop being mediocre at four jobs.
      </P>
      <P>
        <strong>Watch for</strong> routes that overlap. The router picks exactly one, so two
        plausible destinations means the same question can take different paths on different days.
        Make the route descriptions mutually exclusive and give the router a low temperature — it is
        classifying, not writing.
      </P>

      <H3 id="pattern-pipeline">Pipeline</H3>
      <Diagram caption="Each stage consumes the last one's output through flow state.">{`input ──▶ researcher ──▶ writer ──▶ editor ──▶ output`}</Diagram>
      <P>
        <strong>Use when</strong> the stages need different tools or different models — a researcher
        that browses the web feeding a writer that must not.
      </P>
      <P>
        <strong>Watch for</strong> the summarisation tax. Every stage compresses what it passes on,
        so detail the last stage needed can be gone by the time it runs. Name the variables
        explicitly with <C>outputVar</C> and have later stages read what they need from flow state
        rather than relying on the previous message.
      </P>

      <H3 id="pattern-fanout">Fan-out and merge</H3>
      <Diagram caption="Independent work in parallel, joined once.">{`                ┌──▶ finance analysis ──┐
input ──▶ split ┼──▶ legal analysis ─────┼──▶ merge ──▶ summary ──▶ output
                └──▶ risk analysis ──────┘`}</Diagram>
      <P>
        <strong>Use when</strong> several analyses genuinely do not depend on each other. Nodes on
        the same graph level run in parallel, so three analyses cost roughly the wall-clock of the
        slowest rather than the sum.
      </P>
      <P>
        <strong>Watch for</strong> branches that secretly do depend on each other — if the legal
        step needs the finance number, this is a pipeline wearing a fan-out's shape, and the legal
        step will read a variable that is not written yet. Also give the merge node an explicit
        instruction for what to do when one branch fails; the default is to carry on with what
        arrived.
      </P>

      <H3 id="pattern-critic">Generate, judge, revise</H3>
      <Diagram caption="A quality bar enforced by the graph rather than by hope.">{`input ──▶ draft ──▶ evaluate ──▶ condition ──┬─ pass ──▶ output
                      ▲                      └─ fail ──▶ loop back to draft`}</Diagram>
      <P>
        <strong>Use when</strong> the output has a standard you can state — grounded in sources, no
        invented figures, follows a house format — and getting it wrong is worse than being slow.
      </P>
      <P>
        <strong>Watch for</strong> unbounded revision. Give the loop a <C>maxIters</C> and decide
        what happens when it runs out: shipping the last attempt unmarked is the failure mode,
        because it looks identical to one that passed. Route the exhausted case to an approval node
        or label it in the output.
      </P>

      <H3 id="pattern-gate">Human gate before something irreversible</H3>
      <Diagram caption="The graph stops and waits; it does not time out and proceed.">{`input ──▶ agent ──▶ condition ──┬─ low risk ──▶ act ──▶ output
                                └─ high risk ──▶ approval ──▶ act ──▶ output`}</Diagram>
      <P>
        <strong>Use when</strong> a step sends an email, moves money, writes to a system of record
        or publishes something. Gate on the <em>risk</em>, not on every run, or approvals become
        noise that people click through without reading.
      </P>
      <P>
        <strong>Watch for</strong> approvals that never get answered. A parked run holds its state
        and waits, which is correct, but nobody is watching by default — decide who is notified and
        what happens to a run nobody answers. A run nobody will answer can be cancelled from Recent
        runs; rejecting it instead records a rejection and ends the run as an error.
      </P>

      <Callout kind="info" title="Combining them">
        Real swarms nest these. Support Copilot is a router whose sensitive branch ends in a gate,
        and whose product branch is a small pipeline with a judge on the end. Build one shape, get
        it working, then extend — a graph assembled all at once gives you no moment where it was
        last known to be correct.
      </Callout>

      <H2 id="worked-example">Worked example — a support triage swarm</H2>
      <Diagram caption="Router splits by intent; refunds pass a human gate before the API call.">{`input ──▶ extract ──▶ router ─┬─[billing]──▶ agent(billing) ──┐
        (customer,          │                                │
         order_id,          ├─[technical]▶ agent(tech KB) ────┤
         refund_amount)     │                                │
                            └─[refund]───▶ approval ──▶ http ─┤
                                                              ▼
                                                            merge ──▶ output
                                                          (mode: first)`}</Diagram>
      <Steps
        items={[
          {
            title: "input",
            body: (
              <>
                One field: <C>message</C>, type <C>textarea</C>, required.
              </>
            ),
          },
          {
            title: "extract",
            body: (
              <>
                Schema as shown above. <C>outputVar</C> = <C>ticket</C>. Now{" "}
                <C>{"{{ticket.refund_amount}}"}</C> is available downstream.
              </>
            ),
          },
          {
            title: "router",
            body: (
              <>
                Three outgoing edges labelled <C>billing</C>, <C>technical</C>, <C>refund</C>.
                routerPrompt: <em>"Classify this message as billing, technical or refund."</em>{" "}
                Model: a small fast one — this is classification, so temperature 0.
              </>
            ),
          },
          {
            title: "agent nodes",
            body: (
              <>
                Each links a saved agent and sets its own <C>knowledgeBaseId</C>. All write to{" "}
                <C>outputVar</C> = <C>reply</C>.
              </>
            ),
          },
          {
            title: "approval",
            body: (
              <>
                Title "Approve refund", risk <C>high</C>, approverGroupIds = your finance group. No
                timeout, so it waits.
              </>
            ),
          },
          {
            title: "http",
            body: (
              <>
                POST to your refunds API with{" "}
                <C>Authorization: Bearer {"{{secret:REFUND_API_TOKEN}}"}</C>. onError <C>fail</C> —
                a silently failed refund is worse than a stopped run.
              </>
            ),
          },
          {
            title: "merge → output",
            body: (
              <>
                mergeMode <C>first</C>, since exactly one branch ran.
              </>
            ),
          },
        ]}
      />

      {/* ── SAVING ── */}
      <H2 id="saving">Saving</H2>
      <P>
        <strong>Save</strong> writes the canvas — its name, nodes and edges — and the toolbar says
        Unsaved changes until it has. Save writes only over the swarm the canvas opened: if it was
        saved from another tab or session since, Save is refused, the toolbar reads Changed
        elsewhere, not saved, and offers <strong>Reload</strong> or{" "}
        <strong>Overwrite with mine</strong>.
      </P>

      {/* ── RUNNING ── */}
      <H2 id="running">Running and observing</H2>
      <UL>
        <li>
          <strong>Run panel</strong> — fills the input form, streams node status live (idle,
          running, done, error, waiting, skipped) and shows each node's last output.
        </li>
        <li>
          <strong>Recent runs</strong> — history with inputs and results. A run parked at an
          approval reads Awaiting approval, with Review approval to open the inbox and Cancel to end
          it: cancelling removes its saved state and closes its approval request, so nobody is asked
          to decide a run that is over, and a decision made afterwards does not resume it.
        </li>
        <li>
          <strong>Chat</strong> — a multi-turn conversation with the swarm, saved as you go. A turn
          belongs to the conversation it was sent in: New chat, or opening another conversation,
          stops it and saves what it had there. Closing the dialog lets it finish, and reopening
          shows it. The transcript and the state it carries are stored encrypted under your own key,
          with nothing to set up (<DocLink to="/docs/keys">Keys &amp; encryption</DocLink>).
        </li>
        <li>
          <strong>Traces</strong> — per-node steps with prompts, tool calls, tokens and cost.
          Headless runs — the deployed API, schedules, evals — record the same tool calls a canvas
          run does, and a tool node records its own call and result. See{" "}
          <DocLink to="/docs/debugging">Logs &amp; traces</DocLink>.
        </li>
        <li>
          <strong>Versions</strong> — the graph is snapshotted on save; diff and restore. A history
          that cannot be read says so rather than <em>No versions yet</em>. Restore first saves the
          current graph as a <em>Before restore</em> version, so it can be undone; if that version
          cannot be saved, nothing is restored and the canvas stays as it was. A version you capture
          by name that does not land says so, and keeps its name for another try; pressing Enter
          twice captures it once. Deleting a version asks first, because a deleted snapshot cannot
          be restored.
        </li>
      </UL>

      <H2 id="deploy">Deploying</H2>
      <P>
        <strong>Deploy</strong> gives a swarm an API key so your own systems can run it, and{" "}
        <strong>Chat</strong> exposes it as a conversational surface. A schedule can run it
        unattended. Full detail in <DocLink to="/docs/api">API &amp; webhooks</DocLink> and{" "}
        <DocLink to="/docs/embedding">Web embedding</DocLink>.
      </P>
      <P>
        The canvas edits a <strong>draft</strong>; deployed runs execute the{" "}
        <strong>published</strong> snapshot. Creating the first key or schedule publishes the
        current graph, and after that your saves stay private until you press{" "}
        <strong>Publish</strong> — so you can rewrite a prompt at 3am without changing what a live
        integration receives. The Deploy dialog shows <em>Draft ahead</em> whenever the canvas has
        moved on, and <DocLink to="/docs/api">API &amp; webhooks</DocLink> covers the states. When
        the dialog cannot read the swarm&apos;s keys, schedules or published snapshot it says{" "}
        <em>Deployment not read</em> rather than guessing, each list names its error, and adding a
        schedule is off until the schedules can be read, since a second copy of an existing one
        would run the swarm twice. The toolbar&apos;s Deploy button carries the same{" "}
        <em>Draft ahead</em> badge; if what is live cannot be re-read after a Publish, the button
        says <em>Live not checked</em> instead of dropping the badge.
      </P>

      <H2 id="components">Custom components</H2>
      <P>
        A <strong>Function</strong> node holds a snippet used once. <strong>Components</strong> are
        the reusable form: author a snippet with a declared parameter schema in the palette&rsquo;s{" "}
        <em>My components → Manage</em>, and it appears in the palette of every swarm you build. If
        your components cannot be read, the palette and the library say so and name the error rather
        than showing <em>None yet</em>; the palette reads them once, so its message has a{" "}
        <em>Try again</em>.
      </P>
      <Table
        headers={["Piece", "What it is"]}
        rows={[
          [
            "Parameters",
            'Declared per component (text, number, boolean, select — with labels, defaults and required flags). Each becomes a field on the node and arrives in the code as ctx.params, typed: a number parameter is a number, not "5".',
          ],
          [
            "Code",
            "Runs in the same sandboxed Worker as a Function node — no DOM, no network, no storage, hard timeout. ctx.input is the upstream value, ctx.vars the flow state.",
          ],
          [
            "Test harness",
            "Runs your snippet with the same sandbox and the same parameter coercion the canvas uses, so a passing test means a passing node.",
          ],
          [
            "Versions",
            "Saving bumps the component's version. Nodes carry a SNAPSHOT of the code they were built with, so editing the library never silently changes a swarm that already works — and a deleted component leaves working swarms working.",
          ],
        ]}
      />
      <Callout kind="info">
        <strong>Where custom code runs.</strong> On the canvas it runs in your browser, in a Worker
        with the dangerous globals removed. In <em>deployed</em> (API-key) and <em>scheduled</em>{" "}
        runs there is no browser, so it runs in the <strong>JS sandbox</strong> — a separate
        container with no secrets, no filesystem and no route to the internet, giving each call a
        fresh JavaScript realm that is destroyed afterwards. Your snippet sees exactly the same{" "}
        <code className="font-mono">ctx.input</code>, <code className="font-mono">ctx.vars</code>{" "}
        and <code className="font-mono">ctx.params</code> either way.
      </Callout>
      <Callout kind="warn">
        The sandbox is an <strong>opt-in service</strong>:{" "}
        <code className="font-mono">docker compose up -d --build</code>. Until an operator starts
        it, deployed and scheduled runs refuse custom code rather than executing it beside the
        server&rsquo;s credentials — and the Deploy dialog tells you so, for this instance
        specifically, before you deploy. Custom code never runs in the application process either
        way.
      </Callout>

      <H2 id="file-inputs">File inputs</H2>
      <P>
        A start-form field of type <strong>file</strong> lets whoever runs the swarm attach a PDF,
        DOCX or text document. The file is converted to text in the browser and that text is seeded
        into flow state under the field&rsquo;s name — so downstream nodes read it like any other
        variable, and no document is ever uploaded to the server.
      </P>
      <Table
        headers={["Limit", "Value", "What happens at the edge"]}
        rows={[
          ["File size", "10 MB", "Larger files are refused before parsing"],
          [
            "Extracted text",
            "200,000 characters",
            "Longer documents are truncated, with a visible notice in the field and in the text itself — never silently",
          ],
          [
            "Scanned PDFs",
            "—",
            "A PDF with no text layer yields nothing and is refused with a message pointing at OCR",
          ],
        ]}
      />

      <H2 id="evaluations">Batch evaluations</H2>
      <P>
        A swarm that works on the prompt you tried it with can still regress on the other forty.{" "}
        <strong>Evaluations</strong> (under Experiment in the sidebar) runs a whole dataset of test
        cases through a swarm headlessly and scores every output, so a prompt tweak is measured
        rather than guessed at.
      </P>
      <Table
        headers={["Piece", "What it is"]}
        rows={[
          [
            "Dataset",
            "Named collection of cases. A case is an input, optional typed start-form values, and an optional expected answer. Import a CSV — columns beyond name/input/expected become start-form values.",
          ],
          [
            "Evaluator",
            "How every output in the run is scored: an LLM judge (weighted metrics, 0–1, with a pass threshold), or a deterministic check — contains, exactly equals, or a regex.",
          ],
          [
            "Run",
            "One dataset × one swarm × one evaluator. Cases execute on the same headless engine as a deployed API run, two at a time; progress, pass rate, average score and model spend are recorded.",
          ],
          [
            "Comparison",
            "Pick an earlier run on the same dataset with the same evaluator and every case is paired: improved, regressed or unchanged, with the score delta.",
          ],
        ]}
      />
      <Callout kind="info">
        The judge&rsquo;s verdict is recomputed from its per-metric scores and your weights — the
        model&rsquo;s own &ldquo;pass&rdquo; claim is never trusted. A scorecard that skips a metric
        is rejected rather than counted as zero, so a lazy judge fails loudly instead of quietly
        failing your swarm.
      </Callout>
      <P>
        Runs are resumable and cancellable: cancelling is enforced server-side, and a case that
        already has a verdict is never scored twice, so &ldquo;run remaining&rdquo; picks up exactly
        where it stopped. Approval nodes are auto-rejected by default, which ends such a case with
        an error rather than a verdict. Turning that off does not approve them: the case parks as{" "}
        <C>suspended</C> and waits for a person, which is rarely what a batch wants, so remove the
        gate from a swarm you mean to evaluate unattended. Each result links to its full execution
        trace.
      </P>
      <P>
        A list the page could not read says so, rather than showing nothing: the cases, a run&apos;s
        results and a comparison baseline each name the error, and a comparison is never drawn
        against a baseline that was not read. When a run cannot read its cases to carry on it stops
        and says why, and &ldquo;Executing cases…&rdquo; shows only while cases execute. A delete
        that is refused says so, and the case or dataset stays.
      </P>

      <H2 id="export">Export</H2>
      <Table
        headers={["Target", "Fidelity"]}
        rows={[
          ["LangGraph", "Full topology — branches, loops and conditional edges survive"],
          ["Strands", "GraphBuilder with the node graph"],
          ["OpenAI Agents SDK", "Agents plus post-assigned handoffs"],
          ["CrewAI", "Sequential process"],
        ]}
      />
      <Callout kind="info">
        Frameworks that cannot express a node kind get the graph re-wired around it: agent-to-agent
        edges are bridged through the dropped node so the topology still connects, rather than
        emitting a broken graph.
      </Callout>

      <H2 id="troubleshooting">Troubleshooting</H2>
      <Table
        headers={["Symptom", "Cause", "Fix"]}
        rows={[
          [
            "Router always picks the same branch",
            "Unlabelled or similarly-labelled edges",
            "Give every outgoing edge a short distinct label; set temperature 0 on the router.",
          ],
          [
            "A branch's output is empty at merge",
            "Only one branch ran",
            <>
              Use mergeMode <C key="f">first</C>.
            </>,
          ],
          [
            "Run never finishes",
            "Loop without maxIters, or an approval with no approver",
            "Set maxIters; check approverUserIds/approverGroupIds.",
          ],
          [
            "Variable is empty downstream",
            "outputVar not set on the producing node",
            "Set outputVar, and list it in the consumer's inputs.",
          ],
          [
            "HTTP node 401s",
            "Secret not resolving",
            <>
              Use <C key="s">{"{{secret:NAME}}"}</C> exactly; a raw token in the header is sent as
              literal text.
            </>,
          ],
          [
            "Function node times out",
            "Loop or heavy work in sandbox",
            <>
              Raise <C key="t">functionTimeoutMs</C>, or move the work to an http node.
            </>,
          ],
          [
            "Node ignores its guardrails",
            "Node guardrails only tighten",
            "They merge OVER the linked agent's; they cannot loosen what the agent enforces.",
          ],
        ]}
      />

      <NextPrev current="/docs/swarms" />
    </>
  );
}
