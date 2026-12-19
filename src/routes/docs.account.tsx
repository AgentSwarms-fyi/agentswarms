import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  DocLink,
  DocsHeader,
  FieldList,
  H2,
  NextPrev,
  Note,
  P,
  Prereqs,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/account")({
  head: () => ({
    meta: [
      { title: "Account — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Your AgentSwarms account: public profile, password and email changes, sign-out, account deletion, and spend budgets.",
      },
      { property: "og:title", content: "Account — AgentSwarms Documentation" },
      {
        property: "og:description",
        content:
          "Your AgentSwarms account: public profile, password and email changes, sign-out, account deletion, and spend budgets.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/account" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Account — AgentSwarms Documentation" },
      {
        name: "twitter:description",
        content:
          "Your AgentSwarms account: public profile, password and email changes, sign-out, account deletion, and spend budgets.",
      },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/account" }],
  }),
  component: AccountDoc,
});

function AccountDoc() {
  return (
    <>
      <DocsHeader
        eyebrow="Getting started"
        title="Account"
        description="Settings → Account covers your identity and credentials. Spend controls live separately at /budgets."
      />

      <H2 id="account-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            Signed in. Open <strong>Settings</strong> from the account menu at the top right (your
            initial). Its <strong>Account</strong> tab holds everything on this page: your profile,
            how you sign in, your password and email, this month&apos;s usage, signing out and
            deleting your account. The old address <C>/account</C> opens that tab.
          </>,
          <>
            To change your email, the instance has to send mail: the confirmation link goes to the
            new address. Without mail set up, the change never completes and you keep signing in
            with the old address. An administrator sets mail up (
            <DocLink to="/docs/self-hosting/configuration">Configuration</DocLink>).
          </>,
        ]}
      />

      <H2 id="settings">Account settings</H2>
      <FieldList
        items={[
          {
            name: "Public profile",
            body: (
              <>
                A picture (PNG, JPEG, WebP or GIF, under 5 MB), <strong>First name</strong>,{" "}
                <strong>Last name</strong>, <strong>Display name</strong>,{" "}
                <strong>Current role</strong>, <strong>Designation</strong>,{" "}
                <strong>Organization</strong> and a <strong>Short bio</strong>. The picture saves as
                soon as you pick it (<em>Profile picture updated</em>); the rest with{" "}
                <strong>Save profile</strong> (<em>Profile updated</em>), and leaving with them
                unsaved asks first. With a first and a last name both filled in, saving sets the
                display name to the two of them, replacing what you typed there; to be shown by
                another name, leave one of them empty. The display name is how the app addresses
                you: the dashboard greeting, the sidebar, the admin user list, the audit log&rsquo;s
                actor column and the per-person spend breakdown all read it. Without one, each falls
                back to the part of your email address before the @.
              </>
            ),
          },
          {
            name: "Account",
            body: "How you sign in (Email & password, or the provider's name), your sign-in email and your user ID, read-only. A new address shows beside them until you confirm it.",
          },
          {
            name: "Change password",
            body: (
              <>
                <strong>Current password</strong>, then <strong>New password</strong> and{" "}
                <strong>Confirm new password</strong>: at least 6 characters, the same twice.
                Supabase Auth checks the current password too, so a browser left signed in cannot
                change it. <strong>Update password</strong> signs you out on every device, this one
                too, and the sign-in page says why: sign in again with the new password. An account
                made with Google or another provider has no password yet, so it sets one with{" "}
                <strong>Set password</strong>, without a current one. With a company sign-in (SSO),
                the company manages the password and the email.
              </>
            ),
          },
          {
            name: "Change email",
            body: (
              <>
                <strong>New email</strong>, then <strong>Send confirmation</strong> (
                <em>Confirmation email sent to your new address</em>). The new address takes effect
                once you follow the link; until then you sign in with the old one.
              </>
            ),
          },
          {
            name: "Your data",
            body: (
              <>
                <strong>Download my data</strong> saves one ZIP of what is yours: your Agent Chat
                conversations (as Markdown), swarm conversations, AI Analyst threads, the documents
                your agents made, what they remember, your notifications and approvals, and your
                newest 1,000 runs and model calls. It is opened with your own key, so it reads
                anywhere. What you have connected is listed by name; passwords, keys and tokens are
                never in it. Anything that cannot be opened is listed with the reason. See{" "}
                <DocLink to="/docs/self-hosting/moving-out#step-conversations">Moving out</DocLink>{" "}
                for what each folder holds.
              </>
            ),
          },
          {
            name: "Session",
            body: (
              <>
                <strong>Sign out</strong> of AgentSwarms on this device. The account menu&apos;s{" "}
                <strong>Sign out</strong> does the same. <strong>Sign out of all devices</strong>{" "}
                asks first, then signs you out here and on every other phone or computer.
              </>
            ),
          },
          {
            name: "Delete account",
            body: (
              <>
                <strong>Delete my account</strong> opens a dialog in which you type <C>DELETE</C>.
                You are signed out on every device, and every other phone or computer says the
                account was deleted. For 30 days, or as long as an admin sets under Data retention,
                an administrator can recover it on request, with the same email, password and
                everything in it; signing in meanwhile says when it was deleted and until when it
                can be recovered. After that the account and everything it owns (agents, swarms,
                knowledge bases, chats, traces and credentials) are permanently deleted. With the
                window set to 0 it is deleted at once and cannot be recovered. The audit trail keeps
                what you did (below). Download your data first if you want to keep it.
              </>
            ),
          },
          {
            name: "Usage this month",
            body: (
              <>
                What your AI calls have cost since the first of the month, against your monthly cap
                (<em>$12.40 spent of a $50 monthly cap</em>, or <em>no monthly cap set</em>), with a
                link to Budgets.
              </>
            ),
          },
        ]}
      />

      <H2 id="budgets">Budgets</H2>
      <P>
        Spend controls live at <DocLink to="/docs/budgets">Budgets</DocLink> (AI Budgets, in the
        sidebar), not in Settings. They cover the AI calls <em>you</em> make:
      </P>
      <FieldList
        items={[
          {
            name: "Monthly hard cap",
            body: (
              <>
                Your dollar cap for the month. Agents refuse new requests once your month-to-date
                spend reaches it, but only where the operator has set <C>ENFORCE_BUDGET_CAP</C>;
                otherwise the card says the cap is tracked, not enforced.
              </>
            ),
          },
          {
            name: "Spend alerts",
            body: "A notification as your spend crosses each threshold you choose, so the cap is never a surprise.",
          },
          {
            name: "Agent-specific limits",
            body: "A daily figure per agent and whether to switch the agent off at it. Stored, but not enforced yet: the monthly cap is the limit that can refuse calls.",
          },
        ]}
      />
      <Note>
        Budget settings save as you change them. The full rules, enforcement included, are on{" "}
        <DocLink to="/docs/budgets">Budgets</DocLink>.
      </Note>

      <H2 id="what-is-yours">What belongs to your account</H2>
      <Table
        headers={["Owned by you", "Shared with you"]}
        rows={[
          [
            "Agents, swarms, knowledge collections, data tables, prepared tables, dashboards, secrets, notebooks, API and embed keys",
            "Anything an administrator granted you read-only access to — shown with a Shared badge",
          ],
        ]}
      />
      <P>
        Shared resources cannot be edited or deleted by the recipient; the controls are hidden and
        writes are blocked by the database regardless. Grants are managed in{" "}
        <DocLink to="/docs/iam">Access control</DocLink>.
      </P>

      <H2 id="deletion">Deletion and departure</H2>
      <Callout kind="warn">
        Deleting a user deletes the content they own once their recovery window ends (Data retention
        → Deleted accounts, 30 days by default). If someone leaves and their agents, collections or
        dashboards matter, transfer or duplicate them first — or <strong>ban</strong> the account
        instead, which blocks sign-in while preserving everything.
      </Callout>
      <P>Ban is almost always the right first move when someone leaves:</P>
      <Table
        headers={["", "Ban", "Delete"]}
        rows={[
          ["Can sign in", "No", "No"],
          [
            "Their agents, collections, dashboards",
            "Kept",
            "Kept until the recovery window ends, then deleted with them",
          ],
          ["Their keys, embeds, links and schedules", "Keys stop", "All stop until recovered"],
          ["Grants they held", "Inert while banned", "Inert, then removed"],
          ["Shown in Admin → IAM", "As Banned", "As Deleted, until the window ends"],
          ["Reversible", "Yes — unban", "Yes — Recover, until the window ends"],
        ]}
      />
      <Callout kind="info" title="The audit trail outlives the account">
        Deletion does not erase the record of what the person did. Audit events keep their
        attribution: the link to the account is cleared, and the email captured at the time of the
        action remains on the row — so a leaver cannot be used to launder the history of an action,
        and a compliance question about a departed employee is still answerable. Everything else
        they owned is genuinely gone.
      </Callout>
      <P>
        Retention for that trail is set separately — see{" "}
        <DocLink to="/docs/analytics#retention">Analytics</DocLink>.
      </P>

      <NextPrev current="/docs/account" />
    </>
  );
}
