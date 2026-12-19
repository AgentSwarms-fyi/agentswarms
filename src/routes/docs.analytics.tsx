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
            <DocLink to="/docs/debugging">Traces</DocLink> lists, so it fills in by itself once
            agents run.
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
            title: "Open that agent's runs in Traces",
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
        <DocLink to="/docs/debugging">Observability → Monitoring → Swarm traces</DocLink>. It lists
        the runs begun in the last 30 days, newest first. Its <strong>Status</strong> filter
        (Failed, Waiting for an approval, Running, Succeeded) is part of the question asked of the
        database, so the count in the title stays exact past the 200 runs listed, and the address
        carries it: <C>/analytics/observability?status=suspended</C> lists the runs waiting for a
        decision. Opening a run shows three tabs:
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
        <strong>Observability → Monitoring</strong> is one page with a tab for each question, in the
        order you would ask them in an incident: everything at a glance, then what is down, what it
        used, what it wrote, what ran, who did what, and what is stored. It opens on Overview.
        Overview, Traces, Swarm traces and Audit log are everyone&rsquo;s. Health, Usage, Service
        logs and Stored data are for superadmins only, because they report hostnames, container
        limits and which internal services exist; anyone else asking for one is shown Overview.
      </P>
      <Table
        headers={["Tab", "What it shows"]}
        rows={[
          [
            "Overview",
            "What needs attention, then one tile per tab with the figure behind it, each opening its tab. See The overview below.",
          ],
          [
            "Health",
            "This replica, now, then Services: one row per service (the app, Supabase and every optional container) with its status, response time and the address that answered. When services need attention, their number is on the tab's label, red when one is down and amber when one answers badly, so it shows from any tab.",
          ],
          [
            "Usage",
            "CPU, memory and network of every container of the install over the last 15 minutes to 7 days, from the bundled metrics store, with each service's share. See Usage over time below.",
          ],
          [
            "Service logs",
            "What every platform service wrote, newest first, from the bundled log store: by service, output or errors, time range and search. See Service logs below.",
          ],
          [
            "Traces",
            "Every AI call, with its source, model, tokens, time and cost; each row opens the call's full trace. The Logs & traces guide walks through one.",
          ],
          [
            "Swarm traces",
            "Every swarm run of the last 30 days, and each run's timeline: see Swarm observability above.",
          ],
          [
            "Audit log",
            "Who did what and when; administrators see everyone's activity, everyone else their own. See The audit timeline below.",
          ],
          [
            "Stored data",
            "What this workspace holds in columnar form, dataset by dataset, and how each is stored.",
          ],
        ]}
      />
      <P>
        Each tab has its own address, so a link or a bookmark opens it and a reload stays on it: the
        page&rsquo;s own tabs are <C>/monitoring?tab=overview</C> (what <C>/monitoring</C> opens),{" "}
        <C>health</C>, <C>usage</C>, <C>logs</C> and <C>storage</C>, and Traces, Swarm traces and
        Audit log keep the addresses they had as pages of their own (<C>/traces</C>,{" "}
        <C>/analytics/observability</C>, <C>/audit</C>), so older links still open them. Searching
        for a tab by name (Ctrl K, &ldquo;audit log&rdquo;) opens it, and Traces is found by its old
        name, Traces &amp; Logs, too. Among the machine tabs, one keeps its choices while you look
        at another: the service picked in Service logs, the lines paged back to, the chart picked in
        Usage. A tab that is not shown asks nothing; Usage reads its charts again when you come back
        to it, and Service logs does when Live is on.
      </P>
      <Table
        headers={["On Health", "What it shows"]}
        rows={[
          [
            "This replica, now",
            "One line for the replica that answered: its name, its role and how many workers share it, the disk the app is installed on and how full it is, the app process (resident memory, heap, how long it has been up) and the machine's 1/5/15-minute load. CPU and memory per container are on the Usage tab, so they are not repeated here.",
          ],
          [
            "CPU, Memory, Disk, App process",
            "Shown instead of that line when no metrics store answers, where they are the only figures: an install without one, or one whose store is stopped (the cards then say so). CPU is utilisation across all cores, with the CPU quota when one is set. Memory says which total it is measured against: a container's cgroup LIMIT when there is one, otherwise host RAM (3 GB of 64 GB while the container dies at 4 GB would be worse than nothing). Disk and App process as in the line above.",
          ],
          ["Services", "Every service, as above. Optional services you never started are grey."],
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
        service itself says — the document renderer names what draws its slides, for instance, and
        whether Deep mode&rsquo;s review can run — alongside its status rather than being assumed
        from the fact that it answered.
      </P>

      <H3 id="monitoring-overview">The overview</H3>
      <P>
        <strong>Overview</strong> answers the first question anyone opening Monitoring has: is
        anything wrong, and where do I look? It lists what needs attention first, then one tile per
        tab with that tab&rsquo;s headline figure. Each item opens its tab on the rows it counted
        (the failed calls of the last day, the failed runs, the runs waiting), and each tile opens
        its tab.
      </P>
      <Shot
        src="/docs-shots/analytics/monitoring-overview.png"
        alt="Monitoring opened on its Overview tab: Needs attention lists 2 swarm runs failed in the last 24 hours and 1 AI call failed (red) and 44 swarm runs waiting for an approval (amber), each with Open; then tiles for Health (16 of 16 services healthy), Usage (0.13 cores now with the last hour as a line, 1.7 GB of memory), Service logs (1,029 lines from 6 services in the last hour) and Traces (17 AI calls in the last 24 hours, 1 failed, $0.01)"
        width={768}
        height={682}
        caption="Observability → Monitoring → Overview. Each line and each tile opens the tab behind it."
      />
      <Table
        headers={["Needs attention", "When it is listed"]}
        rows={[
          [
            "Services down or answering badly",
            "A service is down (red), or answers wrongly or too slowly (amber). Superadmins only, from the same checks as Health.",
          ],
          ["Swarm runs that failed", "Runs that ended in an error in the last 24 hours (red)."],
          ["AI calls that failed", "Calls that ended in an error in the last 24 hours (red)."],
          [
            "Swarm runs waiting for an approval",
            "Runs paused for a person's decision, begun in the last 30 days, as Swarm traces lists them (amber).",
          ],
        ]}
      />
      <P>
        With none of these it says nothing needs attention, and it says so only once every figure it
        rests on has been read; when one could not be read it says that instead. The volume of
        service logs is not listed: most services here write no level, and some write every line to
        standard error, so neither would say anything was wrong.
      </P>
      <Table
        headers={["Tile", "What it counts"]}
        rows={[
          ["Health", "Services healthy out of all checked, now (superadmins)."],
          [
            "Usage",
            "CPU of every container now, with the last hour as a line, and memory (superadmins).",
          ],
          [
            "Service logs",
            "Lines every platform service wrote in the last hour, and which wrote most (superadmins).",
          ],
          [
            "Traces",
            "AI calls in the last 24 hours, how many failed, and their cost when every call of the day was read.",
          ],
          [
            "Swarm traces",
            "Swarm runs in the last 24 hours, how many failed, and how many wait for an approval.",
          ],
          [
            "Audit log",
            "Events in the last 24 hours: everyone's for a superadmin, your own for anyone else.",
          ],
          ["Stored data", "What this workspace holds in columnar form (superadmins)."],
        ]}
      />
      <P>
        Each figure is read the way its own tab reads it, so the tab it opens will not contradict
        it. One that could not be read shows a dash and the reason, never 0. The overview follows
        the page&rsquo;s <strong>Refresh</strong> button and, with <strong>Auto-refresh</strong> on,
        reads again every minute while it is the tab shown.
      </P>

      <H3 id="monitoring-usage">Usage over time</H3>
      <P>
        The line on the Health tab is this moment, on the one replica that answered. The{" "}
        <strong>Usage</strong> tab is the history: what every container of the install used,
        collected every 15 seconds by the bundled metrics store. Use it to find which service a slow
        afternoon or a memory warning came from.
      </P>
      <Shot
        src="/docs-shots/analytics/usage-over-time.png"
        alt="Usage over time on the last hour: four charts, CPU at 0.11 cores now (peak 1.17), memory 2.2 GB, network in 9.3 KB/s and out 9.0 KB/s, each line broken where the install was being rebuilt, and under them CPU by service, busiest first, starting with the Application server"
        width={768}
        height={742}
        caption="Observability → Monitoring → Usage. The breaks are the half hour the install was rebuilding: nothing was collected, so nothing is drawn."
      />
      <Table
        headers={["Control", "What it does"]}
        rows={[
          [
            "Platform services · Sandboxes",
            "Platform services are the containers the install runs: the app, the document renderer, the object store and the rest. Sandboxes are the ones people's code runs in: notebook kernels, pipeline and job runs, and MCP servers and model scorers. Sandboxes adds a chart of how many were running, and with none running its charts read 0.",
          ],
          ["15 minutes … 7 days", "How far back the charts reach."],
          [
            "A chart",
            "Each chart is the install's total, one line. Pick one to list, under the charts, every service that makes it up: its line over the same range, what it uses now and its peak, busiest first. A sandbox kind that has stopped comes after the rest and says when it was last seen, never a value from then as now.",
          ],
        ]}
      />
      <P>
        CPU is in cores, as Docker and Kubernetes count them: 1 core is one processor kept busy, and
        a service at 0.25 cores used a quarter of one. Memory is what the container holds, less page
        cache the system can take back. Network is bytes per second, in and out of the container.
      </P>
      <Callout kind="info">
        <strong>A gap is a gap.</strong> Where the store collected nothing, because it or the app
        was stopped, the line breaks rather than dropping to zero: zero would claim the service used
        nothing. When the newest point is old, the chart says when it was collected instead of
        &ldquo;now&rdquo;.
      </Callout>
      <P>
        The charts follow the page&rsquo;s <strong>Auto-refresh</strong> switch and its{" "}
        <strong>Refresh</strong> button. Without a metrics store (an install that set no{" "}
        <C>METRICS_STORE_URL</C>), the tab says so and the rest of the page works as before. The
        store and how long it keeps history are under{" "}
        <DocLink to="/docs/self-hosting" hash="services">
          Install &amp; deploy → The services
        </DocLink>
        ; to read your own Prometheus-compatible store instead, set <C>METRICS_STORE_URL</C> to its
        address (<DocLink to="/docs/self-hosting/settings">All settings</DocLink>).
      </P>

      <H3 id="monitoring-logs">Service logs</H3>
      <P>
        The <strong>Logs</strong> tab is what the platform&rsquo;s services wrote: the app, the
        document renderer, the object store and the rest, kept by the bundled log store for 7 days.
        Use it to read what a service said around the time a chart on the Usage tab jumped, or why a
        container restarted, without a shell on the host.
      </P>
      <Shot
        src="/docs-shots/analytics/service-logs.png"
        alt="Service logs for the Lakehouse catalog over the last hour, searched for recover: 32 lines, newest first, each a standard-error line from Postgres, from the database system is in recovery mode to automatic recovery in progress and the end-of-recovery checkpoint"
        width={768}
        height={642}
        caption="Observability → Monitoring → Service logs, one service and part of a word: why the lakehouse catalog took minutes to come back after an update stopped it uncleanly."
      />
      <Table
        headers={["Control", "What it does"]}
        rows={[
          [
            "All services",
            "Every service that wrote anything in the range, in name order; pick one to read only its lines.",
          ],
          [
            "All · Output · Errors",
            "Errors is what a service wrote to standard error, which is where most programs put warnings and failures. Output is the rest.",
          ],
          [
            "Search the lines",
            "Lines that contain what you type, in any case: part of a word is enough (catal finds Catalog). It is searched for as written: quotes, dots, colons and stars are text, not query syntax.",
          ],
          ["15 minutes … 7 days", "How far back to read."],
          [
            "Live",
            "Reads the newest lines again every 5 seconds. Older turns it off, so the page does not jump while you read back.",
          ],
          [
            "Older",
            "The next 200 lines back, under the ones shown, never past the start of the range picked. It appears while there are more.",
          ],
        ]}
      />
      <P>
        Each line shows its time to the second, with the day above it when the line is from an
        earlier day (hover for the exact time), then the service and the text. A line the service
        wrote as JSON shows its level, such as <strong>WARN</strong> or <strong>ERROR</strong>,
        before the text, and a line written as <C>[component] message</C>, which is how the
        app&rsquo;s own lines read, shows the component in brackets. When nothing matches, the tab
        says what it looked for: which lines, from which service, matching what, over which range.
      </P>
      <P>
        The app&rsquo;s <C>audit-archive</C> lines are here too, under Application server: the audit
        events the retention purge writes out as it deletes them (<a href="#retention">Retention</a>
        ), with who did each one. The log store keeps them as long as any other line, 7 days by
        default, so a lasting copy of an expired audit trail still needs a log stack of your own.
      </P>
      <Callout kind="info">
        <strong>Sandboxes are not collected.</strong> Notebook kernels, pipeline runs, MCP servers
        and model scorers print people&rsquo;s code and data, so their output stays where it was: in
        the run&rsquo;s own log, which its owner can read. Service logs are the platform&rsquo;s
        own.
      </Callout>
      <P>
        The tab follows the page&rsquo;s <strong>Refresh</strong> button. Without a log store (an
        install that set no <C>LOGS_STORE_URL</C>), it says so, and each service&rsquo;s output is
        still in <C>docker compose logs</C>. How lines reach the store, and how to point it at a log
        stack of your own, is under{" "}
        <DocLink to="/docs/self-hosting" hash="services">
          Install &amp; deploy → The services
        </DocLink>
        .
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
      <H3 id="audit-page">On the Audit log tab</H3>
      <FieldList
        items={[
          {
            name: "Action",
            body: "Narrows the list to one action. Model calls and swarm runs are their own actions, so they can be shown alone.",
          },
          {
            name: "Search",
            body: "Filters the rows already loaded by who, action, resource and detail.",
          },
          {
            name: "Events kept",
            body: (
              <>
                How long the current rule keeps events, and, while events written before an upgrade
                remain, how long those are kept. A superadmin sees <strong>Change</strong>, which
                opens <a href="#retention">Data retention</a>.
              </>
            ),
          },
          {
            name: "Verify integrity",
            body: "Superadmins only. Recomputes the audit hash chain in the database (below).",
          },
        ]}
      />
      <H3 id="audit-verify">Verify the trail has not been edited</H3>
      <P>
        Every audit event carries a hash over its own content and the previous event&apos;s hash, so
        editing or deleting one breaks every link after it. <strong>Verify integrity</strong> walks
        the chain from the oldest event still kept and answers with one of:
      </P>
      <Table
        headers={["Message", "What it means"]}
        rows={[
          [
            <em key="a">Chain intact — N events verified</em>,
            "Every link holds. When retention has removed events from the middle, it adds “across K gaps retention recorded”: each gap was crossed on retention's own record of what it removed (see the audit chain under Retention).",
          ],
          [
            <em key="c">J gaps left by retention before (date) … can&apos;t be checked</em>,
            "Added to an intact chain on an install that upgraded. Before December 2026 retention removed events without recording them (expired events between answer evidence it held longer), so those gaps can't be proved either way. The check counts them, restarts at the event after each, and checks every link from there; a gap with no record among events written since is still a break.",
          ],
          [
            <em key="b">Chain BROKEN at sequence N</em>,
            "The event at sequence N no longer matches its link: an event was edited, or removed with no record. When that event has no user, the message adds the one benign cause known: before migration 20260850000000, deleting an account blanked the user on every event it had made.",
          ],
        ]}
      />
      <P>
        The database checks itself here, which proves less than it seems: anyone who can rewrite
        rows can rewrite hashes. The stronger evidence is the export below, kept off the server and
        checked there.
      </P>

      <H2 id="retention">Retention</H2>
      <P>
        How long the platform keeps each kind of record is set in one place, by a superadmin:{" "}
        <strong>Admin → IAM → Settings → Data retention</strong>. The maintenance pass deletes what
        falls outside each window, in batches, so a long backlog never holds one big lock.
      </P>
      <Shot
        src="/docs-shots/analytics/data-retention.png"
        alt="The Data retention card: Traces and runs 7 days with the note Traces written before 13 Dec 2026 follow the rule they were written under: kept until deleted, and an Apply 7 days to them button; Query history 7 days, 1 to 90 days, with the note Query history written before 18 Dec 2026 follows the trace rule it was written under, and its own Apply 7 days to them button; Audit log 7 days; Answer evidence 183 days; each with its range and built-in value"
        width={696}
        height={564}
        caption="Admin → IAM → Settings → Data retention, on an install that upgraded: its earlier traces and queries keep the rule they were written under."
      />
      <Table
        headers={["Field", "What it covers", "Default", "Range"]}
        rows={[
          [
            "Traces and runs",
            "AI calls, and swarm runs with their steps.",
            "7 days",
            "1 – 365 days",
          ],
          [
            "Query history",
            "Every query run, with the plans and faster versions asked for on it. Queries kept before this setting arrived follow the trace rule they were written under, until Apply N days to them.",
            "7 days",
            "1 – 90 days",
          ],
          [
            "Audit log",
            <>
              Audit events. Each is written to the server log as an <C key="a">audit-archive</C>{" "}
              line before it is deleted.
            </>,
            "30 days",
            "1 – 365 days",
          ],
          [
            "Answer evidence",
            "Traces and audit events behind an answer someone was given (they carry a decision id). Kept at least this long, even where the windows above are shorter.",
            "183 days",
            "1 – 3,650 days",
          ],
          [
            "Deleted accounts",
            "How long a deleted account is kept so an admin can recover it in Users, with the same email, password and everything it owns, before it is permanently deleted. Meanwhile the sign-in page says it was deleted. A change applies to accounts deleted from then on; 0 deletes at once, with no recovery.",
            "30 days",
            "0 – 365 days",
          ],
          [
            <C key="b">AUDIT_ARCHIVE_ON_PURGE</C>,
            "Environment variable: the audit-archive lines. Set it to 0, false or no to skip them if you export through the API instead.",
            "on",
            "on / off",
          ],
        ]}
      />
      <H3 id="retention-change">Change how long records are kept</H3>
      <Prereqs items={["You are a superadmin."]} />
      <Steps
        items={[
          {
            title: "Open Admin → IAM, then Settings",
            body: "Data retention is the card below Default model access.",
          },
          {
            title: "Type the days for each kind of record",
            body: "A value outside the range is named under its field, and Save stays off until every field holds a whole number of days.",
          },
          {
            title: "Select Save",
            body: "When a window gets shorter, a dialog names each change and asks first: the records past the new window are deleted on the next pass, which starts right away, and that can't be undone. A longer window keeps records longer from then on; it does not bring back what was already deleted.",
          },
        ]}
      />
      <H3 id="retention-upgrade">Records written before an upgrade</H3>
      <P>
        Installs from before December 2026 kept traces until someone deleted them and audit events
        for 365 days. An install that upgrades takes the new defaults for what it writes from then
        on, and keeps what it already holds under the rule it was written under, so the upgrade
        itself deletes nothing. A window an admin had chosen stays as chosen (a trace window over a
        year comes down to 365 days for new records).
      </P>
      <P>
        While such records remain, the card says so under the field, for example{" "}
        <em>
          Traces written before 13 Dec 2026 follow the rule they were written under: kept until
          deleted.
        </em>{" "}
        <strong>Apply 7 days to them</strong> puts them under the current rule too. It asks first,
        because the ones already past the window are deleted straight away.
      </P>
      <H3 id="retention-chain">Retention and the audit chain</H3>
      <P>
        Audit events are hash-chained, and retention does not only remove the oldest: newer events
        expire while events from before an upgrade are kept, and evidence outlives its neighbours.
        So each removal writes one <C>audit.retention_purge</C> event into the chain, in the same
        transaction, listing the sequence numbers it removed and the hash before each gap.{" "}
        <strong>Verify integrity</strong> on the Audit log tab crosses a gap only on that record,
        and says how many it crossed; a gap with no record is still reported as a removed event.
      </P>

      <H2 id="export">Export</H2>
      <P>
        The audit log exports as NDJSON — one JSON object per line — which streams into most log
        pipelines without transformation and stays readable when the file is large. The export is an
        API call for a superadmin, made with their access token:
      </P>
      <Code lang="bash">{`curl -H "Authorization: Bearer <your-access-token>" \\
  "https://your-instance.example.com/api/audit/export?stream=audit&since=2026-12-01&until=2027-01-01" \\
  -o audit-export.ndjson`}</Code>
      <FieldList
        items={[
          {
            name: "stream",
            body: (
              <>
                <C>audit</C> (audit events, the default), <C>traces</C> (AI calls) or <C>runs</C>{" "}
                (swarm runs).
              </>
            ),
          },
          {
            name: "since, until",
            body: "Optional dates or timestamps. Rows from since (included) to until (not included); runs are filtered by when they started.",
          },
        ]}
      />
      <P>
        Rows come oldest first, with every column, read 1,000 at a time as the file is downloaded,
        so a year of trail never sits in the server&apos;s memory. If a read fails part-way, the
        last line is <C>{`{"_export_error": "…"}`}</C>, so a cut-short file never passes for a
        complete one. A missing token answers 401, a token that is not a superadmin&apos;s 403, and
        an unknown stream or an unreadable date 400.
      </P>

      <NextPrev current="/docs/analytics" />
    </>
  );
}
