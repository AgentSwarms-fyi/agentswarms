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
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/secrets")({
  head: () => ({
    meta: [
      { title: "Secrets — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Store credentials once, reference them everywhere, rotate them in one place — and keep them out of prompts and connector forms.",
      },
      { property: "og:title", content: "Secrets — AgentSwarms Documentation" },
      { property: "og:description", content: "One place for credentials, referenced everywhere." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/secrets" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/secrets" }],
  }),
  component: SecretsPage,
});

function SecretsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Integrate & ship"
        title="Secrets"
        description="A vault for the credentials the platform uses on your behalf. Store once, reference by name, rotate in one place."
      />

      <P>
        Open <strong>Integrations → Secrets</strong>. Anywhere a credential is needed — a warehouse
        connection, a provider key, an MCP token — you can reference a secret instead of typing the
        value in.
      </P>

      <Callout kind="why">
        The problem isn't storing a key; it's the <em>copies</em>. Paste a warehouse password into
        four connectors and rotation means finding all four, one of which someone set up last year
        and forgot. A reference means the value exists once and every consumer follows it.
      </Callout>

      <Shot
        src="/docs-shots/secrets/list.png"
        alt="The Secrets page: Your secrets, how sharing works, how a field stores the reference {{secret:NAME}} rather than the value, and the New secret button"
        width={784}
        height={358}
        caption="Integrations → Secrets. A value is encrypted and never shown again; every form that uses it stores the reference."
      />

      <H2 id="secrets-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            The credential itself — a password, an API key or a token — from the system it unlocks.
            Prefer a read-only or narrowly scoped one: whatever the secret can do, every agent and
            connection that references it can do.
          </>,
          <>
            Nothing to set up first: every signed-in person has their own secrets, private to them.
          </>,
          <>
            To let a colleague or a group use one without seeing its value, an administrator (see{" "}
            <a href="#access">Access</a>).
          </>,
        ]}
      />

      <H2 id="using">Creating and referencing</H2>
      <Steps
        items={[
          {
            title: "Create the secret",
            body: (
              <>
                Give it a clear name — <C>snowflake_analytics_ro</C> beats <C>key2</C>. Values are
                encrypted at rest with authenticated encryption and are never returned to the
                browser after saving.
              </>
            ),
          },
          {
            title: "Reference it",
            body: "In a connector or provider form, choose the secret instead of pasting a value. The reference is stored, not the credential.",
          },
          {
            title: "Rotate in place",
            body: "Update the value here and every consumer picks it up on its next call. No redeploy, no hunting.",
          },
        ]}
      />

      <H3 id="secret-fields">Every field on a secret</H3>
      <P>
        The <strong>New secret</strong> dialog, from the Secrets page or from{" "}
        <strong>New secret</strong> beside any field that takes one.
      </P>
      <FieldList
        items={[
          {
            name: "Name",
            required: true,
            body: "How forms list it and how a reference names it. See the rules below.",
            limits: "A letter, then letters, digits and underscores; up to 64 characters.",
            example: <C>SNOWFLAKE_PROD_TOKEN</C>,
          },
          {
            name: "Description",
            body: "What it is for, for you and anyone it is shared with.",
            limits: "Up to 300 characters.",
          },
          {
            name: "Value",
            required: true,
            body: "The key, token or password. Encrypted on save; it can be replaced later, never viewed.",
            limits: "Up to 20,000 characters.",
          },
          {
            name: "Allowed hosts (for people it is shared with)",
            body: (
              <>
                One host per line. Someone the secret is shared with can send it only to these, and
                only as a credential. Your own use is never limited. <C>*.example.com</C> matches
                every name under example.com, not example.com itself; a pasted URL keeps its host. A
                field that creates a secret fills in where it sends it.
              </>
            ),
            default: "Empty: only you can use it",
            limits: "Up to 50 hosts.",
            example: <C>acme.snowflakecomputing.com</C>,
          },
        ]}
      />

      <H3 id="naming">Name rules</H3>
      <P>
        Names are validated by the database, so an invalid one fails at save rather than silently
        never matching:
      </P>
      <Table
        headers={["Rule", "Detail"]}
        rows={[
          ["Pattern", <C key="a">^[A-Za-z][A-Za-z0-9_]*$</C>],
          ["Must start with", "A letter"],
          ["May contain", "Letters, digits and underscores — no hyphens, spaces or dots"],
          ["Max length", "64 characters"],
        ]}
      />
      <Table
        headers={["Valid", "Invalid", "Why"]}
        rows={[
          [
            <C key="a">SNOWFLAKE_ANALYTICS_RO</C>,
            <C key="b">snowflake-analytics-ro</C>,
            "Hyphens are not allowed",
          ],
          [
            <C key="c">stripe_live_key</C>,
            <C key="d">2captcha_key</C>,
            "Cannot start with a digit",
          ],
          [<C key="e">jiraToken</C>, <C key="f">jira token</C>, "No spaces"],
        ]}
      />

      <H2 id="referencing">Referencing a secret by name</H2>
      <P>
        Beyond connector forms, the reference syntax works wherever the server resolves it — most
        visibly on a <DocLink to="/docs/swarms">swarm</DocLink> HTTP node:
      </P>
      <Code lang="HTTP node header">{`Authorization: Bearer {{secret:SUPPORT_API_TOKEN}}`}</Code>
      <Callout kind="why">
        <C>{"{{secret:NAME}}"}</C> is deliberately left unresolved by the client-side template
        engine and substituted on the server at call time. That is what lets a swarm authenticate to
        a third-party API without the credential ever being sent to the browser or visible on the
        canvas — so someone who can edit the graph still cannot read the value.
      </Callout>

      <H3 id="where-refs-resolve">Exactly which fields resolve</H3>
      <P>
        Worth being precise about, because a reference written anywhere else is passed through as
        the literal text <C>{"{{secret:NAME}}"}</C> — which usually surfaces as an authentication
        failure from the far end rather than as an error here.
      </P>
      <Table
        headers={["Surface", "Fields resolved"]}
        rows={[
          [
            <>
              Swarm <strong>HTTP node</strong>
            </>,
            "The URL, every header VALUE, and the request body. Header names are not templated.",
          ],
          [
            <>
              Swarm <strong>A2A remote-agent node</strong>
            </>,
            "The auth header value — but only a secret you own (see below; you also supply the endpoint). The endpoint URL is not templated.",
          ],
          [
            <>
              <DocLink key="d" to="/docs/data">
                Warehouse and database connections
              </DocLink>
            </>,
            "Every string field of the connection config.",
          ],
          [
            "Integration credentials",
            "Every string field of the integration config — search providers, object stores, automation tools.",
          ],
          [
            "Agent and swarm web tools",
            "The API key of Brave, Tavily, SerpAPI, Firecrawl (custom key) or ScrapingBee, as whoever runs the agent, toward that provider's own API — so someone using a shared agent needs that secret shared with them.",
          ],
          [
            "MCP servers",
            "The bearer token, as the server's owner, toward the server's own endpoint.",
          ],
          [
            "Git version control",
            "The access token (BI export and notebook commits), toward api.github.com or the GitLab host you set.",
          ],
          [
            "Slack and Teams",
            "The bot token toward slack.com and the Teams client secret toward Microsoft's sign-in host. A Slack signing secret is never sent anywhere, so it takes only a secret you own.",
          ],
          [
            <>
              <DocLink key="k" to="/docs/knowledge">
                Knowledge-base connectors
              </DocLink>
            </>,
            "Every credential, as the source's owner, at sync time — toward the provider's API, or Confluence's own site.",
          ],
          [
            "App sources (Stripe, Jira, Salesforce…)",
            "Every credential field, as the source's owner — toward the provider's API, or the instance the source names. Its settings take only a secret you own, because they decide that host.",
          ],
          [
            "Bedrock, Vertex, Azure OpenAI, OCI and Claude Platform on AWS",
            "Every credential, as the credential's owner, toward the endpoint the call uses (and Google's token server for Vertex).",
          ],
          [
            <>
              <DocLink key="m" to="/docs/mcp">
                MCP Builder
              </DocLink>{" "}
              environment bindings
            </>,
            <>
              The value side of <C key="e">ENV_NAME={"{{secret:NAME}}"}</C>, resolved when the
              container starts.
            </>,
          ],
        ]}
      />
      <P>
        Whitespace inside the braces is tolerated — <C>{"{{ secret:NAME }}"}</C> resolves the same
        way. The name inside a reference must satisfy the same pattern as a stored name, so a secret
        that could not be saved could not have been referenced either.
      </P>

      <H3 id="resolution-failures">When a reference cannot be resolved</H3>
      <P>
        On a swarm HTTP or A2A node, a connection or an integration it fails loudly: a missing
        secret, one you have not been granted, or a shared one its owner has not allowed toward that
        host stops the call with an explicit error naming the secret (and, for the last, the host
        and the hosts it may go to). It is never quietly replaced with an empty string, which would
        turn a credential problem into an unauthenticated request that some APIs answer with a{" "}
        <C>200</C> and an empty result.
      </P>
      <Callout kind="warn" title="MCP environment bindings are the exception">
        A binding whose secret is missing or revoked is <em>skipped</em> rather than raised, so the
        container starts with that variable simply absent — and code written the idiomatic way,{" "}
        <C>os.environ.get("API_TOKEN", "")</C>, then sends an empty token. The failure surfaces as
        the remote API rejecting the call, one layer away from the cause. If a built server starts
        failing to authenticate after a rotation, check that the binding still names a secret you{" "}
        <em>own</em> — a binding resolves only your own secrets, never one merely shared with you
        (see below), because your server's own code can read its environment.
      </Callout>
      <Callout kind="warn" title="Your own secret wins, and two shared ones collide">
        Names are resolved per user, in this order: a secret you own with that name is used first;
        otherwise a secret shared with you, where it is allowed to go (below). If{" "}
        <em>two different</em> shared secrets both carry the name, the call fails as ambiguous
        rather than picking one.
        <br />
        <br />
        This is the practical argument for qualifying names in a shared workspace —{" "}
        <C>BILLING_STRIPE_KEY</C> and <C>SUPPORT_STRIPE_KEY</C> rather than two <C>STRIPE_KEY</C>{" "}
        entries in different people's vaults. It also means a colleague can override a shared secret
        for themselves simply by owning one of the same name, which is useful deliberately and
        surprising accidentally.
      </Callout>
      <H3 id="shared-hosts">Where a shared secret may go</H3>
      <P>
        Sharing is meant to let a colleague <em>use</em> a secret without <em>seeing</em> it. That
        holds only while they cannot choose where the value goes, and in every config they write
        they do choose it: a base URL, a host, an endpoint. Aimed at their own server, the value
        would arrive there in the clear. So the secret&apos;s owner lists the hosts it may be sent
        to, under <strong>Secrets → edit → Allowed hosts</strong>, and a secret shared with you
        resolves only toward those. Your own secrets are never limited.
      </P>
      <Table
        headers={["Where the reference is", "A secret you own", "A secret shared with you"]}
        rows={[
          [
            "A credential sent to a server: a model provider's key, the LLM gateway's, n8n's or Firecrawl's; a warehouse connection's password, token or keys; an HTTP or A2A node's header; a Data Catalog source's keys or token; an Iceberg catalog's token or client credentials",
            "Resolves",
            "Resolves when its owner allowed that server's host",
          ],
          [
            "What decides the destination: a URL, a host, an endpoint, a bucket, an Azure account, a webhook URL",
            "Resolves",
            "Never: it would let the destination be chosen around the list",
          ],
          ["A request body", "Resolves", "Never"],
          [
            "Code you run: an MCP server's environment, an ETL pipeline's environment (its bindings, stream and target secrets, bucket keys)",
            "Resolves",
            "Never: the code can print what it is given",
          ],
        ]}
      />
      <P>
        An entry is a host (<C>api.stripe.com</C>, <C>10.0.0.5</C>) or <C>*.</C> and a domain of at
        least two parts (<C>*.snowflakecomputing.com</C>), which matches every name under it but not
        the domain itself. A URL typed there is kept as its host. Hosts are matched exactly as the
        request goes out: a bucket addressed virtual-host style is reached at{" "}
        <C>bucket.endpoint-host</C>, so list that name or a wildcard over it. An empty list means
        nobody but you can use the secret; the Secrets table shows where each one may go, and the
        IAM share dialog warns before you share one that allows no host.
      </P>
      <Callout kind="warn" title="Allow a service's own API, not a host that answers anything">
        The list is a promise about where the value travels, not about what the server does with it.
        A host that echoes requests back (a debugging endpoint, a request bin) would show the value
        to whoever made the request. And a redirect does not carry it further: when a server answers
        with a redirect to <em>another</em> origin, the request that follows keeps no header that
        can hold a credential and never re-sends the body.
      </Callout>

      <H3 id="rotating">Worked example — rotating a warehouse password</H3>
      <Steps
        items={[
          {
            title: "Rotate at the source first",
            body: "Issue the new password in Snowflake, Postgres or wherever the account lives. The vault stores what you tell it; it cannot change the credential upstream.",
          },
          {
            title: "Integrations → Secrets → edit the value",
            body: (
              <>
                Same secret, new value. Do <strong>not</strong> create{" "}
                <C>SNOWFLAKE_ANALYTICS_RO_V2</C> — the entire benefit is that consumers point at a
                name, and a new name means finding all of them again.
              </>
            ),
          },
          {
            title: "Nothing to redeploy",
            body: "Connections and integrations resolve the reference on their next call, so the change takes effect without touching them.",
          },
          {
            title: "Restart any MCP server that binds it",
            body: "The one exception: environment bindings are resolved at container start, so a running server keeps the old value until it restarts or scales to zero.",
          },
          {
            title: "Revoke the old credential upstream",
            body: "Until you do, the rotation has added a credential rather than replaced one.",
          },
        ]}
      />

      <H2 id="where">Where secrets can be used</H2>
      <UL>
        <li>
          <DocLink to="/docs/data">Warehouse and database connections</DocLink> — passwords, service
          accounts, key files.
        </li>
        <li>
          <DocLink to="/docs/models">Model provider credentials</DocLink> — API keys, AWS/GCP/Azure
          credentials.
        </li>
        <li>
          <DocLink to="/docs/mcp">MCP server tokens</DocLink>.
        </li>
        <li>Integration credentials — search providers, automation tools, object stores.</li>
      </UL>

      <H2 id="access">Access</H2>
      <P>
        Secrets are private to their owner. An administrator can grant a user or group access from{" "}
        <DocLink to="/docs/iam">Access control</DocLink>, which lets a colleague <em>use</em> a
        secret without ever seeing its value, toward the hosts you allowed (
        <a href="#shared-hosts">above</a>).
      </P>
      <Callout kind="info">
        Granting access to a secret grants the ability to use it, which is effectively access to
        whatever it unlocks. Grant to groups rather than individuals so leavers are handled by group
        membership rather than an audit of every grant.
      </Callout>

      <H2 id="hygiene">Hygiene</H2>
      <FieldList
        items={[
          {
            name: "Least privilege at the source",
            body: "Create a read-only warehouse user for analytics rather than storing an admin credential. The vault protects the value; it can't reduce what the credential can do.",
          },
          {
            name: "One secret per system per purpose",
            body: "Separate credentials for separate uses means revoking one doesn't break the others, and the audit trail tells you which integration did what.",
          },
          {
            name: "Rotate on a schedule and on departure",
            body: "Anything a leaver could have seen should be rotated, whether or not you think they copied it.",
          },
          {
            name: "Never put credentials in prompts",
            body: "A system prompt is sent to a model provider and shown in traces. Credentials belong here, referenced by the platform, not in text the model can read back to someone.",
          },
        ]}
      />

      <H2 id="at-rest">How they're protected</H2>
      <P>
        Values are encrypted before storage under a key of your own, which the deployment&apos;s key
        wraps; the deployment&apos;s key is held in the environment (or an external key provider),
        not in the database, so a database dump alone doesn&apos;t yield credentials. On a
        self-hosted deployment that key is <C>PROVIDER_CREDS_SECRET</C>; back it up somewhere you
        can recover it from, because losing it makes every stored secret unreadable. See{" "}
        <DocLink to="/docs/self-hosting">Install &amp; deploy</DocLink>, and{" "}
        <DocLink to="/docs/keys">Keys &amp; encryption</DocLink> for what the keys are, from the
        beginning. None of it needs setting up.
      </P>
      <P>
        The encrypted value never leaves the server, not even to you. The browser can read a
        secret&apos;s name, description and allowed hosts, but not its value, and only the server
        writes it. A value also opens only where the account that saved it keeps it, so a copy put
        anywhere else is refused with &ldquo;This value was saved by another account and cannot be
        used here.&rdquo; Every credential the platform stores works the same way: a warehouse or
        SaaS connection&apos;s, a model provider&apos;s key, a Data Catalog source&apos;s keys and a
        Knowledge Base connector&apos;s credentials, which are often shared along with the source.
      </P>
      <P>
        If an admin assigns you to a <strong>customer key</strong> (Admin → IAM → Settings), your
        key is wrapped by it, and that customer can revoke it in their own KMS: your secrets then
        stop working until they turn it back on. If your groups are assigned to two different
        customer keys, a save says so and stores nothing until an admin assigns you to one. A
        customer key in AWS KMS also covers the files of your lakehouse schemas, on S3: revoking it
        stops queries on them too, with an error that names the schema and the key. The documents
        chat generates for you, the copies of your uploaded datasets, what agents remember about
        you, and your chats with agents, swarms and AI Analyst are under your key as well: erasing
        it, or a customer key over it being destroyed or revoked, leaves them unreadable.
      </P>

      <NextPrev current="/docs/secrets" />
    </>
  );
}
