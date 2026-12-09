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
  H4,
  NextPrev,
  P,
  Prereqs,
  Shot,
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

      <H2 id="nodes-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A swarm open on the canvas: <strong>Build → Agent Swarms</strong>, then a swarm or a
            template. Every field below is in the inspector of the node you click.
          </>,
          <>
            What the nodes point at, made first: agents for agent nodes (
            <DocLink to="/docs/agents">Agent Builder</DocLink>), a knowledge base for retrieve, and
            for an http node&apos;s credential a secret under{" "}
            <strong>Integrations → Secrets</strong>, picked by name and filled in by the server at
            run time.
          </>,
          <>
            Someone to answer an approval node: it waits in the approvals inbox (
            <strong>Pending approvals</strong> in the top bar).
          </>,
        ]}
      />

      {/* ── FLOW STATE ── */}
      <H2 id="flow-state">Flow state and templating</H2>
      <P>
        Every node can read from and write to a shared key/value <strong>flow state</strong>. This
        is what makes a graph more than a chain.
      </P>
      <FieldList
        items={[
          {
            name: "Output variable (name written to context)",
            body: "The variable this node writes its result to. The palette names it out_ and a few characters; give it a name that says what it holds. When you leave the field, every step that read the old name reads the new one, unless another step also writes the old name.",
            default: "out_ and part of the node's id",
          },
          {
            name: "Inputs (variables read from upstream)",
            body: "Variables this node reads, picked from the ones set before it. A node from the palette starts with input, the value the run was started with. The first edge drawn into it replaces that with the step the edge comes from, and each edge after adds its step. With none picked it reads the previous step's output; a merge node combines exactly these. A name in amber is set by no step before this one, and reads as empty.",
            default: "input, until the first edge is drawn in",
          },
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
      <P>
        Click a node to open its inspector. Under its <strong>Label</strong>,{" "}
        <strong>Test this node</strong> runs that node alone, as a swarm of one: type an input,
        press <strong>Run node</strong>, and its output or its error shows in the dialog. Nothing
        before or after it runs, so a prompt can be tried without running the whole graph.
      </P>

      <H3 id="n-input">input</H3>
      <P>
        The entry point. Optionally renders a typed form in the Run panel instead of one free-text
        box — each field's value is seeded into flow state under its own name.
      </P>
      <P>
        In the inspector, <strong>Start form (typed inputs)</strong>; leave it empty for one
        free-text box. Each field has:
      </P>
      <FieldList
        items={[
          {
            name: "name",
            required: true,
            body: "The flow-state variable its value is written to, read anywhere as {{name}}. Unique on the node.",
            limits: "Up to 64 characters.",
          },
          {
            name: "Type",
            body: "A file field takes a PDF, DOCX or text document and writes its extracted text.",
            default: "text",
            limits: "text, textarea, number, select or file.",
          },
          {
            name: "Label (shown to the user)",
            body: "The field's caption in the Run panel.",
          },
          {
            name: "Options",
            required: true,
            body: "select only: the choices, separated by commas.",
            example: "Option A, Option B, Option C",
          },
          {
            name: "Required",
            body: "The run cannot start until the field is filled.",
            default: "Off",
          },
        ]}
      />

      <H3 id="n-agent">agent</H3>
      <P>The workhorse: one LLM call, with optional tools, knowledge and memory.</P>
      <FieldList
        items={[
          {
            name: "Import from agent library",
            body: "Copies a saved agent into the node: its prompt, provider, model, temperature, knowledge base, re-ranker, tools and their settings, guardrails and skills, and says what it could not bring. A copy, not a link: editing the agent later does not change a swarm already built from it.",
          },
          {
            name: "Provider and Model",
            body: "Per node, so a router can use a cheap model while a writer uses a strong one.",
          },
          {
            name: "Temperature",
            body: "0 for anything mechanical, as on an agent. The slider shows what the node runs at, unset included, on the canvas, in a deployed run and embedded alike.",
            default: "0.40; 0.10 on evaluate and extract, which should give the same answer twice",
            limits: "0 to 1 on the slider.",
          },
          {
            name: "System prompt",
            body: (
              <>
                What the node is told. <C>{"{{var}}"}</C> fills in a flow-state value.
              </>
            ),
          },
          {
            name: "Skills (from Skill Library)",
            body: 'Adds a "Skills available to you" block in front of the system prompt, alongside the knowledge base when the node has one. Your own skills and the built-in samples.',
          },
          {
            name: "Tools (server-side, executed during run)",
            body: "When any are ticked, only these are offered to this node. Each has its own settings: a web search provider and key, the n8n workflows, the MCP servers, the SQL tables it may read.",
          },
          {
            name: "Knowledge base (optional, for grounding)",
            body: "Searched with the node's input before its model answers. The passages found go to the model as numbered sources to quote; when nothing matches, the model is told it searched and found nothing. Only a collection the swarm's owner may read is searched.",
          },
          {
            name: "Retrieval re-ranker (optional)",
            body: "Reorders the passages found before they reach the model.",
          },
          {
            name: "Guardrails (server-enforced)",
            body: "This node's own checks on what goes in and comes out, run by the server on its call. An imported agent's arrive copied here.",
          },
          {
            name: "Memory",
            body: "Short-term memory for the conversation and the long-term memory scope; see Node memory scope below. A run started by an API key or a schedule keeps no memory.",
          },
        ]}
      />
      <P>A node&apos;s reply may be up to 8,192 tokens; there is no per-node setting for it.</P>
      <P>
        A deployed run, started by an API key or a schedule, sends the node the same prompt, model,
        guardrails, skills, knowledge base and re-ranker the node holds, as the canvas does. Two
        things differ. It keeps no memory. And it runs as the swarm&apos;s owner with nobody signed
        in, so the node keeps only the tools that can: <C>web_search</C>, <C>web_browse</C>,{" "}
        <C>calculator</C>, <C>datetime</C>, <C>weather</C>, <C>mcp_call_tool</C>, <C>sql_query</C>,{" "}
        <C>kb_search</C>, <C>metric_query</C>, <C>ontology_query</C>, <C>data_health</C>,{" "}
        <C>ml_predict</C> and <C>ml_train</C>. Any other tool ticked on the node is left out of a
        deployed run without an error, so a node that needs one works on the canvas only.
      </P>

      <Shot
        src="/docs-shots/swarms/node-inspector.png"
        alt="The Classifier agent node selected on the canvas, with its inspector open beside it: Label, Test this node, Import from agent library, Provider OpenRouter, Model openai/gpt-4o-mini, Temperature 0.10 and the start of its System prompt"
        width={800}
        height={711}
        caption="An agent node's inspector, on the Customer Support Triage template. In a narrow window it opens over the canvas; Test this node runs the node alone, with an input you give it."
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
      <FieldList
        items={[
          {
            name: "Condition prompt (asks YES/NO)",
            required: true,
            body: "A question whose YES or NO answer chooses the edge. Write it so the answer is unambiguous.",
          },
        ]}
      />
      <Code lang="Condition prompt">{`Does the customer's message describe a fault with a physical product
(as opposed to a billing, delivery or account question)?`}</Code>

      <H3 id="n-router">router</H3>
      <P>
        N-way branch. The LLM picks one of the <strong>outgoing edge labels</strong>; the matching
        branch runs and the others are marked skipped.
      </P>
      <FieldList
        items={[
          {
            name: "Router prompt (picks 1 of N route labels)",
            required: true,
            body: "The instruction for choosing. Name the categories exactly as you labelled the edges.",
          },
        ]}
      />
      <Callout kind="warn" title="Label your edges">
        A router chooses among edge labels. Unlabelled edges give it nothing to pick, and it will
        route arbitrarily. Label every outgoing edge with a short distinct word: <C>billing</C>,{" "}
        <C>technical</C>, <C>other</C>.
      </Callout>

      <H3 id="n-loop">loop</H3>
      <P>Re-runs its agent body, feeding each result into the next pass.</P>
      <FieldList
        items={[
          {
            name: "Max iterations",
            body: "The ceiling on passes. The loop ends early when the agent appends DONE to its answer, so say in its prompt when to stop.",
            default: "3",
            limits: "1 to 6.",
          },
        ]}
      />

      <H3 id="n-foreach">foreach</H3>
      <P>Maps this node's agent body over each element of an array.</P>
      <FieldList
        items={[
          {
            name: "Array source variable",
            required: true,
            body: "The flow-state variable holding the array.",
          },
          {
            name: "Item variable name",
            body: "What each element is called inside the per-item prompt, which offers it under Variable.",
            example: "item",
          },
          {
            name: "Max items",
            body: "How many elements are run; the rest are left.",
            default: "25",
            limits: "1 to 100.",
          },
        ]}
      />

      <H3 id="n-approval">approval</H3>
      <P>Pauses the run until a human decides.</P>
      <FieldList
        items={[
          {
            name: "Approval title (shown in inbox)",
            body: "What the approver sees in the approvals inbox.",
            example: "Approve action: send email",
          },
          {
            name: "Risk level",
            body: "Shown to the approver as context.",
            default: "Medium",
            limits: "Low, Medium or High.",
          },
          {
            name: "Timeout (seconds)",
            body: "How long the run waits for a decision. When it runs out, the run ends with Approval timed out after N s — no response received, and its request leaves Pending approvals.",
            default: "No timeout: wait until someone decides",
            limits: "0 or empty waits indefinitely.",
            example: "3600 (an hour)",
          },
          {
            name: "Approvers (IAM users & groups)",
            body: "Who is told and may decide, searched by name; Add me puts you on the list. Each gets an email, Approval needed: and the title, and the request under Pending approvals.",
            default: "None: only the person who started the run can decide",
          },
        ]}
      />
      <Callout kind="info">
        With both approver lists empty, only the person who started the run can decide it. The
        runner is emailed only if they explicitly appear in the lists — picked individually, or via
        a group they belong to. An approval is decided once: the first decision resumes the run, and
        a second, from another tab or another approver, is told the request is no longer waiting and
        that nothing was recorded.
      </Callout>

      <H4>Where the run waits</H4>
      <P>
        A run started on the canvas waits in the browser tab that started it, checking for a
        decision every two seconds. Approve, and it carries on from the approval with the text the
        approver saw; reject, and it ends with <em>Approval rejected</em>. When it stops waiting
        with nobody having decided, because its timeout ran out or you pressed <strong>Stop</strong>
        , its request is withdrawn: it leaves every approver&apos;s Pending approvals, and an
        approver who presses Approve or Reject on it in a list not yet refreshed is told it is no
        longer waiting.
      </P>
      <P>
        Close the tab while it waits and nothing is left to carry the run on, or to say so. It stays{" "}
        <em>Running</em> under <strong>Recent runs</strong>, and its request stays waiting; a yes
        given there does nothing. Cancel the run from Recent runs: that ends it and withdraws the
        request. A swarm deployed behind an API key or a schedule waits differently. With{" "}
        <strong>Reject approvals</strong> off, its run parks, saved, and carries on from the
        approval whenever someone decides (
        <DocLink to="/docs/swarms/running" hash="deploy">
          Deploying
        </DocLink>
        ).
      </P>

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
      <P>
        LLM-as-a-judge scoring. The judge runs at temperature 0.10 unless you move the slider, so
        the same answer scores the same way twice. Five metrics ship enabled, with these default
        weights:
      </P>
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
      <FieldList
        items={[
          {
            name: "Evaluation metrics",
            body: "Turn each metric on or off and set its weight. The judge scores each from 0 to 1 and combines them by weight.",
            default: "The five above, with their weights",
          },
          {
            name: "Pass threshold",
            body: "The weighted overall score must reach it for the answer to pass.",
            default: "70%",
            limits: "0% to 100%, in steps of 5.",
          },
          {
            name: "Reference variable (original question / context)",
            body: "The flow-state variable holding what the answer is judged against.",
            example: "input",
          },
          {
            name: "Evaluation rubric (optional)",
            body: "Criteria and grading standards the judge must follow.",
          },
          {
            name: "Custom instructions for the judge (optional)",
            body: "Anything else, such as being strict about citations.",
          },
        ]}
      />

      <H3 id="n-function">function</H3>
      <P>
        Sandboxed JavaScript. Receives <C>ctx</C> = <C>{"{ input, vars }"}</C> and must{" "}
        <C>return</C> a value.
      </P>
      <Code lang="function node">{`// Normalise a messy list into the shape the next node expects.
const rows = ctx.input.items ?? [];
return rows
  .filter((r) => r.status === "open")
  .map((r) => ({ id: r.id, owner: r.assignee?.name ?? "unassigned" }));`}</Code>
      <FieldList
        items={[
          {
            name: "Timeout (ms)",
            body: "A hard limit. The code runs in an isolated worker with no network or page access.",
            default: "2000",
            limits: "100 to 5,000.",
          },
          {
            name: "Test on sample input (JSON)",
            body: "Runs the code on a value you type, before the swarm runs it.",
            example: '"hello" or {"x": 1}',
          },
        ]}
      />

      <H3 id="n-set-var">set_var</H3>
      <P>
        Writes named keys into flow state. Each value is a template resolved against current state.
      </P>
      <FieldList
        items={[
          {
            name: "Assignments",
            required: true,
            body: (
              <>
                One row per key to write: a name and a value, which may use <C>{"{{var}}"}</C> or a
                path such as <C>{"{{var.items[0].name}}"}</C>.
              </>
            ),
          },
        ]}
      />

      <H3 id="n-http">http</H3>
      <P>A deterministic outbound request — no LLM involved.</P>
      <FieldList
        items={[
          {
            name: "Method & URL",
            required: true,
            body: (
              <>
                The method, and a URL that may take a flow-state value from{" "}
                <strong>Variable</strong>, such as <C>{"{{input}}"}</C>. A key does not belong in a
                URL: put it in a header set to Secret.
              </>
            ),
            default: "GET",
            limits: "GET, POST, PUT, PATCH or DELETE.",
            example: <C>{"https://api.example.com/items/{{input}}"}</C>,
          },
          {
            name: "Headers",
            body: (
              <>
                One row per header, added with <strong>Add header</strong>. A value is Text (with{" "}
                <strong>Variable</strong> for a flow-state value) or a Secret picked by name, which
                the server fills in at run time; a secret shared with you is sent only to a host its
                owner allowed.
              </>
            ),
          },
          {
            name: "Request body",
            body: (
              <>
                POST, PUT and PATCH only. Sent as written, with each <C>{"{{name}}"}</C> replaced by
                its value; in JSON, quote a text value.
              </>
            ),
            example: <C>{'{"q": "{{input}}"}'}</C>,
          },
          {
            name: "Response JSON path (optional)",
            body: "Keeps one field of a JSON response instead of the whole body.",
            default: "Empty: the raw response body",
            example: <C>data.items[0].name</C>,
          },
          {
            name: "Timeout (seconds)",
            body: "How long the request may take.",
            default: "30",
            limits: "1 to 120.",
          },
        ]}
      />
      <Code lang="http node — create a ticket">{`Method:  POST
URL:     https://api.example.com/v1/tickets
Headers: Authorization → Secret, Bearer, SUPPORT_API_TOKEN
         Content-Type  → Text, application/json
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
      <FieldList
        items={[
          {
            name: "Tool",
            required: true,
            body: "One of the nine ids this node offers, shown by name in the inspector: Web search, Web browse, SQL query, Knowledge base search, Calculator, Date & time, Weather, MCP tool call or Score with model (web_search, web_browse, sql_query, kb_search, calculator, datetime, weather, mcp_call_tool, ml_predict). The ids are what an exported swarm stores. A subset of the tools an agent node can call.",
          },
          {
            name: "Its arguments",
            body: "One box per argument the tool takes, such as the query or the expression. Each may use a flow-state value from Variable.",
            example: <C>{"{{input}}"}</C>,
          },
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
      <P>
        LLM structured output. Produces a JSON object matching a schema you declare, at temperature
        0.10 unless you move the slider.
      </P>
      <FieldList
        items={[
          {
            name: "Fields to extract",
            required: true,
            body: "One row per field of the object: a name, a type and a description the model reads.",
            limits: "Types: string, number, boolean or array.",
          },
        ]}
      />
      <Code lang="Fields to extract">{`name: customer_name   type: string   "Full name as written"
name: order_id        type: string   "Order reference, e.g. NW-10482"
name: refund_amount   type: number   "Amount in GBP, 0 if none requested"
name: is_urgent       type: boolean  "True if they mention a deadline"`}</Code>

      <H3 id="n-merge">merge</H3>
      <P>
        Combines this node's declared <C>inputs</C> into one value.
      </P>
      <Table
        headers={["Combine strategy", "Result"]}
        rows={[
          [
            "Concatenate (text), the default",
            "The inputs joined as text, separated by the Separator (two newlines unless set)",
          ],
          [
            "First non-empty",
            "The first input with a value: useful after a router where one branch ran",
          ],
          ["JSON array of inputs", "A JSON array of the input values"],
          ["JSON object keyed by input name", "A JSON object keyed by variable name"],
        ]}
      />

      <H3 id="n-retrieve">retrieve</H3>
      <P>Standalone knowledge-base retrieval with no LLM call.</P>
      <FieldList
        items={[
          {
            name: "Knowledge base",
            required: true,
            body: "Which collection to search.",
          },
          {
            name: "Query",
            body: "What to search for; may use flow-state values.",
            default: <C>{"{{input}}"}</C>,
          },
          {
            name: "Top K",
            body: "How many passages to return.",
            default: "5",
            limits: "1 to 12.",
          },
        ]}
      />

      <H3 id="n-subswarm">subswarm</H3>
      <P>
        Runs another saved swarm as a single node; its final output becomes this node's output. It
        executes in isolation with the input you gather for it.
      </P>
      <FieldList
        items={[
          {
            name: "Swarm to run",
            required: true,
            body: "One of your saved swarms.",
          },
        ]}
      />

      <H3 id="n-a2a">a2a_remote</H3>
      <P>Delegates to a remote agent server speaking the A2A protocol.</P>
      <FieldList
        items={[
          {
            name: "Remote A2A endpoint URL",
            required: true,
            body: "The remote agent server. Discover Agent Card then reads what it offers.",
          },
          {
            name: "Skill (optional)",
            body: "One of the skills its card advertises.",
            default: "Any (let agent decide)",
          },
          {
            name: "Auth token (optional, sent as Authorization)",
            body: "A secret picked by name, filled in by the server at run time, and sent as Bearer and the value unless the value already starts with Bearer or Basic.",
          },
          {
            name: "Stream responses (SSE)",
            body: "Only when the card says the agent streams; discover it first.",
            default: "Off",
          },
        ]}
      />
      <P>
        The node waits for the remote agent as long as its <strong>Timeout</strong> says: 240
        seconds unless you set it, up to 600, a streamed answer included from its first part to its
        last. Past it the node fails with{" "}
        <em>The remote agent did not answer within N s, the node&apos;s Timeout.</em> Stopping the
        run drops the remote call too. <strong>Discover Agent Card</strong> gives each address it
        tries 10 seconds. Only public addresses are reached: a private or internal one is refused,
        because the remote answer comes back to your browser.
      </P>
      <P>
        Discovery reads <C>/.well-known/agent-card.json</C>, then <C>agent.json</C>, under the
        address you enter and then at its host&apos;s root; paste a card&apos;s own address and that
        is tried first. A card larger than 256 KB is refused. Invoked with a card&apos;s address,
        the node sends its messages to the <C>url</C> the card names. An answer that is not streamed
        is held whole on the way back and may be up to 16 MB; past that the node fails and says to
        turn on <strong>Stream responses</strong>, which passes an answer through as it arrives. A
        refusal from the remote agent shows its status and the first 400 characters of what it said.
      </P>
      <P>
        It runs on the canvas only. In a deployed run (the API, a schedule, a workflow step) it
        fails, because the call goes out under your sign-in, and its{" "}
        <DocLink to="/docs/swarms/nodes" hash="errors">
          On failure
        </DocLink>{" "}
        setting decides what happens next.
      </P>

      <H3 id="n-output">output</H3>
      <P>
        Terminal node. Its value is the swarm's result — what an API run returns and what a callback
        delivers.
      </P>

      {/* ── ERROR HANDLING ── */}
      <H2 id="errors">Error handling</H2>
      <P>
        These apply to <C>agent</C>, <C>http</C>, <C>tool</C>, <C>retrieve</C>, <C>foreach</C>,{" "}
        <C>extract</C>, <C>evaluate</C>, <C>subswarm</C>, <C>a2a_remote</C>, <C>function</C> and{" "}
        <C>loop</C>, on the canvas and in a deployed run alike:
      </P>
      <FieldList
        items={[
          {
            name: "Retries",
            body: "Attempts after the first when the node fails. Each attempt runs the node again; a subswarm runs its swarm again as a new run.",
            default: "0",
            limits: "0 to 5.",
          },
          {
            name: "Retry delay (s)",
            body: "The wait between attempts.",
            default: "1",
            limits: "0 to 30.",
          },
          {
            name: "On failure",
            body: "Fail the run stops it. Continue writes the fallback to the output variable and carries on.",
            default: "Fail the run",
            limits: "Fail the run, or Continue with a fallback value.",
          },
          {
            name: "Fallback output",
            body: "What the output variable gets if the node keeps failing, with Continue.",
          },
          {
            name: "Timeout (s, 0 = default 240s)",
            body: "How long one model call of this node may take, each retry with a fresh limit. Shown on agent, loop, foreach, extract, evaluate and a2a_remote; http and function nodes have their own timeout. A deployed run also stops when its whole-run limit, ten minutes by default, runs out.",
            default: "0: the platform's 240 seconds",
            limits: "0 to 600.",
          },
        ]}
      />
      <Callout kind="info">
        Use <strong>Continue with a fallback value</strong> on enrichment steps — a failed lookup
        shouldn't kill a run that can still produce something useful. Keep{" "}
        <strong>Fail the run</strong> on anything whose result the rest of the graph depends on.
      </Callout>

      {/* ── WORKED EXAMPLE ── */}

      <NextPrev current="/docs/swarms/nodes" />
    </>
  );
}
