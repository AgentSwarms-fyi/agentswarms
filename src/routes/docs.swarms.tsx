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
      <Shot
        src="/docs-shots/swarms/canvas.jpg"
        alt="The swarm canvas with the Support Copilot template open: the node palette on the left, the graph in the middle with a guided tour open at Step 1, Input, the selected node's inspector on the right, and the Run swarm panel below with the template's sample question"
        width={670}
        height={380}
        caption="Build → Agent Swarms. Palette, canvas, inspector and the Run panel; a template opens with a guided tour of its nodes."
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
