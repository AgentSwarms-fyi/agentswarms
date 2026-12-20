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
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/agents_/knowledge-and-memory")({
  head: () => ({
    meta: [
      { title: "Giving an agent knowledge and memory — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Attach knowledge bases to an agent and tune how passages are found, keep a long conversation coherent with short-term memory, and let it remember facts across conversations with long-term memory: the steps and every field.",
      },
      {
        property: "og:title",
        content: "Giving an agent knowledge and memory — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "Knowledge bases, re-ranking, short- and long-term memory: steps and every field.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/agents/knowledge-and-memory" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/agents/knowledge-and-memory" }],
  }),
  component: AgentsKnowledgeMemoryPage,
});

function AgentsKnowledgeMemoryPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Giving an agent knowledge and memory"
        description="Knowledge is what an agent can look up: documents in knowledge bases, quoted with their sources. Memory is what it keeps from conversations: the recent turns of this one, and facts that carry over to the next."
      />
      <P>
        Part of the <DocLink to="/docs/agents">Agent Builder</DocLink> guide. Both are tabs of the
        agent form, <strong>Knowledge</strong> and <strong>Memory</strong>.
      </P>

      <H2 id="km-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A knowledge base with documents in it, finished processing. See{" "}
            <DocLink to="/docs/knowledge">Knowledge Base</DocLink>; every collection you can read is
            offered, including ones shared with you.
          </>,
          <>
            Optional: a provider with a re-rank model, connected in{" "}
            <DocLink to="/docs/integrations">Integrations</DocLink>, to reorder what is found.
          </>,
          <>
            For long-term memory on an agent other people use: a decision about what it may keep
            about them. It is off for a new agent.
          </>,
        ]}
      />

      {/* ── KNOWLEDGE ── */}
      <H2 id="knowledge">Knowledge</H2>
      <Shot
        src="/docs-shots/agents/knowledge.png"
        alt="The Knowledge tab: a retrieval re-ranker provider, and knowledge base collections to switch on, each with a toggle"
        width={672}
        height={592}
        caption="The first collection switched on is the primary; the others are searched alongside it."
      />
      <Steps
        items={[
          {
            title: "Switch on the collections it should answer from",
            body: (
              <>
                On <strong>Knowledge</strong>, switch on one or more collections under{" "}
                <strong>Knowledge base collections</strong>. The first switched on is the primary;
                the others are searched alongside it.
              </>
            ),
          },
          {
            title: "Optionally, add a re-ranker",
            body: (
              <>
                Choose a <strong>Provider</strong> and a <strong>Re-rank model</strong> under{" "}
                <strong>Retrieval re-ranker</strong>. Worth it on collections full of near-identical
                passages, such as long contracts or several revisions of one policy.
              </>
            ),
          },
          {
            title: "Tell the system prompt to use them",
            body: (
              <>
                Attaching makes the passages available; it does not make the agent prefer them. The{" "}
                <DocLink to="/docs/agents/general-and-model" hash="system-prompt">
                  system prompt
                </DocLink>{" "}
                must say to answer from its sources and to decline otherwise.
              </>
            ),
          },
          {
            title: "Save, and check an answer's sources",
            body: (
              <>
                Select <strong>Update agent</strong>, then ask in Agent Chat something a document
                answers. The answer cites passages as <C>[1]</C>, <C>[2]</C>, listed under it as
                sources.
              </>
            ),
          },
        ]}
      />
      <H3 id="knowledge-on-a-turn">What happens on a turn</H3>
      <P>
        Before the model is called, the agent&apos;s collections are searched for passages close to
        the question, and the closest are sent with it, numbered so the answer can cite them. During
        the turn the model can search again with the <C>kb_search</C> tool, which is on whenever a
        collection is attached. With a re-ranker, its model reads the forty best passages and puts
        them in order of relevance before the answer takes its twelve; if that call fails, the
        search&apos;s own order is kept, the answer is not held up, and Agent Chat says re-ranking
        is off and why.
      </P>
      <FieldList
        items={[
          {
            name: "Provider (re-ranker)",
            required: false,
            default: "None (similarity order)",
            body: "Which connected provider re-ranks. Only providers with a re-rank API that you have connected are listed: OpenRouter, NVIDIA NIM, vLLM and Qwen.",
          },
          {
            name: "Re-rank model",
            required: false,
            default: "the provider's first suggestion",
            limits: "200 characters.",
            example: <C>cohere/rerank-5-fast</C>,
            body: (
              <>
                Pick a suggested model or <strong>Custom model name…</strong> to type one. With a
                provider chosen and no model, the tab warns that the re-ranker is skipped until both
                are set.
              </>
            ),
          },
          {
            name: "Knowledge base collections",
            required: false,
            default: "none",
            body: (
              <>
                A switch per collection; the count selected is shown below, with{" "}
                <strong>Clear all</strong>. With none to offer, the tab links to{" "}
                <strong>Create a collection</strong>.
              </>
            ),
          },
        ]}
      />
      <Callout kind="why" title="There is no embedding model on this tab, and there should not be">
        Which model embeds the question is not an agent setting: it belongs to the{" "}
        <strong>collection</strong>, under{" "}
        <strong>Knowledge Base → RAG settings → Embedding</strong>. A question must be embedded into
        the same space as the passages it is compared with, so each document records the model used
        when it was added, and the question is embedded with that one. If the agent owned the
        setting, an agent on two collections embedded by different models would get confident
        nonsense from at least one of them, with no error. See{" "}
        <DocLink to="/docs/knowledge/indexing" hash="pipeline">
          how ingest works
        </DocLink>
        .
      </Callout>

      {/* ── MEMORY ── */}
      <H2 id="memory">Memory</H2>
      <Shot
        src="/docs-shots/agents/memory.png"
        alt="The Memory tab: a panel explaining short-term and long-term memory, then short-term memory switched on with a sliding window of the last 20 messages, auto-summarize on, and chat history kept for 7 days"
        width={672}
        height={586}
        caption="Short-term memory is on for a new agent: the last 20 messages, older turns folded into a summary."
      />
      <H3 id="stm">Short-term memory, on by default</H3>
      <P>Keeps one conversation coherent: what was said earlier in this chat.</P>
      <FieldList
        items={[
          {
            name: "Enable short-term memory",
            required: false,
            default: "On",
            body: "Sends the recent turns, and a summary of older ones, with each new message. Off, every message starts cold.",
          },
          {
            name: "Sliding window",
            required: false,
            default: "the last 20 messages",
            limits: "4 to 60, in steps of 2.",
            body: "How many recent messages are sent each turn. More costs more input tokens on every turn; fewer makes the agent forget mid-conversation.",
          },
          {
            name: "Auto-summarize older turns",
            required: false,
            default: "On",
            body: "Messages leaving the window are folded into one rolling summary instead of being dropped. Leave it on: it keeps a long chat coherent without resending all of it.",
          },
          {
            name: "Chat history retention",
            required: false,
            default: "7 days",
            limits: "7 to 3,650 days.",
            body: "How long conversations with this agent are kept, and the PowerPoint, Word and Excel files made in them, before both are deleted.",
          },
        ]}
      />
      <H3 id="ltm">Long-term memory, off by default</H3>
      <P>Keeps facts and preferences from one conversation for the next.</P>
      <FieldList
        items={[
          {
            name: "Enable long-term memory",
            required: false,
            default: "Off",
            body: "Stores items worth remembering and recalls them in later conversations.",
          },
          {
            name: "Auto-extract after each turn",
            required: false,
            default: "On",
            body: "After each turn, a small model picks out what is worth keeping. Off, nothing is extracted.",
          },
          {
            name: "Recall top-K",
            required: false,
            default: "5",
            limits: "1 to 12.",
            body: "How many stored items are added to a turn, matched by the words of the new message.",
          },
          {
            name: "Max stored items",
            required: false,
            default: "200",
            limits: "20 to 2,000.",
            body: "Past this, the oldest, least useful items are removed.",
          },
        ]}
      />
      <H3 id="remembered">What it remembers</H3>
      <P>
        When you edit an agent, the Memory tab lists what it has stored, under{" "}
        <strong>What this agent remembers</strong>: each item with its kind, a lock on items
        encrypted under their owner&apos;s key, and a delete button. <strong>Clear all</strong>{" "}
        removes every item and <strong>Refresh</strong> reloads the list. An item stored under a key
        that has since been erased is listed as <em>Cannot be read</em>, with the reason.
      </P>
      <Callout kind="warn" title="Long-term memory remembers mistakes too">
        If someone tells the agent something false, auto-extract may store it and recall it for
        months. Read the list from time to time and delete what is wrong. For a public-facing agent,
        consider leaving long-term memory off.
      </Callout>
      <P>
        What an agent remembers about a person (these items, each conversation&apos;s summary and
        its scratchpad) is encrypted under that person&apos;s own key, so erasing their key makes it
        unreadable too. Recall still finds an item by a word: the words are kept as keyed hashes,
        never as words. Nothing has to be set up for this; see{" "}
        <DocLink to="/docs/keys">Keys &amp; encryption</DocLink>.
      </P>

      <NextPrev current="/docs/agents/knowledge-and-memory" />
    </>
  );
}
