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

export const Route = createFileRoute("/docs/iam_/auth0")({
  head: () => ({
    meta: [
      { title: "Access control · Auth0 — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Set up Auth0 as the identity provider: the SAML2 Web App addon, who may sign in, why an unverified email address is refused, and what to do when someone leaves.",
      },
      { property: "og:title", content: "Access control · Auth0 — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Sign in with Auth0: the addon, verified addresses, and who may sign in.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/iam/auth0" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/iam/auth0" }],
  }),
  component: IamAuth0Page,
});

function IamAuth0Page() {
  return (
    <>
      <DocsHeader
        eyebrow="Govern & operate"
        title="Access control · Auth0"
        description="Set up Auth0 as the identity provider: people sign in with the account they have there, and only with an email address Auth0 has verified."
      />
      <P>
        Part of the <DocLink to="/docs/iam">Access control</DocLink> guide. Auth0 signs people in
        over SAML. It does not send people to applications over SCIM, so an account is made here the
        first time each person signs in, and groups are kept here.
      </P>
      <P>
        The steps and screens below were followed on a real Auth0 tenant on 21 December 2026,
        against version 2.2.1.
      </P>

      <H2 id="auth0-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>You are a superadmin here, and an admin of the Auth0 tenant.</>,
          <>
            SAML is on. The AWS deployments, the Helm chart on EKS and{" "}
            <C>scripts/setup-selfhosted.sh</C> turn it on; Admin → IAM → SSO says so if it is not.
          </>,
          <>
            This install has its final address. Auth0 sends people back to it, so a changed address
            means editing the addon. The address may be private: the sign-in goes through each
            person&apos;s browser, and Auth0&apos;s servers never call this app.
          </>,
          <>
            More than one user needs a <DocLink to="/docs/license">licence</DocLink>.
          </>,
        ]}
      />

      <H2 id="auth0-sign-in">Sign in with Auth0</H2>
      <H3 id="auth0-create-app">1. Create the application</H3>
      <P>
        In the Auth0 dashboard, open <strong>Applications → Applications</strong> and choose{" "}
        <strong>Create Application</strong>. Name it <C>AgentSwarms</C>, pick{" "}
        <strong>Regular Web Application</strong>, then <strong>Create</strong>.
      </P>
      <Shot
        src="/docs-shots/iam/auth0-create-app.png"
        alt="Auth0's Create application dialog: the name AgentSwarms, and Regular Web Application chosen among four types"
        width={798}
        height={786}
        caption="Auth0: Create application, with Regular Web Application chosen."
      />

      <H3 id="auth0-addon">2. Turn on the SAML addon</H3>
      <P>
        On the application&apos;s <strong>Addons</strong> tab, choose <strong>SAML2 Web App</strong>
        .
      </P>
      <Shot
        src="/docs-shots/iam/auth0-addons.png"
        alt="The Addons tab of the application in Auth0, with SAML2 Web App on and WS-Fed off"
        width={720}
        height={256}
        caption="Auth0: Addons. The switch turns green once the addon is enabled."
      />
      <P>
        In its <strong>Settings</strong>, <strong>Application Callback URL</strong> is the only
        thing to fill in:
      </P>
      <Table
        headers={["Field in Auth0", "Set it to", "Why"]}
        rows={[
          [
            "Application Callback URL",
            <C key="acs">https://&lt;your address&gt;/auth/v1/sso/saml/acs</C>,
            "Where Auth0 sends the person back. Admin → IAM → SSO → Add provider → Auth0 shows this install's own, with a copy button.",
          ],
          [
            "Settings (the code box)",
            "Leave it as it is",
            "Auth0 takes the audience from this app's request, and its default attributes carry the email address, the name and whether the address is verified.",
          ],
        ]}
      />
      <Shot
        src="/docs-shots/iam/auth0-settings.png"
        alt="The SAML2 Web App addon's Settings tab: Application Callback URL ending in /auth/v1/sso/saml/acs, and the settings code box left as Auth0 fills it"
        width={636}
        height={658}
        caption="Auth0: the addon's settings, for an install at ai.example.com. Enable is at the bottom of the same window."
      />
      <P>
        Scroll to the bottom and choose <strong>Enable</strong>.
      </P>

      <H3 id="auth0-metadata">3. Copy the metadata address</H3>
      <P>
        On the addon&apos;s <strong>Usage</strong> tab, copy the link address of{" "}
        <strong>Download</strong> beside <strong>Identity Provider Metadata</strong> (right-click →
        Copy link address). It looks like{" "}
        <C>https://&lt;tenant&gt;.eu.auth0.com/samlp/metadata/&lt;client-id&gt;</C>.
      </P>
      <Shot
        src="/docs-shots/iam/auth0-usage.png"
        alt="The SAML2 Web App addon's Usage tab, listing the issuer, certificate, login URL and an Identity Provider Metadata download link"
        width={636}
        height={570}
        caption="Auth0: the addon's Usage tab."
      />

      <H3 id="auth0-add-provider">4. Add Auth0 here</H3>
      <Steps
        items={[
          {
            title: "Admin → IAM → SSO → Add provider → Auth0",
            body: "Paste the metadata address, and list the email domains your people sign in with, separated by commas. An address on any other domain is refused, whatever Auth0 says.",
          },
          {
            title: "Turn on “Show ‘Continue with single sign-on’ on the login page”",
            body: "It is at the top of the same tab.",
          },
          {
            title: "Try it in a private window",
            body: "Continue with single sign-on, enter a work email, sign in at Auth0. You land on the dashboard, under your own name.",
          },
        ]}
      />
      <Shot
        src="/docs-shots/iam/auth0-provider.png"
        alt="Admin → IAM → SSO → Add provider with Auth0 chosen: four steps in Auth0's own words and the Application Callback URL with a copy button"
        width={512}
        height={740}
        caption="Admin → IAM → SSO → Add provider → Auth0. Below: the email domains."
      />
      <Callout kind="warn" title="Require SSO comes last">
        Turn it on once a sign-in through Auth0 has worked. From then on a password or social
        sign-in here gets no token, and sessions begun with one end within the hour. The root admin
        keeps its password, at <C>/login?native=1</C>, for the day Auth0 is unreachable.
      </Callout>

      <H2 id="auth0-who">Decide who may sign in</H2>
      <P>
        Auth0 was made for the public as much as for staff, and its defaults show it: anyone may
        make themselves an account in a new tenant&apos;s database, and every account in a
        connection the application uses may sign in to it. Nothing has to be assigned. Three things
        keep strangers out.
      </P>
      <H3 id="auth0-sign-ups">Turn off sign-ups at Auth0</H3>
      <P>
        <strong>Authentication → Database</strong>, your connection,{" "}
        <strong>Disable Sign Ups</strong>. People are then made in the dashboard or by your own
        tools.
      </P>
      <Shot
        src="/docs-shots/iam/auth0-sign-ups.png"
        alt="The Disable Sign Ups switch in the settings of an Auth0 database connection, off as Auth0 ships it"
        width={846}
        height={178}
        caption="Auth0: off, as a new tenant has it. Turn it on."
      />
      <H3 id="auth0-connections">Leave on only the connections you mean</H3>
      <P>
        The application&apos;s <strong>Connections</strong> tab lists where its people may come
        from. A new application in a new tenant starts with the database and Google. Turn off what
        your people do not use.
      </P>
      <H3 id="auth0-verified">Only a verified address opens an account</H3>
      <P>
        An account here is known by its email address, so an address nobody has proved must not open
        one. Auth0 says with every sign-in whether it has verified the person&apos;s address. When
        it says no, the sign-in is refused, and the person is told why:
      </P>
      <Shot
        src="/docs-shots/iam/auth0-refused.png"
        alt="The sign-in page saying: Your sign-in provider says your email address is not verified, so you were not signed in. Open the verification email it sent you, or ask your administrator to verify the address there, then try again."
        width={388}
        height={228}
        caption="Refused: Auth0 said the address is not verified."
      />
      <Table
        headers={["Where the person comes from", "How their address becomes verified"]}
        rows={[
          [
            "Auth0's own database",
            "They open the link in Auth0's verification email. Or, for someone you know: User Management → Users → the person → Edit under their email → Set email as verified.",
          ],
          ["Google and other social sign-ins", "The provider says so. Nothing to do."],
          [
            "Microsoft Entra ID or AD FS, connected to Auth0",
            "Auth0 calls every such address unverified unless told otherwise. In the connection's settings, set Email Verification to always set it to true. Do that only for a directory you run.",
          ],
        ]}
      />
      <Shot
        src="/docs-shots/iam/auth0-unverified.png"
        alt="A person's details in Auth0: the email address with an UNVERIFIED mark and an Edit link"
        width={650}
        height={130}
        caption="Auth0: a person whose address is not verified."
      />
      <Shot
        src="/docs-shots/iam/auth0-verify.png"
        alt="Auth0's Edit Email dialog with a Set email as verified link under the address"
        width={640}
        height={246}
        caption="Auth0: Edit → Set email as verified."
      />
      <Callout kind="warn" title="If you used Auth0 with version 2.2 or earlier">
        Those versions did not read what Auth0 says about the address: someone who signed themselves
        up at your Auth0 with a colleague&apos;s address, on one of your domains, was signed in to
        that colleague&apos;s account. Upgrade, apply the migrations, and look in Auth0 for people
        marked <strong>Unverified</strong> on your domains. A sign-in like that is refused from then
        on. To end the sessions of an account it may have reached, ban it in Admin → IAM → Users and
        unban it.
      </Callout>

      <H2 id="auth0-what-happens">What happens here when something changes at Auth0</H2>
      <Table
        headers={["At Auth0", "Here"]}
        rows={[
          [
            "Someone signs in for the first time",
            "An account is made, under their Auth0 name. Closed public sign-up does not stop it; a missing seat does.",
          ],
          [
            "Someone signs in whose address has an account here",
            "The same account opens, if an admin made it or its address was confirmed. It keeps the name it had.",
          ],
          ["Their address becomes verified", "The next sign-in works. Nothing to do here."],
          [
            "They are blocked or deleted",
            "They cannot sign in again. A session they have here goes on until it ends, because Auth0 tells applications nothing: ban them in Admin → IAM → Users too, which ends it at once.",
          ],
          [
            "They join or leave an Auth0 role or organisation",
            "Nothing. Groups are kept in Admin → IAM → Groups.",
          ],
        ]}
      />

      <H2 id="auth0-troubleshooting">When something does not work</H2>
      <Table
        headers={["What you see", "What to change"]}
        rows={[
          [
            "“Your sign-in provider says your email address is not verified”",
            <>
              Auth0: verify the address, or the connection&apos;s Email Verification setting. See{" "}
              <DocLink key="v" to="/docs/iam/auth0" hash="auth0-verified">
                above
              </DocLink>
              .
            </>,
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
            "“Signing in took too long, so it was stopped”",
            "Try again. A sign-in has ten minutes at the provider, two on an install whose Auth service is not set up by us; signing up there and finding a verification email can take longer.",
          ],
          [
            "Auth0 says the callback URL is wrong, or the person lands on an empty page",
            "Auth0: Addons → SAML2 Web App → Settings. The address must end in /auth/v1/sso/saml/acs, with nothing after it.",
          ],
          [
            "Auth0 says “Wrong email or password”",
            "The person has no account in that Auth0 connection. Make one there: an account here is not one there.",
          ],
          [
            "Sign-ins stopped after Auth0's signing certificate was rotated",
            "Here: edit the provider and give it the new metadata, from the same address.",
          ],
        ]}
      />
      <P>
        Auth0 keeps its side in its <strong>Logs</strong> page, under Monitoring. Ours is in{" "}
        <DocLink to="/docs/analytics">the audit log</DocLink>.
      </P>
      <UL>
        <li>
          <DocLink to="/docs/iam">Access control</DocLink>: groups, model rules and shares for the
          people who sign in.
        </li>
        <li>
          <DocLink to="/docs/iam/active-directory">Active Directory and LDAP</DocLink>: when Auth0,
          or another provider, stands in front of a directory of your own.
        </li>
      </UL>

      <NextPrev current="/docs/iam/auth0" />
    </>
  );
}
