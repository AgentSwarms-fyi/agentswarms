import { createFileRoute } from "@tanstack/react-router";
import {
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/knowledge_/sharing")({
  head: () => ({
    meta: [
      { title: "Sharing a knowledge base — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Sharing a knowledge base, and access scopes on each source so a document reaches only the people its source allows.",
      },
      { property: "og:title", content: "Sharing a knowledge base — AgentSwarms Documentation" },
      { property: "og:description", content: "Sharing, and per-source access scopes." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/knowledge/sharing" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/knowledge/sharing" }],
  }),
  component: KnowledgeSharingPage,
});

function KnowledgeSharingPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Sharing a knowledge base"
        description="Sharing a knowledge base, and access scopes on each source so a document reaches only the people its source allows."
      />
      <P>
        Part of the <DocLink to="/docs/knowledge">Knowledge Base</DocLink> guide. Who can search
        what.
      </P>

      <H2 id="kb-sharing-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A knowledge base you own. Sharing it is a superadmin&apos;s step, from{" "}
            <strong>Admin → IAM → Access</strong> with <strong>Knowledge base</strong> chosen.
          </>,
          <>
            For a per-source scope, a connected source (Drive, SharePoint, Dropbox, Notion and the
            others under <DocLink to="/docs/knowledge/sources">Adding sources</DocLink>). The scope
            is <strong>Who can retrieve these documents</strong> in the dialog that connects it.
          </>,
          <>
            For <strong>Match source permissions</strong>, readers whose account here uses the same
            email the provider shared the file with: a match is by email or domain, nothing else.
          </>,
        ]}
      />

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
        one of three scopes, under <strong>Who can retrieve these documents</strong> in the dialog{" "}
        <strong>Connect</strong> opens on the knowledge base (<em>Connect a source</em>), or
        <em>Edit source</em> for one already connected. The scope is enforced at retrieval — vector
        and keyword paths alike, before any reranking model sees the text:
      </P>

      <Shot
        src="/docs-shots/knowledge/access-scope.png"
        alt="The bottom of the Connect a source dialog for Google Drive: Folder ID under What to sync, Sync schedule set to Manual only, and the Who can retrieve these documents list open on Everyone with this KB, Only me and Match source permissions"
        width={496}
        height={340}
        caption="Connecting a Google Drive folder: the scope is picked beside the sync schedule. Everyone with this KB is the default."
      />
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

      <NextPrev current="/docs/knowledge/sharing" />
    </>
  );
}
