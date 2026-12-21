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
  Prereqs,
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/iam_/okta")({
  head: () => ({
    meta: [
      { title: "Access control · Okta — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Set up Okta as the identity provider: sign in with SAML, create and deactivate people with SCIM, push groups, and what to check when something does not arrive.",
      },
      { property: "og:title", content: "Access control · Okta — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Sign in with Okta, and let it create, update and deactivate people here.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/iam/okta" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/iam/okta" }],
  }),
  component: IamOktaPage,
});

function IamOktaPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Govern & operate"
        title="Access control · Okta"
        description="Set up Okta as the identity provider: people sign in with their work account, and Okta creates, updates and deactivates them here."
      />
      <P>
        Part of the <DocLink to="/docs/iam">Access control</DocLink> guide. One Okta application
        does two jobs, and the first works without the second:
      </P>
      <Table
        headers={["Part", "What it does", "Where in Okta"]}
        rows={[
          [
            "Single sign-on (SAML)",
            "People sign in with their Okta account. An account is made here the first time each one does.",
            "Sign On",
          ],
          [
            "Provisioning (SCIM)",
            "Okta makes the account before the first sign-in, keeps names and addresses in step, deactivates people who leave, and pushes groups.",
            "Provisioning, Push Groups",
          ],
        ]}
      />
      <P>
        The steps and screens below were followed on a real Okta org on 21 December 2026 (Okta
        2026.50), against version 2.2.
      </P>

      <H2 id="okta-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>You are a superadmin here, and can add applications in the Okta admin console.</>,
          <>
            SAML is on. The AWS deployments, the Helm chart on EKS and{" "}
            <C>scripts/setup-selfhosted.sh</C> turn it on; Admin → IAM → SSO says so if it is not.
          </>,
          <>
            This install has its final address. Okta sends people back to it, so a changed address
            means editing the Okta application.
          </>,
          <>
            For provisioning, that address answers on the public internet over HTTPS: Okta calls it
            from its own servers. Sign-in alone goes through each person&apos;s browser, so an
            install on a private network can have it.
          </>,
          <>
            More than one user needs a <DocLink to="/docs/license">licence</DocLink>.
          </>,
        ]}
      />

      <H2 id="okta-sign-in">Sign in with Okta</H2>
      <H3 id="okta-create-app">1. Create the application</H3>
      <P>
        In the Okta admin console, open <strong>Applications → Applications</strong> and choose{" "}
        <strong>Create App Integration</strong>. Pick <strong>SAML 2.0</strong>, then{" "}
        <strong>Next</strong>, and name it <C>AgentSwarms</C>.
      </P>
      <Shot
        src="/docs-shots/iam/okta-create-app.png"
        alt="Okta's Create app integration dialog with four sign-in methods; SAML 2.0 is selected"
        width={780}
        height={450}
        caption="Okta: Create app integration, with SAML 2.0 selected."
      />

      <H3 id="okta-configure-saml">2. Configure SAML</H3>
      <P>
        Admin → IAM → SSO → Add provider → <strong>Okta</strong> shows this install&apos;s two
        addresses with copy buttons. Two more fields have to change from Okta&apos;s defaults.
      </P>
      <Table
        headers={["Field in Okta", "Set it to", "Why"]}
        rows={[
          [
            "Single sign-on URL",
            <C key="acs">https://&lt;your address&gt;/auth/v1/sso/saml/acs</C>,
            "Where Okta sends the person back. Leave “Use this for Recipient URL and Destination URL” ticked.",
          ],
          [
            "Audience URI (SP Entity ID)",
            <C key="aud">https://&lt;your address&gt;/auth/v1/sso/saml/metadata</C>,
            "Who the sign-in is meant for. It must match exactly.",
          ],
          [
            "Name ID format",
            <strong key="f">EmailAddress</strong>,
            "Required. With Okta's default, Unspecified, no email address arrives and every sign-in is refused.",
          ],
          [
            "Application username",
            <strong key="u">Email</strong>,
            "The address the account here is known by. With Okta's default, Okta username, a person whose username is not their email address gets an account under the username.",
          ],
          ["Default RelayState", "Leave empty", "Not used."],
        ]}
      />
      <Shot
        src="/docs-shots/iam/okta-saml-settings.png"
        alt="Okta's SAML Settings: Single sign-on URL ending in /auth/v1/sso/saml/acs, Audience URI ending in /auth/v1/sso/saml/metadata, Name ID format EmailAddress, Application username Email"
        width={720}
        height={540}
        caption="Okta: Configure SAML, filled in for an install at ai.example.com."
      />
      <P>
        <strong>Next</strong>, tick “This is an internal app that we have created”, then{" "}
        <strong>Finish</strong>.
      </P>

      <H3 id="okta-names">3. Send the person&apos;s name</H3>
      <P>
        Okta sends no name unless you add it. On the application&apos;s <strong>Sign On</strong>{" "}
        tab, under <strong>Attribute statements</strong>, choose <strong>Add expression</strong>{" "}
        twice:
      </P>
      <Table
        headers={["Name", "Expression"]}
        rows={[
          [<C key="fn">firstName</C>, <C key="fe">user.profile.firstName</C>],
          [<C key="ln">lastName</C>, <C key="le">user.profile.lastName</C>],
        ]}
      />
      <Shot
        src="/docs-shots/iam/okta-attributes.png"
        alt="Okta's Attribute statements with two expressions: firstName set to user.profile.firstName and lastName set to user.profile.lastName"
        width={720}
        height={416}
        caption="Okta: Sign On → Attribute statements. The names are used as they arrive; without them each person is asked for theirs at the first sign-in."
      />

      <H3 id="okta-assign">4. Assign people</H3>
      <P>
        On <strong>Assignments</strong>, choose <strong>Assign → Assign to People</strong> or{" "}
        <strong>Assign to Groups</strong>. Only the people assigned can sign in; anyone else is told
        so by Okta. If you also mean to push groups, read{" "}
        <DocLink to="/docs/iam/okta" hash="okta-groups">
          Push groups
        </DocLink>{" "}
        first: Okta needs a different group for that.
      </P>

      <H3 id="okta-add-provider">5. Add Okta here</H3>
      <P>
        Still on <strong>Sign On</strong>, copy the <strong>Metadata URL</strong>.
      </P>
      <Shot
        src="/docs-shots/iam/okta-metadata.png"
        alt="Okta's Sign On tab: SAML 2.0, Metadata details, and the Metadata URL with a Copy link under it"
        width={720}
        height={592}
        caption="Okta: Sign On → Metadata details."
      />
      <Steps
        items={[
          {
            title: "Admin → IAM → SSO → Add provider → Okta",
            body: "Paste the Metadata URL, and list the email domains your people sign in with, separated by commas. An address on any other domain is refused, whatever Okta says.",
          },
          {
            title: "Turn on “Show ‘Continue with single sign-on’ on the login page”",
            body: "It is at the top of the same tab.",
          },
          {
            title: "Try it in a private window",
            body: "Continue with single sign-on, enter a work email, sign in at Okta. You land on the dashboard, under your own name.",
          },
        ]}
      />
      <Shot
        src="/docs-shots/iam/okta-provider.png"
        alt="Admin → IAM → SSO → Add provider with Okta chosen: the six steps in Okta's own words, the Single sign-on URL and Audience URI with copy buttons, and the two attribute statements"
        width={512}
        height={766}
        caption="Admin → IAM → SSO → Add provider → Okta. Below: the metadata URL and the email domains."
      />
      <Callout kind="warn" title="Require SSO comes last">
        Turn it on once a sign-in through Okta has worked. From then on a password or social sign-in
        gets no token, and sessions begun with one end within the hour. The root admin keeps its
        password, at <C>/login?native=1</C>, for the day Okta is unreachable. Accounts people signed
        up themselves may be listed under the provider as not linked: review them first, since they
        would have no way in.
      </Callout>

      <H2 id="okta-scim">Create and deactivate people from Okta</H2>
      <Steps
        items={[
          {
            title: "Okta: turn provisioning on",
            body: "On the application's General tab, App Settings → Edit → Provisioning: SCIM → Save. A Provisioning tab appears.",
          },
          {
            title: "Here: mint a token",
            body: "Admin → IAM → SSO → Provisioning (SCIM). Label it, for example “Okta production”, choose Mint token and copy it: it is shown once. The card has the base URL too.",
          },
          {
            title: "Okta: Provisioning → Integration → Edit",
            body: "Fill in the connection as below, choose Test Connector Configuration, then Save.",
          },
        ]}
      />
      <Table
        headers={["Field in Okta", "Set it to"]}
        rows={[
          ["SCIM connector base URL", <C key="b">https://&lt;your address&gt;/api/scim/v2</C>],
          ["Unique identifier field for users", <C key="n">userName</C>],
          [
            "Supported provisioning actions",
            "Push New Users, Push Profile Updates and Push Groups. The two Import actions only let Okta read who is here.",
          ],
          ["Authentication Mode", "HTTP Header"],
          [
            "Authorization",
            <>
              The token, on its own: Okta adds the word <C>Bearer</C>.
            </>,
          ],
        ]}
      />
      <Shot
        src="/docs-shots/iam/okta-scim-connection.png"
        alt="Okta's SCIM Connection: version 2.0, the base URL ending in /api/scim/v2, unique identifier userName, all five provisioning actions ticked, authentication mode HTTP Header with a hidden bearer token"
        width={738}
        height={528}
        caption="Okta: Provisioning → Integration, saved."
      />

      <H3 id="okta-to-app">Turn on what Okta may do</H3>
      <P>
        Okta saves the connection with every action <strong>off</strong>, and says nothing about it.
        On <strong>Provisioning → To App → Edit</strong>, enable <strong>Create Users</strong>,{" "}
        <strong>Update User Attributes</strong> and <strong>Deactivate Users</strong>, then{" "}
        <strong>Save</strong>. Leave <strong>Sync Password</strong> off: this app takes no passwords
        from a provider.
      </P>
      <Shot
        src="/docs-shots/iam/okta-provisioning-to-app.png"
        alt="Okta's Provisioning to App: Create Users, Update User Attributes and Deactivate Users enabled, Sync Password not enabled"
        width={756}
        height={660}
        caption="Okta: Provisioning → To App. The first three on, Sync Password off."
      />
      <P>
        People assigned from now on are created within a few seconds. Those assigned before
        provisioning was on have a red mark on the <strong>Assignments</strong> tab:{" "}
        <strong>Provision User</strong> there sends them too. Someone who already has an account
        here is matched by address, not made twice.
      </P>

      <H2 id="okta-groups">Push groups</H2>
      <P>
        A pushed group is a group in Admin → IAM → Groups, so model rules, grants and budgets on it
        apply to whoever Okta puts in it. On the application&apos;s <strong>Push Groups</strong> tab
        choose <strong>Push Groups → Find groups by name</strong>, pick the group, leave{" "}
        <strong>Create Group</strong> and <strong>Save</strong>.
      </P>
      <Shot
        src="/docs-shots/iam/okta-push-groups.png"
        alt="Okta's Push Groups tab: the group Data team in Okta linked to Data team in AgentSwarms, push status Active"
        width={852}
        height={332}
        caption="Okta: Push Groups. Push now is in the Active menu."
      />
      <Callout kind="warn" title="Do not push the group you assign with">
        Okta does not support one group doing both. When a person leaves such a group, Okta takes
        away the application and updates the group at the same moment, and the group it sends still
        has them in it: they are deactivated here, but stay listed in the group, and would have its
        access again if they were reactivated. Assign the application with one group (or to people
        directly) and push others. If it has happened, <strong>Push now</strong> in the group&apos;s
        Active menu sends the whole list again and removes them.
      </Callout>

      <H2 id="okta-what-happens">What happens here when Okta changes something</H2>
      <Table
        headers={["In Okta", "Here"]}
        rows={[
          [
            "The application is assigned to someone new",
            "An account is made, confirmed, under their name. No invitation is sent, and closed public sign-up does not stop it.",
          ],
          [
            "It is assigned to someone who has an account here",
            "The same account, matched by address. Okta's name replaces the one it had.",
          ],
          [
            "Their name or address changes",
            "The same account follows, and single sign-on opens it under the new address.",
          ],
          [
            "The application is taken away, or the person is deactivated in Okta",
            "The account is deactivated and its sessions end at once: an open tab signs out by itself. What they made stays.",
          ],
          [
            "It is assigned again",
            "The same account works again, with its groups and everything it had.",
          ],
          [
            "Someone joins or leaves a pushed group, or it is renamed",
            "The group here follows within seconds.",
          ],
          [
            "The root admin or another superadmin is deactivated",
            "Refused: they stay active and signed in, so an Okta mistake cannot lock you out. Okta leaves a task under Dashboard → Tasks, and its log has our reason. Demote the account here first.",
          ],
        ]}
      />
      <P>
        Every change is in the audit log under the token&apos;s label, for example{" "}
        <C>scim:Okta production</C>. Okta never deletes an account here; delete one yourself in
        Admin → IAM → Users.
      </P>

      <H2 id="okta-troubleshooting">When something does not work</H2>
      <Table
        headers={["What you see", "What to change"]}
        rows={[
          [
            "“Your organisation's sign-in did not send your email address”",
            "Okta: General → SAML Settings → Edit → Name ID format: EmailAddress.",
          ],
          [
            "Okta says “User is not assigned to this application”",
            "Okta: Assignments. For someone who left, this is right.",
          ],
          [
            "“… is not set up for your email address's domain”",
            "Here: edit the provider and add the domain.",
          ],
          [
            "“An account with this email address already exists here …”",
            "Here: the provider's row says how many accounts are not linked. Review, and link the ones you know.",
          ],
          [
            "People are asked for their name at the first sign-in",
            "Okta: add the two attribute statements.",
          ],
          [
            "Accounts are named after the Okta username, not the email address",
            "Okta: Application username: Email. For people already assigned, then Sign On → Update Now.",
          ],
          [
            "Test Connector Configuration fails",
            "The base URL must answer from the internet, and end in /api/scim/v2. A 401 is the token: it was revoked, or pasted with the word Bearer in front.",
          ],
          [
            "Someone is assigned but has no account here",
            "Okta: Provisioning → To App, all three on. If they were assigned before that, Assignments → Provision User.",
          ],
          [
            "Someone left a group in Okta but is still in it here",
            "The same group assigns and pushes. Push now, then separate the two.",
          ],
          [
            "Sign-ins stopped after Okta's certificate was renewed",
            "Here: edit the provider and paste the new metadata XML, from the Metadata URL.",
          ],
        ]}
      />
      <P>
        Okta keeps its side in <strong>View Logs</strong> on the application, with our answer to
        each call. Ours is in <DocLink to="/docs/analytics">the audit log</DocLink>.
      </P>
      <UL>
        <li>
          <DocLink to="/docs/iam">Access control</DocLink>: groups, model rules and shares for the
          people Okta sends.
        </li>
        <li>
          <DocLink to="/docs/self-hosting/aws">Deploying on AWS</DocLink>: where{" "}
          <C>terraform output single_sign_on</C> gives the two addresses.
        </li>
      </UL>

      <NextPrev current="/docs/iam/okta" />
    </>
  );
}
