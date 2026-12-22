import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Diagram,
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
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/knowledge_/indexing")({
  head: () => ({
    meta: [
      { title: "How a knowledge base is indexed and searched — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "What happens on ingest, the embedding model and vector store, chunking modes, hybrid search and its weighting, retrieval settings and reranking, and graph search.",
      },
      {
        property: "og:title",
        content: "How a knowledge base is indexed and searched — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "Ingest, chunking, hybrid search, retrieval and the graph.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/knowledge/indexing" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/knowledge/indexing" }],
  }),
  component: KnowledgeIndexingPage,
});

function KnowledgeIndexingPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="How a knowledge base is indexed and searched"
        description="What happens on ingest, the embedding model and vector store, chunking modes, hybrid search and its weighting, retrieval settings and reranking, and graph search."
      />
      <P>
        Part of the <DocLink to="/docs/knowledge">Knowledge Base</DocLink> guide. From a document to
        the passages a question finds.
      </P>

      <H2 id="indexing-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A knowledge base with documents in it (
            <DocLink to="/docs/knowledge/sources">Adding sources</DocLink>).
          </>,
          <>
            Something to embed with: a connected model provider with an OpenAI-compatible{" "}
            <C>/embeddings</C> endpoint, or nothing at all on an install whose operator set{" "}
            <C>OPENROUTER_API_KEY</C>. A collection whose embeddings never ran still answers, from
            keyword search alone (
            <DocLink to="/docs/knowledge/indexing" hash="embedding-provider">
              Which model does the embedding
            </DocLink>
            ).
          </>,
          <>
            For graph search, the default model on an OpenAI-compatible provider: the graph is
            extracted with whatever is set under{" "}
            <strong>Admin → Developer runtime → AI services → Default model</strong>, and any other
            provider is refused before an existing graph is touched.
          </>,
          <>
            For reranking, a provider that offers a re-rank model, chosen per agent on its{" "}
            <strong>Knowledge</strong> tab.
          </>,
        ]}
      />

      {/* ── PIPELINE ── */}
      <H2 id="pipeline">What happens on ingest</H2>
      <Diagram caption="Document to retrievable chunk.">{`file ──▶ extract text ──▶ split into chunks ──▶ embed each chunk ──▶ store
                             (few hundred words,      (vector = position
                              overlapping)             in meaning-space)

question ──▶ embed ──▶ nearest chunks ──▶ pasted into the prompt as [1] [2] …`}</Diagram>
      <P>
        <strong>Chunking</strong> matters more than people expect. Retrieval returns chunks, not
        documents — so if the sentence answering a question is split across two chunks, neither
        answers it well. Chunks overlap slightly to soften this.
      </P>

      <Shot
        src="/docs-shots/knowledge/documents.png"
        alt="The Billing policies knowledge base, opened from the list under All knowledge bases: Re-index, Add source, Connect and Add document buttons, the Documents, Sources and Graph tabs, a full bar reading Indexed 1/1 documents, and the document Refund policy 2026 with Manual, Indexed · 1 chunk and text-embedding-3-small"
        width={726}
        height={238}
        caption="The knowledge base from the first-knowledge-base tutorial after ingest. Each document says how it arrived, how many chunks it was split into and which embedding model it was embedded with."
      />
      <H3 id="background">Large documents index in the background</H3>
      <P>
        Adding, uploading, syncing or re-indexing puts documents in a queue that the app works
        through whether or not you stay on the page. A small document is ready while you wait. A
        large one shows <strong>Indexing 3,000 of 8,400 passages</strong> beside its name until it
        is done.
      </P>
      <UL>
        <li>
          <strong>You can leave the page.</strong> Passages are stored as they are embedded, 96 at a
          time. If the app restarts, the document carries on from what was stored within about three
          minutes.
        </li>
        <li>
          <strong>The old passages keep answering</strong> while a document is re-indexed, and are
          removed once the new ones are in. They are cleared first only when you change the
          embedding model, because two models&rsquo; vectors cannot be compared.
        </li>
        <li>
          <strong>A busy database is waited for.</strong> A batch that takes too long is stored in
          smaller parts, and a passing fault is tried again up to six times.
        </li>
        <li>
          <strong>Partly indexed</strong> means fewer passages were stored than the document was cut
          into. The badge says how many there are, and <strong>Retry</strong> finishes the rest.
          Until then the collection answers from the part that is there.
        </li>
        <li>
          <strong>The sample collections</strong> are indexed the first time an agent or a swarm
          searches one, in the background. That first search answers by keyword.
        </li>
      </UL>
      <Callout kind="why">
        Embeddings match on <em>meaning</em>, not keywords: "how long do I have to send it back"
        finds a paragraph about the "30-day return window" with no shared words. The flip side is
        that meaning-similar but irrelevant text also scores well — which is why chunk boundaries
        and reranking matter.
      </Callout>

      <H3 id="embedding-provider">Which model does the embedding</H3>
      <P>
        Set this per collection under <strong>RAG settings → Embedding</strong>. Embeddings come
        from a <strong>connected model provider</strong> — the same place your chat models come
        from. There is no separate embeddings key and no dependency on an OpenAI account.{" "}
        <strong>OpenRouter is the suggested default</strong>, not a requirement: it works either
        through your own integration or, with no integration at all, through the operator's{" "}
        <C>OPENROUTER_API_KEY</C>, so a fresh install gets retrieval for free from the same account
        that already makes chat work. Any other connected provider exposing an OpenAI-compatible{" "}
        <C>/embeddings</C> endpoint can be selected instead. The suggested default applies only
        until you pick a provider or a model; after that, your pick is what uploads and re-indexing
        use, and the line under Add document names it.
      </P>
      <Callout kind="warn" title="Not every embedding model fits this store">
        The vector column is fixed at <strong>1536 dimensions</strong> and ingest rejects any other
        width, so &ldquo;this provider has an embeddings API&rdquo; is not the same as &ldquo;this
        provider works here&rdquo;. Plenty of good models are natively 768, 1024, 2560 or 4096 and
        only fit because they honour the OpenAI <C>dimensions</C> parameter — and whether a given
        one honours it cannot be told from its name.
        <br />
        <br />
        So don&rsquo;t guess: press <strong>Test embedding</strong> beside the picker. It calls the
        provider once and reports the width it actually returned. Without that check the failure
        lands at ingest instead, after documents are already saved — and a collection whose
        embeddings never ran still answers, quietly, using keyword search alone.
      </Callout>
      <Callout kind="warn" title="Changing the model means re-embedding">
        Vectors from two different models are not comparable — searching model A's chunks with model
        B's query vector does not error, it quietly returns wrong matches. So the provider and model
        are recorded on each document when it is embedded, and the question is always embedded with
        whatever that document used. Switching a collection to a new model therefore only affects
        documents embedded from then on: use <strong>Back-fill embeddings</strong> to move the
        existing ones across.
      </Callout>
      <Callout kind="info">
        Vectors are <strong>1536 dimensions</strong>, wherever they are searched: every collection
        shares one column with an HNSW cosine index, and an external store is created at the same
        width. A model must be able to emit it — the OpenAI <C>text-embedding-3-*</C> models
        truncate to any size on request, and a narrower local model is zero-padded, which is exact
        for cosine similarity. A model that returns something <em>wider</em> fails the embed with a
        message saying so rather than writing unusable vectors.
      </Callout>
      <P>
        The OpenRouter default is <C>openai/text-embedding-3-small</C> because it is the{" "}
        <em>same</em> 1536-d space the operator's OpenAI key produces: moving a collection onto
        OpenRouter to get off an exhausted OpenAI quota costs nothing and leaves existing chunks
        searchable. The other options are different spaces, so choosing one means re-indexing.
      </P>
      <Table
        headers={["Model", "Native width", "Notes"]}
        rows={[
          [
            <C key="a">openai/text-embedding-3-small</C>,
            "1536",
            "Default. Same vector space as the built-in OpenAI key.",
          ],
          [<C key="b">openai/text-embedding-3-large</C>, "3072", "Truncates to 1536 on request."],
          [<C key="c">google/gemini-embedding-001</C>, "3072", "Truncates to 1536 on request."],
          [<C key="d">qwen/qwen3-embedding-8b</C>, "4096", "Truncates to 1536 on request."],
          [<C key="e">qwen/qwen3-embedding-4b</C>, "2560", "Truncates to 1536 on request."],
        ]}
      />
      <P>
        Every model in that list was called against OpenRouter's live endpoint and confirmed to
        return 1536 dimensions. That check is not ceremony: OpenRouter does not list embedding
        models in its public <C>/models</C> catalogue, so a plausible-looking id is no evidence the
        model exists. Two NVIDIA nemotron ids used to be offered here and both returned{" "}
        <C>404 No endpoints found</C> — selecting one produced a failed embed with nothing to
        indicate the model had never been available.
      </P>

      <H3 id="vector-store">Where the vectors are searched</H3>
      <P>
        By default, in your own Postgres — <C>kb_chunks.embedding</C> is a pgvector column with an
        HNSW cosine index, and the permission check is the row-level security already protecting
        those rows. Nothing to connect, nothing extra to back up, and a collection that cannot
        half-exist because two systems disagree. For most deployments that is the end of it. A
        search over at most 1,000 passages compares the question with each of them instead of using
        the index, so a small collection is quick beside a large one and no match is missed.
      </P>
      <P>
        A self-hosted deployment can point the vector search at <strong>Qdrant</strong> instead, by
        setting <C>VECTOR_STORE=qdrant</C> and <C>QDRANT_URL</C>. The reason is{" "}
        <strong>capacity, not availability</strong>: an HNSW index wants RAM, and by default it
        wants it from the same instance serving your traces, audit, BI results and every other
        query. Past a few million chunks it is the largest thing in there, and the only way to feed
        it is to resize the whole database. Qdrant is a place to put the index that scales — and
        replicates — on its own. It does <em>not</em> make retrieval survive a Postgres outage:
        every hit is hydrated from the chunk rows in Postgres, so the database going down takes
        retrieval with it wherever the vectors live. Losing Qdrant costs only speed: questions are
        searched in Postgres&apos;s own copy until it is back, after a wait of two seconds at most.
      </P>
      <P>
        That setting is the <strong>default for every collection</strong>, not a decision for the
        whole deployment. <strong>RAG settings &rarr; Retrieval &rarr; Vector index</strong> sets it
        per knowledge base, which is usually how to adopt Qdrant at all: the one collection that
        outgrew Postgres moves, every other one stays where its rows are. A collection pointed at
        Qdrant on a deployment that has none falls back to Postgres, and the picker says so rather
        than letting you find out from a server log.
      </P>
      <Callout kind="why" title="Changing the index moves the vectors, and costs nothing to do">
        Saving a new index copies that collection{"\u2019"}s existing vectors into it, then clears
        the one it left. Nothing is re-embedded — the embeddings are already stored as{" "}
        <C>kb_chunks.embedding</C> and are read back from there — so the only cost is the time to
        read every chunk.
        <br />
        <br />
        The order is copy, save, clear, and it is the order because the other one fails badly: a
        setting saved before the copy finished would leave the collection searching an index it was
        never written to, which returns nothing and raises nothing. This way a failure leaves the
        vectors in two stores — disk, not wrong answers — and saving again finishes it.
      </Callout>
      <Callout kind="why" title="Qdrant holds vectors and two ids — that is all">
        The chunk text, the document it came from, the parent passage and who may read it stay in
        Postgres. So the keyword half of hybrid search is untouched; a Qdrant that loses its volume
        fills itself again from Postgres rather than from a restore; and the store cannot leak a
        document, because what it returns is a list of ids that are then fetched through the
        caller&apos;s own database client, where row-level security applies a second time.
      </Callout>
      <P>
        <strong>One Qdrant node is not high availability.</strong> A single node is the right shape
        for a small install, and losing it means searching Postgres&apos;s copy of the vectors until
        it is back — but surviving the loss of a node means a Qdrant cluster with{" "}
        <C>QDRANT_REPLICATION</C> at 2 or more.{" "}
        <strong>Admin → Developer runtime → AI services</strong> shows which store is in use,
        whether it is answering, how many vectors it should hold against how many it holds, how many
        collections are in step, and the replication the collection <em>actually</em> got.
      </P>
      <H3 id="index-in-step">The index keeps itself in step</H3>
      <P>
        An external index can fall behind Postgres: a volume lost or restored, a delete made while
        it was down, or an install switched to Qdrant after its documents were embedded. That last
        one is every install whose <C>.env</C> predates the wiring, where the bundled Qdrant ran and
        nothing searched it; the installers now add <C>QDRANT_URL</C> and <C>VECTOR_STORE</C> when
        they are absent, and keep any value you set. None of these needs anybody since R417:
      </P>
      <ul className="mb-4 list-disc space-y-1.5 pl-6 text-sm leading-relaxed text-muted-foreground">
        <li>
          <strong>Retrieval counts before it trusts.</strong> For each collection on the index it
          compares the chunks with an embedding in Postgres against the vectors Qdrant holds, and
          searches any collection whose counts differ in Postgres instead: the same vectors, so the
          same answers. The count is remembered for <C>VECTOR_INDEX_CHECK_SECONDS</C> (300); one
          that failed is tried again after 30 seconds.
        </li>
        <li>
          <strong>Out of step is repaired, by id.</strong> Missing vectors are copied from Postgres,
          never re-embedded, and points Postgres no longer has are deleted. The collection is never
          emptied first.
        </li>
        <li>
          <strong>The scheduler sweeps</strong> every collection on the index every{" "}
          <C>VECTOR_INDEX_SYNC_MINUTES</C> (10), so one nobody is querying is caught too.
        </li>
        <li>
          <strong>A search Qdrant does not answer</strong> within two seconds is run in Postgres
          too, and the first answer is taken. After one that failed, questions go straight to
          Postgres until Qdrant is back. Keyword-only is left for when Postgres itself cannot
          answer.
        </li>
      </ul>
      <P>
        <strong>Re-index</strong>, on the same admin page, writes every vector again from the chunks
        and removes, by id, the ones the database no longer has, while retrieval keeps answering. It
        moves vectors that already exist; it does not re-embed, so a document that was never indexed
        stays keyword-only until it is.
      </P>
      <Callout kind="warn" title="Upgrading the bundled Qdrant: one minor release at a time">
        Qdrant opens storage from the previous minor release only, and its pin moved from 1.12.4 to
        1.20.0. Started straight on a 1.12.4 volume, 1.20.0 stops while loading the first collection
        and Compose restarts it for ever. The installers run <C>node scripts/upgrade-qdrant.mjs</C>{" "}
        first, which loads the volume with each release in between, unreachable, and then lets
        Compose start the pin. Upgrading by hand, run it before <C>docker compose up</C>. It stops
        and asks for <C>QDRANT_FROM</C> rather than guess which release a volume is at, and with{" "}
        <C>--k8s</C> it prints the steps for the StatefulSet. If a volume has already met the new
        pin, the same command still carries it; an empty volume fills itself from Postgres.
      </Callout>

      {/* ── RETRIEVAL ── */}
      <H2 id="chunk-modes">Chunking modes</H2>
      <P>
        Retrieval and generation want opposite things from a chunk. Matching is most precise when
        chunks are small and about one idea; answering is best when the model can see the whole
        passage. <strong>RAG settings &rarr; Chunking &rarr; Chunking mode</strong> decides how that
        tension is resolved for a document.
      </P>
      <P>
        The Chunking tab belongs to the knowledge base selected on the page, and is saved with it by{" "}
        <strong>Save chunking settings</strong>. What is saved cuts every document added to that
        knowledge base from then on, however it arrives: pasted, uploaded, from a URL or GitHub, or
        by a scheduled sync. Until it is saved the tab says <em>Not saved yet</em>, and nothing uses
        what is on screen.
      </P>

      <Shot
        src="/docs-shots/knowledge/chunking.png"
        alt="RAG pipeline settings, Chunking tab for the Billing policies knowledge base: Chunking mode Flat — one size for both, Chunking strategy Paragraph-based, Chunk size 256 tokens, Chunk overlap 40 tokens, Save chunking settings off beside Saved., and a note that these settings cut every document added from now on, with a button to re-index Billing policies with these settings"
        width={576}
        height={614}
        caption="RAG settings → Chunking for Billing policies, on the defaults. The note at the foot matters: saving changes what new documents get, not documents already embedded; the button under it rebuilds them."
      />
      <Table
        headers={["Mode", "What is embedded", "What the model reads", "Use it when"]}
        rows={[
          [
            "Flat",
            "The chunk",
            "The same chunk",
            "Short documents, FAQs, anything where one chunk is already a complete thought. This is the default and was the only behaviour before.",
          ],
          [
            "Parent-child",
            "Small child chunks",
            "The child's parent",
            "Long reference material — manuals, contracts, policies — where the sentence that matches is meaningless without the section around it.",
          ],
          [
            "Q&A",
            "A generated question",
            "The question and its answer",
            "Support content and policy documents that people query in natural questions. Costs one model call per passage at index time.",
          ],
        ]}
      />
      <P>
        <strong>Parent-child</strong> sets two sizes: the parent is what reaches the model, and the
        existing chunk size becomes the child. A child is capped at half the parent, because a child
        the same size as its parent is flat chunking with extra bookkeeping. Parents do not overlap
        each other; children overlap within a parent.
      </P>
      <P>
        <strong>Q&amp;A</strong> exists because a question and a statement are different kinds of
        text, and that difference is a real part of the distance between their vectors. Asking
        &ldquo;How do I rotate a key?&rdquo; against a paragraph that says &ldquo;Rotation issues a
        replacement&hellip;&rdquo; is a harder match than asking it against the generated question
        &ldquo;How do I rotate a key?&rdquo;. It needs <C>OPENROUTER_API_KEY</C>; if generation
        fails, the run reports it rather than quietly writing flat chunks, so a collection never
        disagrees with the mode shown in its own settings.
      </P>
      <H3 id="chunking-fields">The Chunking tab, field by field</H3>
      <FieldList
        items={[
          {
            name: "Chunking mode",
            default: "Flat — one size for both",
            body: "Flat, Parent-child or Q&A, as in the table above.",
          },
          {
            name: "Parent size (tokens)",
            default: "1024",
            limits: "128 to 4096; shown only in Parent-child",
            body: "What reaches the model. The chunk size below becomes the child, and a child is at most half its parent.",
          },
          {
            name: "Chunking strategy",
            default: "Paragraph-based",
            body: (
              <>
                Where the text is cut. <strong>Paragraph-based</strong> keeps whole paragraphs
                together up to the chunk size and splits a longer one at sentences;{" "}
                <strong>Sentence-based</strong> packs whole sentences, cutting only a sentence
                longer than a chunk; <strong>Fixed size</strong> cuts every so many characters,
                mid-word if it falls there. A knowledge base saved with the older{" "}
                <em>Recursive character</em> or <em>Semantic chunking</em> opens on Paragraph-based,
                which is what those ran.
              </>
            ),
          },
          {
            name: "Chunk size (tokens)",
            default: "256 (about 1,024 characters)",
            limits: "64 to 2048",
            body: "How long a chunk is, counted at four characters a token. In Parent-child it is the child.",
          },
          {
            name: "Chunk overlap (tokens)",
            default: "40",
            limits: "0 to half the chunk size",
            body: "How much of the end of one chunk starts the next, so a sentence cut between two is whole in one of them. 10–20% of the chunk size is usual.",
          },
        ]}
      />
      <P>
        A value outside its limits is said under the fields, and{" "}
        <strong>Save chunking settings</strong> stays off until it fits:{" "}
        <em>Chunk size: a whole number of tokens from 64 to 2048.</em> The add-document form says
        what a new document will get, from the saved settings:{" "}
        <em>Will be chunked using Paragraph-based (256 tokens)</em>.
      </P>
      <Callout kind="warn" title="Changing the mode does not rewrite existing chunks">
        Re-chunking means paying to embed the whole document again, so it is never automatic. Use
        <strong> Re-index &ldquo;&hellip;&rdquo; with these settings</strong> in the Chunking tab to
        rebuild a collection under the new settings; with changes not saved yet it reads{" "}
        <strong>Save and re-index</strong>, and saves them first. Documents added afterwards use the
        saved settings already.
      </Callout>

      <H2 id="hybrid">Hybrid search and weighting</H2>
      <P>
        Vector search finds meaning and blurs exact strings; an error code, a part number or a
        surname is exactly the kind of token embeddings smooth away. Keyword search is the opposite.
        <strong> RAG settings &rarr; Retrieval</strong> sets which of them runs, per knowledge base.{" "}
        The same tab chooses the <strong>vector index</strong> that collection is searched in.
      </P>
      <Table
        headers={["Mode", "What runs"]}
        rows={[
          ["Semantic", "Vector search only. What every collection did before hybrid existed."],
          [
            "Hybrid",
            "Vector and Postgres full-text search over the same chunks, sharing the places in an answer by weight. The default for a collection that has never saved retrieval settings, weighted 0.7 toward meaning — measured: semantic-only lost exact-term questions to look-alike paragraphs.",
          ],
          ["Keyword", "Full-text search only."],
        ]}
      />
      <P>
        Keyword search takes passages holding <strong>every</strong> word of the question first,
        then passages holding its <strong>rarer</strong> words: in a book of contract law,
        &ldquo;contractor&rdquo; tells nothing apart and is not searched, while &ldquo;52.212&rdquo;
        finds one clause.
      </P>
      <P>
        A <strong>name</strong> in the question is also looked for whole: a setting, a part number,
        a clause or a file, anything joined by an underscore, a dot, a slash, a colon, a hash or a
        hyphen. Text search stores <C>NOTEBOOK_EGRESS_MODE</C> as three ordinary words, and passages
        that merely repeat them would otherwise outrank the one that has the name.
      </P>
      <P>
        The <strong>weighting</strong> slider shares out the places in an answer, and the score. At
        the default 0.7, four of an answer&rsquo;s twelve passages go to the best keyword hits and
        eight to meaning; by score alone, a passage only keyword search had found ranked behind
        every passage that merely resembled the question. The best hit of each search comes first,
        so long passages cannot use up the answer&rsquo;s text budget before it is read. Each
        retriever&rsquo;s scores are normalised within its own list first, because cosine similarity
        (roughly 0.3&ndash;0.9) and text rank (roughly 0.0&ndash;0.3) are not comparable numbers
        &mdash; added raw, the slider would do almost nothing across most of its range. A chunk
        found by <em>both</em> retrievers scores above one found by only one, which is usually the
        result you want.
      </P>
      <Callout kind="why" title="Each list's best hit always scores 1.0">
        Normalising by the list maximum is what makes the slider meaningful, but it has a
        consequence worth knowing: the top result of each retriever is scored 1.0 whether it is
        excellent or merely the least bad thing that matched. So on a query with no good keyword
        match, a weak keyword hit still leads the keyword list and can be pulled into the merge.
        What bounds it is the weight, which is the most places the keyword list can take, and that a
        passage with only some of the question&rsquo;s words never outranks one with all of them.
      </Callout>
      <P>
        Changing retrieval mode takes effect immediately and needs no re-embedding: it changes how
        the existing index is queried, not how it was built. Note that keyword search also indexes
        the generated <em>question</em> on Q&amp;A rows, because the answer text often does not
        contain the words someone would search for.
      </P>

      <H2 id="retrieval">Retrieval settings — the real numbers</H2>
      <Table
        headers={["Setting", "Default", "Range", "Notes"]}
        rows={[
          [
            "top-K",
            "5",
            "1 – 8 (hard cap)",
            "How many documents are cited per turn. Asking for more than 8 is clamped.",
          ],
          [
            "Passages per answer",
            "12",
            "1 – 40 (KB_PASSAGES_PER_ANSWER)",
            "Over every document together: the best passage of each cited document first, then the next best wherever they are. Each document's are in reading order, adjacent ones joined, gaps marked with an ellipsis. It was three per document, which for one 2,000-page file was three in all.",
          ],
          [
            "Passages per document",
            "the same as per answer",
            "1 – 40 (KB_CHUNKS_PER_DOCUMENT)",
            "Set it only where one long document must not take most of an answer.",
          ],
          [
            "Characters per chunk",
            "1,600",
            "100 – 20,000 (KB_CITATION_CHARS_PER_CHUNK)",
            "A flat chunk reaches the prompt whole; a default chunk is about 1,024 characters. Parent passages keep their own 4,000-character budget.",
          ],
          [
            "Grounding budget",
            "16,000 characters",
            "500 – 1,000,000 (KB_GROUNDING_MAX_CHARS)",
            "Per turn, across every citation, about 4,000 tokens. Spent on the best passages first, so what is left out is the least relevant one and never the end of a document.",
          ],
          [
            "Similarity floor",
            "0.3",
            "0 – 1 (KB_MIN_SIMILARITY; 0 = off)",
            "Below this best-chunk similarity, with no passage holding every word of the question, the turn is not grounded and the model is told the search found nothing — an off-topic question stops carrying five documents to ignore. Measured with text-embedding-3-small: document questions 0.38–0.75, off-topic 0.10–0.32. Never applied to the kb_search tool.",
          ],
          [
            "Candidate pool (over-fetch)",
            "40 passages, or 3 × passages per answer",
            "up to 100",
            "Each search is asked for this many, and a re-ranker orders them. Ordering can only promote what it was given.",
          ],
          [
            "Snippet radius",
            "280 characters",
            "—",
            "Either side of a keyword match in a document that has no embeddings yet and matched less well than the best one. The best match sends more: a document of up to 4,000 characters whole, a longer one its three best passages, in reading order.",
          ],
        ]}
      />

      <H3 id="reranking">Reranking</H3>
      <P>
        Configured per agent on the <strong>Knowledge</strong> tab: a <strong>Provider</strong> and
        a <strong>Re-rank model</strong> (for example <C>cohere/rerank-5-fast</C> on OpenRouter). It
        reads the question beside each of the forty best passages and orders them before the twelve
        are taken. Only documents the person asking may read are sent to it.
      </P>
      <UL>
        <li>
          <strong>Cost</strong> — one extra model call per retrieval.
        </li>
        <li>
          <strong>When it pays</strong> — collections with many near-identical passages: long
          contracts, several revisions of one policy, product manuals for a family of similar
          products.
        </li>
        <li>
          <strong>When it doesn't</strong> — a small collection of clearly distinct documents. The
          first pass is already right.
        </li>
        <li>
          <strong>When it fails</strong> — the search&rsquo;s own order is used, and Agent Chat says{" "}
          <strong>Re-ranking is off for this agent</strong> with the reason, such as a model the
          provider has withdrawn.
        </li>
      </UL>

      {/* ── ATTACHING ── */}

      {/* ── GRAPH ── */}
      <H2 id="graph">Graph search</H2>
      <P>
        Ordinary retrieval finds chunks resembling the question. <strong>Graph search</strong> also
        follows relationships extracted between entities across documents, answering questions plain
        retrieval structurally cannot —{" "}
        <em>"which suppliers are affected by the clause in appendix B?"</em>, where no single chunk
        contains both halves.
      </P>
      <Steps
        items={[
          {
            title: "Build the graph",
            body: "Knowledge → Graph, on the collection. This is a separate, slower pass over the documents.",
          },
          {
            title: "Enable the tool",
            body: (
              <>
                Agent Builder → Tools → <C>kb_graph_search</C>.
              </>
            ),
          },
        ]}
      />
      <Callout kind="warn">
        Enabling <C>kb_graph_search</C> without building the graph first returns nothing — and the
        agent will treat "nothing" as "no information exists" rather than as a configuration
        problem.
      </Callout>

      <NextPrev current="/docs/knowledge/indexing" />
    </>
  );
}
