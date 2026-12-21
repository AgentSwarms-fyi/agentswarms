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

export const Route = createFileRoute("/docs/iam_/active-directory")({
  head: () => ({
    meta: [
      { title: "Access control · Active Directory & LDAP — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Sign in with Windows passwords from Active Directory, or any LDAP directory: which provider to put in front of it, how to set one up on your own servers, and how leavers, groups and people without an email address behave.",
      },
      {
        property: "og:title",
        content: "Access control · Active Directory & LDAP — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "People sign in with their Windows password, and the directory decides who.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/iam/active-directory" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/iam/active-directory" }],
  }),
  component: IamActiveDirectoryPage,
});

function IamActiveDirectoryPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Govern & operate"
        title="Access control · Active Directory & LDAP"
        description="People sign in with their Windows password, and your directory decides who works here. An identity provider stands between the two."
      />
      <P>
        Part of the <DocLink to="/docs/iam">Access control</DocLink> guide. Active Directory and
        LDAP servers speak LDAP; this app speaks SAML for signing in and SCIM for making accounts.
        It never sees a directory password and holds no directory connection. What joins them is an
        identity provider that reads the directory, and you may have one already.
      </P>

      <H2 id="ad-which">Choose what stands in front</H2>
      <Table
        headers={["If you have", "Use", "Signing in", "Accounts and groups"]}
        rows={[
          [
            "Microsoft 365, with Active Directory synced to it",
            "Microsoft Entra ID",
            "Yes",
            "Yes, by SCIM",
          ],
          [
            "Okta, with its Active Directory agent",
            <DocLink key="o" to="/docs/iam/okta">
              Okta
            </DocLink>,
            "Yes",
            "Yes, by SCIM",
          ],
          [
            "Auth0, with its AD/LDAP connector",
            <DocLink key="a" to="/docs/iam/auth0">
              Auth0
            </DocLink>,
            "Yes",
            "No: accounts are made at the first sign-in",
          ],
          [
            "Windows Server only",
            <DocLink key="f" to="/docs/iam/active-directory" hash="ad-fs">
              AD FS
            </DocLink>,
            "Yes",
            "No: accounts are made at the first sign-in",
          ],
          [
            "None of these, or everything must stay on your own network",
            <DocLink key="s" to="/docs/iam/active-directory" hash="ad-authentik">
              A provider you run yourself
            </DocLink>,
            "Yes",
            "Yes, by SCIM",
          ],
        ]}
      />
      <Callout kind="info" title="What this page was tested with">
        On 21 December 2026, against version 2.2.1: a Samba 4 domain controller, which speaks Active
        Directory&apos;s own protocols, and an OpenLDAP 2.6 server, both read by authentik 2026.11,
        an open-source identity provider. Windows Server, AD FS and Microsoft Entra ID were not at
        hand. For Entra ID, the SCIM checks Microsoft publishes were run against this app and pass.
      </Callout>

      <H2 id="ad-authentik">A provider you run yourself</H2>
      <P>
        The steps below use authentik. Another provider that reads LDAP and speaks SAML and SCIM is
        set up the same way: the words on its screens differ, the values do not.
      </P>
      <Prereqs
        items={[
          <>You are a superadmin here, and an admin of the identity provider.</>,
          <>
            SAML is on. The AWS deployments, the Helm chart on EKS and{" "}
            <C>scripts/setup-selfhosted.sh</C> turn it on; Admin → IAM → SSO says so if it is not.
          </>,
          <>
            The provider reaches a domain controller on port 636 (LDAPS), and this app over HTTPS.
            None of it has to be on the internet.
          </>,
          <>
            A user in the directory for the provider to read it with. An ordinary user is enough:
            give it no groups and a password that does not expire.
          </>,
          <>
            Everyone who is to sign in has an email address in the directory. See{" "}
            <DocLink to="/docs/iam/active-directory" hash="ad-particulars">
              below
            </DocLink>{" "}
            for those who do not.
          </>,
        ]}
      />

      <H3 id="ad-read">1. Read the directory</H3>
      <P>
        In authentik:{" "}
        <strong>Directory → Federation and Social login → New Source → LDAP Source</strong>.
      </P>
      <Table
        headers={["Field", "Active Directory", "OpenLDAP and others"]}
        rows={[
          [
            "Server URI",
            <C key="1">ldaps://dc1.corp.example.com</C>,
            <C key="2">ldaps://ldap.example.com</C>,
          ],
          [
            "TLS Verification Certificate",
            "The certificate authority that signed the domain controller's certificate. Left empty, any server that answers at that address is believed.",
            "The same",
          ],
          [
            "Bind CN",
            <C key="3">svc-reader@corp.example.com</C>,
            <C key="4">cn=reader,dc=example,dc=com</C>,
          ],
          ["Base DN", <C key="5">DC=corp,DC=example,DC=com</C>, <C key="6">dc=example,dc=com</C>],
          [
            "User Property Mappings",
            "The Default and Active Directory ones",
            "The Default and OpenLDAP ones",
          ],
          [
            "Group Property Mappings",
            "LDAP Mapping: Name",
            "OpenLDAP Mapping: cn. With the other one every group is skipped.",
          ],
          [
            "User object filter",
            <C key="7">
              (&amp;(objectClass=user)(!(objectClass=computer))(!(isCriticalSystemObject=TRUE)))
            </C>,
            <C key="8">(objectClass=inetOrgPerson)</C>,
          ],
          [
            "Group object filter",
            <C key="9">(&amp;(objectClass=group)(!(isCriticalSystemObject=TRUE)))</C>,
            <C key="10">(objectClass=groupOfNames)</C>,
          ],
          ["Object uniqueness field", <C key="11">objectSid</C>, <C key="12">entryUUID</C>],
        ]}
      />
      <Shot
        src="/docs-shots/iam/ad-ldap-connection.png"
        alt="authentik's LDAP source: server ldaps://dc1.corp.test, a simple bind as svc-reader@corp.test, and base DN DC=corp,DC=test"
        width={800}
        height={834}
        caption="authentik: the connection to the domain controller."
      />
      <Shot
        src="/docs-shots/iam/ad-ldap-filters.png"
        alt="authentik's LDAP source, Additional settings: filters that leave out computers and Windows' own users and groups, and membership read from the member attribute"
        width={800}
        height={834}
        caption="authentik: which users and groups are read. The filters leave out computers and Windows' own accounts."
      />
      <P>
        Save, then open the source. Its <strong>Sync status</strong> says when it last read the
        directory, and the row under <strong>Schedule</strong> has a button that reads it now. The
        people are in <strong>Directory → Users</strong> a moment later. By itself it reads every
        two hours.
      </P>
      <Callout kind="warn" title="Two hours is how long a leaver can stay">
        Someone disabled in the directory cannot sign in again from that moment, since the domain
        controller checks the password. A session they already have here lasts until the next sync
        tells this app. When it cannot wait, run the sync, or ban them in Admin → IAM → Users.
      </Callout>

      <H3 id="ad-saml">2. Make the application</H3>
      <P>
        <strong>Applications → Applications → New Application → with New Provider…</strong>: name it{" "}
        <C>AgentSwarms</C>, choose <strong>SAML Provider</strong>, and copy the two addresses from
        Admin → IAM → SSO.
      </P>
      <Table
        headers={["Field in authentik", "Set it to"]}
        rows={[
          ["ACS URL", <C key="a">https://&lt;your address&gt;/auth/v1/sso/saml/acs</C>],
          ["Audience", <C key="b">https://&lt;your address&gt;/auth/v1/sso/saml/metadata</C>],
          ["Signing Certificate", "authentik's own, or one of yours, with Sign assertions on"],
          [
            "Property mappings",
            "Leave the default ones. The email address and the name are read from them.",
          ],
        ]}
      />
      <Shot
        src="/docs-shots/iam/ad-saml.png"
        alt="authentik's SAML provider: ACS URL ending in /auth/v1/sso/saml/acs and Audience ending in /auth/v1/sso/saml/metadata"
        width={800}
        height={678}
        caption="authentik: the SAML provider, for an install at ai.example.com."
      />

      <H3 id="ad-add-provider">3. Add it here</H3>
      <Steps
        items={[
          {
            title: "authentik: open the provider, and Download its metadata",
            body: "It is under Related objects on the provider's page.",
          },
          {
            title: "Here: Admin → IAM → SSO → Add provider → Entra ID, Google or another",
            body: "Choose Paste metadata XML and paste the file. An address works too, if this install can reach the provider over HTTPS. List your email domains: the part after the @ in people's email addresses, which need not be the Windows domain.",
          },
          {
            title: "Turn on “Show ‘Continue with single sign-on’ on the login page”",
            body: "It is at the top of the same tab.",
          },
          {
            title: "Try it in a private window",
            body: "Continue with single sign-on, enter the work email, then sign in as you do to Windows. You land on the dashboard. Somebody who has no account yet gets one, and is shown their name to confirm.",
          },
        ]}
      />
      <Shot
        src="/docs-shots/iam/ad-metadata.png"
        alt="Related objects on authentik's provider page: Metadata with Download and Copy download URL"
        width={838}
        height={160}
        caption="authentik: the provider's metadata."
      />

      <H3 id="ad-scim">4. Let the directory make and close accounts</H3>
      <P>
        Without this, people get an account at their first sign-in and leavers have to be banned
        here by hand. With it, the directory decides both.
      </P>
      <Steps
        items={[
          {
            title: "Here: mint a token",
            body: "Admin → IAM → SSO → Provisioning (SCIM). Label it, for example “authentik”, choose Mint token and copy it: it is shown once.",
          },
          {
            title: "authentik: Applications → Providers → New Provider → SCIM Provider",
            body: "URL: https://<your address>/api/scim/v2. Authentication mode Token, with the token pasted on its own. Leave Compatibility Mode at Default.",
          },
          {
            title: "authentik: give it to the application",
            body: "Edit the AgentSwarms application and choose the SCIM provider under Backchannel Providers. The first sync starts.",
          },
        ]}
      />
      <Shot
        src="/docs-shots/iam/ad-scim.png"
        alt="authentik's SCIM provider: URL ending in /api/scim/v2, certificate verification on, authentication mode Token with a hidden token"
        width={800}
        height={734}
        caption="authentik: the SCIM provider."
      />

      <H3 id="ad-who">5. Choose who and which groups</H3>
      <P>
        Do this before the first sync if you can. By default authentik sends everybody it knows, and
        every group, down to Windows&apos; own <C>DnsAdmins</C>.
      </P>
      <Table
        headers={["To choose", "Where in authentik"]}
        rows={[
          [
            "Who may use this app, and so who is sent",
            "The application → Policy / Group / User Bindings → Create or bind…, and choose a group. With no binding, everybody.",
          ],
          [
            "Which groups are sent",
            "The SCIM provider → Edit → Group Filter. With none selected, all of them.",
          ],
        ]}
      />
      <Shot
        src="/docs-shots/iam/ad-scim-groups.png"
        alt="The Group Filter of authentik's SCIM provider: Data team, Engineering and Platform moved to Selected Groups; DnsAdmins and authentik's own groups left out"
        width={800}
        height={508}
        caption="authentik: only the selected groups are sent."
      />
      <Callout kind="warn" title="Narrowing it later takes away what was there">
        A group you stop sending is deleted here, with the model rules, shares and budgets made on
        it: there is no recovering those. A person who loses the application is deleted here too;
        their account and work are kept for the recovery window (30 days unless changed), under
        Admin → IAM → Users → Recover, and come back by themselves if the provider sends the person
        again.
      </Callout>

      <H2 id="ad-particulars">How a directory shows up here</H2>
      <Table
        headers={["In the directory", "Here"]}
        rows={[
          [
            "A person is added",
            "An account is made at the next sync, under their name. No mail is sent.",
          ],
          [
            "The sign-in name is not the email address (ada.lopez, ada@example.com)",
            "Fine. The account is known by the email address; the person types the Windows name at the provider.",
          ],
          [
            "A person has no email address",
            "No account. Service desks and shop floors often have such users: give them an address, or an account made by hand here.",
          ],
          [
            "A name or an email address changes",
            "The same account follows, and single sign-on opens it under the new address.",
          ],
          ["Someone is put in a group, or taken out", "The group here follows at the next sync."],
          [
            "A group is inside another group",
            "Only direct members count. Someone who is in Platform, and Platform in Engineering, is in Platform here and not in Engineering. Make rules on the group people are in.",
          ],
          [
            "An account is disabled",
            "Deactivated here, and signed out everywhere, seconds after the sync. Enabled again, it is the same account with its groups and work.",
          ],
          [
            "An account is deleted, not disabled",
            "Nothing by itself. The person cannot sign in again, but the account here stays active and a session goes on. authentik sends no word of it, even with Delete Not Found Objects on. Disable leavers, let it sync, and delete them later; or ban them here.",
          ],
          [
            "A password is changed",
            "Nothing changes here. Active Directory itself goes on accepting the old password for up to an hour, a Windows default. To shut somebody out now, disable the account.",
          ],
          [
            "The person is the root admin or another superadmin here",
            "Never deactivated or deleted by the directory. Demote the account here first.",
          ],
        ]}
      />
      <Shot
        src="/docs-shots/iam/ad-users.png"
        alt="Admin → IAM → Users listing people from the directory with their groups, one banned because the directory disabled them, and two deleted by scim:authentik and recoverable until a date"
        width={990}
        height={394}
        caption="Admin → IAM → Users: people and groups from the directory. Dan was disabled there. Eve lost the application at the provider, and can be recovered."
      />

      <H2 id="ad-fs">AD FS</H2>
      <P>
        Active Directory Federation Services is a role of Windows Server that signs people in over
        SAML. It has no SCIM, so leavers have to be banned here. These settings follow
        Microsoft&apos;s documentation and were not tried by us:
      </P>
      <Steps
        items={[
          {
            title: "AD FS Management → Relying Party Trusts → Add Relying Party Trust",
            body: "Claims aware, then Import data about the relying party: https://<your address>/auth/v1/sso/saml/metadata. Or enter by hand: SAML 2.0 SSO service URL = the ACS URL, identifier = the audience.",
          },
          {
            title: "Edit Claim Issuance Policy → Add Rule → Send LDAP Attributes as Claims",
            body: "Attribute store Active Directory. E-Mail-Addresses → E-Mail Address, Given-Name → Given Name, Surname → Surname.",
          },
          {
            title: "Add Rule → Transform an Incoming Claim",
            body: "Incoming E-Mail Address, outgoing Name ID, format Email. Without a Name ID a sign-in is refused.",
          },
          {
            title: "Here: Add provider → Entra ID, Google or another",
            body: "Metadata address: https://<your AD FS server>/FederationMetadata/2007-06/FederationMetadata.xml, or paste the file if this install cannot reach the server.",
          },
        ]}
      />

      <H2 id="ad-troubleshooting">When something does not work</H2>
      <Table
        headers={["What you see", "What to change"]}
        rows={[
          [
            "The provider cannot connect: “strong(er) authentication required”",
            "The domain controller refuses a password sent in the clear, as it should. Use ldaps://, or StartTLS.",
          ],
          [
            "OpenLDAP groups do not arrive; authentik logs “Name was not set by propertymappings”",
            "authentik: the source's Group Property Mappings must be the OpenLDAP one, cn.",
          ],
          [
            "authentik logs “userName (or a primary email) must be an email address”",
            "Our answer for someone without an email address in the directory. Add one, or leave them out with the user filter or a binding.",
          ],
          [
            "“… is not set up for your email address's domain”",
            "Here: edit the provider and add the domain of the email address, not of Windows.",
          ],
          [
            "“Invalid password” at the provider, and the password is right",
            "The account is disabled or locked in the directory.",
          ],
          [
            "“Signing in took too long, so it was stopped”",
            "Try again. A sign-in has ten minutes at the provider, two on an install whose Auth service is not set up by us.",
          ],
          [
            "Someone vanished from Admin → IAM → Users, or is listed as Deleted",
            "They lost the application at the provider: check its bindings. Give it back there, or Recover here.",
          ],
          [
            "Changes take hours to arrive",
            "The provider reads the directory every two hours. Run the source's schedule by hand to see one now.",
          ],
        ]}
      />
      <UL>
        <li>
          <DocLink to="/docs/iam">Access control</DocLink>: what groups from the directory can be
          given here.
        </li>
        <li>
          <DocLink to="/docs/iam/okta">Okta</DocLink> and{" "}
          <DocLink to="/docs/iam/auth0">Auth0</DocLink>: the same, screen by screen, when one of
          them reads your directory.
        </li>
        <li>
          <DocLink to="/docs/self-hosting/aws">Deploying on AWS</DocLink>: where{" "}
          <C>terraform output single_sign_on</C> gives the two addresses.
        </li>
      </UL>

      <NextPrev current="/docs/iam/active-directory" />
    </>
  );
}
