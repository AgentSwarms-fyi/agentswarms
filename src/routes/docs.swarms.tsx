import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  CardGrid,
  Diagram,
  DocsHeader,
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

      <H2 id="guide">In this guide</H2>
      <P>
        The guide is three pages: every node and how they share state, the patterns that recur, and
        running, deploying and testing a swarm. The rest of this page is a worked example from an
        empty canvas to a working support triage swarm, then saving and troubleshooting.
      </P>
      <CardGrid
        items={[
          {
            to: "/docs/swarms/nodes",
            title: "Nodes and flow state",
            body: "Flow state, all eighteen node kinds, and error handling.",
          },
          {
            to: "/docs/swarms/patterns",
            title: "Patterns",
            body: "Router, pipeline, fan-out, critic loop, human gate.",
          },
          {
            to: "/docs/swarms/running",
            title: "Running and deploying",
            body: "Run, observe, deploy, evaluate and export a swarm.",
          },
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
