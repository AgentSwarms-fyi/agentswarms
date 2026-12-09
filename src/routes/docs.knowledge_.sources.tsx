import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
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

export const Route = createFileRoute("/docs/knowledge_/sources")({
  head: () => ({
    meta: [
      { title: "Adding sources to a knowledge base — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Adding files, web pages and crawls, GitHub repositories, pasted text and connected services to a knowledge base, and keeping them in sync on a schedule without duplicates.",
      },
      {
        property: "og:title",
        content: "Adding sources to a knowledge base — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "Files, web, GitHub, pasted text, connected services and sync.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/knowledge/sources" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/knowledge/sources" }],
  }),
  component: KnowledgeSourcesPage,
});

function KnowledgeSourcesPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Adding sources to a knowledge base"
        description="Adding files, web pages and crawls, GitHub repositories, pasted text and connected services to a knowledge base, and keeping them in sync on a schedule without duplicates."
      />
      <P>
        Part of the <DocLink to="/docs/knowledge">Knowledge Base</DocLink> guide. Every way in, and
        how a source stays current.
      </P>

      <H2 id="sources-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A knowledge base of your own. Collections shared with you are read-only, so only their
            owner adds sources.
          </>,
          <>
            For scanned PDFs and images, a model that reads images: the one set under Admin →
            Developer runtime → Document intelligence, or the platform&apos;s default model.
          </>,
          <>
            For a private GitHub repository, or more than 60 GitHub requests an hour,{" "}
            <C>GITHUB_TOKEN</C> on the server.
          </>,
          <>
            For <strong>Connect</strong>, the provider&apos;s token or app credentials (the table
            below says which), with read access to what you will sync.
          </>,
        ]}
      />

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

      <Shot
        src="/docs-shots/knowledge/add-source.png"
        alt="The Add source dialog on its File tab, with URL, GitHub and Manual tabs beside it, a drop zone accepting PDF, DOCX, TXT, MD, CSV, JSON, HTML, PNG and JPG up to 50 MB each, an Add source button, and a link to connect Google Drive, Notion, SharePoint or Dropbox instead"
        width={576}
        height={410}
        caption="Add source, on a knowledge base. Four tabs for one-off ingestion; the link at the foot goes to Connect, for a service synced on a schedule."
      />

      <P>
        Open the knowledge base and press <strong>Add source</strong>. The dialog has four tabs,{" "}
        <strong>File</strong>, <strong>URL</strong>, <strong>GitHub</strong> and{" "}
        <strong>Manual</strong>; fill one in and press <strong>Add source</strong> at the bottom.
        For Google Drive, Notion, SharePoint or Dropbox, <strong>Connect a source</strong> under the
        button switches to the connect wizard.
      </P>

      <H3 id="s-file">File upload</H3>
      <P>
        Drop files on the <strong>File</strong> tab or click it to browse; each is listed with its
        size and can be removed before you add. Up to <strong>50 MB</strong> a file. Accepted
        extensions, exactly:
      </P>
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
        The <strong>URL</strong> tab adds one page: it is fetched and its main content (no menus or
        footer) converted to text. Use it for public documentation and policy pages. Pages behind a
        login cannot be fetched. To take a whole site, use the <strong>Website</strong> connector
        below, which follows its sitemap.
      </P>
      <FieldList
        items={[
          {
            name: "URL to scrape",
            required: true,
            example: <C>https://example.com/docs/intro</C>,
            body: (
              <>
                The page to add. With <C>FIRECRAWL_API_KEY</C> set on the server, Firecrawl fetches
                it; otherwise the built-in fetcher does, which reads pages the server renders but
                does not run JavaScript.
              </>
            ),
          },
          {
            name: "Label",
            required: false,
            default: "The page's title",
            body: "The name the source and its document are listed under.",
          },
        ]}
      />

      <H3 id="s-github">GitHub repository</H3>
      <P>
        Ingests source and docs from a repository so an agent can answer questions about a codebase.
        The import walks the repository&apos;s file tree and takes up to{" "}
        <strong>50 matching files</strong>, each at most <strong>1 MB</strong>.
      </P>
      <FieldList
        items={[
          {
            name: "Repo (owner/name)",
            required: true,
            example: <C>vercel/next.js</C>,
            body: "The repository, as owner and name with a slash between.",
          },
          {
            name: "Branch",
            required: false,
            default: "The repository's default branch",
            example: <C>main</C>,
            body: "Which branch to read.",
          },
          {
            name: "File patterns",
            required: false,
            default: <C>*.md, *.mdx, *.txt</C>,
            body: "Comma-separated patterns; only files that match are imported.",
          },
        ]}
      />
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

      <NextPrev current="/docs/knowledge/sources" />
    </>
  );
}
