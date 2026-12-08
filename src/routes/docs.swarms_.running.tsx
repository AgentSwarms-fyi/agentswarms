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
  Prereqs,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/swarms_/running")({
  head: () => ({
    meta: [
      { title: "Swarm Canvas · Running and deploying — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Running a swarm and watching it, deploying it behind an endpoint or a schedule, file inputs, custom components, batch evaluations and export.",
      },
      {
        property: "og:title",
        content: "Swarm Canvas · Running and deploying — AgentSwarms Documentation",
      },
      { property: "og:description", content: "Run, observe, deploy, evaluate and export a swarm." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/swarms/running" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/swarms/running" }],
  }),
  component: SwarmsRunningPage,
});

function SwarmsRunningPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Swarm Canvas · Running and deploying"
        description="Running a swarm and watching it, deploying it behind an endpoint or a schedule, file inputs, custom components, batch evaluations and export."
      />
      <P>
        Part of the <DocLink to="/docs/swarms">Swarm Canvas</DocLink> guide. Everything after the
        graph is drawn: running it, putting it to work, and checking it still answers well.
      </P>

      <H2 id="running-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A swarm on the canvas: one of your own, or a template from the gallery (see{" "}
            <DocLink to="/docs/swarms">Swarm Canvas</DocLink>).
          </>,
          <>
            A model every agent node may use. A node whose model cannot run for you runs on the
            platform&apos;s default model, and its trace says so.
          </>,
          <>
            For an approval node, someone to decide: the run waits in the approvals inbox until a
            person does.
          </>,
          <>
            To deploy behind an endpoint or a schedule, the swarm saved: publishing pins the last
            saved version, not unsaved edits on the canvas.
          </>,
        ]}
      />

      {/* ── RUNNING ── */}
      <H2 id="running">Running and observing</H2>
      <Steps
        items={[
          {
            title: "Give it an input",
            body: (
              <>
                The <strong>Run swarm</strong> dock sits under the canvas. Type the swarm&apos;s
                input in its box, or press <strong>Use example input</strong> on a template; a swarm
                whose Start node defines fields shows a form instead.
              </>
            ),
          },
          {
            title: "Run it",
            body: (
              <>
                Press <strong>Run</strong> (<strong>Stop</strong> while it runs). Each node lights
                as it runs, the middle column streams the run&apos;s events, the right column shows
                the final output, and a meter in the dock&apos;s header adds up tokens and cost.
                Leave <strong>Trace</strong> ticked to record the run for the trace canvas.
              </>
            ),
          },
          {
            title: "Watch each step",
            body: "Each node shows its state (running, done, error, waiting, skipped) and its last output. A node waiting at an approval stays waiting, in this tab, until a person decides under Pending approvals; keep the tab open until then.",
          },
          {
            title: "Read the run afterwards",
            body: (
              <>
                <strong>Recent runs</strong> keeps every run with its input and result; its trace
                has each node&apos;s prompt, tool calls, tokens and cost.
              </>
            ),
          },
        ]}
      />
      <P>What the canvas offers around a run:</P>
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
      <Steps
        items={[
          {
            title: "Save the swarm",
            body: "A deployment runs what was saved and published, never unsaved changes on the canvas.",
          },
          {
            title: "Open Deploy",
            body: (
              <>
                Select <strong>Deploy</strong> in the toolbar. The dialog has two tabs,{" "}
                <strong>API keys</strong> and <strong>Schedules</strong>.
              </>
            ),
          },
          {
            title: "Give your system a key",
            body: (
              <>
                On <strong>API keys</strong>, enter a <strong>Name</strong>, choose when it{" "}
                <strong>Expires</strong>, and select <strong>Create</strong>. The key is shown once,
                with a <strong>Copy curl</strong> command that runs the swarm; store it as a secret.
                A key can later be rotated or revoked from the same list.
              </>
            ),
          },
          {
            title: "Or run it on a schedule",
            body: (
              <>
                On <strong>Schedules</strong>, enter a <strong>Name</strong>, how often it{" "}
                <strong>Runs</strong>, and the <strong>Input</strong> passed to each run, then{" "}
                <strong>Add</strong>.
              </>
            ),
          },
          {
            title: "Publish later changes when they are ready",
            body: "The first key or schedule publishes the current graph. After that, saving changes the draft only; select Publish to change what deployed runs execute.",
          },
        ]}
      />
      <P>
        <strong>Deploy</strong> gives a swarm an API key so your own systems can run it, and{" "}
        <strong>Chat</strong> exposes it as a conversational surface. A schedule can run it
        unattended. Full detail in <DocLink to="/docs/api">API &amp; webhooks</DocLink> and{" "}
        <DocLink to="/docs/embedding">Web embedding</DocLink>.
      </P>
      <P>
        A key and a schedule each have a <strong>Reject approvals</strong> switch, which decides
        what a run they start does at an approval node, since nobody is watching it. On, the
        default, the run ends there as an error: nothing past the approval runs and nobody is asked.
        Off, the run parks, saved, files its request under Pending approvals and answers its caller
        with <C>status: suspended</C>; whoever decides it carries the run on from the approval, or
        ends it with a rejection. A run that parks needs no open tab, unlike one started on the
        canvas (
        <DocLink to="/docs/swarms/nodes" hash="n-approval">
          approval node
        </DocLink>
        ).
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

      <H3 id="where-it-runs">Where a swarm runs, and what changes</H3>
      <P>
        The same swarm can be started from six places. They differ in which version of the graph
        runs, where it runs, and what happens when it reaches an approval node:
      </P>
      <Table
        headers={["Started from", "Runs", "Where", "At an approval"]}
        rows={[
          [
            "Run on the canvas",
            "What is on the canvas now, saved or not",
            "Your browser tab",
            "Waits in the tab for a decision, up to the node's Timeout",
          ],
          [
            "An API key",
            "The published snapshot",
            "The server, as you",
            "The key's Reject approvals switch: ends as an error, or parks until decided",
          ],
          [
            "A schedule",
            "The published snapshot",
            "The server, as you",
            "The schedule's Reject approvals switch, as for a key",
          ],
          [
            <DocLink key="w" to="/docs/workflows" hash="steps">
              A workflow&apos;s swarm step
            </DocLink>,
            "The published snapshot, or the last saved graph if it was never published",
            "The server, as you",
            "The step fails: nobody is there to ask",
          ],
          [
            <DocLink key="e" to="/docs/embedding">
              A web embed
            </DocLink>,
            "The published snapshot, each node's settings included",
            "The visitor's browser, each node's call made by the server",
            "Not allowed: a swarm with an approval node cannot be embedded",
          ],
          [
            "A batch evaluation, or a notebook's run_swarm",
            "The last saved graph, so you can measure an edit before you publish it",
            "The server, as you",
            "An evaluation has its own Reject approvals switch, on by default; a notebook always rejects",
          ],
        ]}
      />
      <P>
        A run on the server keeps no memory, and each agent node in it keeps only the tools that can
        run with nobody signed in;{" "}
        <DocLink to="/docs/swarms/nodes" hash="n-agent">
          the agent node
        </DocLink>{" "}
        lists them. Everything else a node holds (its prompt, model, guardrails, skills, knowledge
        base and re-ranker, timeout and retries) applies wherever it runs.
      </P>
      <P>
        To tell the runs apart afterwards, read the name. On Swarm Traces, Recent runs and the Runs
        page, a run on the server carries the swarm&apos;s name and what started it, such as{" "}
        <code>Refund triage (workflow)</code>. The word is <code>api</code>, <code>schedule</code>,{" "}
        <code>workflow</code>, <code>evaluation</code> or <code>notebook</code>. A canvas run
        carries the name alone. An embed adds no run to those lists: each node&apos;s call is in
        Traces &amp; Logs as <code>Embed: Refund triage · Classify</code>, the swarm&apos;s name and
        the node&apos;s.
      </P>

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

      <NextPrev current="/docs/swarms/running" />
    </>
  );
}
