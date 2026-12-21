import { useEffect, useState, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { SilkBackdrop } from "@/components/marketing/SilkBackdrop";
import { OneBuilding } from "@/components/marketing/OneBuilding";
import { Segmented } from "@/components/marketing/Segmented";

const GITHUB_URL = "https://github.com/AgentSwarms-fyi/agentswarms";

// lucide-react no longer ships brand icons, so the GitHub mark is inlined.
function Github({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

export const Route = createFileRoute("/about")({
  head: () => ({
    meta: [
      { title: "About AgentSwarms — Source-available, self-hosted agentic AI & BI" },
      {
        name: "description",
        content:
          "Why AgentSwarms exists: one source-available, self-hosted platform that unifies AI agents, multi-agent swarms and an AI-native BI suite — on your own infrastructure, with your database and your model keys. Elastic License 2.0.",
      },
      { property: "og:title", content: "About AgentSwarms" },
      {
        property: "og:description",
        content:
          "One source-available platform for agents, multi-agent swarms and AI-native BI — self-hosted, BYOK, Elastic License 2.0.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/about" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "About AgentSwarms" },
      {
        name: "twitter:description",
        content: "Source-available, self-hosted platform for agents, swarms and AI-native BI.",
      },
      {
        property: "og:image",
        content: "/og-image.png",
      },
      {
        name: "twitter:image",
        content: "/og-image.png",
      },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/about" }],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "AboutPage",
          name: "About AgentSwarms",
          url: "https://agentswarms.fyi/about",
          description:
            "One source-available, self-hosted platform that unifies AI agents, multi-agent swarms and an AI-native BI suite — on your own infrastructure, with your own model keys.",
          isPartOf: { "@type": "WebSite", name: "AgentSwarms", url: "https://agentswarms.fyi/" },
        }),
      },
    ],
  }),
  component: AboutPage,
});

const principles = [
  {
    title: "You own the platform",
    body: "Everything runs on infrastructure you control: your database, your model keys, your budgets. No usage caps and no metering. It is free for one user, with a licence key for more.",
  },
  {
    title: "A builder for real work",
    body: "Agents and swarms get tools, memory, documents, guardrails, evals and a person's approval where it matters. Connect MCP servers, call remote A2A agents, and take any swarm out to LangGraph, CrewAI or the OpenAI Agents SDK.",
  },
  {
    title: "Agents and BI, on the same data",
    body: "The install that runs your agents also runs your dashboards, an analyst that writes and runs the SQL, scheduled refreshes and alerts. One data estate, one sign-in, one thing to operate.",
  },
];

const features = [
  "Visual Agent Builder + drag-and-drop multi-agent swarm canvas with routers, conditions, loops and functions",
  "RAG, tools, MCP servers, remote A2A agents, and export to LangGraph / CrewAI / the OpenAI Agents SDK",
  "AI-native BI: dashboards, an analyst that writes the SQL, 38 chart types, scheduled refresh and data alerts",
  "22 database & warehouse connectors — PostgreSQL, MySQL, Oracle, Snowflake, BigQuery, Databricks, Redshift, Synapse, Trino/Starburst, Athena, ClickHouse and more",
  "Human-in-the-loop approvals, per-user budgets with alerts, and a full trace for every model call",
  "IAM with groups & model rules, SAML SSO, and a write-only encrypted secrets vault",
  "One Docker command on any Node host, Supabase as the backend, any model provider",
];

/** Apart first, then together: the reader sees it happen, and can replay it. */
function Opening() {
  const [view, setView] = useState<"apart" | "together">("apart");
  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t = setTimeout(() => setView("together"), still ? 0 : 2200);
    return () => clearTimeout(t);
  }, []);
  return (
    <div>
      <div className="sec-paper">
        <OneBuilding together={view === "together"} className="w-full" />
      </div>
      <div className="relative z-[1] mt-2 flex justify-center">
        <Segmented
          label="The same five tools"
          columns={2}
          className="max-w-xs"
          options={[
            { id: "apart", name: "Stitched together" },
            { id: "together", name: "One platform" },
          ]}
          value={view}
          onChange={setView}
        />
      </div>
    </div>
  );
}

