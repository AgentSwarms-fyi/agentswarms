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
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/gateway")({
  head: () => ({
    meta: [
      { title: "AI Gateway — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "An OpenAI-compatible endpoint in front of your agents and connected models: per-key scopes, budgets, rate limits and a fallback chain, governed by the same IAM rules, traces and audit as the app.",
      },
      { property: "og:title", content: "AI Gateway — AgentSwarms Documentation" },
      {
        property: "og:description",
        content:
          "Point any OpenAI SDK at your agents. Every call runs as you, governed like the app.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/gateway" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/gateway" }],
  }),
  component: GatewayDocsPage,
});

function GatewayDocsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Integrate & ship"
        title="AI Gateway"
        description="An OpenAI-compatible endpoint in front of your agents and connected models, and a metrics API in front of the semantic layer. Point any OpenAI SDK, IDE plugin, evaluation harness or other agent at /api/v1/ with a gateway key; every call runs as the key's owner, under that owner's model rules, budgets, traces and audit trail."
      />

      <H2 id="what">What it is</H2>
      <P>
        The platform already governs every model call it makes. Until now only callers that spoke
        its own request shape could reach an agent. A <strong>gateway key</strong> opens the OpenAI
        shape without opening anything else: it is minted by one user, reaches only that user&apos;s
        agents and the models that user may call, pays from that user&apos;s budgets, and is traced
        and audited under that user&apos;s name. This is the inbound half of the gateway; the
        outbound half — routing the platform&apos;s own traffic through LiteLLM, Portkey or Helicone
        — is the setting beside it on the same tab and is unchanged.
      </P>

      <H2 id="keys">Keys</H2>
      <P>
        Mint a key under <strong>Integrations → LLM gateway → API access</strong>. The plaintext{" "}
        <C>gw_…</C> is shown once; the row keeps a hash and the first characters. Revoking is
        immediate and permanent, and every change to a key is audited by trigger.
      </P>
      <H3 id="gateway-prereqs">Before you begin</H3>
      <Prereqs
        items={[
          <>
            Something for the key to reach: an active <DocLink to="/docs/agents">agent</DocLink> of
            yours, a connected model provider, or a{" "}
            <DocLink to="/docs/semantics">semantic model</DocLink>.
          </>,
          <>
            A place to keep the key where the caller runs, such as its own secret store: it is shown
            once.
          </>,
        ]}
      />

      <H3 id="gateway-key-fields">Every field on a key</H3>
      <P>
        The <strong>Create a gateway key</strong> dialog, by the names it shows.
      </P>
      <FieldList
        items={[
          {
            name: "Name",
            required: true,
            body: "Your label for the key, in the list and in its audit rows.",
            limits: "1 to 80 characters.",
            example: "Support bot in Slack",
          },
          {
            name: "Scopes",
            required: true,
            body: (
              <>
                <strong>Agents</strong> calls your saved agents (
                <C>model = agent:&lt;name or id&gt;</C>); <strong>Models</strong> calls a connected
                model directly (<C>model = &lt;provider&gt;/&lt;model&gt;</C>);{" "}
                <strong>Metrics</strong> reads the semantic layer (<C>GET /metrics</C>,{" "}
                <C>POST /metrics/query</C>).
              </>
            ),
            default: "Agents",
            limits: "At least one.",
          },
          {
            name: "Agents this key may call",
            body: "With the Agents scope, an allow-list of your active agents.",
            default: "None ticked: every agent you own",
            limits: "Up to 200.",
          },
          {
            name: "Models this key may call directly",
            body: (
              <>
                With the Models scope, one <C>provider/model</C> pattern per line; <C>*</C> matches
                anything.
              </>
            ),
            default: "Empty: anything your IAM model rules allow",
            limits: "Up to 50 patterns, 160 characters each.",
            example: (
              <>
                <C>openrouter/*</C>, <C>anthropic/claude-*</C>
              </>
            ),
          },
          {
            name: "Semantic models this key may query",
            body: "With the Metrics scope, an allow-list. Naming a model never grants access you lack.",
            default: "None ticked: every model you own or are granted",
            limits: "Up to 200.",
          },
          {
            name: "Fallback chain",
            body: "Tried in order when the requested model fails with a provider error, before the instance-wide chain. One provider/model per line.",
            default: "Empty",
            limits: "Up to 10 entries.",
          },
          {
            name: "Answer repeated questions from the semantic cache",
            body: (
              <>
                A question close enough in meaning to one this key already asked is answered from
                the stored answer. Single-question calls only, nothing that used a tool, never
                across users, agents or system prompts. See{" "}
                <DocLink to="/docs/gateway" hash="cache">
                  Semantic cache
                </DocLink>
                .
              </>
            ),
            default: "Off",
          },
          {
            name: "Calls per minute",
            body: "This key's rate limit.",
            default: (
              <>
                The instance default, <C>AI_GATEWAY_RATE_LIMIT_PER_MIN</C> (60)
              </>
            ),
            limits: "1 to 100,000.",
          },
          {
            name: "Monthly budget (USD)",
            body: "A ceiling on what this key may spend in a month, measured from the traces it makes.",
            default: "none",
            limits: "0 to 1,000,000.",
          },
          {
            name: "Expires",
            body: "An expired key answers 401 the moment it lapses.",
            default: "never",
            limits: "never, in 30 days, in 90 days or in a year.",
          },
        ]}
      />

      <H2 id="calling">Calling it</H2>
      <P>
        Base URL <C>https://&lt;your host&gt;/api/v1/</C>. <C>GET /models</C> lists what the key may
        name; <C>POST /chat/completions</C> runs one turn, streamed as server-sent events when{" "}
        <C>stream</C> is true.
      </P>
      <Code>{`curl https://<your host>/api/v1/chat/completions \\
  -H "Authorization: Bearer gw_..." \\
  -H "Content-Type: application/json" \\
  -d '{"model": "agent:Support triage", "stream": true,
       "messages": [{"role": "user", "content": "A customer reports a failed payment"}]}'`}</Code>
      <Code>{`from openai import OpenAI
client = OpenAI(base_url="https://<your host>/api/v1/", api_key="gw_...")
reply = client.chat.completions.create(
    model="openrouter/openai/gpt-4o-mini",
    messages=[{"role": "user", "content": "What is a lakehouse?"}],
)
print(reply.choices[0].message.content)`}</Code>
      <UL>
        <li>
          <strong>Taken from the request:</strong> <C>model</C>, <C>messages</C> (system and
          developer messages become the instruction; tool messages are dropped, because an agent
          runs its own tools), <C>stream</C>, <C>temperature</C>, <C>max_tokens</C>, and{" "}
          <C>stream_options.include_usage</C>. Client-supplied <C>tools</C> are ignored: an
          agent&apos;s tools are the ones its owner configured, and a bare model has none.
        </li>
        <li>
          <strong>Added to the reply:</strong> an <C>agentswarms</C> object with the trace id, the
          model fallen back from, citations, tool calls and any guardrail note; headers{" "}
          <C>X-Trace-Id</C>, <C>X-Gateway-Model</C> (the model that answered),{" "}
          <C>X-Gateway-Fallback</C> and <C>X-Gateway-Cache</C>.
        </li>
        <li>
          <strong>No memory between calls.</strong> The caller holds the conversation and replays
          it, the way the OpenAI API works; a key is not a person.
        </li>
      </UL>

      <H2 id="metrics">The semantic layer</H2>
      <P>
        A key with the <C>metrics</C> scope answers governed questions without an agent in between.{" "}
        <C>GET /metrics</C> lists the semantic models the key may query, described for a client:
        names, labels, each metric&apos;s aggregation and format, each dimension&apos;s type,
        synonyms and sampled values, the declared parameters, the hierarchies, and the grains and
        period comparisons a time dimension accepts — never the SQL behind them. A shared model with
        a restricted grant is listed with its <C>access_note</C> and without the masked fields.{" "}
        <C>POST /metrics/query</C> runs one query in the same structured shape the runner and the{" "}
        <C>metric_query</C> agent tool use.
      </P>
      <Code>{`curl https://<your host>/api/v1/metrics -H "Authorization: Bearer gw_..."

curl https://<your host>/api/v1/metrics/query \\
  -H "Authorization: Bearer gw_..." \\
  -H "Content-Type: application/json" \\
  -d '{"model": "revenue", "metrics": ["net_revenue", "orders"],
       "dimensions": ["region", "order_date"], "grains": {"order_date": "month"},
       "filters": [{"field": "order_date", "op": "last_n_days", "value": 180}],
       "order_by": [{"field": "order_date", "dir": "desc"}], "limit": 500}'`}</Code>
      <UL>
        <li>
          <strong>The body:</strong> <C>model</C> (a name or id from <C>GET /metrics</C>),{" "}
          <C>metrics</C>, <C>dimensions</C>, <C>filters</C> (field, op, value — the comparison ops
          and the relative-date windows such as <C>last_n_days</C>, <C>this_month</C>, <C>ytd</C>),{" "}
          <C>grains</C> (dimension → day, week, month, quarter, year or a fiscal grain),{" "}
          <C>order_by</C>, <C>limit</C>, <C>compare</C> (prior_period, mom, yoy) and <C>params</C>{" "}
          for declared parameters. A request that fails validation answers 400 naming the field; one
          the compiler refuses answers 400 in the compiler&apos;s words.
        </li>
        <li>
          <strong>The answer:</strong>{" "}
          <C>{`{ object: "metrics.result", model, columns, rows, row_count, truncated, sql }`}</C>,
          with <C>access_note</C> for a restricted share, <C>rollup</C> when a pre-aggregate
          answered and <C>resolution_notes</C> when a synonym was resolved. Rows stop at the
          request&apos;s <C>limit</C>, the instance cap (<C>AI_GATEWAY_METRICS_MAX_ROWS</C>, 10,000
          by default) or the semantic layer&apos;s own ceiling of 10,000 rows, whichever is
          smallest; <C>truncated</C> says whether more matched.
        </li>
        <li>
          <strong>Governance is the semantic layer&apos;s own.</strong> The query runs as the
          key&apos;s owner through the same chokepoint as a dashboard tile or an agent&apos;s{" "}
          <C>metric_query</C> call — the owner&apos;s models plus the ones IAM shares with them, a
          grantee&apos;s row filters and field masks rewritten into the query, the data read as the
          model owner — and audits <C>metric.query</C> with <C>via: gateway</C>, the key, the
          compiled SQL and a digest of the result. The key&apos;s allow-list narrows that access and
          never widens it. A metrics query makes no model call, so budgets are not touched. See{" "}
          <DocLink to="/docs/semantics">Semantic layer</DocLink>.
        </li>
      </UL>

      <H2 id="fallback">Fallback</H2>
      <P>
        When the requested model fails with a provider error — throttling, exhausted credits, a
        timeout, a 5xx — the gateway tries the key&apos;s chain, then the instance-wide chain, each
        entry once, and answers with the first that works. For an agent only the model changes; the
        prompt, tools and knowledge stay the agent&apos;s. A caller&apos;s own mistake is never
        retried, and a policy refusal of the model the caller asked for answers 403; a forbidden
        model that only appears in a chain is skipped. A fallback happens only before any token has
        reached the caller. Every switch is audited as <C>gateway.fallback</C>.
      </P>

      <H2 id="governance">Governance</H2>
      <UL>
        <li>
          <strong>Identity.</strong> The turn runs on the chat route&apos;s internal channel as the
          key&apos;s owner; data tools read what the owner may read.
        </li>
        <li>
          <strong>Model rules.</strong> IAM allow-lists apply to the model that answers, requested
          or fallen back to. See <DocLink to="/docs/iam">Access control</DocLink>.
        </li>
        <li>
          <strong>Budgets.</strong> The owner&apos;s personal and group budgets apply, and the
          key&apos;s own monthly ceiling on top; every trace made through the key carries the key as
          its cost scope, so the ceiling is measured. Over budget answers 429{" "}
          <C>insufficient_quota</C>.
        </li>
        <li>
          <strong>Audit.</strong> <C>gateway.chat</C> for every turn — including whether the cache
          answered it — <C>gateway.cache.clear</C> when an owner empties the cache,{" "}
          <C>gateway.fallback</C> for every switch, <C>gateway.access.denied</C> for a revoked,
          expired, out-of-scope or throttled key with the caller&apos;s address; agent turns also
          audit <C>agent.chat</C>. A metric query audits <C>metric.query</C> with{" "}
          <C>via: gateway</C>, the key, the compiled SQL and a digest of the result.
        </li>
        <li>
          <strong>Traces.</strong> Each turn is an execution trace under the owner with the
          agent&apos;s name, so Observability shows gateway traffic beside everything else.
        </li>
      </UL>
      <Callout title="Errors use the OpenAI shape">
        <C>{'{ "error": { "message", "type", "code" } }'}</C> with codes <C>invalid_api_key</C>{" "}
        (401), <C>insufficient_scope</C> and <C>model_not_allowed</C> (403), <C>model_not_found</C>{" "}
        (404), <C>rate_limit_exceeded</C> and <C>insufficient_quota</C> (429),{" "}
        <C>invalid_request_error</C> (400), <C>upstream_error</C> (502).
      </Callout>

      <H2 id="cache">Semantic cache</H2>
      <P>
        The same question asked twice costs twice. A key can switch on a cache that matches on the{" "}
        <strong>meaning</strong> of a question rather than its bytes, so &ldquo;what was revenue
        last quarter&rdquo; and &ldquo;how much revenue did we make last quarter&rdquo; are one
        question, answered once. It is <strong>off unless a key turns it on</strong> — on the key
        when it is minted, or from the <C>Cache</C> column afterwards. Nobody inherits one by
        upgrading, because a cache that answers a question with a nearly identical question&apos;s
        answer is a correctness risk that has to be chosen deliberately.
      </P>
      <P>
        An entry belongs to one owner, one target (the agent id, or <C>provider/model</C> for a bare
        model call) and one system instruction. No answer crosses a user, an agent, or a differently
        instructed run of the same agent. There is no global cache and no way to ask for one.
      </P>
      <UL>
        <li>
          <strong>Never cached: a conversation with a history.</strong> &ldquo;And for
          Europe?&rdquo; means nothing without what came before it, and matching on the last message
          alone would answer it with whatever the last person who asked that got.
        </li>
        <li>
          <strong>Never cached: a turn above the temperature ceiling.</strong> A high temperature
          asks for variety; serving it from cache answers a different question than the one asked.
        </li>
        <li>
          <strong>Never cached: an answer that used a tool.</strong> It read something live, and
          freezing it for a day would serve yesterday&apos;s number tomorrow.
        </li>
        <li>
          <strong>What you get back.</strong> Every reply carries <C>X-Gateway-Cache</C> —{" "}
          <C>hit</C>, <C>miss</C>, <C>skip</C> (the cache is on but this call was not eligible) or{" "}
          <C>off</C>. A hit sets <C>X-Gateway-Model</C> to the model that wrote the answer, puts{" "}
          <C>cached</C> in the <C>agentswarms</C> object with the similarity and the question it
          matched, and reports zero usage, because a hit spends nothing at the provider.
        </li>
        <li>
          <strong>It still costs one embedding</strong> of the question, on the owner&apos;s
          connected embedding provider — the same one the knowledge bases use, roughly three orders
          of magnitude less than a completion. With no embedding provider connected, every call
          simply misses.
        </li>
      </UL>
      <P>
        The cache is consulted <strong>after</strong> every check that can refuse a call — inactive
        key, wrong scope, forbidden model, exhausted budget — and before the first provider call. A
        refused key stays refused whether or not the answer happens to be sitting in a table. A hit
        audits <C>gateway.chat</C> with <C>cache: hit</C>, the similarity and zero tokens; flipping
        the switch on a key audits through the key table&apos;s own trigger; and emptying the cache
        from the same card audits <C>gateway.cache.clear</C>.
      </P>
      <Callout title="0.97 similarity is deliberately high">
        Two questions a cosine hair apart can still want different answers — &ldquo;revenue in
        2025&rdquo; against &ldquo;revenue in 2024&rdquo; — and a cache that answers the wrong one
        is worse than one that misses. Lower it under Admin &rarr; Developer runtime only with a
        corpus of questions you have looked at.
      </Callout>

      <H2 id="limits">Limits</H2>
      <Table
        headers={["Setting", "Default", "Where"]}
        rows={[
          [
            "AI_GATEWAY_RATE_LIMIT_PER_MIN",
            "60",
            "Calls a minute one key may make unless it sets its own; Admin → Developer runtime.",
          ],
          [
            "AI_GATEWAY_FALLBACK_MODELS",
            "none",
            "Comma-separated provider/model entries every call may fall back to, after the key's chain.",
          ],
          [
            "AI_GATEWAY_METRICS_MAX_ROWS",
            "10,000",
            "Rows one metrics query may return; a smaller limit in the request wins. Admin → Developer runtime.",
          ],
          [
            "AI_GATEWAY_CACHE_SIMILARITY",
            "0.97",
            "Similarity a cached question must reach to answer a new one; Admin → Developer runtime.",
          ],
          [
            "AI_GATEWAY_CACHE_TTL_HOURS",
            "24",
            "Hours a cached answer stays reusable; expired rows are never served.",
          ],
          [
            "AI_GATEWAY_CACHE_MAX_TEMPERATURE",
            "0.3",
            "Above this temperature a turn is neither served from nor written to the cache.",
          ],
          [
            "Fallback entries per key",
            "10",
            "Entries that do not parse as provider/model are dropped when saved, and said so.",
          ],
        ]}
      />

      <H2 id="with-a-model-gateway">Alongside a model gateway</H2>
      <P>
        A model gateway, such as one the platform can route its own traffic through (Integrations →
        LLM gateway), sits in front of model providers: keys, routing, fallbacks and spend for raw
        models. This endpoint sits in front of your <strong>agents</strong> as well as your models,
        and it inherits the platform&apos;s governance instead of carrying its own copy. If you
        already run a model gateway, keep it as the outbound route and put this endpoint in front of
        the agents.
      </P>

      <H3 id="troubleshooting">Troubleshooting</H3>
      <Table
        headers={["Symptom", "Cause and fix"]}
        rows={[
          [
            "401 invalid_api_key",
            "Missing, malformed, revoked or expired key. Mint a new one under Integrations → LLM gateway.",
          ],
          [
            "404 model_not_found",
            "model is neither agent:<name or id> nor <provider>/<model>, the agent is inactive, or two agents share the name — use agent:<id>.",
          ],
          [
            "403 insufficient_scope",
            "The key lacks the scope, or the agent is not on its allow-list.",
          ],
          [
            "403 model_not_allowed",
            "Your IAM model rules forbid the model, or the key's model patterns do.",
          ],
          ["429 insufficient_quota", "The owner's or the key's monthly budget is spent."],
          [
            "The reply came from a different model",
            "A fallback fired; X-Gateway-Model names it and the audit log has gateway.fallback with the reason.",
          ],
          [
            "The same answer keeps coming back",
            "The key's semantic cache is answering. X-Gateway-Cache: hit says so; clear the cache or turn the switch off on the key.",
          ],
          [
            "X-Gateway-Cache is always skip",
            "The cache is on but nothing qualifies: the calls are follow-ups with a history, or the temperature is above the ceiling.",
          ],
          [
            "X-Gateway-Cache is always miss",
            "Nothing similar enough is stored yet, the answers used tools, or no embedding provider is connected for the owner.",
          ],
          [
            "404 model_not_found on /metrics/query",
            "The name is not among GET /metrics: not a model the owner owns or is granted. A model the key's allow-list excludes answers 403 model_not_allowed.",
          ],
          [
            "400 on /metrics/query names a field",
            "The request or the compiler refused it: an unknown metric or dimension, a grain on a non-time dimension, a missing parameter. GET /metrics shows the vocabulary.",
          ],
        ]}
      />

      <NextPrev current="/docs/gateway" />
    </>
  );
}
