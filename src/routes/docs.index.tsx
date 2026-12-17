import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Callout,
  DocLink,
  DocsDirectory,
  DocsHeader,
  GuideMap,
  H2,
  NextPrev,
  P,
  Table,
} from "@/components/docs/DocsShell";
import { WHATS_NEW } from "@/lib/whatsNew";

export const Route = createFileRoute("/docs/")({
  head: () => ({
    meta: [
      { title: "Documentation — AgentSwarms" },
      {
        name: "description",
        content:
          "The AgentSwarms handbook: build agents and swarms, connect data and knowledge, ship dashboards and embeds, and govern the whole thing.",
      },
      { property: "og:title", content: "AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Everything about AgentSwarms — build, run, integrate and govern agentic AI.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "AgentSwarms Documentation" },
      {
        name: "twitter:description",
        content: "Build, run, integrate and govern agentic AI.",
      },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs" }],
  }),
  component: IntroductionPage,
});

function IntroductionPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Getting started"
        title="Introduction"
        description="AgentSwarms is a platform for building agentic AI on your own data — agents and multi-agent swarms, the knowledge and tables they work from, the dashboards beside them, and the controls that make all of it safe to hand to other people."
      />

      <H2 id="start-here">Start with what you want to do</H2>
      <GuideMap
        groups={[
          {
            title: "Get started",
            body: "An agent answering from your own data in about thirty minutes, and the words the rest of the handbook uses.",
            links: [
              { to: "/docs/quickstart", label: "Build your first agent" },
              { to: "/docs/concepts", label: "Learn the core concepts" },
              { to: "/docs/dashboard", label: "Find your way around the app" },
            ],
          },
          {
            title: "Build agents and swarms",
            body: "Give a model a job, the knowledge and tools to do it, and other agents to work with.",
            links: [
              { to: "/docs/agents", label: "Create an agent" },
              { to: "/docs/agents/tools", label: "Give an agent tools" },
              { to: "/docs/swarms", label: "Connect agents into a swarm" },
              { to: "/docs/notebooks", label: "Work in code with notebooks" },
            ],
          },
          {
            title: "Work with data",
            body: "Bring rows and documents in, ask questions of them, and put the answers in front of people.",
            links: [
              { to: "/docs/data", label: "Upload or connect data" },
              { to: "/docs/knowledge", label: "Build a knowledge base" },
              { to: "/docs/bi", label: "Build a dashboard" },
              { to: "/docs/ml", label: "Train and serve a model" },
            ],
          },
          {
            title: "Run it for other people",
            body: "Install it on your own servers, decide who can do what, and keep spend where you want it.",
            links: [
              { to: "/docs/self-hosting", label: "Install on your own servers" },
              { to: "/docs/iam", label: "Control who can do what" },
              { to: "/docs/budgets", label: "Set spending limits" },
              { to: "/docs/embedding", label: "Embed an agent or dashboard" },
            ],
          },
        ]}
      />

      <H2 id="learn-by-doing">Learn by doing</H2>
      <P>
        Thirteen hands-on tutorials, in the order they build on each other. Each was run end to end
        on a real install, and quotes what happened, including the answers that came out wrong and
        how they were put right: that is where most of the learning is.
      </P>
      <Table
        headers={["Tutorial", "Time", "What you will see"]}
        rows={[
          [
            <DocLink key="q" to="/docs/quickstart">
              Build your first agent
            </DocLink>,
            "30 min",
            "An agent answering from your own data, with its sources and a trace of what it did.",
          ],
          [
            <DocLink key="c" to="/docs/concepts" hash="see-the-loop">
              Watch the loop run
            </DocLink>,
            "10 min",
            "A model asking the platform to run tools, and a right tool given the wrong sum.",
          ],
          [
            <DocLink key="k" to="/docs/knowledge" hash="first-kb">
              Your first knowledge base
            </DocLink>,
            "10 min",
            "A citation, a refusal to guess, and a cited answer that misread its source, fixed with one line.",
          ],
          [
            <DocLink key="g" to="/docs/guardrails" hash="try-pii">
              Stop a card number at the door
            </DocLink>,
            "10 min",
            "What the model was given, what you were shown and what was kept, under each personal-data setting.",
          ],
          [
            <DocLink key="s" to="/docs/swarms" hash="first-swarm">
              Your first swarm
            </DocLink>,
            "15 min",
            "Two agents in a line, one handing the other a named value, and each step's output and cost.",
          ],
          [
            <DocLink key="l" to="/docs/lakehouse" hash="first-table">
              Your first lakehouse table
            </DocLink>,
            "10 min",
            "Rows kept in the catalog before any file is written, a drafted query you read before it runs, and the table as it was before a change.",
          ],
          [
            <DocLink key="t" to="/docs/sheets" hash="total-a-table">
              Total a table from a grid
            </DocLink>,
            "10 min",
            "Spreadsheet cells whose totals the lakehouse computes, a grid still holding an old answer after the table changed, and asking again.",
          ],
          [
            <DocLink key="m" to="/docs/data-monitors" hash="first-monitor">
              Watch a table
            </DocLink>,
            "10 min",
            "Two checks on one table, a bad row that trips one and satisfies the other, and incidents that open and close as you put it right.",
          ],
          [
            <DocLink key="e" to="/docs/etl" hash="first-pipeline">
              Load only what changed
            </DocLink>,
            "15 min",
            "A pipeline that loads 308 rows, then none, then the one new order, and never the late one.",
          ],
          [
            <DocLink key="d" to="/docs/debugging" hash="follow-an-answer">
              Follow an answer to its rows
            </DocLink>,
            "15 min",
            "An agent's totals traced to the query and snapshot behind them, replayed before and after the table changes.",
          ],
          [
            <DocLink key="p" to="/docs/playground" hash="chart-answer">
              Ask for a chart, and see who answered
            </DocLink>,
            "10 min",
            "The same question answered by an agent and by Visual BI in its place, told apart in the inspector, and the agent's guardrail and table pick holding for the chart.",
          ],
          [
            <DocLink key="r" to="/docs/bi/reports" hash="first-report">
              One report for any region
            </DocLink>,
            "15 min",
            "A list parameter whose label the page prints and whose value the query reads, a table that runs onto three pages with its header on each, and numbers that wait for a run.",
          ],
          [
            <DocLink key="mcp" to="/docs/mcp" hash="first-server">
              Build a tool server for an agent
            </DocLink>,
            "15 min",
            "A Python server deployed from a template, a tool tried by hand, an agent that skips it until named, and a call that starts the server from cold.",
          ],
        ]}
      />

      <H2 id="whats-new">What&apos;s new</H2>
      <P>
        The latest changes to the app, newest first, each linked to the guide that covers it. The{" "}
        <a
          href="https://github.com/AgentSwarms-fyi/agentswarms/blob/main/CHANGELOG.md"
          className="text-primary underline-offset-4 hover:underline"
        >
          changelog
        </a>{" "}
        has every change, with what to do before upgrading.
      </P>
      <WhatsNewList />

      <H2 id="all-guides">All guides</H2>
      <P>
        Every guide in the handbook, by the part of the platform it covers. A guide with pages of
        its own lists them under its name.
      </P>
      <DocsDirectory />

      <H2 id="principles">Three things worth knowing up front</H2>
      <P>
        <strong>Prose and numbers are different problems.</strong> Documents go in the{" "}
        <DocLink to="/docs/knowledge">Knowledge Base</DocLink> to be quoted; rows go in the{" "}
        <DocLink to="/docs/data">Data Catalog</DocLink> to be counted. Models are poor at arithmetic
        and excellent at sounding certain, so putting a number where only prose retrieval can reach
        it is the most common way to get a confident wrong answer.
      </P>
      <P>
        <strong>The trace is the truth.</strong> An agent's explanation of its own reasoning is
        generated text and can be wrong. The <DocLink to="/docs/debugging">trace</DocLink> is a
        record. Debug in that order.
      </P>
      <P>
        <strong>Your keys, your data.</strong> Connect your own model providers and calls run under
        your account and your agreement with that vendor. See{" "}
        <DocLink to="/docs/models">Models &amp; providers</DocLink>.
      </P>

      <H2 id="help">When the docs do not have it</H2>
      <P>
        These pages describe the platform as it ships. For anything they do not cover — a question
        about your own setup, a bug, or a feature that should exist — there are three places, and
        which one you want depends on what kind of answer you need.
      </P>
      <Table
        headers={["Where", "Best for"]}
        rows={[
          [
            <a
              key="d"
              href="https://discord.gg/ZYEYe9NqsS"
              className="text-primary underline-offset-4 hover:underline"
            >
              Discord
            </a>,
            "A question with no obvious answer, a sanity check on an approach, or anything where a conversation beats a written report. Fastest route to a human.",
          ],
          [
            <a
              key="g"
              href="https://github.com/AgentSwarms-fyi/agentswarms/issues"
              className="text-primary underline-offset-4 hover:underline"
            >
              GitHub issues
            </a>,
            "Something reproducibly wrong, or a feature request worth keeping a record of. Include the version, what you expected, and what happened.",
          ],
          [
            <DocLink key="c" to="/contact">
              Contact
            </DocLink>,
            "Anything you would rather not post in public — an instance-specific detail, a security report.",
          ],
        ]}
      />
      <Callout kind="info" title="Bring the trace">
        Almost every question about a wrong answer is settled by the run's trace, which records what
        was retrieved, which tools ran and what each step produced. Reading it yourself usually
        answers the question outright; pasting the relevant step makes someone else's answer far
        quicker. See <DocLink to="/docs/debugging">Logs &amp; traces</DocLink>.
      </Callout>

      <NextPrev current="/docs" />
    </>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-02" as "2 Dec 2026", the same on the server and in any browser. */
function dayLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** The newest entries of the app's own What's new that a guide covers. */
function WhatsNewList() {
  const entries = WHATS_NEW.filter((e) => e.link.to.startsWith("/docs")).slice(0, 5);
  return (
    <ol className="mt-4 divide-y divide-border/50 rounded-xl border border-border/60 bg-card/30">
      {entries.map((e) => (
        <li key={e.id} className="grid gap-1 px-4 py-3 sm:grid-cols-[96px_1fr] sm:gap-4">
          <time
            dateTime={e.date}
            className="pt-px text-[12.5px] tabular-nums text-muted-foreground"
          >
            {dayLabel(e.date)}
          </time>
          <div className="min-w-0">
            <Link
              to={e.link.to}
              className="text-sm font-medium text-foreground underline-offset-4 hover:text-primary hover:underline"
            >
              {e.title}
            </Link>
            <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">{e.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
