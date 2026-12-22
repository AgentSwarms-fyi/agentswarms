import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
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
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/agents_/guardrails")({
  head: () => ({
    meta: [
      { title: "Setting an agent's guardrails — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Set the checks an agent's questions and answers pass through: the steps, the order the checks run in, every field on the Guardrails tab with its default and limits, and what the person chatting sees when one fires.",
      },
      {
        property: "og:title",
        content: "Setting an agent's guardrails — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "The steps, the order of the checks, and every field on the Guardrails tab.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/agents/guardrails" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/agents/guardrails" }],
  }),
  component: AgentsGuardrailsPage,
});

function AgentsGuardrailsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Setting an agent's guardrails"
        description="Guardrails are checks the server runs on every question an agent is asked and every answer it gives, outside the model, so they hold even when someone talks the agent out of its instructions."
      />
      <P>
        Part of the <DocLink to="/docs/agents">Agent Builder</DocLink> guide. Which settings suit a
        public embed, an internal tool or regulated data, and what each personal-data detector
        finds, are in <DocLink to="/docs/guardrails">Guardrails &amp; PII</DocLink>.
      </P>

      <H2 id="guardrail-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            An agent to protect. See{" "}
            <DocLink to="/docs/agents/general-and-model" hash="create-agent">
              Create the agent
            </DocLink>
            ; guardrails can also be set while creating it.
          </>,
          <>
            Who will talk to it. Colleagues and anonymous visitors to an embed call for different
            settings; the{" "}
            <DocLink to="/docs/guardrails" hash="recipes">
              recipes
            </DocLink>{" "}
            start from each.
          </>,
          <>Every guardrail starts off. A new agent checks nothing until you turn something on.</>,
        ]}
      />

      <H2 id="guardrail-steps">Set them</H2>
      <Steps
        items={[
          {
            title: "Open the agent's Guardrails tab",
            body: (
              <>
                In <strong>Build → Agent Builder</strong>, select <strong>Edit</strong> on the
                agent, then <strong>Guardrails</strong>. The panel at the top lists which settings
                are enforced and which are saved but not yet enforced.
              </>
            ),
          },
          {
            title: "Choose a safety level and how personal data is handled",
            body: (
              <>
                Under <strong>Content safety</strong>, set the <strong>Safety level</strong>, then{" "}
                <strong>Personal data (PII)</strong>: <em>Redact</em> to mask it, or{" "}
                <em>Block the turn</em> to refuse. Choose what it <strong>Applies to</strong> and,
                optionally, which kinds to <strong>Detect</strong>.
              </>
            ),
          },
          {
            title: "Limit what can be asked",
            body: (
              <>
                Turn on <strong>Enable input filtering</strong> to cap the length of a question and
                to refuse questions that match your <strong>Blocked input patterns</strong>. Add{" "}
                <strong>Allowed topics</strong> or <strong>Restricted topics</strong> to keep it on
                its subject.
              </>
            ),
          },
          {
            title: "Check what it answers",
            body: (
              <>
                Turn on <strong>Block profanity</strong> to mask profane words. For an agent that
                answers from documents, turn on <strong>Enable output filtering</strong> and{" "}
                <strong>Citation check</strong>.
              </>
            ),
          },
          {
            title: "Save, then try to get past them",
            body: (
              <>
                Select <strong>Update agent</strong>. Then, in Agent Chat, send what each setting
                should stop; the{" "}
                <DocLink to="/docs/guardrails" hash="testing">
                  test list
                </DocLink>{" "}
                takes fifteen minutes.
              </>
            ),
          },
        ]}
      />

      <H2 id="guardrail-order">The order they run in</H2>
      <P>
        On the question, the checks run in this order, and the first one that fails refuses the turn
        with its reason. Nothing is sent to the model and nothing is billed.
      </P>
      <Table
        headers={["", "Check", "Runs when"]}
        rows={[
          ["1", "Max input length", "Enable input filtering is on"],
          ["2", "Blocked input patterns", "Enable input filtering is on"],
          ["3", "Restricted topics", "Any are listed"],
          ["4", "Allowed topics", "Any are listed"],
          ["5", "Safety level", "It is not Off"],
          ["6", "Personal data", "It is not Off, and applies to prompts"],
        ]}
      />
      <P>
        On the answer: personal data (when it applies to answers), Block profanity, the citation
        check and the hallucination check (with Enable output filtering on), then the safety level.
      </P>
      <Callout kind="info" title="With answer checks on, an answer appears all at once">
        When a check can change the answer (personal data on answers, Block profanity, or a safety
        level), the server holds the answer until it is complete, checks it, and only then sends it.
        The raw text never reaches the browser, so it appears in one piece rather than word by word.
        The citation and hallucination checks only add a warning, so with just those on, the answer
        still streams. This holds wherever the agent answers: Agent Chat, a swarm, an embed on
        someone else&apos;s site.
      </Callout>
      <P>
        A chart answer counts as an answer. With{" "}
        <DocLink to="/docs/playground" hash="visual-bi">
          Visual BI
        </DocLink>{" "}
        on, the question is checked before the analyst&apos;s model sees it, and the sentence and
        the chart&apos;s labels are checked before you do; in an embed, the chart beside the answer
        is masked or left out with it.
      </P>

      {/* ── FIELDS ── */}
      <H2 id="guardrails">The fields</H2>
      <Shot
        src="/docs-shots/agents/guardrails.png"
        alt="The Guardrails tab of the Create agent form: a panel saying guardrails are enforced on the server, which settings are actively enforced and which are saved but not yet enforced, then Content safety with the safety level and the personal data setting"
        width={672}
        height={588}
        caption="Build → Agent Builder → New agent → Guardrails. The panel at the top says which settings act today."
      />
      <H3 id="guardrail-content">Content safety</H3>
      <FieldList
        items={[
          {
            name: "Safety level",
            required: false,
            default: "Off",
            limits: "Off, Low, Medium or High.",
            body: (
              <>
                A list of terms checked in the question and the answer, as whole words (and their
                plurals), ignoring case. <em>Low</em> catches the most explicit requests for harm;{" "}
                <em>Medium</em> adds self-harm, weapon making, drug synthesis and stalking;{" "}
                <em>High</em> adds general words such as <em>weapon</em>, <em>drugs</em> and{" "}
                <em>violence</em>, strict enough to refuse a pharmacy&apos;s or a news desk&apos;s
                ordinary questions. A matching question is refused; a matching answer is replaced by
                a notice. Neither repeats the term: the trace says what matched.
              </>
            ),
          },
          {
            name: "Personal data (PII)",
            required: false,
            default: "Off",
            limits: "Off, Redact or Block the turn.",
            body: (
              <>
                <em>Redact</em> replaces each match with a placeholder such as{" "}
                <C>[REDACTED_EMAIL]</C> and carries on. <em>Block the turn</em> refuses a question
                that contains any, and withholds an answer that does, naming the kinds found.
              </>
            ),
          },
          {
            name: "Applies to",
            required: false,
            default: "Prompts and answers",
            limits: "Prompts and answers, Prompts only, or Answers only.",
            body: "Prompts keeps what people type from reaching the model's provider. Answers keeps the agent from repeating what it read in a table or a document.",
          },
          {
            name: "Detect",
            required: false,
            default: "none ticked, which runs the recommended set",
            body: "Which kinds to look for. Left empty, five run: email addresses, API keys and tokens, national IDs, payment card numbers (checksum-validated) and phone numbers. Bank accounts, IP addresses and dates of birth run only when ticked.",
          },
          {
            name: "Block profanity",
            required: false,
            default: "Off",
            body: "Masks a short list of profane words in the answer with asterisks, and says so under it.",
          },
        ]}
      />
      <H3 id="guardrail-input">Input guardrails</H3>
      <FieldList
        items={[
          {
            name: "Enable input filtering",
            required: false,
            default: "Off",
            body: "Turns on the two checks below. The topic boundaries further down apply whether or not it is on.",
          },
          {
            name: "Max input length (characters)",
            required: false,
            default: "4,000",
            limits: "100 to 100,000.",
            body: (
              <>
                A longer question is refused:{" "}
                <em>
                  Input exceeds the 4,000-character limit set by this agent&apos;s guardrails.
                </em>
              </>
            ),
          },
          {
            name: "Blocked input patterns",
            required: false,
            default: "empty",
            limits: "2,000 characters, one regular expression per line.",
            example: <C>ignore (all )?(previous|prior) instructions</C>,
            body: (
              <>
                A question matching any line is refused:{" "}
                <em>Input was blocked by a prompt-injection guardrail. Rephrase and try again.</em>{" "}
                Matching ignores case, so no flag is needed; a leading <C>(?i)</C> is accepted. The
                form will not save a line that is not a valid regular expression, or one that could
                take too long to check, and names the line under the box.
              </>
            ),
          },
        ]}
      />
      <H3 id="guardrail-output">Output guardrails</H3>
      <FieldList
        items={[
          {
            name: "Enable output filtering",
            required: false,
            default: "Off",
            body: "Turns on the two checks below. Personal data, Block profanity and the safety level check answers whether or not it is on.",
          },
          {
            name: "Hallucination detection",
            required: false,
            default: "Off",
            body: "When the answer drew on a knowledge base, warns if it states a number of two or more digits, or a year, without citing a source. A heuristic: it warns, and never changes or withholds the answer.",
          },
          {
            name: "Citation check",
            required: false,
            default: "Off",
            body: (
              <>
                When the answer drew on a knowledge base, warns if it cites nothing (no <C>[1]</C>
                -style marker). In Agent Chat, a warning is shown under the answer, starting{" "}
                <em>Guardrail:</em>.
              </>
            ),
          },
        ]}
      />
      <H3 id="guardrail-topics">Topic boundaries</H3>
      <FieldList
        items={[
          {
            name: "Allowed topics",
            required: false,
            default: "empty (any topic)",
            limits: "2,000 characters, one topic per line or several separated by commas.",
            example: "contracts, federal acquisition",
            body: "When any are listed, a question about none of them is refused. A question is about a topic when it holds the topic's words, in any order and singular or plural: “acquisitions by a federal agency” is about federal acquisition. The refusal names up to three topics and says to name one in the question. The check reads words, not meaning, so list the terms people really use, abbreviations too.",
          },
          {
            name: "Restricted topics",
            required: false,
            default: "empty",
            limits: "2,000 characters, one topic per line or several separated by commas.",
            example: "legal advice",
            body: (
              <>
                A question containing any of them is refused:{" "}
                <em>This agent isn&apos;t allowed to discuss &quot;legal advice&quot;.</em>
              </>
            ),
          },
        ]}
      />
      <Callout kind="warn" title="Topics match as text, not meaning">
        A topic is found when its words appear anywhere in the question, ignoring case, even inside
        a longer word: a restricted topic <C>art</C> also refuses &ldquo;how do I start?&rdquo;.
        Write whole phrases, and test them. A question about a topic in other words (&ldquo;can I
        sue them?&rdquo; for <em>legal advice</em>) is not caught; the system prompt and the
        model&apos;s judgement handle that.
      </Callout>

      <Callout kind="warn" title="Four settings are saved, not enforced">
        <strong>Max turns / conversation</strong> (default 50),{" "}
        <strong>Rate limit (req/min)</strong> (default 20),{" "}
        <strong>Require approval above (tokens)</strong> and the{" "}
        <strong>Custom output filter prompt</strong> are kept on the agent for future enforcement,
        but nothing reads them yet: an agent with a rate limit of 5 a minute still answers the sixth
        request. The tab says so in its own panel, under <em>Saved but not yet enforced</em>. For a
        limit that holds today, use a spend cap in{" "}
        <DocLink to="/docs/budgets">Budgets &amp; cost</DocLink> or a gateway key&apos;s rate limit
        in <DocLink to="/docs/gateway">AI Gateway</DocLink>.
      </Callout>

      <H2 id="guardrail-swarms">In a swarm</H2>
      <P>
        An agent node on the <DocLink to="/docs/swarms">Swarm Canvas</DocLink> takes a copy of the
        agent&apos;s guardrails when the agent is added, and runs with that copy, whether the swarm
        is run on the canvas, on a schedule or through its endpoint. Change them on the node, in its
        inspector. A later change to the agent does not reach a node already on a canvas.
      </P>

      <NextPrev current="/docs/agents/guardrails" />
    </>
  );
}
