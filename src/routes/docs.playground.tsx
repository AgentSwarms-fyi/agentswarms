import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  Note,
  P,
  Prereqs,
  Shot,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/playground")({
  head: () => ({
    meta: [
      { title: "Agent Chat — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "The AgentSwarms playground: chat with your agents, attach images and documents, watch citations and memory recall, and inspect the trace behind every message.",
      },
      { property: "og:title", content: "Agent Chat — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Chat with your agents, attach files, and inspect the trace behind every message.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/playground" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Agent Chat — AgentSwarms Documentation" },
      {
        name: "twitter:description",
        content: "Chat with your agents, attach files, and inspect the trace behind every message.",
      },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/playground" }],
  }),
  component: PlaygroundDoc,
});

function PlaygroundDoc() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Agent Chat"
        description="The playground at /playground is where you talk to agents directly. It looks like a chat app; the difference is that every message produces a trace you can inspect, and the agent runs with its full saved configuration — same tools, same guardrails, same memory as anywhere else on the platform."
      />

      <H2 id="playground-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            An agent to talk to. Your first visit seeds a few sample agents (see{" "}
            <a href="#skill-samples">Skill-sample agents</a>), so there is always one; your own are
            made in <DocLink to="/docs/agents">Agent Builder</DocLink>.
          </>,
          <>
            A model the agent may use: its provider connected under{" "}
            <DocLink to="/docs/models">Models</DocLink>, or the platform&apos;s default model. When
            the agent&apos;s model cannot run for you (its provider is not connected for you, or
            your model rules do not allow it), the turn runs on the default model and its trace is
            marked <em>fallback</em>, naming the model and the reason.
          </>,
          <>
            For answers with sources, a knowledge base attached to the agent; for document
            generation, the document service running (the <strong>Deep</strong> option greys out
            when it is not).
          </>,
        ]}
      />

      <H2 id="chatting">Chatting with an agent</H2>
      <P>
        Pick an agent from the selector and the conversation runs against its saved configuration:
        provider, model, temperature and reply length, system prompt, knowledge bases, skills,
        tools, guardrails, and memory. Conversations are persisted, so you can leave and pick a
        thread back up later. If your agents cannot be read, the page says so and offers{" "}
        <em>Try again</em>, rather than asking you to pick from an empty selector. The same goes for
        a conversation that cannot be started: the message box needs one, so the empty chat gives
        the reason and a <em>Try again</em> instead of inviting a message it cannot take.
      </P>
      <UL>
        <li>
          <strong>Attachments</strong> — drop images (sent to vision-capable models as image input)
          or documents (parsed and added to the conversation context) directly into a message.
        </li>
        <li>
          <strong>Citations</strong> — when the agent answers from a knowledge base, the message
          carries the source chunks it used, so grounded answers are visibly grounded.
        </li>
        <li>
          <strong>Memory chip</strong> — when long-term memory is enabled, each reply shows how many
          memory items were recalled (with a preview), so you can see exactly what the agent
          "remembered" rather than guessing.
        </li>
        <li>
          <strong>Guardrail notes</strong> — when the agent&apos;s{" "}
          <DocLink to="/docs/agents/guardrails">guardrails</DocLink> redact something from an
          answer, or its citation or hallucination check has a doubt, a line starting{" "}
          <em>Guardrail:</em> says so under the answer, and is kept with the conversation. With a
          check on that can change the answer, the answer appears in one piece once it has been
          checked, rather than word by word.
        </li>
        <li>
          <strong>Fallback override</strong> — if the provider rate-limits the model or runs out of
          credits, the playground offers a fallback model picker; your choice sticks for the rest of
          the session and is shown explicitly. A refusal from the platform itself (your monthly
          budget, your administrator&apos;s model rules, a conversation too large to send, the
          agent&apos;s own guardrails) is shown in its own words instead: another model would be
          refused the same way.
        </li>
      </UL>
      <P>
        Every message and every conversation&apos;s title is stored encrypted under your own key,
        with nothing to set up: erasing that key, or a customer key over it being destroyed or
        revoked, leaves them unreadable. A message stored under a key that is gone does not stop the
        conversation loading; its bubble says <em>This message cannot be read</em> and why. So is
        what the trace behind a message keeps of what was said (below). See{" "}
        <DocLink to="/docs/keys">Keys &amp; encryption</DocLink>.
      </P>

      <H2 id="traces">The trace behind every message</H2>
      <P>
        Every response carries a trace ID, and the inspector panel opens the full execution record
        for any message: the resolved prompt, tool calls with their arguments and results, tokens,
        cost, and latency. This is the playground's real purpose — the fastest loop from "I changed
        something in my agent" to "I can see exactly what that change did". The same traces are
        queryable later from <DocLink to="/docs/debugging">Logs &amp; traces</DocLink>. The Trace
        tab says <em>Trace not recorded</em> only when it read the table and found no row; when the
        read itself fails it says <em>Trace not read</em>, names the error and offers{" "}
        <em>Try again</em>.
      </P>

      <H2 id="skill-samples">Skill-sample agents</H2>
      <P>
        The first time you open the playground, a small set of sample agents built around{" "}
        <DocLink to="/docs/skills">skills</DocLink> is seeded into your workspace, with a short tour
        overlay that demonstrates how attached skills change an agent's behaviour. They are ordinary
        agents in your library afterwards — edit or delete them freely.
      </P>

      <Note>
        Treat the playground as your default debugging surface: reproduce the problem in a chat,
        open the trace for the bad message, and read what the model actually saw and decided. Most
        "the agent is broken" reports dissolve at that step.
      </Note>

      <H2 id="composer">Composer controls — every button</H2>
      <Shot
        src="/docs-shots/playground/composer.png"
        alt="Agent Chat with the Predictive Analyst agent chosen: three starter questions, then the composer with Attach, Tools, Visual BI, Sample or Full data, Browser fast or Deep slow, PPT, Word and Excel"
        width={543}
        height={706}
        caption="Build → Agent Chat. The agent picker at the top, starters for a new chat, and every composer control under the box."
      />
      <Table
        headers={["Control", "What it does"]}
        rows={[
          [
            "Attach",
            "Attach images or documents to the turn. Text is extracted and included in the prompt; a summary is saved with the message so the history stays readable.",
          ],
          [
            "Tools",
            "Switch on tools for this chat only: web search, read a web page, calculator, date and time, weather, and diagrams drawn in the chat. To give the agent a tool for good, use its Tools tab in the Agent Builder.",
          ],
          [
            "Visual BI",
            <>
              Generate charts from your connected tables alongside the text answer. Seeded from the
              agent's <C key="b">tools.biVisuals</C> setting and toggleable per session. Ask for
              more than one — &ldquo;show me 3 charts of sales&rdquo;, &ldquo;a couple of
              visuals&rdquo;, &ldquo;charts for revenue, cost and headcount&rdquo; — and the
              question is split into one analytical question per visual (up to 4). A plain request
              still produces one chart and costs exactly what it did before. Each chart is chosen
              from{" "}
              <DocLink key="v" to="/docs/bi/building#generate-every-visual">
                every visual the BI builder offers
              </DocLink>{" "}
              — a pareto, a calendar, a map of US states, a pivot with several measures — and you
              can ask for one by name (&ldquo;daily rides as a calendar&rdquo;). Asking for several
              by name in one message (&ldquo;sales by region as a nightingale rose, sales by
              industry as a treemap&rdquo;) gives each question the visual named for it.
            </>,
          ],
          ["PPT / Word / Excel", "Generate a real, editable Office file from a prompt. See below."],
          [
            "Sample / Full data",
            "How much data is pulled in — applies to Excel generation and the Visual BI row snapshot.",
          ],
          [
            "Using a different model",
            "When a model fails, the chat offers others to retry the turn with. The one you pick is used for the rest of the session and shows as a chip, Using and the model's name, in the chat's header; pressing the chip goes back to the agent's own model.",
          ],
          ["Stop generating", "Cancels the in-flight turn."],
          ["Regenerate", "Re-runs the last turn."],
          ["Edit & resend", "Rewrite your message and rerun from that point."],
          [
            "Inspector",
            "Live thinking, tool calls, and the full request/response for the last turn. A tool call shows its arguments and a result preview; the ML tools show their result as a person reads it — a prediction table (key columns first, model and version, keys not found, where the features came from) or the model list — and an error as the error.",
          ],
        ]}
      />

      <H2 id="sources">Sources under an answer</H2>
      <P>
        Every answer lists what it actually drew on, grouped by kind — web links, knowledge base
        documents, the tables a query read, an MCP tool, or any other tool. Several kinds appear
        together when the answer genuinely used several.
      </P>
      <Callout kind="why">
        Knowledge base documents are retrieved <em>before</em> the model runs, so their presence
        proves nothing about whether the answer used them. They are listed only when the answer
        cites them by number, or when nothing else grounded it — which is why a web-search answer
        shows links rather than a tail of unrelated documents. Reading this panel is the fastest
        honesty check available: ask a data question and if the sources show a document rather than
        a table, the agent answered from prose it half-remembered instead of counting.
      </Callout>

      <H2 id="docgen">Generating documents</H2>
      <Table
        headers={["Phase", "What is happening"]}
        rows={[
          [
            "gathering",
            "Collecting knowledge excerpts, table schemas and samples, the recent conversation, and — if the prompt points at the internet — live web research.",
          ],
          ["planning", "An LLM produces a typed plan for the document."],
          ["building", "The plan is filled with real numbers and rendered into a file."],
        ]}
      />
      <H3 id="docgen-modes">Browser vs Deep</H3>
      <Table
        headers={["", "Browser · fast", "Deep · slow"]}
        rows={[
          ["Renders", "In your browser", "Server-side, native Office toolchains"],
          ["Deck size", "16–22 slides", "24–30 slides"],
          ["Diagram variety", "≥8 kinds", "All 14 kinds, none more than twice"],
          ["Extras", "—", "Contents page; a deck's slides reviewed by a vision model"],
          [
            "Needs",
            "Nothing",
            <>
              The docgen service running — see{" "}
              <DocLink key="s" to="/docs/self-hosting">
                Install &amp; deploy
              </DocLink>
            </>,
          ],
        ]}
      />
      <Callout kind="warn" title="Deep greys out when it cannot run">
        If the renderer is unreachable, Deep would silently fall back to the browser build and
        produce a file identical to Fast. The composer probes for the service and disables Deep with
        the reason instead, so "Deep did nothing" is visible up front rather than after a
        generation.
      </Callout>
      <P>
        In Deep mode a deck is rendered, and a vision model looks at the slides for text that
        overflows or is cut off, unreadable contrast, or an empty visual. It may only shorten a
        title, trim bullets or drop a visual. On a slide where the visual is all there is, it can
        drop it only if the slide&apos;s notes can take its place. The deck is then rendered again
        with those fixes. The review runs as you, on the chat&apos;s model or else the instance
        default, within your model rules and budget. It appears in{" "}
        <strong>Traces &amp; Logs</strong> as <C>Deck review</C>, and a notice says what it did. If
        it cannot run, the notice gives the reason and the deck is delivered as first rendered.
      </P>
      <P>
        The finished file appears as a preview card with a thumbnail and a Download button, and is
        stored in a private bucket so Download still works after a reload — until the agent's chat
        retention window purges it. The app stores it encrypted under your own key (a customer key
        an admin assigned you covers it too) and opens it for you alone when you download it; if
        that key was erased, Download says so.
      </P>

      <H2 id="slack">Answering in Slack</H2>
      <P>
        An agent can answer where the question is already being asked. Both ways in are configured
        under <strong>Integrations → Slack</strong>, and both run the agent as the workspace&apos;s
        owner — its prompt, tools, knowledge and guardrails, the owner&apos;s model rules and
        budgets, and a trace and an audit row per turn, exactly as in the app.
      </P>
      <UL>
        <li>
          <strong>Slash commands, routed per command.</strong> Point <C>/ask</C> at an AI Analyst
          and <C>/support</C> at an agent; the request URL is <C>/api/slack/command</C>. A command
          with no route falls back to the workspace&apos;s analyst, which is what every installation
          had before routing existed.
        </li>
        <li>
          <strong>@mentions and direct messages, answered in thread.</strong> Subscribe Event
          Subscriptions to <C>app_mention</C> and <C>message.im</C> at <C>/api/slack/events</C>, add
          the <C>chat:write</C> scope, and paste the Bot User OAuth Token into the workspace. An
          event carries no reply URL, so the answer goes back over Slack&apos;s Web API — which is
          the only reason a token is needed at all.
        </li>
      </UL>
      <Callout kind="why" title="Why the answer is not instant, and why that is fine">
        Slack errors if nothing replies within three seconds; a turn takes 30–95. Both endpoints
        acknowledge immediately and post the real answer afterwards. A retry that arrives while the
        first attempt is still thinking is acknowledged and dropped — answering it too would post
        the same answer three times.
      </Callout>

      <H2 id="image-playground">Image Playground</H2>
      <P>
        <strong>Experiment → Image Playground</strong> is the same idea for images: generate, edit
        or blend them with whatever image models your connected providers expose. Pick a provider,
        pick a model, write a prompt. Uploads for editing are capped at <strong>8 MB</strong>, and
        results download straight from the result card.
      </P>
      <Callout kind="why" title="Every run is independent">
        There is no conversation history here, and that is the difference from Agent Chat rather
        than a missing feature. Each run sends your prompt and nothing else, so a result depends
        only on what you typed — which is what makes it useful for comparing prompts or models
        against each other. If you want the image to follow from a conversation, use{" "}
        <DocLink to="/docs/playground" hash="chatting">
          the agent chat above
        </DocLink>{" "}
        instead.
      </Callout>
      <P>
        The models offered come from your own provider connections, so the list reflects what you
        have set up in <DocLink to="/docs/integrations">Integrations</DocLink> — an empty picker
        means no connected provider exposes an image model, not that the feature is unavailable.
        Runs bill to that provider and appear in <DocLink to="/docs/analytics">Analytics</DocLink>{" "}
        like any other model call.
      </P>

      <NextPrev current="/docs/playground" />
    </>
  );
}