function Title({ children, lede }: { children: ReactNode; lede?: ReactNode }) {
  return (
    <div className="max-w-3xl">
      <h2 className="text-balance font-display text-3xl font-semibold tracking-[-0.025em] sm:text-[2.75rem] sm:leading-[1.08]">
        {children}
      </h2>
      {lede ? <p className="mt-4 text-lg leading-relaxed text-muted-foreground">{lede}</p> : null}
    </div>
  );
}

const WRAP = "relative mx-auto max-w-7xl px-6 sm:px-10";

export default function AboutPage() {
  return (
    <div className="landing-silk relative isolate min-h-screen overflow-x-clip text-foreground">
      <SilkBackdrop />
      <SiteHeader over />

      <main id="main-content" className="relative z-10">
        <div className="relative overflow-x-clip pt-[4.75rem] sm:pt-24">
          <div
            className={`${WRAP} grid items-center gap-10 pb-20 pt-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:gap-12 lg:pb-24 lg:pt-12`}
          >
            <div>
              <p className="font-semibold text-primary">About AgentSwarms</p>
              <h1 className="mt-4 text-balance font-display text-[2.6rem] font-semibold leading-[1.02] tracking-[-0.035em] sm:text-6xl">
                One building, instead of five.
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground">
                AI agents, multi-agent swarms and an AI-native BI suite, in a single platform you
                run yourself: on your infrastructure, with your database and your model keys.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button asChild size="lg">
                  <a href={GITHUB_URL} target="_blank" rel="noreferrer">
                    <Github className="h-4 w-4" /> View on GitHub
                  </a>
                </Button>
                <Button asChild size="lg" variant="outline">
                  <Link to="/architecture">How it fits together</Link>
                </Button>
              </div>
              <p className="mt-6 text-sm text-muted-foreground">
                Source-available under the Elastic License 2.0
              </p>
            </div>
            <Opening />
          </div>
        </div>

        <section className="landing-band-plain py-20 sm:py-28">
          <div
            className={`${WRAP} grid gap-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)] lg:gap-20`}
          >
            <Title>Why we built it</Title>
            <div className="space-y-6 text-lg leading-relaxed text-muted-foreground">
              <p className="text-2xl leading-snug tracking-tight text-foreground">
                Most teams stitch together an agent framework, a BI tool, a vector store, a model
                gateway and something to watch it all.
              </p>
              <p>
                Then they rent each piece from a different vendor, each with its own login, its own
                meter and its own copy of the data. The wiring between them becomes a job of its
                own, and the question a person actually asked waits for it.
              </p>
              <p>
                We think the whole stack should be one thing you own. Deploy it with a single
                command, point it at your database and your model keys, and run agents and
                dashboards side by side, with a full trace of every step.
              </p>
            </div>
          </div>
        </section>

        <section className="py-20 sm:py-28">
          <div className={WRAP}>
            <Title>What we hold to</Title>
            <dl className="landing-panel mt-12 grid gap-x-12 gap-y-10 p-7 sm:p-10 lg:grid-cols-3">
              {principles.map((p) => (
                <div key={p.title}>
                  <dt className="font-display text-2xl font-semibold tracking-tight">{p.title}</dt>
                  <dd className="mt-3 leading-relaxed text-muted-foreground">{p.body}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="landing-band-plain py-20 sm:py-28">
          <div
            className={`${WRAP} grid gap-12 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)] lg:gap-20`}
          >
            <div className="self-start lg:sticky lg:top-28">
              <Title>What is in the building</Title>
            </div>
            <ul>
              {features.map((f) => (
                <li
                  key={f}
                  className="border-t border-border py-5 text-lg leading-relaxed first:border-t-0 first:pt-0"
                >
                  {f}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="landing-cta py-20 sm:py-28">
          <div className={`${WRAP} grid items-end gap-10 lg:grid-cols-[minmax(0,1fr)_auto]`}>
            <Title lede="Read the source, run it yourself, change it for your own use. Star it, open an issue, or tell us what would make it the platform you would put in front of your team.">
              Built in the open
            </Title>
            <div className="flex flex-wrap gap-3">
              <Button asChild size="lg" className="bg-white text-slate-900 hover:bg-white/90">
                <a href={GITHUB_URL} target="_blank" rel="noreferrer">
                  <Github className="h-4 w-4" /> View on GitHub
                </a>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className="border-white/50 bg-transparent text-white hover:bg-white/10 hover:text-white"
              >
                <Link to="/contact">
                  Talk to us <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
