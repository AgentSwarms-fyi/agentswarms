import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  GuideMap,
  H2,
  H3,
  NextPrev,
  P,
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/knowledge")({
  head: () => ({
    meta: [
      { title: "Knowledge Base — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Ingest documents, pages, repositories and connected services (Google Drive, Notion, SharePoint, Dropbox, Confluence, a public website); scheduled sync without re-indexing; chunking, embedding, retrieval and reranking; source-based access control; and how to debug a bad answer.",
      },
      { property: "og:title", content: "Knowledge Base — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Give agents documents they can quote instead of facts they invent.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/knowledge" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/knowledge" }],
  }),
  component: KnowledgePage,
});

function KnowledgePage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Knowledge Base"
        description="Collections of documents an agent can search by meaning and quote with citations. This is how you stop an agent inventing your policies."
      />

      <P>
        Open <strong>Build → Knowledge Base</strong>. A <strong>collection</strong> is a named group
        of documents; agents attach to collections, not to individual files.
      </P>

      <Shot
        src="/docs-shots/knowledge/list.png"
        alt="The Knowledge Base page: RAG settings and New knowledge base, a line saying retrieval searches vectors in qdrant (1536-dimensional, cosine distance), a search box, and a table of knowledge bases with each one's name and description, owner (You or Sample) and when it was created, Billing policies first"
        width={726}
        height={696}
        caption="Build → Knowledge Base. The line above the list names the retrieval this server uses. Chunk text and permissions always stay in Postgres, so a document not yet embedded still answers by keyword."
      />

      <H2 id="guide">What you can do here</H2>
      <GuideMap
        groups={[
          {
            title: "Add what it should know",
            body: "Files, web pages, repositories, pasted text and connected services, kept in sync.",
            links: [
              { to: "/docs/knowledge/sources", hash: "s-file", label: "Upload files" },
              { to: "/docs/knowledge/sources", hash: "s-url", label: "Index a web page or a site" },
              {
                to: "/docs/knowledge/sources",
                hash: "s-connectors",
                label: "Connect Drive, Notion, SharePoint or Confluence",
              },
              {
                to: "/docs/knowledge/sources",
                hash: "scheduled-sync",
                label: "Keep a source in sync",
              },
            ],
          },
          {
            title: "Tune how it is found",
            body: "Chunking, embeddings, hybrid search, retrieval numbers and the graph.",
            links: [
              {
                to: "/docs/knowledge/indexing",
                hash: "pipeline",
                label: "See what happens on ingest",
              },
              {
                to: "/docs/knowledge/indexing",
                hash: "chunk-modes",
                label: "Choose a chunking mode",
              },
              {
                to: "/docs/knowledge/indexing",
                hash: "hybrid",
                label: "Weight keyword and meaning",
              },
              {
                to: "/docs/knowledge/indexing",
                hash: "retrieval",
                label: "Set retrieval and reranking",
              },
              {
                to: "/docs/knowledge/indexing",
                hash: "graph",
                label: "Search the knowledge graph",
              },
            ],
          },
          {
            title: "Configure it for your content",
            body: "Settings that suit policies, product docs, tickets and code.",
            links: [
              {
                to: "/docs/knowledge/recipes",
                hash: "recipe-policy",
                label: "Policies, contracts and handbooks",
              },
              {
                to: "/docs/knowledge/recipes",
                hash: "recipe-docs",
                label: "Product documentation",
              },
              {
                to: "/docs/knowledge/recipes",
                hash: "recipe-support",
                label: "Support tickets and FAQs",
              },
              { to: "/docs/knowledge/recipes", hash: "recipe-code", label: "A code repository" },
            ],
          },
          {
            title: "Use it and share it",
            body: "Attach it to an agent, share it safely, and fix a wrong answer.",
            links: [
              { to: "/docs/knowledge", hash: "using", label: "Attach it to an agent" },
              {
                to: "/docs/knowledge/sharing",
                hash: "sharing",
                label: "Share it and control access",
              },
              { to: "/docs/knowledge", hash: "debugging", label: "Fix a wrong answer" },
              { to: "/docs/knowledge", hash: "use-cases", label: "See it used" },
            ],
          },
        ]}
      />

      <H2 id="first-kb">Tutorial: your first knowledge base in ten minutes</H2>
      <P>
        A short policy pasted in as text, an agent that answers only from it, and three questions.
        No files and no connections are needed. By the end you will have seen a citation, the
        refusal to guess, where to check what the model was given, and how to fix an answer that
        cites the right passage and still gets it wrong. Everything quoted below is from a real run
        on December 4, 2026, with <C>openai/gpt-4o-mini</C>; your wording will differ.
      </P>
      <Steps
        items={[
          {
            title: "Create the knowledge base",
            body: (
              <>
                On <strong>Knowledge Base</strong>, press <strong>New knowledge base</strong>. Name
                it <C>Billing policies</C>; the description is optional. Press{" "}
                <strong>Create</strong>, then click the new base at the top of the list to open it.
              </>
            ),
          },
          {
            title: "Add the policy as text",
            body: (
              <>
                Press <strong>Add source</strong> and choose the <strong>Manual</strong> tab (beside
                File, URL and GitHub). Name it <C>Refund policy 2026</C>, paste the policy below
                into <strong>Content</strong>, and press <strong>Add source</strong>. In about ten
                seconds the document is listed with three badges: <strong>Manual</strong>,{" "}
                <strong>Indexed · 1 chunk</strong>, and the embedding model that indexed it.
              </>
            ),
          },
          {
            title: "Make an agent that answers only from it",
            body: (
              <>
                In <DocLink to="/docs/agents/general-and-model">Agent Builder</DocLink>, press{" "}
                <strong>New agent</strong>. On <strong>General</strong>, name it{" "}
                <C>Billing helper</C> and paste the grounding block below as its system prompt. On{" "}
                <strong>Knowledge</strong>, under Knowledge base collections, switch on{" "}
                <C>Billing policies</C>; the panel says 1 collection selected, and on{" "}
                <strong>Tools</strong>, Knowledge base search is now marked <strong>Auto</strong>.
                Keep the default model or pick one, and press <strong>Create agent</strong>.
              </>
            ),
          },
          {
            title: "Ask something the policy answers",
            body: (
              <>
                Press <strong>Chat</strong> on the agent&apos;s card and send:{" "}
                <C>I&apos;m on an annual plan and paid 20 days ago. Can I still get a refund?</C>{" "}
                Under the answer, <strong>Sources (1)</strong> lists <C>Refund policy 2026</C>, and
                the answer cites <C>[1]</C>. Now read what it says. In the run:{" "}
                <em>
                  No, you cannot get a refund since it has been more than 30 days since the charge.
                </em>{" "}
                Twenty days is inside thirty. The right passage was found and cited, and the model
                misread it.
              </>
            ),
          },
          {
            title: "Ask something it does not",
            body: (
              <>
                Send: <C>Do you offer student discounts?</C> The run answered{" "}
                <em>I don&apos;t have that in my documentation.</em>, the sentence the grounding
                block asks for, with no sources under it: nothing in the base was close enough to
                send, so the model had nothing to cite and did not invent anything.
              </>
            ),
          },
          {
            title: "See what the model was given",
            body: (
              <>
                Open <DocLink to="/docs/debugging">Traces</DocLink>. Each question made two calls:{" "}
                <strong>KB: Query Embedding</strong>, which turned the question into a vector (20
                tokens, a fraction of a cent), then <strong>Billing helper</strong>. Open the
                Billing helper call for the refund question. Under Provenance, the read is listed:{" "}
                <C>kb.search</C>, <C>Billing policies</C>, via <C>auto_rag</C>. Under Request
                payload, the system prompt ends with <C>=== SOURCES ===</C> and{" "}
                <C>[1] Refund policy 2026 (collection: Billing policies)</C>, followed by the
                passage. The model had the right words in front of it, so the fault is in the
                reading, not the retrieval. The student-discount call is about 120 tokens shorter
                in: no passage was sent.
              </>
            ),
          },
          {
            title: "Fix the reading, then ask again",
            body: (
              <>
                Edit the agent and add one line to its system prompt:{" "}
                <C>
                  When a rule has a limit (days, amounts), quote the rule, then compare the
                  customer&apos;s figure with the limit before you answer.
                </C>{" "}
                Press <strong>Update agent</strong>, start a <strong>New chat</strong>, and send the
                refund question again. The run:{" "}
                <em>
                  According to the refund policy, for annual plans, a refund can be requested within
                  30 days of the charge. Since you paid 20 days ago, you are still within the 30-day
                  limit and can request a refund [1].
                </em>{" "}
                Making the model write the comparison out is what made it do the comparison.
              </>
            ),
          },
        ]}
      />
      <Callout kind="info" title="One answer is not a test">
        Each step above is one run, at the default temperature of 0.7, so the same question can be
        answered differently next time. Before you trust a change to a prompt, ask each question
        three times, in a new chat each time; for an agent that applies rules, lower the temperature
        on the <strong>Model</strong> tab.
      </Callout>
      <Code lang="The policy to paste (Content)">{`Refund policy (2026)

Monthly plans: a refund can be requested within 14 days of the charge.
Annual plans: a refund can be requested within 30 days of the charge.
After that, the unused months are credited to the account, not refunded.
Refunds go back to the original payment method within 5 to 10 business days.
Enterprise contracts follow the terms of their order form, not this policy.`}</Code>
      <P>
        Then try the edges, which is where retrieval earns its keep or does not: ask about a monthly
        plan charged 20 days ago (the answer should be no: 14 days), ask{" "}
        <C>how long does the money take?</C> (the policy never says &ldquo;money&rdquo;, but the
        passage about refunds should still be found, because retrieval matches meaning rather than
        words), and ask about an enterprise customer (the policy points elsewhere, and so should the
        answer).
      </P>

      <H2 id="using">Attaching a collection to an agent</H2>
      <Steps
        items={[
          {
            title: "Create the collection and ingest into it",
            body: "Keep unrelated subject matter in separate collections — a mixed collection retrieves measurably worse.",
          },
          {
            title: "Agent Builder → Knowledge → link it",
            body: (
              <>
                Linking auto-enables the <C>kb_search</C> tool.
              </>
            ),
          },
          {
            title: "Add the grounding instruction to the system prompt",
            body: "Without this the model happily falls back on general knowledge and you will not notice.",
          },
          {
            title: "Turn on Citation Check",
            body: (
              <>
                Guardrails tab. It flags an answer that cites nothing when sources were available —
                see <DocLink to="/docs/guardrails">Guardrails</DocLink>.
              </>
            ),
          },
        ]}
      />
      <Code lang="The grounding block, minimum viable">{`Answer only from the provided sources. Cite them inline as [1], [2].
If the sources do not contain the answer, reply exactly:
"I don't have that in my documentation."
Never fill a gap with general knowledge.`}</Code>
      <P>
        Retrieval happens automatically before each turn, with numbered citations inserted. The{" "}
        <C>kb_search</C> tool additionally lets the agent search on demand, mid-answer, when its
        first read wasn't enough.
      </P>

      {/* ── DEBUGGING ── */}
      <H2 id="debugging">When an answer is wrong</H2>
      <P>Work through these in order. The cause is nearly always one of them.</P>
      <Table
        headers={["#", "Check", "What it means"]}
        rows={[
          [
            "1",
            "Does the document show a non-zero chunk count?",
            "Zero means extraction produced nothing — almost always a scanned PDF.",
          ],
          [
            "2",
            "Open the run in Traces: was anything retrieved?",
            "Empty means the collection isn't linked to this agent, or the query embedded far from everything in it.",
          ],
          [
            "3",
            "Are the retrieved chunks on-topic but not the right passage?",
            "Chunking or phrasing. Try a reranker; consider re-uploading a better-structured source.",
          ],
          [
            "4",
            "Retrieved correctly but ignored?",
            "The system prompt doesn't require grounding, or another tool's result was more prominent.",
          ],
          [
            "5",
            "Cited correctly, and the answer still contradicts the passage?",
            "The model misread it, often a number against a limit. Make it quote the rule and compare before it answers (the tutorial's last step), or use a stronger model.",
          ],
          [
            "6",
            "Are knowledge sources listed under the answer?",
            "They appear when the answer cites them, or when nothing else grounded it. Each quotes the part the citing sentence rests on; one the answer did not cite says so. One number is one document, however many of its passages were read. If a web search answered instead, you will see links — that is correct, not a bug.",
          ],
        ]}
      />

      <H3 id="quality">Getting better results</H3>
      <UL>
        <li>
          <strong>Prefer structured documents.</strong> Headings give the splitter meaningful
          boundaries; an unbroken wall of text does not.
        </li>
        <li>
          <strong>Split by subject, not by department.</strong> One collection per coherent topic
          retrieves better than one collection of everything.
        </li>
        <li>
          <strong>Delete superseded versions.</strong> Three revisions of one policy retrieve
          interchangeably and the agent has no way to know which is current. This is the single most
          common cause of confidently outdated answers.
        </li>
        <li>
          <strong>Put numbers in tables.</strong> If the question is really arithmetic it belongs in{" "}
          <DocLink to="/docs/data">Data Catalog</DocLink> — retrieval quotes prose, it does not
          compute.
        </li>
        <li>
          <strong>Name documents descriptively.</strong> The document name appears in the citation a
          reader sees, so <C>refund-policy-2026.pdf</C> beats <C>final_v3.pdf</C>.
        </li>
      </UL>

      <H2 id="use-cases">Use cases</H2>
      <H3 id="use-case-docs-site">Index your own documentation site</H3>
      <Steps
        items={[
          {
            title: "Add source → Website",
            body: (
              <>
                Give start URLs; optionally a sitemap URL, path prefixes to stay inside such as{" "}
                <C>/docs</C>, and a page cap (100 by default, 500 at most). No credential is needed.
              </>
            ),
          },
          {
            title: "Sync",
            body: "The crawler honours robots.txt, stays on the same site, prefers the sitemap and otherwise follows links breadth-first. A page version is the sitemap lastmod, else the ETag, else a content hash, so a scheduled sync re-fetches only what changed. A result like 5 documents indexed, 12 skipped by robots.txt is normal for a marketing site — narrow the prefixes to the documentation tree.",
          },
        ]}
      />
      <H3 id="use-case-confluence">A Confluence space, code blocks intact</H3>
      <Steps
        items={[
          {
            title: "Add source → Confluence",
            body: "Site URL, the space keys to sync, an API token — plus the account email on Confluence Cloud. Cloud and Data Center are told apart from the URL and authenticated accordingly.",
          },
          {
            title: "Pages arrive as text with their code macros preserved",
            body: "That is what makes a runbook useful to an on-call agent. Restrict retrieval by sharing the knowledge base read-only with the on-call group.",
          },
        ]}
      />
      <H3 id="use-case-delete">Share it, and delete it safely</H3>
      <P>
        Sharing is read-only and done from Admin → IAM → Access. Deleting a knowledge base asks
        first and names what goes with it — every document, chunk and connected source, and the
        agents wired to it lose their knowledge. There is no undo, which is why there is a dialog.
      </P>

      <NextPrev current="/docs/knowledge" />
    </>
  );
}
