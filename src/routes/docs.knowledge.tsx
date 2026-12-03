import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  Diagram,
  DocLink,
  DocsHeader,
  FieldList,
  H2,
  H3,
  NextPrev,
  P,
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

      {/* ── INGESTION ── */}
      <H2 id="sources">Adding sources</H2>
      <P>
        <strong>Add source</strong> covers one-shot ingestion — files, a web page, a repository.{" "}
        <strong>Connect</strong> links an external service that is synced on a schedule and kept
        deduplicated. Both land documents in the same collection and the same retrieval pipeline.
        Each file added lands with its source or leaves neither: when some do not, the dialog says
        how many did, names the rest with the reason, and keeps them listed to try again. A source
        whose document did not land and that could not be taken back is marked as an error in{" "}
        <em>Sources</em>, not left reading <em>ok</em>. A file that landed but could not be indexed
        is announced as not fully indexed, with the reason, and is found by keyword only until{" "}
        <em>Re-index</em> embeds it. An uploaded text file is listed as a file, not as a manual
        paste.
      </P>

      <H3 id="s-file">File upload</H3>
      <P>Accepted extensions, exactly:</P>
      <Code lang="Accepted file types">{`.txt   .md   .markdown   .csv   .tsv   .log
.html  .htm  .xml        .yaml  .yml  .json
.rtf   .pdf  .docx
.png   .jpg  .jpeg       .webp  .gif`}</Code>
      <Callout kind="info" title="Scanned PDFs and images are read with a vision model">
        A PDF with a text layer is extracted in the browser. A PDF whose pages are pictures (fewer
        than forty characters a page), or an image file, is drawn page by page and read by the
        instance's vision model — one governed model call per page, as you, so the model rules in
        IAM, the budget and the audit log (<C>kb.document.ocr</C>, with the pages, the model and the
        cost) apply. The upload shows the page being read; the document keeps a <C>[page N]</C>{" "}
        marker per page and records the model and cost in its metadata. The model and the{" "}
        <strong>Pages per document</strong> limit live under Admin → Developer runtime → Document
        intelligence (<C>DOCUMENT_VISION_MAX_PAGES</C> for the limit); an empty model means the
        platform&apos;s default model, which must then accept images. A page the model reads as
        empty is dropped; if every page is, the upload says so instead of adding a document with
        nothing in it.
      </Callout>

      <H3 id="s-url">Web page / crawl</H3>
      <P>
        Give a URL and the page is fetched and converted to text. Use it for public documentation
        and policy pages. Pages behind a login cannot be fetched.
      </P>

      <H3 id="s-github">GitHub repository</H3>
      <P>
        Ingests source and docs from a repository so an agent can answer questions about a codebase.
      </P>
      <P>
        Public repositories work with no credentials at GitHub's anonymous limit of{" "}
        <strong>60 requests an hour</strong>, which a large repository can exhaust mid-import. Set{" "}
        <C>GITHUB_TOKEN</C> on the deployment to raise that to <strong>5,000</strong> and to allow
        private repositories the token can read.
      </P>

      <H3 id="s-manual">Pasted text</H3>
      <P>
        The <strong>Manual</strong> tab takes a name and a body of text typed or pasted straight
        into the form — no file, no URL. It is the quickest way to add something that exists only in
        someone's head or in a chat thread: a support answer, an internal convention, a correction
        to a document you cannot edit. The text is chunked and embedded exactly like an uploaded
        file, so it is searchable on the same terms as everything else in the collection.
      </P>

      <H3 id="s-connectors">
        Connected services — Drive, Notion, SharePoint, Dropbox, Confluence, Website
      </H3>
      <P>
        <strong>Connect</strong> opens a wizard for six providers. Credentials are pasted tokens
        (the platform's BYOK pattern — no OAuth consent screens to register), validated against the
        provider at save time, <strong>encrypted at rest</strong>, and never sent back to the
        browser: editing a source shows empty credential fields, and leaving them empty keeps what
        is stored. What you change while editing stays until you save or close the wizard.
      </P>
      <Table
        headers={["Provider", "Credentials", "What syncs", "Mirrors sharing?"]}
        rows={[
          [
            "Google Drive",
            "Access token, or refresh token + OAuth client pair for unattended syncs",
            "A folder (subfolders to depth 5): Google Docs/Sheets/Slides exported as text, plus text-format files",
            "Yes — per-file permissions",
          ],
          [
            "Notion",
            "Internal-integration secret; share the pages with the integration",
            "Listed page IDs and every page of listed databases",
            "No — the API exposes none",
          ],
          [
            "SharePoint",
            "Entra app registration: tenant + client ID + secret (Files.Read.All, admin-consented)",
            "A document library or folder path, text-format files",
            "Yes — per-item permissions",
          ],
          [
            "Dropbox",
            "Access token, or refresh token + app key/secret for unattended syncs",
            "A folder path (or everything); native content hashes make change detection exact",
            "Yes — file members, best-effort",
          ],
          [
            "Website",
            "None — a public site",
            "Pages from the sitemap (lastmod is the change marker), else same-site links followed from the start URL; robots.txt honoured; up to 500 pages",
            "No — public content",
          ],
          [
            "Confluence",
            "Cloud: email + API token. Data Center: personal access token — the host decides which",
            "Every page in the listed spaces; version.number is the change marker; storage-format macros flattened to text",
            "No — not read",
          ],
        ]}
      />
      <P>
        Per source, listings cap at <strong>500 items</strong> and each item's text at{" "}
        <strong>400k characters</strong>. Anything the connector saw but did not ingest — an
        unsupported binary, a too-deep folder, the cap — is listed on the source card{" "}
        <strong>with its reason</strong>, never silently dropped.
      </P>
      <Callout kind="warn" title="Short-lived tokens and schedules don't mix">
        A pasted access token is fine for a first manual sync, but Google's expire in about an hour
        and Dropbox's eventually rotate — a scheduled sync running at 3am needs the refresh-token
        form. The wizard says which fields serve which purpose.
      </Callout>

      {/* ── SCHEDULED SYNC ── */}
      <H2 id="scheduled-sync">Scheduled sync — indexing without duplicates</H2>
      <P>
        Each connected source has a schedule: <strong>manual, hourly, daily or weekly</strong>.
        Scheduled syncs run on the platform's maintenance pass (the same engine that refreshes BI
        and SaaS data), and a claim on the source's next-run time guarantees that multiple app
        instances never sync the same source twice.
      </P>
      <P>Change detection is two-level, and both levels exist to make an hourly schedule cheap:</P>
      <Steps
        items={[
          {
            title: "Version skip — unchanged files are not downloaded",
            body: (
              <>
                The provider's change marker (modified time, revision, native hash) is stamped on
                each document. Unchanged marker ⇒ the item is skipped{" "}
                <em>without being downloaded</em> — a 400-file folder re-syncs for the price of a
                listing.
              </>
            ),
          },
          {
            title: "Content skip — unchanged text is not re-embedded",
            body: (
              <>
                Providers bump modified times on moves, permission edits and comments. Downloaded
                text is hashed (sha256); if it matches what is stored, the marker is refreshed and
                the document is <em>not re-chunked or re-embedded</em>. Embedding spend follows
                actual content change, nothing else.
              </>
            ),
          },
        ]}
      />
      <P>
        Files deleted at the provider delete their documents (and chunks) here. The source card
        shows each sync's outcome as <C>+added ~updated =unchanged −removed</C>, and a database
        uniqueness constraint on (source, remote item) makes duplicate documents impossible even if
        everything above were wrong.
      </P>
      <Callout kind="info" title="Sync statuses">
        <C>ok</C> is a clean pass. <C>error</C> names the provider's refusal verbatim — a revoked
        token reads "Dropbox 401: invalid_access_token", not "0 documents". <C>embed failed</C>{" "}
        means documents were saved but semantic indexing didn't finish: retrieval falls back to
        keyword search for them until a re-sync succeeds, and the owner gets a notification either
        way.
      </Callout>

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
        half-exist because two systems disagree. For most deployments that is the end of it.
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
        retrieval with it wherever the vectors live.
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
          <strong>A search Qdrant does not answer</strong> is run in Postgres for that request.
          Keyword-only is left for when Postgres itself cannot answer.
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
      <Callout kind="warn" title="Changing the mode does not rewrite existing chunks">
        Re-chunking means paying to embed the whole document again, so it is never automatic. Use
        <strong> Re-index &ldquo;&hellip;&rdquo; with these settings</strong> in the Chunking tab to
        rebuild a collection under the new mode. Documents added afterwards use the new mode
        already.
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
            "Vector and Postgres full-text search over the same chunks, merged by weight. The default for a collection that has never saved retrieval settings, weighted 0.7 toward meaning — measured: semantic-only lost exact-term questions to look-alike paragraphs.",
          ],
          ["Keyword", "Full-text search only."],
        ]}
      />
      <P>
        The <strong>weighting</strong> slider splits the score between them. Each retriever&rsquo;s
        scores are normalised within its own list first, because cosine similarity (roughly
        0.3&ndash;0.9) and text rank (roughly 0.0&ndash;0.3) are not comparable numbers &mdash;
        added raw, the slider would do almost nothing across most of its range. A chunk found by{" "}
        <em>both</em> retrievers scores above one found by only one, which is usually the result you
        want.
      </P>
      <Callout kind="why" title="Each list's best hit always scores 1.0">
        Normalising by the list maximum is what makes the slider meaningful, but it has a
        consequence worth knowing: the top result of each retriever is scored 1.0 whether it is
        excellent or merely the least bad thing that matched. So on a query with no good keyword
        match, a weak keyword hit still leads the keyword list and can be pulled into the merge.
        What bounds it is that full-text search drops non-matches entirely — it returns nothing
        rather than something poor, so most queries never build a weak list in the first place.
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
            "Chunks per document",
            "3",
            "1 – 10 (KB_CHUNKS_PER_DOCUMENT)",
            "Each cited document carries its best few chunks in reading order — adjacent ones joined, gaps marked with an ellipsis. One chunk was not enough: a policy's table and the prose about it rank separately, and the prose won.",
          ],
          [
            "Characters per chunk",
            "1,600",
            "100 – 20,000 (KB_CITATION_CHARS_PER_CHUNK)",
            "A flat chunk reaches the prompt whole; a default chunk is about 1,024 characters. Parent passages keep their own 4,000-character budget.",
          ],
          [
            "Grounding budget",
            "12,000 characters",
            "500 – 1,000,000 (KB_GROUNDING_MAX_CHARS)",
            "Per turn, across every citation, applied in rank order: a later citation is shortened, then dropped; an earlier one is never trimmed to make room.",
          ],
          [
            "Similarity floor",
            "0.3",
            "0 – 1 (KB_MIN_SIMILARITY; 0 = off)",
            "Below this best-chunk similarity with no keyword hit, the turn is not grounded and the model is told the search found nothing — an off-topic question stops carrying five documents to ignore. Measured with text-embedding-3-small: document questions 0.38–0.75, off-topic 0.10–0.32. Never applied to the kb_search tool.",
          ],
          [
            "Candidate pool (over-fetch)",
            "3 × top-K, capped at 30",
            "—",
            "A wider first pass, fetched whenever the list is about to be re-ordered — either by a reranker or by hybrid fusion. Re-ordering can only promote what it was given, so fetching exactly top-K would leave the keyword side nothing to rescue.",
          ],
          [
            "Merged results kept",
            "3 × top-K, capped at 20",
            "—",
            "After the vector and keyword lists are fused and deduplicated by document. The final answer still sees top-K.",
          ],
          [
            "Snippet radius",
            "280 characters",
            "—",
            "Either side of a keyword match in a document that has no embeddings yet — the fallback while indexing is incomplete.",
          ],
        ]}
      />

      <H3 id="reranking">Reranking</H3>
      <P>
        Configured per agent on the <strong>Knowledge</strong> tab: a <strong>Provider</strong> and
        a <strong>Re-rank model</strong> (for example <C>llama-nemotron-rerank-vl-1b-v2</C>).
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
      </UL>

      {/* ── ATTACHING ── */}

      <H2 id="recipes">Configuration by what you are indexing</H2>
      <P>
        The settings interact, so choosing them one at a time tends to produce a collection that is
        individually reasonable and collectively wrong. These are five shapes of content that come
        up constantly, with the whole configuration for each and the reasoning behind it. Start from
        the closest one and adjust.
      </P>

      <H3 id="recipe-policy">Policies, contracts, handbooks</H3>
      <P>
        Long documents, formal language, and — the part that decides the configuration —{" "}
        <strong>several revisions of the same text</strong>, where the wrong version answering is
        worse than no answer.
      </P>
      <FieldList
        items={[
          {
            name: "Chunking",
            body: (
              <>
                <C>parent_child</C>. A clause matches on its own wording, but a clause read without
                the section around it is how you get an answer that is technically present in the
                document and wrong in context.
              </>
            ),
          },
          {
            name: "Retrieval",
            body: (
              <>
                <strong>Hybrid</strong>. Clause and section numbers ("7.2(b)"), defined terms and
                party names are exact strings, and embeddings smooth those away — hybrid keeps a
                keyword route to them.
              </>
            ),
          },
          {
            name: "Re-ranker",
            body: (
              <>
                <strong>Yes.</strong> This is the case it exists for: five near-identical revisions
                all score well on similarity, and only a stronger model reliably puts the right one
                first.
              </>
            ),
          },
          {
            name: "top-K",
            body: (
              <>
                5, or 8 if answers are being cut short. Bigger is not better — more chunks means
                more near-duplicates competing.
              </>
            ),
          },
          {
            name: "The prompt",
            body: (
              <>
                Require the document name and effective date in the answer. Without that, a reader
                cannot tell which revision replied.
              </>
            ),
          },
        ]}
      />

      <H3 id="recipe-docs">Product documentation and how-to guides</H3>
      <P>
        Structured, headed, mostly distinct topics — the easiest case, and worth not over-tuning.
      </P>
      <FieldList
        items={[
          {
            name: "Chunking",
            body: (
              <>
                <C>flat</C>. Headed sections are already the right size; parent_child mostly adds
                tokens here.
              </>
            ),
          },
          {
            name: "Retrieval",
            body: (
              <>
                <strong>Hybrid</strong>, leaning semantic. Users ask in their words, but error codes
                and setting names must still hit exactly.
              </>
            ),
          },
          {
            name: "Re-ranker",
            body: (
              <>
                Not at first. Distinct topics mean the first pass is usually right, and you would be
                paying a call per retrieval to reorder a list that was already correct.
              </>
            ),
          },
          { name: "top-K", body: <>5.</> },
          {
            name: "The prompt",
            body: (
              <>
                Ask for numbered steps when the question is "how do I", and require a link or
                document name so the reader can continue in the source.
              </>
            ),
          },
        ]}
      />

      <H3 id="recipe-support">Support tickets and FAQs</H3>
      <P>
        Short, repetitive, and written in <em>answer</em> language while your users ask in{" "}
        <em>problem</em> language — "it says invalid credentials" versus "authentication
        troubleshooting".
      </P>
      <FieldList
        items={[
          {
            name: "Chunking",
            body: (
              <>
                <C>qa</C>. It embeds a generated question alongside the answer, which closes exactly
                that gap: keyword search also indexes the question, because the answer text often
                does not contain the words anyone would search for.
              </>
            ),
          },
          {
            name: "Retrieval",
            body: (
              <>
                <strong>Hybrid</strong>. Error strings and product names are quoted verbatim by
                users.
              </>
            ),
          },
          {
            name: "Re-ranker",
            body: (
              <>
                Yes once the collection passes a few hundred entries, where near-duplicate tickets
                start crowding each other out.
              </>
            ),
          },
          {
            name: "top-K",
            body: <>5–8. Several partial answers often combine into the right one here.</>,
          },
          {
            name: "The prompt",
            body: (
              <>
                Give it an escalation rule. A support agent that cannot answer should hand off, not
                improvise — see{" "}
                <DocLink to="/docs/agents/general-and-model" hash="system-prompt">
                  writing the system prompt
                </DocLink>
                .
              </>
            ),
          },
        ]}
      />

      <H3 id="recipe-code">A code repository</H3>
      <P>
        Ingested from the GitHub source, so the collection is source files plus whatever docs live
        beside them.
      </P>
      <FieldList
        items={[
          {
            name: "Chunking",
            body: (
              <>
                <C>flat</C>. Code has its own structure and splitting it by prose rules helps
                nobody.
              </>
            ),
          },
          {
            name: "Retrieval",
            body: (
              <>
                <strong>Hybrid, weighted toward keyword.</strong> Identifiers are the query. Someone
                searching <C>resolveEmbedTarget</C> wants that symbol, not something semantically
                adjacent to it, and this is the one collection type where the keyword side usually
                deserves to win.
              </>
            ),
          },
          {
            name: "Re-ranker",
            body: <>Optional. Exact identifier matches are already decisive.</>,
          },
          {
            name: "top-K",
            body: <>8. A question about behaviour usually spans a definition and its call sites.</>,
          },
          {
            name: "The prompt",
            body: (
              <>
                Require file paths in the answer, and say that quoted code must come from retrieved
                chunks rather than memory — a model's recollection of a well-known library is
                confident and frequently not your version.
              </>
            ),
          },
        ]}
      />

      <H3 id="recipe-mixed">One collection holding several kinds at once</H3>
      <P>Usually how collections actually end up, rather than a choice anyone made.</P>
      <Callout kind="warn" title="Split it before tuning it">
        Chunking, retrieval mode and weighting are set per collection, so a mixed collection forces
        one compromise across content that wants opposite settings — and the compromise is worse for
        every part than a dedicated collection would be. An agent can be linked to several
        collections, so splitting costs you nothing at query time and lets each be tuned properly.
        Split when the content genuinely differs in kind, not merely in topic: policies and
        contracts belong together, policies and source code do not.
      </Callout>

      <Callout kind="why" title="Change one thing at a time, and know which need a re-index">
        Retrieval mode, weighting and top-K are query-time settings: they take effect immediately,
        cost nothing to try, and can be changed back. Chunking and the embedding model are
        write-time: they only affect documents indexed after the change, so comparing them honestly
        means re-indexing first. Tuning several at once leaves you unable to say which one helped,
        on a collection you now have to re-index to get back.
      </Callout>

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

      {/* ── SHARING ── */}
      <H2 id="sharing">Sharing and access</H2>
      <P>
        Collections are private to their owner. An administrator can grant a user or group{" "}
        <strong>read-only</strong> access from <DocLink to="/docs/iam">Access control</DocLink>;
        shared collections show a <em>Shared</em> badge and cannot be edited by the recipient.
      </P>
      <P>
        Because the grant is enforced in the database, an agent's retrieval inherits it
        automatically — there is no second permission to keep in sync.
      </P>

      <H3 id="access-scopes">Per-source access scopes</H3>
      <P>
        Connected sources add a second, finer layer: <em>within</em> a collection someone can
        already see, which of its synced documents may they retrieve? Each connected source picks
        one of three scopes, enforced at retrieval — vector and keyword paths alike, before any
        reranking model sees the text:
      </P>
      <Table
        headers={["Scope", "Who retrieves the documents"]}
        rows={[
          [
            "Everyone with this KB",
            "Default. Documents behave exactly like uploads — collection visibility decides. Every pre-existing document works this way.",
          ],
          [
            "Only me",
            "The connecting user, full stop — even when the collection itself is shared or granted.",
          ],
          [
            "Match source permissions",
            "Sharing is mirrored from the provider per document: people shared on the original file (by email or domain, at Drive/SharePoint/Dropbox) retrieve it here; everyone else doesn't. A publicly-linked file stays public.",
          ],
        ]}
      />
      <UL>
        <li>
          <strong>Owner always retrieves their own documents</strong>, whatever the scope — a
          restriction you configured cannot lock you out of your own data.
        </li>
        <li>
          <strong>Fails toward deny.</strong> A provider that exposes no sharing info (Notion's API
          does not; a Dropbox plan without member listing) leaves documents owner-only, and the sync
          stats count them so the choice is visible. Tenant-wide links ("anyone in the
          organisation") match nobody but the owner — tenant membership can't be verified from here,
          and a wrong deny is recoverable where a wrong allow is not.
        </li>
        <li>
          <strong>Public embeds are anonymous.</strong> An embedded assistant retrieves only
          default-scope documents (and provider-public ones) — never "Only me" or ACL-restricted
          material, even though the embed runs under its owner's account.
        </li>
      </UL>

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
            "Are knowledge sources listed under the answer?",
            "They appear when the answer cites them, or when nothing else grounded it. If a web search answered instead, you will see links — that is correct, not a bug.",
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
