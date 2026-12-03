import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  P,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/swarms_/nodes")({
  head: () => ({
    meta: [
      { title: "Swarm Canvas · Nodes and flow state — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "How a swarm's nodes share state and template it into their fields, every one of the eighteen node kinds with each of its fields, and how errors are handled.",
      },
      {
        property: "og:title",
        content: "Swarm Canvas · Nodes and flow state — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "Flow state, all eighteen node kinds, and error handling.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/swarms/nodes" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/swarms/nodes" }],
  }),
  component: SwarmsNodesPage,
});

function SwarmsNodesPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Swarm Canvas · Nodes and flow state"
        description="How a swarm's nodes share state and template it into their fields, every one of the eighteen node kinds with each of its fields, and how errors are handled."
      />
      <P>
        Part of the <DocLink to="/docs/swarms">Swarm Canvas</DocLink> guide. Click a node on the
        canvas to open its inspector on the right; every field below is one of the inspector's.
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

      <NextPrev current="/docs/swarms/nodes" />
    </>
  );
}
