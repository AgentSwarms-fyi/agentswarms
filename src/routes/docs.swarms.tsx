import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Diagram,
  DocLink,
  DocsHeader,
  FieldList,
  GuideMap,
  H2,
  NextPrev,
  P,
  Shot,
  Steps,
  Table,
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
        description="A swarm is a directed graph of nodes. Output flows along the edges, shared state flows through all of them. The guide documents all eighteen node kinds and every field on each."
      />

      <H2 id="guide">What you can do here</H2>
      <GuideMap
        groups={[
          {
            title: "Build a swarm",
            body: "Agents and steps joined on a canvas, with state that flows through them all.",
            links: [
              { to: "/docs/swarms", hash: "first-swarm", label: "Build your first swarm" },
              { to: "/docs/swarms", hash: "worked-example", label: "Follow a worked example" },
              { to: "/docs/swarms/nodes", hash: "flow-state", label: "Pass values between steps" },
              { to: "/docs/swarms/nodes", hash: "nodes", label: "Choose the right node" },
              { to: "/docs/swarms/nodes", hash: "errors", label: "Handle a step that fails" },
              { to: "/docs/swarms", hash: "saving", label: "Save it" },
            ],
          },
          {
            title: "Use a proven pattern",
            body: "Shapes that recur, each with the nodes that make it.",
            links: [
              {
                to: "/docs/swarms/patterns",
                hash: "pattern-router",
                label: "Route to specialists",
              },
              {
                to: "/docs/swarms/patterns",
                hash: "pattern-pipeline",
                label: "Run steps in order",
              },
              { to: "/docs/swarms/patterns", hash: "pattern-fanout", label: "Fan out and merge" },
              {
                to: "/docs/swarms/patterns",
                hash: "pattern-critic",
                label: "Generate, judge and revise",
              },
              {
                to: "/docs/swarms/patterns",
                hash: "pattern-gate",
                label: "Stop for a person before acting",
              },
            ],
          },
          {
            title: "Run and ship it",
            body: "Watch a run, deploy it behind an endpoint, and measure it.",
            links: [
              { to: "/docs/swarms/running", hash: "running", label: "Run it and watch each step" },
              { to: "/docs/swarms/running", hash: "deploy", label: "Deploy it as an endpoint" },
              { to: "/docs/swarms/running", hash: "file-inputs", label: "Pass files in" },
              { to: "/docs/swarms/running", hash: "evaluations", label: "Evaluate it on a batch" },
              { to: "/docs/swarms/running", hash: "export", label: "Export it as code" },
            ],
          },
          {
            title: "Go further",
            body: "Your own steps, and what to do when a run goes wrong.",
            links: [
              { to: "/docs/swarms/running", hash: "components", label: "Write a custom component" },
              { to: "/docs/swarms", hash: "troubleshooting", label: "Troubleshoot a run" },
            ],
          },
        ]}
      />

      <P>
        Open <strong>Build → Agent Swarms</strong>. Drag a node from the palette, click it to open
        the <strong>inspector</strong> on the right, and configure it there. Connect nodes by
        dragging from one handle to another.
      </P>
      <P>
        On a narrow window the canvas keeps the room: the palette starts hidden below about 1,100
        pixels of page (the first button on the canvas toolbar shows and hides it), the inspector
        opens over the canvas instead of beside it below about 1,000, and the Run panel stacks its
        input, events and output when it is too narrow for three columns. The minimap in the bottom
        corner steps aside below about 770 pixels, where it would cover the graph.{" "}
        <strong>Fit view</strong> in the canvas&apos;s corner zooms out as far as a template&apos;s
        whole graph needs.
      </P>
      <Shot
        src="/docs-shots/swarms/canvas.png"
        alt="The swarm canvas with the Support Copilot template open in an 800-pixel window: the toolbar with Gallery, the swarm's name, Save, Chat, Deploy and Run; the whole graph from Customer request through Intake router, KB retrieval, Grounded answerer, Answer judge, Confident enough?, Account assistant and Human approval to Reply sent; and the Run swarm panel below with the template's sample question"
        width={800}
        height={752}
        caption="Build → Agent Swarms in an 800-pixel window, with the sidebar collapsed: the palette hidden, the whole graph after Fit view, and the Run panel holding the template's sample question. Click any node to open its inspector."
      />

      <H2 id="concepts">Key concepts</H2>
      <FieldList
        items={[
          {
            name: "Node",
            body: "One step of the swarm: an agent, a decision (condition, router), a loop, a call to another system, a person's approval. Eighteen kinds, each with its own fields.",
          },
          {
            name: "Edge",
            body: "An arrow from one node to the next. The output of a node travels along its edges; a router or condition chooses which edge.",
          },
          {
            name: "Flow state",
            body: (
              <>
                Values every node can read and write, by name, written into a prompt as{" "}
                <C>{"{{name}}"}</C>. How information gets from the start of a swarm to a step five
                nodes later without passing through every one in between.
              </>
            ),
          },
          {
            name: "Run",
            body: "One execution of the swarm on one input, recorded step by step with each node's output, tool calls and cost.",
          },
          {
            name: "Draft and published",
            body: "The canvas edits a draft. A deployed swarm (an API key, a schedule) runs the published snapshot, which changes only when you press Publish.",
          },
          {
            name: "Approval",
            body: "A node that stops the run and asks a person to approve or reject before it continues. The run waits, saved, in the approvals inbox.",
          },
        ]}
      />

      <H2 id="swarm-limits">Limits</H2>
      <P>
        A run the server executes, through a swarm&apos;s API key or a schedule, is bounded so that
        one swarm cannot hold the server. Administrators can change each on a self-hosted install (
        <DocLink to="/docs/self-hosting/settings" hash="deployed-swarm-limits">
          Deployed-swarm limits
        </DocLink>
        ).
      </P>
      <Table
        headers={["Limit", "Default"]}
        rows={[
          ["Whole-run time, nested swarms included", "10 minutes"],
          ["Runs started per minute, per API key", "30"],
          ["Runs at once, per API key", "5"],
          ["Nodes run side by side at one level of the graph", "4"],
          ["A cancelled run stops", "before its next node, within about 2 seconds"],
        ]}
      />

      <H2 id="first-swarm">Tutorial: your first swarm in fifteen minutes</H2>
      <P>
        Two agents in a line: a researcher that lists facts, and an editor that turns them into a
        short explainer. You will add and connect nodes, name the value one step hands the next, run
        it, and see each step&apos;s output and cost. No data, keys or tools are needed.
      </P>
      <Steps
        items={[
          {
            title: "Create an empty swarm",
            body: (
              <>
                Open <strong>Build → Agent Swarms</strong> and press <strong>New swarm</strong>. The
                canvas opens on an empty graph called <C>Swarm N</C>; click the name in the toolbar
                and call it <C>Draft and edit</C>.
              </>
            ),
          },
          {
            title: "Add four nodes",
            body: (
              <>
                In the node palette, click <strong>Input</strong>, then <strong>Agent</strong>{" "}
                twice, then <strong>Output</strong>. A click drops each node in the middle of what
                you can see, so they land on top of one another; press{" "}
                <strong>Auto-arrange nodes</strong> on the toolbar and they stand in a column in the
                order you added them. (On a narrow window, show the palette first with the button at
                the start of the toolbar.)
              </>
            ),
          },
          {
            title: "Connect them",
            body: (
              <>
                Each node has a handle at the top marked IN and one at the bottom marked OUT. Drag
                from Input&apos;s OUT to the first Agent&apos;s IN, then from that Agent to the
                second, then from the second to Output. An edge does two things: it sets the order
                the steps run in, and it makes the step it points to read the step it comes from.
                Click the Output node and its <strong>Inputs</strong> already name the second
                Agent&apos;s variable.
              </>
            ),
          },
          {
            title: "Make the first agent the researcher",
            body: (
              <>
                Click the first Agent to open its inspector. Set <strong>Label</strong> to{" "}
                <C>Researcher</C>, and <strong>System prompt</strong> to{" "}
                <C>
                  List five facts a beginner needs about the topic you are given. One per line,
                  nothing else.
                </C>{" "}
                Set <strong>Output variable</strong> to <C>notes</C>: that is the name the rest of
                the swarm can read its answer by. When you leave the field, the editor&apos;s Inputs
                follow the new name.
              </>
            ),
          },
          {
            title: "Make the second agent the editor",
            body: (
              <>
                Click the second Agent. <strong>Label</strong>: <C>Editor</C>.{" "}
                <strong>System prompt</strong>:{" "}
                <C>
                  The reader asked about: {"{{input}}"}. Turn the notes you are given into a
                  120-word explainer for them. Keep every fact and add none.
                </C>{" "}
                <strong>Inputs</strong> already reads <C>notes</C>, so its message is the
                researcher&apos;s list; <C>{"{{input}}"}</C> in the prompt is the question the run
                started with, which any step can name. Set <strong>Output variable</strong> to{" "}
                <C>explainer</C>, and the Output node&apos;s Inputs follow.
              </>
            ),
          },
          {
            title: "Save and run",
            body: (
              <>
                Press <strong>Save</strong>. In the <strong>Run swarm</strong> panel under the
                canvas, type <C>How a heat pump works</C> and press <strong>Run</strong>. Each node
                lights up as it runs; the events list shows each step by name (▶ start Researcher, ✓
                done Researcher, then the Editor) with the first lines of what it wrote, and the
                editor&apos;s answer appears as the final output. Two steps with the same name are
                told apart by their output variable, as in <C>Agent (out_13_2)</C>. The run on
                December 5, 2026, with the default model, took 405 tokens, about $0.0008.
              </>
            ),
          },
          {
            title: "Read what each step did",
            body: (
              <>
                Click the Researcher: <strong>Last output</strong> in its inspector shows the five
                lines it handed on, one fact each, from{" "}
                <em>A heat pump transfers existing heat from one place to another</em> to the
                compressor and expansion valve. Compare them with the explainer: every fact in it
                should be one of the five. In the run, all five were there, and so was a sixth
                claim, that the heat pump is <em>efficient</em>, which none of the notes made. The
                editor had been told to add nothing. Catching that is what reading each step is for;
                tightening the editor&apos;s prompt, or adding an{" "}
                <DocLink to="/docs/swarms/nodes" hash="nodes">
                  Evaluate node
                </DocLink>{" "}
                that checks the explainer against the notes, is how you stop it. Then open{" "}
                <DocLink to="/docs/swarms/running" hash="running">
                  the run&apos;s trace
                </DocLink>{" "}
                for each step&apos;s tokens and cost.
              </>
            ),
          },
        ]}
      />
      <P>
        Then change one thing at a time and run again: give the editor a different model, ask the
        researcher for ten facts and the editor for 60 words, or remove <C>notes</C> from the
        editor&apos;s Inputs (with no inputs, a node is given the previous node&apos;s output, which
        here is the same thing; with two upstream steps it would not be). If a run&apos;s final
        output is your own question, click Output: a name in amber under Inputs is one no step sets,
        and <C>input</C> there is the question itself.
      </P>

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
            title: "Input",
            body: (
              <>
                Under <strong>Start form (typed inputs)</strong>, press <strong>Add field</strong>:
                name <C>message</C>, type <C>textarea</C>, and tick its required box. The Run panel
                then asks for it, and the run cannot start without it.
              </>
            ),
          },
          {
            title: "Extract (JSON)",
            body: (
              <>
                Under <strong>Fields to extract</strong>, add <C>customer</C>, <C>order_id</C> and{" "}
                <C>refund_amount</C>, each with a line saying what to look for. Set{" "}
                <strong>Output variable</strong> to <C>ticket</C>. Every later step can now read{" "}
                <C>{"{{ticket.refund_amount}}"}</C>.
              </>
            ),
          },
          {
            title: "Router agent",
            body: (
              <>
                Draw three edges out of it and click each to label it: <C>billing</C>,{" "}
                <C>technical</C>, <C>refund</C>. <strong>Router prompt</strong>:{" "}
                <em>Classify this message as billing, technical or refund.</em> Pick a small, fast
                model and set <strong>Temperature</strong> to 0: this is classification, and the
                same message should always take the same route.
              </>
            ),
          },
          {
            title: "Agent (billing, technical)",
            body: (
              <>
                Each starts from a saved agent (<strong>Import from agent library</strong>) and sets
                its own <strong>Knowledge base</strong>: billing policies for one, product docs for
                the other. Both set <strong>Output variable</strong> to <C>reply</C>, since only one
                of them runs.
              </>
            ),
          },
          {
            title: "Approval",
            body: (
              <>
                <strong>Approval title</strong> <C>Approve refund</C>, <strong>Risk level</strong>{" "}
                High, and your finance group under <strong>Approvers</strong>. Leave{" "}
                <strong>Timeout</strong> empty: the run waits in the approvals inbox until someone
                decides.
              </>
            ),
          },
          {
            title: "HTTP request",
            body: (
              <>
                <strong>Method &amp; URL</strong>: POST to your refunds API. Under{" "}
                <strong>Headers</strong>,{" "}
                <C>Authorization: Bearer {"{{secret:REFUND_API_TOKEN}}"}</C>, a{" "}
                <DocLink to="/docs/secrets">secret</DocLink> named in the header, never pasted into
                it. Keep <strong>On failure</strong> at <strong>Fail the run</strong>: a refund that
                silently did not happen is worse than a stopped run.
              </>
            ),
          },
          {
            title: "Merge (aggregator) → Output",
            body: (
              <>
                <strong>Combine strategy</strong>: <strong>First non-empty</strong>, since exactly
                one branch ran and the others produced nothing.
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
              Raise the node&apos;s <strong>Timeout (ms)</strong> (up to 5,000), or move the work to
              an http node.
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
