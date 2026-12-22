import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Diagram,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/swarms_/patterns")({
  head: () => ({
    meta: [
      { title: "Swarm Canvas · Patterns — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "The shapes most swarms are built from: a router to specialists, a pipeline, fan-out and merge, generate-judge-revise, and a human gate before anything irreversible.",
      },
      { property: "og:title", content: "Swarm Canvas · Patterns — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Router, pipeline, fan-out, critic loop, human gate.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/swarms/patterns" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/swarms/patterns" }],
  }),
  component: SwarmsPatternsPage,
});

function SwarmsPatternsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Swarm Canvas · Patterns"
        description="The shapes most swarms are built from: a router to specialists, a pipeline, fan-out and merge, generate-judge-revise, and a human gate before anything irreversible."
      />
      <P>
        Part of the <DocLink to="/docs/swarms">Swarm Canvas</DocLink> guide. Most swarms are one of
        these shapes, or two of them joined.
      </P>

      <H2 id="patterns-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A swarm built once, so the canvas, its nodes and wiring are familiar:{" "}
            <DocLink to="/docs/swarms" hash="first-swarm">
              Your first swarm in fifteen minutes
            </DocLink>{" "}
            builds one.
          </>,
          <>
            The agents each shape places, built in the{" "}
            <DocLink to="/docs/agents">Agent Builder</DocLink>: an agent node runs an agent you
            have, with its own prompt, tools and model.
          </>,
          <>
            For a human gate, someone to answer it: an approval node waits in the approvals inbox (
            <strong>Pending approvals</strong> in the top bar) until a person approves or rejects
            it.
          </>,
        ]}
      />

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
      <Diagram caption="One classification, then one path; the router skips the others.">{`input ──▶ router ──┬──▶ product agent ──────────────▶ output
                   ├──▶ account agent ──▶ approval ──▶ output
                   └──▶ (sensitive) ────▶ approval ──▶ output`}</Diagram>
      <P>
        <strong>Use when</strong> requests arrive mixed and each kind wants a different prompt,
        different tools or a different model. It is the cheapest way to make one agent stop being
        mediocre at four jobs. The bundled Support Copilot template has this shape: its product path
        retrieves from a knowledge base and has a judge score the answer before it goes out, an
        account reply always waits for a person, and a request a person must decide (a refund, a
        legal or security matter) reaches them with a draft that promises nothing.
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
        <strong>Watch for</strong> endless revision. Keep the loop&apos;s{" "}
        <strong>Max iterations</strong> low (3 by default, 6 at most) and decide what happens when
        it runs out: shipping the last attempt unmarked is the failure mode, because it looks
        identical to one that passed. Route the exhausted case to an approval node or label it in
        the output.
      </P>

      <H3 id="pattern-gate">Human gate before something irreversible</H3>
      <Diagram caption="The graph stops and waits; it does not time out and proceed.">{`input ──▶ agent ──▶ condition ──┬─ low risk ──▶ act ──▶ output
                                └─ high risk ──▶ approval ──▶ act ──▶ output`}</Diagram>
      <P>
        <strong>Use when</strong> a step sends an email, moves money, writes to a system of record
        or publishes something. Gate on the <em>risk</em>, not on every run, or approvals become
        noise that people click through without reading.
      </P>

      <Shot
        src="/docs-shots/swarms/triage.png"
        alt="The Customer Support Triage swarm on the canvas: an Input node feeding a Classifier agent and a Responder agent, then a QA Reviewer agent, a Human approval node marked risk medium, and an Output node Sent to customer"
        width={800}
        height={344}
        caption="The Customer Support Triage swarm ends in a human gate: a classifier reads the message, a responder drafts the reply, a QA reviewer checks it, and a person approves before anything reaches the customer."
      />
      <P>
        <strong>Watch for</strong> approvals that never get answered. A parked run holds its state
        and waits, which is correct, but nobody is watching by default — decide who is notified and
        what happens to a run nobody answers. A run nobody will answer can be cancelled from Recent
        runs; rejecting it instead records a rejection and ends the run as an error.
      </P>

      <Callout kind="info" title="Combining them">
        Real swarms nest these. Support Copilot is a router whose account and sensitive branches end
        at a human approval, and whose product branch is a small pipeline with a judge on the end
        and a condition that sends a low score to that same approval. Build one shape, get it
        working, then extend — a graph assembled all at once gives you no moment where it was last
        known to be correct.
      </Callout>

      <NextPrev current="/docs/swarms/patterns" />
    </>
  );
}
