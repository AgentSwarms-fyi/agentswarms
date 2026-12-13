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
  Prereqs,
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/budgets")({
  head: () => ({
    meta: [
      { title: "Budgets & cost — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Cap spend per user, group, embed key or API key; understand what drives cost; and set retention for chats, transcripts and traces.",
      },
      { property: "og:title", content: "Budgets & cost — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Control what agents cost, and how long data is kept.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/budgets" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/budgets" }],
  }),
  component: BudgetsPage,
});

function BudgetsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Govern & operate"
        title="Budgets & cost"
        description="Agents spend money on every turn, and a looping graph or a public embed can spend a lot of it quickly. Caps are the control that turns a bad day into a stopped run."
      />

      <Shot
        src="/docs-shots/budgets/cap.png"
        alt="The AI Budgets page: the three budgets that can apply to a call, and the Monthly hard cap card at $20 a month with $0.10 spent this month (0.5% used), noting that the cap is tracked but not enforced on this deployment"
        width={784}
        height={416}
        caption="Observability → AI Budgets. Here the cap is tracked, not enforced: the card says so and names the setting that turns enforcement on."
      />

      <H2 id="what-costs">What actually costs money</H2>
      <P>
        Model calls, billed per token in and out. Everything else is rounding. The things that make
        it add up faster than people expect:
      </P>
      <Table
        headers={["Driver", "Why it costs"]}
        rows={[
          [
            "Retrieved context",
            "Every retrieved chunk is input tokens on every turn that carries it.",
          ],
          [
            "Conversation history",
            "A long chat resends its history each turn — cost grows with the conversation.",
          ],
          [
            "Tool loops",
            "Each tool round trip is another full model call with the transcript so far.",
          ],
          ["Swarm fan-out", "Parallel branches multiply calls; a loop node multiplies them again."],
          [
            "Deep document generation",
            "A large deck is a big plan plus a vision model reading up to ten of its slides.",
          ],
          [
            "Public embeds",
            "Unbounded strangers, at your expense — the case that most needs a cap.",
          ],
        ]}
      />

      <H2 id="budgets-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            Nothing to switch on for tracking: every model call is costed and counted against the
            caps that apply to it.
          </>,
          <>
            For a cap to <em>refuse</em> calls, the operator sets <C>ENFORCE_BUDGET_CAP</C> on the
            deployment (see <a href="#enforcement">Enforcement is opt-in</a>). The Monthly hard cap
            card says which is true on yours.
          </>,
          <>Group caps are set by an administrator, in Admin → IAM → Budgets.</>,
        ]}
      />

      <H2 id="caps">Setting caps</H2>
      <P>
        Up to three caps apply to a call, and the strictest wins: your own, a shared ceiling for
        each group you belong to, and a cap on the key or embed that made the call.
      </P>

      <H3 id="cap-user">Your monthly cap</H3>
      <P>
        Open <strong>Observability → AI Budgets</strong>. Everything on the page saves as you change
        it; the button at the bottom says what the last save did.
      </P>
      <FieldList
        items={[
          {
            name: "Monthly hard cap",
            body: "Your own spend across everything you do, per calendar month. Drag Cap amount, or type into USD / month for a figure the slider does not reach. An emptied box writes nothing, and leaving it puts the stored figure back. Under it, Month-to-date spend reads the spend against the cap, with a badge that turns amber at 75% and red at 100%, or “unavailable” when the spend cannot be read.",
            default: "$5 a month: small on purpose, so an unconfigured instance is not an open tab",
            limits: "The slider runs from $10 to $5,000 in steps of $10",
          },
          {
            name: "Enable spend alerts",
            body: "Emails you as spend crosses each threshold.",
            default: "On",
          },
          {
            name: "Alert thresholds",
            body: "90% only; 75% and 90%; 50%, 75%, 90%; or 25%, 50%, 75%, 90%.",
            default: "50%, 75%, 90%",
          },
          {
            name: "Agent-specific limits",
            body: "For each of your agents, Max spend / day and Auto-disable on limit. Stored, but not enforced yet (see below).",
            default: "$10 a day; auto-disable off",
          },
        ]}
      />
      <Callout kind="warn" title="Agent-specific limits are stored, not enforced">
        The page&apos;s per-agent daily limit and its auto-disable switch are saved, but nothing in
        the platform reads them yet: an agent past its daily figure keeps running. Rely on the
        monthly cap: it is the one that can refuse calls (see Enforcement is opt-in, below).
      </Callout>

      <H3 id="cap-scoped">Group, key and embed caps</H3>
      <Table
        headers={["Cap", "Applies to", "Where it is set", "Why you would set it"]}
        rows={[
          [
            "Group",
            "Everyone in an IAM group, shared",
            "Admin → IAM → Budgets: Monthly cap (USD) for each group (empty is No limit), with Enforced and Alerts beside it",
            "A team's combined monthly ceiling",
          ],
          [
            "Embed",
            "One public embed placement",
            "Monthly AI budget (USD, optional) when you create the embed (see Embedding). It is saved once, at creation",
            "The most important one to set — unbounded strangers, at your expense",
          ],
          [
            "AI gateway key",
            "One AI gateway key",
            "Monthly budget (USD) when you create or edit the key (see AI Gateway)",
            "A ceiling on whatever that key is wired into",
          ],
          [
            "Swarm API key",
            "One deployed swarm's key",
            "No screen sets it, and none of a run's spend is counted against the key yet, so a cap stored for one never trips",
            "Meant to bound a retry storm in someone else's code. Until it counts, use the owner's personal or group cap, and the key's rate and concurrency limits",
          ],
        ]}
      />
      <P>
        Every cap is a calendar-month figure in USD and must be greater than zero. Each is stored as
        a <C>budget_limits</C> row (<C>scope_type</C> <C>group</C>, <C>embed_key</C>,{" "}
        <C>gateway_key</C> or <C>swarm_api_key</C>), which can be turned off without deleting it.
      </P>
      <Callout kind="info">
        Where several caps apply, the <strong>most restrictive wins</strong>. A user with a $50
        personal cap who belongs to a group capped at $20 is limited to $20.
      </Callout>

      <H3 id="enforcement">Enforcement is opt-in</H3>
      <P>
        Caps only <em>block</em> when <C>ENFORCE_BUDGET_CAP</C> is set on the deployment (accepted
        values: <C>1</C>, <C>true</C>, <C>yes</C>). Without it they still track and alert, but every
        call proceeds.
      </P>
      <Callout kind="why">
        The default is off because <C>monthly_cap_usd</C> ships at $5, a value nobody chose.
        Enforcing it on upgrade would have started refusing model calls on every instance running
        with the default, most of which never meant a $5 ceiling to bite. Turn it on deliberately
        once your caps reflect reality — and do turn it on before exposing a public embed.
      </Callout>
      <Callout kind="warn" title="The check fails open — unless you say otherwise">
        Cap evaluation happens before a call is dispatched. If the spend <em>lookup itself</em>{" "}
        errors, work continues by default rather than the platform bricking itself over an
        accounting question — enforcement is a cost control, not a security boundary, and an outage
        in it should not take down your agents.
        <br />
        <br />
        Set <C>BUDGET_FAIL_CLOSED=true</C> to invert that and have an unknown figure refuse the call
        instead. Either way the failure is logged; the difference is whether an unreadable number is
        treated as "probably fine" or "not proven safe". Public embeds are the usual reason to
        choose the second.
      </Callout>
      <Callout kind="info" title="Unknown is not zero">
        A failed lookup is recorded as <em>unknown</em>, never as $0 spent. That distinction is the
        whole reason the setting above can exist: for a while both outcomes produced the same
        number, so a slow query silently read as "nothing spent yet" and every cap passed.
      </Callout>

      <H2 id="worked">Worked example: a support bot on a public site</H2>
      <P>
        The shape that costs people money unexpectedly — an embed anyone can use, spending your
        credits, with no login to rate-limit against. Here is the whole configuration, in the order
        it wants doing.
      </P>
      <Steps
        items={[
          {
            title: "Turn enforcement on before the embed is public",
            body: (
              <>
                Set <C>ENFORCE_BUDGET_CAP=true</C> and <C>BUDGET_FAIL_CLOSED=true</C> on the
                deployment, then restart. Without the first, caps only alert. Without the second, a
                spend query that times out reads as "not proven over" and the call proceeds.
              </>
            ),
          },
          {
            title: "Give yourself a personal ceiling",
            body: (
              <>
                <strong>Observability → AI Budgets</strong>, set <C>monthly_cap_usd</C> to a figure
                you would genuinely be unhappy to exceed. This is the backstop, not the control —
                everything you own counts against it, including your own testing.
              </>
            ),
          },
          {
            title: "Cap the embed key itself",
            body: (
              <>
                This is the one that matters. A scoped cap on the <C>embed_key</C> bounds what that
                one placement can spend, whoever is using it — so a leaked key, or a bot that
                discovers the widget, drains a number you chose rather than your whole allowance.
                Start low; you can raise it once you have a week of real traffic.
              </>
            ),
          },
          {
            title: "Set alert thresholds below the cap",
            body: (
              <>
                Thresholds fire once each per calendar month, at the highest one crossed, so a busy
                afternoon does not produce a stream of mail. Pick values that leave you time to act
                — 50 and 80 give you warning; 95 mostly tells you it already happened.
              </>
            ),
          },
          {
            title: "Check the attribution after a day of traffic",
            body: (
              <>
                In <DocLink to="/docs/analytics">Analytics</DocLink>, confirm the embed's calls are
                landing against the key and not just against you. If they are not scoped, the
                per-key cap has nothing to measure and only the personal cap is holding.
              </>
            ),
          },
        ]}
      />
      <Callout kind="warn" title="A cap is a ceiling, not a brake">
        Enforcement is checked before a call is dispatched, and month-to-date spend is cached
        briefly, so the last few calls before a cap engages can carry you slightly past it. Size the
        cap as "the most I am willing to lose", not "the exact amount I will be billed", and pair it
        with rate limits — see <DocLink to="/docs/embedding">Embedding</DocLink>.
      </Callout>

      <H2 id="how-cost-is-computed">How a number becomes a cost</H2>
      <P>
        Every figure on this page is an <strong>estimate the platform computes</strong>, not an
        invoice line from your provider. Knowing the two places it can drift keeps you from
        reconciling the wrong thing at month end.
      </P>

      <H3 id="cost-tokens">Tokens: measured, or approximated</H3>
      <P>
        When a provider returns a <C>usage</C> block, those counts are used verbatim. When it does
        not — some streaming responses, some gateways — the text is approximated at roughly one
        token per 3.8 characters, and the trace is marked <C>tokens_estimated</C> so you can tell
        the two apart in <DocLink to="/docs/analytics">Analytics</DocLink>.
      </P>

      <H3 id="cost-price">Price: resolved per provider, per model</H3>
      <P>
        The same model does not cost the same everywhere — a gateway adds a margin, a cloud has its
        own rate card — so price is looked up by <em>provider and model together</em>, in this
        order:
      </P>
      <Table
        headers={["Layer", "Where it comes from", "Why it wins"]}
        rows={[
          [
            "Provider-reported",
            "The provider's own response (e.g. OpenRouter usage.cost)",
            "It is what you were actually charged, not what a table predicts — no price sheet can outrank the bill",
          ],
          [
            "Operator override",
            "Set by an admin",
            "Committed-use and enterprise-agreement rates are not list price, and no public source knows yours",
          ],
          [
            "Synced catalog",
            "Public price data vendored into the repo",
            "Broad coverage, reviewed in version control rather than fetched at runtime",
          ],
          ["Bundled table", "Ships with the app", "Keeps an air-gapped install pricing its calls"],
          [
            "Self-hosted",
            "Ollama, vLLM",
            "Runs on hardware you already pay for — a known zero, not an unknown one",
          ],
        ]}
      />
      <P>
        A cost under a cent keeps two significant digits wherever it is shown, so a call to a cheap
        model reads <C>$0.0000046</C>, not <C>$0.0000</C>, and is never mistaken for a free one.
        Zero is <C>$0.00</C>; totals and caps are in whole cents. The database keeps six places, so
        a trace shows that call as <C>$0.000005</C>.
      </P>
      <Callout kind="warn" title="A model nobody has priced counts as $0">
        If none of those layers knows a model, the call is recorded with real tokens and a cost of
        zero, and the trace is flagged <C>pricing_missing</C>. It still appears in your usage; it
        contributes nothing to a cap. Add an override for anything that shows up, or run{" "}
        <C>npm run prices:refresh</C> to pull current rates.
      </Callout>
      <Callout kind="info" title="Totals say so when they are a floor">
        A SUM cannot carry a flag, so a total containing unpriced calls used to look authoritative
        while under-counting. Spend figures across the app now render as <C>$12.34+?</C> when any
        call underneath them had no known rate, and the tooltip says how many. A plain figure means
        every call in it was priced.
      </Callout>
      <Callout kind="info" title="A reported zero is not a missing price">
        When a provider reports the cost itself, a zero is a measurement — a free tier, a cached
        response — and is recorded as $0.00 with no flag. Absence of a price and a price of nothing
        are different facts, and only the first is a gap in your accounting.
      </Callout>
      <Callout kind="info">
        Historical rows keep the price that applied when they were written. A vendor changing their
        rate does not silently rewrite last quarter's spend — which is what you want for an audit,
        and what to remember when a figure disagrees with today's price sheet.
      </Callout>

      <H2 id="reduce">Reducing spend</H2>
      <UL>
        <li>
          <strong>Use smaller models for mechanical steps.</strong> Routing, classification and
          extraction rarely need a frontier model — and in a swarm, each node picks its own.
        </li>
        <li>
          <strong>Retrieve less.</strong> Fewer, better chunks beat many mediocre ones on both cost
          and accuracy.
        </li>
        <li>
          <strong>Shorten conversations.</strong> Memory summarisation exists so a long chat doesn't
          resend everything forever.
        </li>
        <li>
          <strong>Cap loop iterations</strong> in swarms. An unbounded loop is the classic runaway.
        </li>
        <li>
          <strong>Import rather than direct-query</strong> for dashboards many people open.
        </li>
        <li>
          <strong>Check Analytics for the top spender.</strong> It is usually one agent or one
          integration, not a broad increase.
        </li>
      </UL>

      <H2 id="retention">Retention</H2>
      <P>
        Cost isn't the only thing worth bounding. Four retention windows are configurable, and each
        is enforced by a scheduled purge:
      </P>
      <Table
        headers={["Data", "Where to set it", "Default"]}
        rows={[
          [
            "Chat history and generated documents",
            <>
              Agent Builder → Memory (
              <DocLink key="c" to="/docs/agents">
                per agent
              </DocLink>
              )
            </>,
            "7 days (minimum 7; can be increased)",
          ],
          [
            "Embed transcripts",
            <DocLink key="e" to="/docs/embedding">
              Per embed key
            </DocLink>,
            "30 days",
          ],
          [
            "Traces and runs",
            <DocLink key="t" to="/docs/analytics#retention">
              Admin → IAM → Settings → Data retention
            </DocLink>,
            "7 days (up to a year)",
          ],
          [
            "Audit events",
            <DocLink key="a" to="/docs/analytics#retention">
              Admin → IAM → Settings → Data retention
            </DocLink>,
            "30 days (up to a year)",
          ],
        ]}
      />
      <P>
        When chat history is purged, the generated documents stored with it are deleted from storage
        too — the file doesn't outlive the conversation that produced it.
      </P>
      <Callout kind="info">
        Retention is a privacy control as much as a storage one. The shortest window that still
        serves your purpose is the right answer, particularly for public embeds where strangers type
        personal details into a chat box.
      </Callout>

      <H3 id="alerts">Alerts</H3>
      <P>
        A budget warns before it stops anything — a hard stop at 100% with no warning is how a team
        finds out by being blocked. Thresholds default to <strong>50%, 75% and 90%</strong>, and
        each one emails once per month: the check runs after every model call, so "notify on
        crossing" has to mean once. Crossing 100% sends its own message, tracked separately so a 90%
        warning cannot suppress it.
      </P>
      <Table
        headers={["Scope", "Who is emailed", "Default"]}
        rows={[
          [
            "Personal cap",
            "The person whose budget it is",
            <>
              On — see <strong key="a">Observability → AI Budgets</strong>
            </>,
          ],
          [
            "Group cap",
            "Superadmins — the people who can raise it",
            <>
              <strong key="b">Off</strong> — enable per group under Admin → IAM → Budgets
            </>,
          ],
        ]}
      />
      <Callout kind="why" title="A team alert goes to admins, not to the team">
        Only a superadmin can raise a group cap, so they are the people who can act on the warning.
        Mailing every member would also publish the team's total spend to the whole team, which is a
        disclosure decision nobody made when they set a budget. If you want members notified, that
        should be a deliberate choice rather than a side effect of capping them.
      </Callout>
      <Callout kind="info" title="Alerting and enforcing are separate switches">
        A group can be warned without being blocked, and blocked without being warned. That is what
        makes it safe to introduce a cap: turn alerts on first, watch a month of real spend against
        the number you guessed, and enable enforcement once you know the guess was right.
      </Callout>

      <H3 id="attribution">Attribution</H3>
      <P>
        Every model call is recorded with the user, agent and credential that caused it, so spend
        can be traced to a person, a swarm, an embed key or an API key. See{" "}
        <DocLink to="/docs/analytics">Analytics &amp; audit</DocLink>.
      </P>

      <NextPrev current="/docs/budgets" />
    </>
  );
}
