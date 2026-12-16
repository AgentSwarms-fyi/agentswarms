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
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/license")({
  head: () => ({
    meta: [
      { title: "Licence & seats — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "AgentSwarms is free for one user. A licence or a trial key adds users: what a seat is, when one is taken and freed, applying a key, and what happens when it ends.",
      },
      { property: "og:title", content: "Licence & seats — AgentSwarms Documentation" },
      { property: "og:description", content: "Free for one user; a key adds more." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/license" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/license" }],
  }),
  component: LicenseDocsPage,
});

function LicenseDocsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Govern & operate"
        title="Licence & seats"
        description="AgentSwarms is free for one user, the administrator who installed it. A licence or a trial key adds users, and is checked offline, on your own server."
      />

      <P>
        One person can use AgentSwarms for good without a key: the <strong>root admin</strong>, the
        account set as <C>ADMIN_EMAIL</C> when it was installed. Everyone else who signs in takes a{" "}
        <strong>seat</strong>, and a licence key says how many seats there are and until when. A
        one-user installation never sees any of this: no banner, no reminder, nothing to apply.
      </P>
      <Callout kind="info" title="Nothing is sent anywhere">
        A key is checked on your server against the public keys built into AgentSwarms; there is no
        call home. An installation with no way out to the internet checks a key exactly as any other
        does.
      </Callout>

      <H2 id="seats">Who takes a seat, and when</H2>
      <Table
        headers={["Who", "Takes a seat", "Frees it"]}
        rows={[
          ["The root admin", "Never: free for good", "—"],
          [
            "Someone an admin adds or invites (Admin → IAM → Add user)",
            "As soon as they are added, whether or not they have signed in",
            "Deactivating or deleting them",
          ],
          [
            "Someone from your single sign-on (SAML) or SCIM, Google, Apple, or sign-up",
            "At their first sign-in, if a seat is free",
            "Deactivating or deleting them",
          ],
        ]}
      />
      <P>
        Other superadmins are seats like anyone else; only the root admin is free. The root admin is
        fixed the first time that account signs in and opens an admin page, and changing{" "}
        <C>ADMIN_EMAIL</C> later does not move it. Admin → IAM marks each user <em>Root admin</em>,{" "}
        <em>Seat</em> or <em>No seat</em>.
      </P>

      <H3 id="limit">When every seat is taken</H3>
      <UL>
        <li>
          <strong>Adding a user</strong> is refused: “All 5 seats are taken. Deactivate or delete a
          user to free one, or apply a licence with more users.”
        </li>
        <li>
          <strong>A new person signing in</strong> (single sign-on, SCIM, Google, Apple) is refused
          with: “There is no free seat for you. Your administrator needs a licence with more users.”
          Their account exists, holding no seat; they get in as soon as one is free.
        </li>
        <li>
          <strong>Sign-up</strong> says so before an account is made: “There is no free seat here
          for a new account.”
        </li>
        <li>
          <strong>Reactivating someone</strong> works, and tells you when no seat is free: they take
          one at their next sign-in, once one is.
        </li>
      </UL>

      <H2 id="refused-never-removed">Refused, never removed</H2>
      <P>
        A licence only ever decides who may sign in. Nothing anyone made is deleted or changed when
        a seat is freed, when someone is deactivated, or when a licence ends: their agents, data,
        dashboards, notebooks and API keys stay exactly as they were, and work again the moment they
        hold a seat.
      </P>
      <P>
        API keys follow the same rules as signing in: the AI Gateway, ML model, notebook, swarm and
        published MCP server keys of someone without a seat, or deactivated, are refused with{" "}
        <C>license_required</C> and a sentence saying why. They are not revoked, so they need no
        reissuing.
      </P>

      <H2 id="keys">Getting and applying a key</H2>
      <Steps
        items={[
          {
            title: "Copy the install ID",
            body: (
              <>
                <strong>Admin → Licence</strong> shows this installation's ID; a key is made for one
                installation and refused by any other. <em>A request, ready to send</em> holds the
                ID, your organisation and how many users you have.
              </>
            ),
          },
          {
            title: "Ask for a key or a trial",
            body: "Send the request to AgentSwarms. A trial key lasts 30 days; a licence key runs for its agreed term. Either says how many users it adds besides the root admin.",
          },
          {
            title: "Apply it",
            body: (
              <>
                Paste the whole key, from <C>AGS1.</C> to its last character, into{" "}
                <em>Apply a key</em> and press <strong>Apply key</strong>. It takes effect at once
                and replaces the key in use. A key with fewer seats than are held keeps the people
                who have held one longest; the rest take one again at their next sign-in, if one is
                free.
              </>
            ),
          },
        ]}
      />
      <H3 id="key-refusals">When a key is refused</H3>
      <Table
        headers={["What the page says", "What it means"]}
        rows={[
          [
            "This is not a complete licence key",
            "Part of it was not copied. Paste it again, whole.",
          ],
          [
            "This key is for another installation (…)",
            "It was made for a different install ID. Ask for one for this installation.",
          ],
          [
            "This key's signature does not match what it says",
            "It was changed after it was issued, or did not come from AgentSwarms.",
          ],
          [
            "This key was signed by a key this version of AgentSwarms does not know",
            "It is newer than this version: update AgentSwarms, then apply it.",
          ],
          [
            "This key starts on …",
            "It is not valid yet. Apply it on that day, or ask for one that starts now.",
          ],
          ["This key ended on …", "Ask for a new one."],
        ]}
      />

      <H3 id="setting">Setting it at deploy time</H3>
      <P>
        An unattended installation can come up licensed: set <C>AGENTSWARMS_LICENSE_KEY</C> for the
        app (the <C>.env</C> file with Docker Compose, <C>app_env</C> in the AWS Terraform roots,{" "}
        <C>extraEnv</C> in the Helm chart). It is checked within a minute of start and applied when
        it is newer than the key in use; a newer key pasted on the page wins. If it is refused,
        Admin → Licence says why and nothing else changes.
      </P>

      <H2 id="ending">When a licence ends</H2>
      <FieldList
        items={[
          {
            name: "60 days before",
            body: "The admins see a banner, and are emailed a reminder every week until a new key is applied (the email needs a mail server: RESEND_API_KEY or SMTP_HOST; without one the banner and the page show the date instead).",
          },
          {
            name: "At the end",
            body: "Everyone but the root admin is refused at sign-in, and at their next token refresh, within the hour: “This workspace's licence has ended. Ask your administrator to renew it; your work is kept.” The root admin can still sign in and apply a new key. A trial that ends is the same.",
          },
          {
            name: "Renewed",
            body: "Everyone who held a seat is back at once: seats are kept through the gap.",
          },
        ]}
      />

      <H2 id="upgrading">Installations that already have users</H2>
      <P>
        An installation that had other users when licensing arrived keeps working as it did for two
        months from the upgrade, to give time to get a key. Admin → Licence and the banner show the
        date. After it, without a key, only the root admin can sign in; applying a key ends the
        grace period at once.
      </P>

      <H2 id="setup">Turning on the sign-in check</H2>
      <P>
        Sign-in is checked by a hook in the authentication service, which calls the database
        function <C>public.license_access_token_hook</C> on every token it issues. Every deploy
        turns it on: the self-hosted installer, the AWS VM, ECS and EKS deployments, and the Helm
        chart. A hosted Supabase project needs it turned on once, by hand:
      </P>
      <Steps
        items={[
          { title: "Open the project", body: "In Supabase's dashboard: Authentication → Hooks." },
          {
            title: "Add the hook",
            body: "Customize Access Token (JWT) Claims → Postgres function → schema public, function license_access_token_hook. Save.",
          },
          {
            title: "Check it",
            body: "Sign in as a user without a seat on a licensed installation: the sign-in is refused with the seat message.",
          },
        ]}
      />
      <Callout kind="warn" title="Before the hook is on">
        Without the hook, people without a seat can still sign in; only adding users and API keys
        are held to the licence. Admin → Licence works either way.
      </Callout>
      <P>
        The licence's terms (Elastic License 2.0) forbid moving, changing, disabling or getting
        round the licence key. See <DocLink to="/docs/iam">Access control</DocLink> for users,
        groups and single sign-on.
      </P>

      <NextPrev current="/docs/license" />
    </>
  );
}
