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
  Shot,
  Steps,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/agents_/knowledge-and-memory")({
  head: () => ({
    meta: [
      { title: "Agent Builder · Knowledge and Memory — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "What an agent can read and what it remembers: attaching knowledge bases and how retrieval is tuned, short-term memory within a conversation and long-term memory across them.",
      },
      {
        property: "og:title",
        content: "Agent Builder · Knowledge and Memory — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "Knowledge bases, retrieval, short- and long-term memory.",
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
        title="Agent Builder · Knowledge and Memory"
        description="What an agent can read and what it remembers: attaching knowledge bases and how retrieval is tuned, short-term memory within a conversation and long-term memory across them."
      />
      <P>
        Part of the <DocLink to="/docs/agents">Agent Builder</DocLink> guide. Knowledge is what the
        agent can look up; memory is what it keeps from the conversation itself.
      </P>

      {/* ── KNOWLEDGE ── */}
      <H2 id="knowledge">Tab 3 — Knowledge</H2>
      <Shot
        src="/docs-shots/agents/knowledge.jpg"
        alt="The Knowledge tab: a retrieval re-ranker provider, and knowledge base collections to switch on, each with a toggle"
        width={524}
        height={442}
        caption="The first collection switched on is the primary; the others are searched alongside it."
      />
      <Steps
        items={[
          {
            title: "Link one or more collections",
            body: (
              <>
                Only collections you own or have been granted appear. Create them first in{" "}
                <DocLink to="/docs/knowledge">Knowledge Base</DocLink>. Linking one auto-enables{" "}
                <C>kb_search</C>.
              </>
            ),
          },
          {
            title: "Optionally configure a re-ranker",
            body: (
              <>
                <strong>Provider</strong> and <strong>Re-rank model</strong> (for example{" "}
                <C>llama-nemotron-rerank-vl-1b-v2</C>). It re-scores first-pass candidates with a
                stronger model — one extra call per retrieval, worth it on collections full of
                near-identical passages such as long contracts or several revisions of one policy.
              </>
            ),
          },
          {
            title: "Tell the prompt to use it",
            body: "Linking makes retrieval available; it does not make the agent prefer it. The system prompt must say to answer from sources and decline otherwise.",
          },
        ]}
      />

      <Callout kind="why" title="There is no embedding model on this tab, and there should not be">
        A reasonable question when configuring retrieval: which model embeds the user's question?
        The answer is that it is not an agent setting at all — it belongs to the{" "}
        <strong>collection</strong>, under{" "}
        <strong>Knowledge Base → RAG settings → Embedding</strong>. A query must be embedded into
        the same vector space as the chunks it is being compared against, so every document records
        the provider and model used at ingest, and the question is embedded with whatever{" "}
        <em>that</em> document used. If the agent owned the setting, attaching one agent to two
        collections embedded by different models would make at least one of them silently wrong —
        the search would not error, it would just return confident nonsense. See{" "}
        <DocLink to="/docs/knowledge" hash="pipeline">
          how ingest works
        </DocLink>
        .
      </Callout>
      <Callout kind="info" title="The re-ranker is a different thing">
        The <strong>Provider</strong> and <strong>Re-rank model</strong> fields on this tab do not
        embed anything. They re-score chunks that retrieval has already found, after the vector
        search has run.
      </Callout>

      {/* ── MEMORY ── */}
      <H2 id="memory">Tab 4 — Memory</H2>
      <Shot
        src="/docs-shots/agents/memory.jpg"
        alt="The Memory tab: a panel explaining short-term and long-term memory, then short-term memory switched on with a sliding window of the last 20 messages, auto-summarize on, and chat history kept for 7 days"
        width={524}
        height={442}
        caption="Short-term memory is on for a new agent: the last 20 messages, older turns folded into a summary."
      />
      <H3 id="stm">Short-term memory — on by default</H3>
      <Table
        headers={["Field", "Default", "Range", "Effect"]}
        rows={[
          [
            "Enable short-term memory",
            "On",
            "on / off",
            "Off means every turn starts cold, with no conversation history.",
          ],
          [
            "Sliding window",
            "20 messages",
            "4 – 60, step 2",
            "How many recent messages are resent each turn. Larger costs more input tokens every turn; smaller makes the agent forget mid-conversation.",
          ],
          [
            "Auto-summarize older turns",
            "On",
            "on / off",
            "Turns falling out of the window are folded into a rolling summary rather than dropped. Leave on — it is what keeps a long chat coherent without resending everything.",
          ],
          [
            "Chat history retention",
            "7 days",
            "7 – 3650 days",
            "How long conversations and their generated documents are kept. 7 is the floor and can only be increased. The scheduled purge deletes old messages AND the files stored with them.",
          ],
        ]}
      />
      <H3 id="ltm">Long-term memory — off by default</H3>
      <Table
        headers={["Field", "Default", "Range", "Effect"]}
        rows={[
          [
            "Enable long-term memory",
            "Off",
            "on / off",
            "Durable facts that persist across separate conversations.",
          ],
          [
            "Auto-extract after each turn",
            "On",
            "on / off",
            "The agent decides what was worth remembering. Off means nothing is stored unless written explicitly.",
          ],
          [
            "Recall top-K",
            "5",
            "1 – 12",
            "How many stored items are pulled into the prompt, by relevance to the current message.",
          ],
          [
            "Max stored items",
            "200",
            "20 – 2000",
            "Ceiling on the store; least-useful items are evicted past this.",
          ],
        ]}
      />
      <Callout kind="warn" title="Long-term memory remembers mistakes too">
        If a user tells the agent something false, auto-extract may store it and recall it for
        months. Stored items are listed on this tab and can be deleted individually. For a
        public-facing agent, consider leaving long-term memory off entirely.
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
