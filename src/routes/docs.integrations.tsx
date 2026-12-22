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
  Note,
  P,
  Prereqs,
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/integrations")({
  head: () => ({
    meta: [
      { title: "Integrations — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "AgentSwarms Integrations: bring-your-own-key model providers, an OpenAI-compatible LLM gateway option, n8n workflows, and MCP servers.",
      },
      { property: "og:title", content: "Integrations — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "BYOK model providers, an LLM gateway option, n8n workflows, and MCP servers.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/integrations" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Integrations — AgentSwarms Documentation" },
      {
        name: "twitter:description",
        content: "BYOK model providers, an LLM gateway option, n8n workflows, and MCP servers.",
      },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/integrations" }],
  }),
  component: IntegrationsDoc,
});

function IntegrationsDoc() {
  return (
    <>
      <DocsHeader
        eyebrow="Integrate & ship"
        title="Integrations"
        description="The Integrations page at /integrations connects AgentSwarms to outside model providers and automation; /mcp connects it to tool servers. Keys are stored server-side and used only by the runtime — they are never sent back to the browser."
      />

      <H2 id="builtin">The default provider first</H2>
      <P>
        If the operator running this instance has configured a shared OpenRouter key, you don't need
        any integration to start — every account can use it with no setup. Connecting your own
        provider key routes calls to your own account/billing instead, and unlocks providers the
        shared key doesn't cover.
      </P>

      <H2 id="providers">LLM providers (bring your own key)</H2>
      <P>
        The <em>LLM providers</em> tab is a set of key forms, one per provider, each with the fields
        that provider actually needs:
      </P>
      <UL>
        <li>
          <strong>Direct API keys</strong> — OpenAI (with optional org ID), Anthropic (with API
          version), Google Gemini, Grok (xAI), Groq, OpenRouter, NVIDIA, Qwen (DashScope). Most
          accept an optional custom base URL.
        </li>
        <li>
          <strong>Cloud platforms</strong> — AWS Bedrock, Google Vertex AI, Azure OpenAI (endpoint +
          deployment), and OCI Generative AI, with their platform-specific credential fields.
          Installed on AWS, Bedrock is{" "}
          <DocLink to="/docs/models#bedrock-by-itself">connected already</DocLink>.
        </li>
        <li>
          <strong>Self-hosted</strong> — custom Ollama endpoints and OpenAI-compatible vLLM servers.
        </li>
      </UL>
      <P>
        Once connected, a provider becomes selectable in the{" "}
        <DocLink to="/docs/agents">Agent Builder</DocLink> and in swarm node inspectors. Some
        providers' models don't support tool calling — the builder warns you when an agent with
        tools is pointed at one.
      </P>

      <H3 id="provider-prereqs">Before you begin</H3>
      <Prereqs
        items={[
          <>
            An account with the provider and its API key, or for a cloud platform the credentials it
            asks for (an access key and region, a service account, an endpoint and deployment).
          </>,
          <>
            For a self-hosted model, a server the app can reach: an address on your own laptop is
            not reachable from a hosted instance.
          </>,
          <>
            Optionally, the key saved first under <DocLink to="/docs/secrets">Secrets</DocLink>, so
            several forms can use it and rotating it is one edit.
          </>,
        ]}
      />

      <H3 id="connect-provider">Connect a provider</H3>
      <Steps
        items={[
          {
            title: "Open its card",
            body: (
              <>
                In <strong>Integrations → LLM providers</strong>, select <strong>Configure</strong>{" "}
                on the provider&apos;s card.
              </>
            ),
          },
          {
            title: "Fill in its fields",
            body: "Only the fields that provider needs are shown, such as a key, an organisation or a base URL.",
          },
          {
            title: "Test and connect",
            body: (
              <>
                Select <strong>Test &amp; connect</strong>. The app makes a real authenticated call
                first and marks the provider connected only if it answers. Otherwise the dialog
                shows <strong>Connection failed</strong> with the provider&apos;s reason, and what
                you typed is kept, encrypted and not connected, so you can fix it without retyping.
                A local Ollama server uses <strong>Connect</strong>; a cloud platform the app cannot
                test this way shows <strong>Save</strong> and is saved untested.
              </>
            ),
          },
          {
            title: "Use it",
            body: "Pick the provider and a model on an agent's Model tab, or in a swarm node.",
          },
        ]}
      />

      <Shot
        src="/docs-shots/models/providers.png"
        alt="The LLM providers tab: cards for NVIDIA NIM and OpenRouter (both marked Free tier, OpenRouter connected), OpenAI and Anthropic, each with Configure, and Disconnect once connected; the Integrations tabs run across the top"
        width={726}
        height={484}
        caption="The LLM providers tab, first of the Integrations tabs. Configure opens the provider's key form; Connected means a key is saved for it."
      />

      <H2 id="gateway">LLM gateway</H2>
      <P>
        The <em>LLM gateway</em> tab points the platform at your own OpenAI-compatible gateway —
        LiteLLM and similar. You give it a base URL and a key, and choose one of two routing modes.
      </P>

      <Shot
        src="/docs-shots/gateway/settings.png"
        alt="The LLM gateway tab: the two routing modes explained, Gateway provider set to LiteLLM, the Gateway base URL field, the Gateway API key picked from Secrets, and the Enable gateway switch, off"
        width={726}
        height={620}
        caption="Integrations → LLM gateway. The key comes from Secrets and is sent only to the base URL above; Enable gateway checks the gateway before it turns on."
      />
      <Table
        headers={["Mode", "What routes through it", "Use it for"]}
        rows={[
          [
            <strong key="a">Per-agent</strong>,
            <>
              Only agents with <em key="b">Route through LLM gateway</em> switched on, on their
              Model tab. Everything else talks to providers directly.
            </>,
            "Trying the gateway on one workload before committing to it.",
          ],
          [
            <strong key="c">Route all</strong>,
            "Every LLM call on the account: chat, swarms, BI answers, embeds, skill generation, notebooks, model listings and embeddings.",
            "The one-gateway-one-bill pattern — central rate limits, central spend, one audit trail.",
          ],
        ]}
      />
      <P>
        Enabling either mode validates against the gateway first, so a wrong key fails at
        configuration time rather than on someone's next question. An auth failure blocks
        activation; a gateway that does not expose <C>/models</C> is tolerated, since not all of
        them do.
      </P>
      <Callout kind="warn" title="Route all is routing, not an egress boundary">
        If the gateway integration cannot be read at call time — a database blip, a config that
        failed to resolve — the call goes <strong>direct to the provider</strong> rather than
        failing. That is deliberate: a transient lookup problem taking down every model call on the
        instance would be worse. But it means <em>route all</em> is not something to rely on as the
        control that guarantees no traffic ever reaches a provider directly. If you need that
        guarantee, enforce it at the network, and use this for billing and observability.
      </Callout>

      <H3 id="gateway-setup">Set up the gateway</H3>
      <Prereqs
        items={[
          <>
            A gateway that speaks the OpenAI API, reachable from where the app runs (not only from
            your laptop), and its address.
          </>,
          <>
            A key the gateway accepts, ideally saved first under{" "}
            <DocLink to="/docs/secrets">Secrets</DocLink>: the form picks it from there.
          </>,
          <>
            For <strong>Route ALL LLM traffic</strong>, a gateway that can route every model your
            agents, swarms and dashboards use, because each of those calls goes to it.
          </>,
        ]}
      />
      <Steps
        items={[
          {
            title: "Open the tab",
            body: (
              <>
                <strong>Integrations → LLM gateway</strong>.
              </>
            ),
          },
          {
            title: "Fill in the gateway",
            body: "Its provider, base URL and key, as the fields below describe.",
          },
          {
            title: "Switch it on and save",
            body: (
              <>
                Turn on <strong>Enable gateway</strong>; the button becomes{" "}
                <strong>Validate &amp; Save</strong>. The app calls the gateway with the key before
                anything changes, and turns the gateway on only if it answers (see below). With the
                switch off, the button reads <strong>Save (disabled)</strong> and keeps the settings
                without checking them or routing anything.
              </>
            ),
          },
          {
            title: "Choose what goes through it",
            body: (
              <>
                Either turn on <strong>Route ALL LLM traffic</strong> here, or leave it off and turn
                on <strong>Route through LLM gateway</strong> on each agent&apos;s Model tab that
                should use it.
              </>
            ),
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "Gateway provider",
            required: true,
            body: (
              <>
                LiteLLM, Portkey, Helicone or <strong>Custom gateway</strong>. Every choice sends
                the key as a bearer token; Portkey also gets it in its own <C>x-portkey-api-key</C>{" "}
                header. Pick <strong>Custom gateway</strong> for any other OpenAI-compatible proxy.
              </>
            ),
            default: "LiteLLM",
          },
          {
            name: "Gateway base URL",
            required: true,
            body: (
              <>
                The address the gateway&apos;s OpenAI-compatible API answers at, starting{" "}
                <C>http://</C> or <C>https://</C>. Calls go to{" "}
                <C>&lt;base URL&gt;/chat/completions</C> and the check asks{" "}
                <C>&lt;base URL&gt;/models</C>, so include the API&apos;s version path when the
                gateway has one.
              </>
            ),
            example: "https://gateway.example.com/v1",
          },
          {
            name: "Gateway API key",
            required: true,
            body: (
              <>
                A secret holding the gateway&apos;s key. It is sent to the base URL above and
                nowhere else, and is never shown again. Left blank on a gateway that is already
                saved, the saved key is kept and the check uses it.
              </>
            ),
            example: "LLM_GATEWAY_API_KEY",
          },
          {
            name: "Enable gateway",
            body: "On: agents that opt in, or everything with the next switch, go through the gateway, after a passing check. Off: nothing does, and the settings are kept.",
            default: "Off",
          },
          {
            name: "Route ALL LLM traffic",
            body: (
              <>
                Every LLM call on the account goes through the gateway: chat, swarms, BI answers,
                embeds, skill generation, notebooks, model listings and embeddings. It can be turned
                on only while <strong>Enable gateway</strong> is on. Not covered: AWS Bedrock,
                Google Vertex AI, Azure OpenAI, OCI Generative AI and Claude Platform on AWS sign
                each request with their own credentials and are always called directly; for a
                private path to those, set that provider&apos;s private endpoint URL instead.
              </>
            ),
            default: "Off",
          },
        ]}
      />

      <H3 id="gateway-check">What the check says</H3>
      <Table
        headers={["The gateway answered", "The tab shows", "And the gateway is"]}
        rows={[
          [
            <>
              <C key="a">/models</C> with the key accepted
            </>,
            <>
              <strong key="b">Gateway validated</strong>: authenticated at the address, with how
              many models it routes
            </>,
            "On",
          ],
          [
            <>
              HTTP 404 or 405 on <C key="c">/models</C>
            </>,
            "Gateway validated: reachable, but it does not list models; chat completions should still work",
            "On",
          ],
          [
            "HTTP 401 or 403, or any other error",
            <>
              <strong key="d">Validation failed</strong> with the gateway&apos;s own message, and
              the toast <em key="e">Gateway saved but left disabled</em>
            </>,
            "Saved, off",
          ],
          [
            "Nothing: wrong address, or not reachable from the app",
            "Validation failed: Network error reaching the address, with the reason",
            "Saved, off",
          ],
          [
            "Not asked: more than 10 checks in a minute",
            "Too many connection tests in the last minute",
            "Unchanged",
          ],
        ]}
      />
      <P>
        Once saved, a gateway that starts failing shows{" "}
        <strong>Gateway failing health checks</strong> on the tab. <strong>Remove gateway</strong>{" "}
        asks first, then deletes the address and the stored key; no agent routes through it any
        more. The limit of 10 checks a minute is per person and is set on the server (
        <C>INTEGRATION_TEST_PER_MINUTE</C>).
      </P>

      <H2 id="shared">Shared credentials (teams)</H2>
      <P>
        A superadmin can grant one user&apos;s LLM credential to other users or groups under{" "}
        <DocLink to="/admin/iam">Admin → IAM</DocLink> (resource types &ldquo;LLM key&rdquo; and
        &ldquo;LLM credential&rdquo;) — the enterprise pattern of one provisioned Bedrock or OpenAI
        credential for a whole team.
      </P>

      <H3 id="resolution">Which key actually pays</H3>
      <P>
        Worth knowing precisely, because it decides which account gets the bill. The first match
        wins:
      </P>
      <Steps
        items={[
          {
            title: "The caller's own connection",
            body: "If you have connected that provider yourself, your key is used — always. A grant never displaces your own credential.",
          },
          {
            title: "A credential granted to you",
            body: "Resolved server-side at call time and shown as “Shared with you” on the Integrations page. You can use it; you can never read it.",
          },
          {
            title: "The operator's environment default",
            body: "The shared key the instance was configured with, if there is one. This is what makes a brand-new account work before anything is connected.",
          },
        ]}
      />
      <Callout kind="info" title="Sharing a key does not share anything else">
        A grantee&apos;s calls still run under their <em>own</em>{" "}
        <DocLink to="/docs/iam">model rules</DocLink>, their own{" "}
        <DocLink to="/docs/budgets">budget caps</DocLink>, and their own traces. What changes is
        whose provider account the tokens are billed to — so the spend lands on the credential owner
        while the governance stays with the caller. Cap the credential itself if you need to bound
        what a shared key can cost.
      </Callout>

      <H2 id="websearch">Web search &amp; browsing</H2>
      <P>
        The <strong>Web search</strong> tab is what agents search the web with when they have no
        provider of their own. They use the first of these that is set up, and the next one if it
        fails:
      </P>
      <Table
        headers={["Provider", "Whose it is", "What it does"]}
        rows={[
          [
            <strong key="a">Amazon Bedrock AgentCore</strong>,
            "The deployment's: on for everyone",
            <>
              Searches with the app&apos;s own AWS role, so there is no key to buy or to store. The
              default on an AWS deployment where AWS offers it; see{" "}
              <DocLink key="aws" to="/docs/self-hosting/aws" hash="web-search">
                the AWS guide
              </DocLink>
              . <strong>Try a search</strong> shows whether the role may.
            </>,
          ],
          [
            <strong key="b">Firecrawl</strong>,
            "Yours, or the server's",
            "Searches, and reads pages that need JavaScript.",
          ],
          [
            <strong key="c">Tavily</strong>,
            "Yours",
            "Searches. Pages are read by the app's own reader.",
          ],
        ]}
      />
      <P>
        <strong>Search with Firecrawl first</strong>, or with Tavily, moves it ahead of the others
        for agents running as you. Only one can be first. AgentCore has no service that reads one
        page, so <C>web_browse</C> uses Firecrawl where there is a key, and the app&apos;s own
        reader where there is not.
      </P>
      <P>
        Your Firecrawl key powers the <C>web_search</C> and <C>web_browse</C> tools for agents
        running as you. It is yours alone: everyone on the instance sets their own, and an operator
        who wants one key for everybody sets <C>FIRECRAWL_API_KEY</C> instead. A Tavily key is yours
        in the same way.
      </P>
      <Callout kind="info" title="It works with no key at all">
        <C>web_browse</C> falls back to a <strong>built-in fetcher</strong>: it requests the page,
        strips navigation, headers, footers and cookie banners, and converts what is left to
        markdown — tables included. It does <strong>not</strong> run JavaScript, so a
        server-rendered page (documentation, a blog post, a licence, a GitHub README) reads cleanly
        while a client-rendered app returns its empty shell. When that happens the result is flagged
        as thin and says so, rather than handing the model nothing and calling it an answer. Adding
        a URL as a knowledge-base source uses the same fetcher.
        <br />
        <br />
        <C>web_search</C> falls back to DuckDuckGo's Instant Answer API. That is a category
        difference rather than a quality one: it returns encyclopedia-style entries for recognised
        entities and has no ranked web results at all, however a query is phrased. The agent is told
        that web search is not set up, so it says that rather than &ldquo;nothing found&rdquo;. A
        key is what turns it into real search.
      </Callout>
      <P>A Firecrawl key can come from three places, in this order:</P>
      <Table
        headers={["Source", "Scope", "Wins over"]}
        rows={[
          [<>A per-agent key in the agent editor</>, "That one agent", "Everything below"],
          [<C key="e">FIRECRAWL_API_KEY</C>, "Everyone on the instance", "This tab"],
          ["This tab", "Agents running as you", "Nothing — it is the fallback"],
        ]}
      />
      <P>
        Each key field picks a secret that holds the key (the picker can create one); its value
        stays encrypted in Secrets, is sent only to that provider, and is never shown.{" "}
        <strong>Validate &amp; Save</strong> tests a newly picked key with the provider first, so a
        wrong one fails here and not in an agent&apos;s answer. Saving with no new pick keeps the
        key already saved.
      </P>
      <P>
        One agent can use a provider of its own instead: Brave, SerpAPI, Tavily, Firecrawl or
        ScrapingBee, with its own key, chosen on its Tools tab and not here. See{" "}
        <DocLink to="/docs/agents/tools" hash="tools">
          the tool reference
        </DocLink>
        .
      </P>

      <H2 id="slack">Ask an AI Analyst from Slack</H2>
      <P>
        The <strong>Slack</strong> tab authorises Slack workspaces to run one of your{" "}
        <DocLink to="/docs/bi/analyst" hash="ai-analyst">
          AI Analysts
        </DocLink>{" "}
        with a slash command. Someone types <C>/ask</C> in a channel, the analyst answers there, and
        the message links back here.
      </P>
      <Callout kind="why">
        The answer posted to Slack is a <strong>summary</strong>. The rows, the generated SQL and
        the lineage stay in the app. A channel is a wide audience with no per-viewer permissions, so
        publishing internal table and column names into it is not a thing you can take back — the
        link is there for anyone who needs the detail and is allowed to see it.
      </Callout>
      <P>
        This tab sits beside <strong>Notifications</strong> because both are Slack-shaped, but they
        point in opposite directions: notifications <em>post out</em> to a webhook you supply, while
        this <em>accepts calls in</em>. That difference is what makes the signing secret mandatory.
      </P>
      <Steps
        items={[
          {
            title: "Copy the request URL",
            body: (
              <>
                Shown at the top of the tab — <C>/api/slack/command</C> on your deployment. Slack
                has to reach it over the public internet.
              </>
            ),
          },
          {
            title: "Create the slash command in Slack",
            body: (
              <>
                In your Slack app: <strong>Slash Commands → Create New Command</strong>. Name it{" "}
                <C>/ask</C> and paste the request URL.
              </>
            ),
          },
          {
            title: "Copy the signing secret",
            body: (
              <>
                <strong>Basic Information → Signing Secret</strong>. Paste it here when you add the
                workspace. It is written once and never read back.
              </>
            ),
          },
          {
            title: "Add the workspace here",
            body: (
              <>
                Workspace ID (like <C>T01AB2CD3EF</C>), an optional name, and the analyst that
                answers. A bot token is <strong>not</strong> needed for slash commands — replies go
                back through Slack's own response URL.
              </>
            ),
          },
        ]}
      />
      <Callout kind="warn" title="Configured and working are different things">
        The tab shows those as two separate states on purpose. <strong>Configured</strong> only
        means a form was filled in. <strong>Receiving commands</strong> is backed by a timestamp
        only Slack can set, so it is the one that proves the round trip works. If a row stays
        configured but never receives anything, the usual causes are that the deployment is on{" "}
        <C>localhost</C> and unreachable from Slack, a typo in the request URL, or a Slack app that
        was never reinstalled after the command was added.
      </Callout>
      <P>
        The endpoint is public because Slack has to reach it, so the signing secret is the only
        thing separating a real slash command from anyone who learned the URL. Deleting a workspace
        stops <C>/ask</C> working there immediately.
      </P>

      <H2 id="notifications">Notification channels</H2>
      <P>
        The <em>Notifications</em> tab connects Slack, Microsoft Teams, Discord or a custom webhook
        to you. Each card&apos;s <strong>Webhook URL</strong> field picks a secret that holds the
        URL; the URL is a capability (anyone holding it can post), so it stays encrypted in Secrets
        and is never shown. <strong>Send test &amp; save</strong> posts a visible test message with
        the same payload real alerts use: a channel that answers is switched on, and one that fails
        is saved switched off, with the reason on the card.
      </P>
      <P>
        Every alert that reaches your notification bell is also posted to each channel you have
        switched on: failing credential health checks, scheduled refresh and sync failures
        (dashboards, knowledge-base sources, SaaS sources, Data Catalog crawls), BI data alerts,
        data monitor incidents, and pipeline and model runs. A channel that is down never fails the
        job that raised the alert; the bell keeps its copy. Connected channels also power the{" "}
        <code>send_notification</code> agent tool, switched on per agent under Agent Builder → Tools
        → Automation.
      </P>

      <H2 id="teams">Answering in Microsoft Teams</H2>
      <P>
        The same idea as Slack, through a Bot Framework registration. Under{" "}
        <strong>Integrations → Teams</strong>: paste the bot&apos;s Microsoft App id and a client
        secret, choose the agent or analyst that answers, and put{" "}
        <C>https://&lt;your host&gt;/api/teams/messages</C> in the bot&apos;s Messaging endpoint in
        the Azure portal. The turn runs as the bot&apos;s owner, with the same model rules, budgets,
        traces and audit rows as everywhere else.
      </P>
      <UL>
        <li>
          <strong>The secret is not optional.</strong> A Slack slash command arrives with a reply
          URL that needs no credential; the Bot Framework never sends one, so every answer is posted
          with a token minted from the client secret. A bot without one receives questions and
          cannot answer them.
        </li>
        <li>
          <strong>A single-tenant bot should name its tenant.</strong> Left empty the registration
          answers any organisation Microsoft routes to it; with a tenant id set, another
          tenant&apos;s activity is refused.
        </li>
        <li>
          <strong>It never answers itself.</strong> Teams delivers a bot its own posts, and a bot
          that answers itself never stops.
        </li>
      </UL>
      <Callout title="How an inbound request proves itself">
        Slack signs with a shared secret, so verifying is an HMAC. Microsoft signs with a rotating
        RSA key it publishes, so verification checks the signature against that published key —
        never one the token brought with it — plus the issuer, the audience (this bot&apos;s App id)
        and the service URL the token authorises. That last one is what stops an attacker making the
        bot post its answer to a host they control. The algorithm is pinned to RS256 rather than
        read from the token, and every check fails closed.
      </Callout>

      <H2 id="n8n">n8n workflows</H2>
      <P>
        The <em>n8n workflows</em> tab connects your n8n instance: its{" "}
        <strong>n8n instance URL</strong>, and an <strong>Authentication type</strong> of{" "}
        <em>Header auth token</em> (an n8n API key from Settings → API, sent as <C>X-N8N-API-KEY</C>
        ), <em>Basic auth</em> (a secret whose value is <C>user:password</C>) or{" "}
        <em>No authentication</em>. The key is picked from Secrets and sent only to that URL.{" "}
        <strong>Validate &amp; Save</strong> reads your workflow list from n8n first. Agents with
        the n8n tools list your workflows, limited to the ids allowed on the agent. The same pattern
        extends to the other automation platforms configurable per-agent in the Agent Builder
        (Activepieces, Node-RED, Windmill, Temporal, Airflow, Zapier, Make, or a plain webhook).
      </P>
      <P>
        n8n&apos;s API has no call that starts a workflow with input, so an agent starts one the way
        anything outside n8n does: through its Webhook trigger. The tool reads the workflow through
        the API, takes the Webhook node of its published version, and calls that node&apos;s
        production address, <C>/webhook/</C> and its <strong>Path</strong> on your instance URL. For
        a workflow to be started this way:
      </P>
      <UL>
        <li>It is active (published) in n8n.</li>
        <li>
          Its trigger is a <strong>Webhook</strong> node with an <strong>HTTP Method</strong> of
          POST (the agent&apos;s input is the JSON body), PUT or PATCH. A GET webhook gets the input
          as query parameters.
        </li>
        <li>
          Its <strong>Path</strong> is fixed, with no <C>:parameter</C> in it.
        </li>
        <li>
          Its <strong>Authentication</strong> is <em>None</em>. The API key is for n8n&apos;s API
          and is never sent to a webhook, so a webhook that asks for credentials is refused before
          it is called. The path is then the webhook&apos;s only key: keep n8n&apos;s random one.
        </li>
      </UL>
      <P>
        With the node&apos;s <strong>Respond</strong> set to <em>Immediately</em> (n8n&apos;s
        default), the agent hears only that the workflow started. Set to{" "}
        <em>When Last Node Finishes</em> or <em>Using &apos;Respond to Webhook&apos; Node</em>, it
        waits up to 60 seconds for that answer, of which it keeps the first 256 KB. When a workflow
        cannot be started, the agent is told why, such as that the workflow is not active or has no
        Webhook trigger.
      </P>

      <H2 id="mlflow">MLflow tracking servers</H2>
      <P>
        The <em>MLflow</em> tab connects the MLflow tracking servers your models can be tracked on:
        each one&apos;s address and how to sign in to it (nothing, a token, or a username and
        password, the secret picked from Secrets and sent only to that address).{" "}
        <strong>Test and save</strong> signs in, reads the server&apos;s version and says whether it
        stores artifacts itself, which decides whether a version&apos;s model can be sent with its
        run. Which models are tracked where is chosen on each model; see{" "}
        <DocLink to="/docs/ml/predictions" hash="mlflow-tracking">
          Tracking on an MLflow server
        </DocLink>
        .
      </P>

      <H2 id="mcp">MCP servers</H2>
      <P>
        <DocLink to="/mcp">/mcp</DocLink> attaches Model Context Protocol servers to your workspace.
        On connect, the platform probes the server and discovers the tools it exposes; agents can
        then be granted access to specific servers from the Agent Builder's tool section.
      </P>

      <Note>
        Treat every key you connect as spend authorization: pair bring-your-own-key providers with{" "}
        <DocLink to="/docs/budgets">budget caps</DocLink>, and per-agent limits in the{" "}
        <DocLink to="/docs/agents">guardrails section</DocLink>.
      </Note>

      <H2 id="categories">What can be connected</H2>

      <Shot
        src="/docs-shots/integrations/apps.png"
        alt="Integrations → Apps: cards for Google Sheets, Stripe, Shopify, HubSpot, Salesforce (connected, with Add another and Disconnect) and Jira, each saying what it syncs into datasets"
        width={726}
        height={662}
        caption="Integrations → Apps. An app connection syncs its records into datasets you can query, chart and give to agents."
      />
      <Table
        headers={["Category", "Connects", "Documented in"]}
        rows={[
          [
            "Model providers",
            "14 providers — OpenAI, Anthropic, Gemini, Vertex, Bedrock, Azure OpenAI, OCI, Grok, Qwen, Groq, NVIDIA, OpenRouter, Ollama, vLLM",
            <DocLink key="a" to="/docs/models">
              Models &amp; providers
            </DocLink>,
          ],
          [
            "Data sources",
            "22 database/warehouse connectors queried in place, 18 apps synced into datasets, plus object stores and external table catalogs",
            <DocLink key="b" to="/docs/data">
              Data Catalog &amp; SQL
            </DocLink>,
          ],
          [
            "Web search",
            "Firecrawl (built in), Brave, Tavily, SerpAPI; ScrapingBee for page fetching",
            <DocLink key="c" to="/docs/agents">
              Agent Builder → Tools
            </DocLink>,
          ],
          [
            "MLOps",
            "MLflow tracking servers: runs, models and a registered version per model version",
            <DocLink key="m" to="/docs/ml/predictions" hash="mlflow-tracking">
              ML Models → MLflow
            </DocLink>,
          ],
          [
            "Git repository",
            "GitHub or GitLab: ML pipelines and model configurations, notebooks and BI definitions kept as files, reviewed in pull requests, deployed by CI",
            <DocLink key="g" to="/docs/workflows" hash="deploy-from-repo">
              Integrations → Git repository
            </DocLink>,
          ],
          [
            "ML pipelines",
            "Kubeflow Pipelines servers: a pipeline run as a step of an ML pipeline, waited for",
            <DocLink key="k" to="/docs/workflows" hash="outside-steps">
              Data science → ML pipelines
            </DocLink>,
          ],
          [
            "Automation",
            "n8n workflows, triggered by an agent tool",
            <DocLink key="d" to="/docs/agents">
              Agent Builder → Tools
            </DocLink>,
          ],
          [
            "Notifications",
            "Slack, Microsoft Teams, Discord, custom webhooks — system alerts + the send_notification agent tool",
            <DocLink key="f" to="/docs/agents">
              Agent Builder → Tools
            </DocLink>,
          ],
          [
            "MCP servers",
            "Any Streamable HTTP MCP endpoint",
            <DocLink key="e" to="/docs/mcp">
              MCP servers
            </DocLink>,
          ],
        ]}
      />

      <Note>
        Apps (Jira, GitHub, HubSpot, Salesforce and the rest of the Apps tab) connect with a token,
        key or service account that the app itself issues, not with an OAuth sign-in: OAuth would
        need every operator to register an OAuth app with each vendor and expose a public redirect
        URL. A tool that is not in the Apps list connects through the generic REST API app, an{" "}
        <DocLink to="/docs/mcp">MCP server</DocLink> or an n8n workflow.
      </Note>

      <H2 id="credentials">Credential handling</H2>
      <UL>
        <li>
          Every secret is <strong>encrypted at rest</strong> and never returned to the browser after
          saving.
        </li>
        <li>
          Credential fields pick a secret from <DocLink to="/docs/secrets">Secrets</DocLink> rather
          than taking a pasted value, so rotating a key is one edit rather than a hunt through every
          connection.
        </li>
        <li>
          Testing a connection (<strong>Save &amp; test</strong>, or <strong>Test</strong> on its
          row) stores its result and error on the connection, so you can see when something started
          failing rather than discovering it through a broken dashboard.
        </li>
        <li>
          <strong>Scheduled health checks</strong> re-run the same live tests every 6 hours (set{" "}
          <code>INTEGRATION_HEALTH_HOURS</code> to change, <code>0</code> to disable). A key revoked
          upstream shows as a &ldquo;failing health checks&rdquo; badge, notifies you under the bell
          and on your notification channels, and lands in the audit trail — before an agent run
          trips over it. Health results never auto-disable a connection.
        </li>
        <li>
          Connecting, changing, or deleting any credential is recorded in the{" "}
          <DocLink to="/docs/analytics#audit-timeline">audit trail</DocLink> — names, URLs and
          whether a secret was rotated; never the secret itself.
        </li>
        <li>
          <strong>Disconnect</strong> asks for confirmation and tells you what depends on the
          connection first.
        </li>
      </UL>
      <Callout kind="warn" title="Outbound requests are guarded">
        A connector endpoint that resolves to a link-local address, cloud instance metadata
        included, is always refused, at every redirect. Private and loopback addresses are allowed,
        because a database on your own network is the normal case, unless the operator sets{" "}
        <C>BLOCK_PRIVATE_NETWORK_FETCH</C>. Such a database must be reachable from wherever the app
        runs — see <DocLink to="/docs/self-hosting">Install &amp; deploy</DocLink>. An answer read
        whole from a server you named also has a size: 128 MB for an app or warehouse connector, 64
        MB for a catalog, storage listing or Git host, 32 MB for a web page or source document, and
        16 MB for a connection test. A larger answer fails with{" "}
        <em>The server&apos;s answer is larger than …, so it was not read.</em>
      </Callout>

      <NextPrev current="/docs/integrations" />
    </>
  );
}
