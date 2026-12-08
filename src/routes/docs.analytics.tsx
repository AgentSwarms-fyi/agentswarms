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
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/analytics")({
  head: () => ({
    meta: [
      { title: "Analytics — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "AgentSwarms analytics: spend over time, cost by provider and agent, and the swarm observability view with canvas replay, execution timeline, and data flow.",
      },
      { property: "og:title", content: "Analytics — AgentSwarms Documentation" },
      {
        property: "og:description",
        content:
          "Spend analytics and swarm observability: canvas replay, execution timeline, data flow.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/analytics" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Analytics — AgentSwarms Documentation" },
      {
        name: "twitter:description",
        content:
          "Spend analytics and swarm observability: canvas replay, execution timeline, data flow.",
      },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/analytics" }],
  }),
  component: AnalyticsDoc,
});

function AnalyticsDoc() {
  return (
    <>
      <DocsHeader
        eyebrow="Govern & operate"
        title="Analytics"
        description="Two views built on the same telemetry: workspace-level cost analytics at /analytics, and per-run swarm observability that replays a swarm execution node by node."
      />

      <Shot
        src="/docs-shots/analytics/spend.png"
        alt="The Analytics page: tiles for spend this month with its change on last week, total tokens in and out, average latency and active agents, and the Spend over time chart for the last 30 days, by day"
        width={784}
        height={650}
        caption="Observability → Analytics. Administrators also see spend per user and per group above these tiles."
      />

      <H2 id="analytics-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A signed-in account. <strong>Analytics</strong> sums the same calls{" "}
            <DocLink to="/docs/debugging">Traces &amp; Logs</DocLink> lists, so it fills in by
            itself once agents run.
          </>,
          <>
            Nothing run yet? The empty page offers <strong>Generate sample data</strong>, which
            writes example traces to your account so you can explore the charts.
          </>,
          <>
            To see spend per user and per IAM group across the whole instance (the{" "}
            <strong>Team spend</strong> card), a superadmin account.
          </>,
        ]}
      />

      <H2 id="overview">Cost analytics</H2>
      <P>
        The cards and the two donuts cover the last 30 days of your calls (Spend MTD, the calendar
        month); the spend chart covers the range you pick, and the page reads further back when you
        pick a longer one. One read holds up to 5,000 calls, newest first. When a window has more,
        the title says how many of how many are loaded, a line under it says how far back the cards
        reach, and the chart leaves the time before that blank rather than drawing it as $0. It
        leads with four numbers:
      </P>
      <FieldList
        items={[
          {
            name: "Spend (MTD)",
            body: "What this calendar month has cost so far, with the change against the week before. A total that includes calls on a model with no known price is marked as a floor, and the week-on-week change is left out when it cannot be compared fairly.",
          },
          {
            name: "Total tokens",
            body: "Tokens in and out across the 30 days, in thousands, with the split underneath.",
          },
          {
            name: "Avg latency",
            body: "The mean time a call took, across every model.",
          },
          {
            name: "Active agents",
            body: "How many different agents, swarms and features made a call in the 30 days.",
          },
        ]}
      />
      <P>Then three charts:</P>
      <UL>
        <li>
          <strong>Spend over time</strong> — spend bucketed by hour, day or week over the window you
          pick (24h, 7d, 1m, 6m or a custom range, which includes its last day). Spikes are worth
          chasing the same day; they are usually one experiment, one loop, or one oversized context.
        </li>
        <li>
          <strong>Cost by provider</strong> — where the money goes across AgentSwarms AI, OpenAI,
          Anthropic, and any bring-your-own-key providers you've connected.
        </li>
        <li>
          <strong>Cost by agent</strong> — almost always the chart with the surprise in it: one
          agent on one expensive model tends to dominate.
        </li>
      </UL>
      <P>
        Spend caps and alerts live in <DocLink to="/docs/budgets">Budgets</DocLink>; per-run detail
        lives in <DocLink to="/docs/debugging">traces</DocLink>.
      </P>
      <Callout kind="info" title="These are estimates, and they can be undercounts">
        Cost is computed per call from token counts and a stored price for that model — not read
        back from your provider's invoice, so it will not tie out exactly against a bill that
        applies its own rounding, discounts and minimums. Use these charts to find the expensive
        agent; use the invoice to settle the amount.
        <br />
        <br />
        The sharper caveat: a model the price table does not know is recorded at{" "}
        <strong>zero</strong>, and zero is indistinguishable from cheap once it reaches a chart.
        Those calls are marked <C>pricing_missing</C> on the trace, and calls whose token counts
        were estimated rather than reported by the provider are marked <C>tokens_estimated</C> — so
        a total that looks too low can be checked rather than guessed at. See{" "}
        <DocLink to="/docs/budgets#how-cost-is-computed">how cost is computed</DocLink>.
      </Callout>

      <H2 id="spike">Tracing a spend spike</H2>
      <P>
        The charts above tell you <em>that</em> something changed. This is the path from there to
        the specific cause, in the order that narrows fastest — each step cuts the search space
        rather than adding detail.
      </P>
      <Steps
        items={[
          {
            title: "Find the day on Spend over time",
            body: "A step change and a spike mean different things. A spike is usually one experiment or one runaway loop and is over. A step up that never comes back down is a change you shipped — a new model, a bigger context, a schedule that now runs hourly.",
          },
          {
            title: "Narrow to a provider, then an agent",
            body: (
              <>
                <strong>Cost by provider</strong> tells you which account is being charged;{" "}
                <strong>Cost by agent</strong> is where the surprise usually is. One agent on one
                expensive model routinely accounts for most of a bill.
              </>
            ),
          },
          {
            title: "Open that agent's runs in Traces & Logs",
            body: (
              <>
                Sort by cost. You are looking for whether the spend is many ordinary runs or a few
                enormous ones, because the fix is completely different — see{" "}
                <DocLink to="/docs/debugging">Logs &amp; traces</DocLink>.
              </>
            ),
          },
          {
            title: "Open the most expensive run and read it step by step",
            body: (
              <>
                Every step carries its own tokens and cost. The cause is nearly always visible as
                one of a few shapes: a loop that ran its full iteration count, a retrieval that
                pulled far more context than the answer needed, or a prompt that grew because
                history is being resent every turn.
              </>
            ),
          },
        ]}
      />
      <Table
        headers={["What you find", "What it usually is", "Where to fix it"]}
        rows={[
          [
            "Many runs, each ordinary",
            "Volume, not waste — something is calling the agent more than you thought, often a schedule or an embed.",
            <>
              A per-key cap in{" "}
              <DocLink key="a" to="/docs/budgets">
                Budgets
              </DocLink>
              , or a rate limit on the embed.
            </>,
          ],
          [
            "A few enormous runs",
            "A loop hitting its ceiling, or a swarm branch nobody expected to be taken.",
            <>
              Lower the loop&apos;s <strong key="b">Max iterations</strong>, or fix the condition
              that routes into it —{" "}
              <DocLink key="c" to="/docs/swarms">
                Swarm Canvas
              </DocLink>
              .
            </>,
          ],
          [
            "One step dominating a run",
            "Too much retrieved context, or a strong model doing mechanical work.",
            <>
              Lower top-K, or split the step onto a smaller model —{" "}
              <DocLink key="d" to="/docs/models">
                Models
              </DocLink>
              .
            </>,
          ],
          [
            "Input tokens climbing across a conversation",
            "The whole history is being resent each turn.",
            <>
              Shrink the memory window or enable summarisation —{" "}
              <DocLink key="e" to="/docs/agents/knowledge-and-memory" hash="memory">
                Memory
              </DocLink>
              .
            </>,
          ],
        ]}
      />
      <Callout kind="why" title="Caps are how you stop it happening again">
        Everything above is diagnosis after the fact, and analytics is retrospective by nature — it
        tells you what an unbounded thing already cost. A budget cap is the part that makes the next
        one impossible rather than merely visible, and caps only block when the deployment sets{" "}
        <C>ENFORCE_BUDGET_CAP</C>; unset, they alert and let the spend through. Any instance with a
        public embed on it should have both.
      </Callout>

      <H2 id="swarm-observability">Swarm observability</H2>
      <P>
        Swarm runs get their own deep-inspection view at{" "}
        <DocLink to="/docs/debugging">Observability → Swarm Traces</DocLink>. Opening a run shows
        three tabs:
      </P>
      <FieldList
        items={[
          {
            name: "Canvas",
            body: "The swarm graph as it was at run time, so you can see the shape of what executed — including for runs of swarms you've since edited.",
          },
          {
            name: "Timeline",
            body: "The execution order, node by node, with each step's kind and model. Clicking a step opens its detail: input, output, thinking, tool calls, and the knowledge-base passages it was given.",
          },
          {
            name: "Data flow",
            body: "Every message that crossed an edge — which node produced it, which node consumed it. This is where context-window problems become visible: you can see exactly how much text was handed to each node.",
          },
        ]}
      />

      <P>
        A run&apos;s record is written by the server, never from the page: its owner can read it but
        not edit or delete it, a step or a run that has finished is never rewritten, and a
        run&apos;s totals are summed from its own steps. A parked run&apos;s resume state is equally
        out of reach, so what an approver approved is what runs after the approval. With{" "}
        <C>PERSIST_PROMPT_BODIES=false</C>, canvas runs keep the same skeleton as every other trace
        and drop the text.
      </P>

      <Note>
        The workflow that pays off: after any interesting swarm run, open its timeline and find the
        slowest and the most expensive step. Those two nodes are nearly always the next thing worth
        optimizing — a cheaper model, a tighter prompt, or a parallel branch.
      </Note>

      <H2 id="monitoring">Service monitoring</H2>
      <P>
        <strong>Admin → Monitoring</strong> answers the operator&rsquo;s question rather than the
        analyst&rsquo;s: is every piece of this deployment actually running, and what is the machine
        doing right now? It is superadmin-only, because it reports hostnames, container limits and
        which internal services exist.
      </P>
      <Table
        headers={["Panel", "What it shows"]}
        rows={[
          [
            "CPU",
            "Utilisation sampled across all cores, with the core count, the container's CPU quota when one is set, and the 1/5/15-minute load averages.",
          ],
          [
            "Memory",
            "Used against the total — and it says which total: a container's cgroup LIMIT when there is one, otherwise host RAM. Showing 3 GB of 64 GB while the container dies at 4 GB would be worse than showing nothing.",
          ],
          [
            "Disk",
            "Usage of the filesystem the app is installed on, where the platform reports it.",
          ],
          [
            "App process",
            "Resident memory, heap used against heap total, and how long this process has been up.",
          ],
          [
            "Services",
            "One row per service — the app, Supabase, and every optional container — with its status, response time and the address that answered.",
          ],
        ]}
      />
      <Callout kind="info">
        <strong>Optional services are not incidents.</strong> A profile you never started reads
        &ldquo;Not running&rdquo; in grey, with the command that would start it — not a red
        &ldquo;Down&rdquo;. Only a required service failing, or any service answering badly, is
        counted in &ldquo;needing attention&rdquo;. A status page that cries wolf is one people stop
        opening.
      </Callout>
      <P>
        The view refreshes every 15 seconds while open (toggleable), and each probe reports what the
        service itself says — the document renderer&rsquo;s LibreOffice availability, for instance,
        appears alongside its status rather than being assumed from the fact that it answered.
      </P>

      <H2 id="audit-timeline">The audit timeline</H2>
      <P>
        The timeline merges <strong>three</strong> sources at read time, which is why an action can
        appear here without a matching row in any single table:
      </P>
      <Table
        headers={["Source", "Contributes"]}
        rows={[
          [
            <C key="a">audit_events</C>,
            "User and admin activities — sign-ins, publishes, grants, deletes, agent chats",
          ],
          [
            <C key="b">execution_traces</C>,
            <>
              Model calls, surfaced as the <C key="m">model.call</C> action
            </>,
          ],
          [
            <C key="c">swarm_runs</C>,
            <>
              Swarm executions, surfaced as <C key="s">swarm.run</C>
            </>,
          ],
        ]}
      />
      <P>
        Non-administrators see only their own rows — the scoping is done by row-level security, not
        by the query — while a superadmin sees the whole workspace.
      </P>

      <H2 id="retention">Retention</H2>
      <Table
        headers={["Setting", "Default", "Range", "Notes"]}
        rows={[
          [
            <C key="a">audit_retention_days</C>,
            "365",
            "1 – 365",
            "How long audit events are kept before the scheduled purge.",
          ],
          [
            <C key="b">trace_retention_days</C>,
            "0 (keep forever)",
            "0 – 3650",
            "Zero means no trace purge at all. Set it deliberately — traces can hold prompt bodies.",
          ],
          [
            <C key="c">AUDIT_ARCHIVE_ON_PURGE</C>,
            "on",
            "env var",
            "Purged events are archived rather than dropped. Set it to 0, false or no to drop them instead.",
          ],
        ]}
      />
      <Callout kind="warn" title="Traces are kept forever by default">
        <C>trace_retention_days</C> ships at 0, meaning nothing is ever purged. Combined with{" "}
        <C>PERSIST_PROMPT_BODIES</C>, that can mean full prompts and responses accumulating
        indefinitely — and on a busy instance <C>execution_traces</C> and <C>swarm_runs</C> are the
        fastest-growing tables you have. Set a window in{" "}
        <strong>Admin → IAM → Settings → Trace retention</strong>. The purge has always run on the
        scheduled maintenance pass; until that field is non-zero it simply has nothing to do. See
        also <DocLink to="/docs/budgets">Budgets &amp; cost</DocLink>.
      </Callout>

      <H2 id="export">Export</H2>
      <P>
        The audit log exports as NDJSON — one JSON object per line — which streams into most log
        pipelines without transformation and stays readable when the file is large.
      </P>

      <NextPrev current="/docs/analytics" />
    </>
  );
}
