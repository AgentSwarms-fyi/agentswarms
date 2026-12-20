import { useState, type ReactNode } from "react";
import { createFileRoute, Link, type LinkProps } from "@tanstack/react-router";
import { ArrowRight, BookOpen, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Discord, DISCORD_URL, Github, GITHUB_URL, SiteActions } from "@/components/SiteBar";
import { SiteFooter } from "@/components/SiteChrome";
import { GroundPlan } from "@/components/marketing/GroundPlan";
import { ROOM_NAMES } from "@/components/marketing/planRooms";
import {
  DataVisual,
  FinanceVisual,
  LeadershipVisual,
  OpsVisual,
  SalesVisual,
  SeatsVisual,
  SupportVisual,
} from "@/components/marketing/LandingVisuals";
import { SecurityPlan } from "@/components/marketing/SecurityPlan";
import { Segmented } from "@/components/marketing/Segmented";
import { SilkBackdrop } from "@/components/marketing/SilkBackdrop";
import { useCurrentStep } from "@/components/marketing/useCurrentStep";
import { AWS_BASE } from "@/lib/awsPrices";
import agentSwarmsLogo from "@/assets/agentswarms-logo.jpg";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";

// The front page of an installation (2026-12-17). It is read by the people of
// the business that runs it: staff arriving at the address for the first
// time, and whoever is deciding whether to adopt it. So it says what the
// platform does for each team, where the data goes, what IT and security will
// ask, what it costs to run and license, and where each role begins. Every
// claim here is one the handbook or the Security page makes too, and links to
// it; the counts are held to the code by docsFactCheck and connectorCounts.

/** What each team does with it, shown first, then said in a few words. */
const TEAMS = [
  {
    team: "Finance",
    Visual: FinanceVisual,
    jobs: [
      "Month-end packs, emailed as a PDF",
      "Why a figure moved, with the query behind it",
      "Paginated statements and board packs",
    ],
    basis: ["Uses", "Dashboards, reports and the AI analyst"],
    link: { label: "Reports and schedules", to: "/docs/bi/reports" },
  },
  {
    team: "Sales & revenue",
    Visual: SalesVisual,
    jobs: [
      "Pipeline and revenue from your CRM and billing",
      "Forecasts and churn risk, without code",
      "Leads scored, emails drafted for approval",
    ],
    basis: ["Templates", "Revenue Ops Analyst · Sales Lead Enrichment"],
    link: { label: "Forecasts and predictions", to: "/docs/ml" },
  },
  {
    team: "Customer support",
    Visual: SupportVisual,
    jobs: [
      "Tickets classified and routed",
      "Replies drafted from your help articles",
      "Nothing sent until someone approves",
    ],
    basis: ["Templates", "Support Copilot · Customer Support Triage"],
    link: { label: "Knowledge bases", to: "/docs/knowledge" },
  },
  {
    team: "Operations & IT",
    Visual: OpsVisual,
    jobs: [
      "Data loaded nightly, checked on the way in",
      "Monitors that open an incident",
      "Incidents triaged for a person to sign off",
    ],
    basis: ["Templates", "Incident Response Triage"],
    link: { label: "Pipelines", to: "/docs/etl" },
  },
  {
    team: "Data & analytics",
    Visual: DataVisual,
    jobs: [
      "Metrics defined once, used everywhere",
      "Every earlier version of a table kept",
      "Notebooks, sheets and no-code ML",
    ],
    basis: ["Uses", "The lakehouse, shared metrics and notebooks"],
    link: { label: "Shared metrics", to: "/docs/semantics" },
  },
  {
    team: "Leadership & strategy",
    Visual: LeadershipVisual,
    jobs: [
      "Decks and PDFs in your brand",
      "Briefs from research and earnings calls",
      "Dashboards shared by link or embedded",
    ],
    basis: ["Templates", "Market Research Desk · Earnings Call Analyst Desk"],
    link: { label: "Sharing and export", to: "/docs/bi/sharing" },
  },
] as const;

/**
 * One number's way through the platform, stop by stop: the plan beside it
 * follows. Each stop shows what people see there, a real screen from the
 * bundled samples where there is one.
 */
const STOPS: {
  title: string;
  body: string;
  link: { label: string; to: LinkProps["to"] };
  shot?: { src: string; width: number; height: number; path: string; alt: string; fit: string };
  Visual?: () => ReactNode;
}[] = [
  {
    title: "It starts in a system you already use",
    body: "Loaded on a schedule or as it changes, from 22 databases and warehouses and 18 apps. A row that breaks a rule is set aside with the reason, and nobody has to change how they work.",
    link: { label: "Pipelines", to: "/docs/etl" },
    Visual: OpsVisual,
  },
  {
    title: "It is kept in your own storage",
    body: "Tables in your own bucket, as open Parquet files, queried with governed SQL or in plain words. Every earlier version stays readable.",
    link: { label: "The lakehouse", to: "/docs/lakehouse" },
    shot: {
      src: "/landing/lakehouse.png",
      width: 736,
      height: 722,
      path: "/lakehouse · analytics.bi_demo_sales",
      alt: "The Lakehouse SQL editor with a revenue, units and gross-margin query by region and plan, and its results",
      fit: "object-cover object-top",
    },
  },
  {
    title: "It is given one meaning",
    body: "Revenue is defined once, certified, and used by every dashboard, sheet and agent that asks for it. Two reports no longer disagree.",
    link: { label: "Shared metrics", to: "/docs/semantics" },
    Visual: DataVisual,
  },
  {
    title: "People see it, and ask about it",
    body: "On a dashboard with 38 visual types, refreshed and sent on a schedule. Or as the answer to a question in plain words, with the SQL shown.",
    link: { label: "Dashboards and reports", to: "/docs/bi" },
    shot: {
      src: "/landing/dashboard.png",
      width: 736,
      height: 732,
      path: "/bi · Q3 Budget vs Actual (sample)",
      alt: "A budget-against-actual dashboard: budget, actual, net variance and utilisation, then budget against actual by department and a variance walk",
      fit: "object-cover object-top",
    },
  },
  {
    title: "An agent takes the next step",
    body: "It classifies, looks things up in your documents and your data, and drafts what should happen. Every step it took is there to read.",
    link: { label: "Agents and workflows", to: "/docs/swarms" },
    shot: {
      src: "/landing/workflow.png",
      width: 736,
      height: 422,
      path: "/swarms · Customer Support Triage",
      alt: "The Customer Support Triage workflow: classifier, responder and QA reviewer agents, then a human approval step before the reply is sent",
      fit: "object-contain",
    },
  },
  {
    title: "It waits until somebody says yes",
    body: "Put an approval in front of anything that leaves, and the draft waits for a person. Then it goes out, and the record keeps who said yes.",
    link: { label: "How approvals work", to: "/docs/swarms" },
    Visual: SupportVisual,
  },
];

/** The parts of the platform, each opening its handbook chapter. */
const PARTS = [
  {
    title: "Connections",
    body: "22 databases and warehouses, 18 apps",
    to: "/docs/data/connections",
  },
  { title: "Pipelines", body: "Visual or Python, on a schedule", to: "/docs/etl" },
  { title: "Lakehouse", body: "Parquet in your bucket", to: "/docs/lakehouse" },
  { title: "Shared metrics", body: "Defined once, certified", to: "/docs/semantics" },
  {
    title: "Dashboards & reports",
    body: "38 visual types, schedules, alerts",
    to: "/docs/bi",
  },
  {
    title: "AI analyst",
    body: "Answers with the SQL shown",
    to: "/docs/bi/analyst",
  },
  {
    title: "Agents & workflows",
    body: "Tools, documents, approvals",
    to: "/docs/swarms",
  },
  {
    title: "Knowledge bases",
    body: "Answers from your documents",
    to: "/docs/knowledge",
  },
  {
    title: "Notebooks & sheets",
    body: "Python, SQL, spreadsheets",
    to: "/docs/notebooks",
  },
  {
    title: "Machine learning",
    body: "Predict and forecast, no code",
    to: "/docs/ml",
  },
  { title: "AI gateway", body: "One endpoint, keys, budgets", to: "/docs/gateway" },
  {
    title: "Administration",
    body: "SSO, groups, audit, health",
    to: "/docs/iam",
  },
] as const;

/** What IT and security ask, answered as the Security page answers it. */
const QUESTIONS = [
  {
    q: "Where does our data live?",
    a: "In your database and your bucket. No copy anywhere else, and no call home.",
  },
  {
    q: "What does the AI provider see?",
    a: "Only what each call sends, straight from your servers, under your key.",
  },
  {
    q: "Can the AI change our systems?",
    a: "Connected databases are read-only. Agents' actions wait for a person.",
  },
  {
    q: "How are credentials stored?",
    a: "AES-256-GCM, decrypted only on the server. The key can live in your KMS.",
  },
  {
    q: "Can we audit it?",
    a: "A hash-chained audit trail, and every AI call traced with its cost.",
  },
  {
    q: "Is it certified?",
    a: "No. You host it, so your own infrastructure is the certified boundary.",
  },
  {
    q: "What if we stop using it?",
    a: "Your data stays as Postgres tables and Parquet files, readable without it.",
  },
] as const;

/** Where it can run, beside AWS, which has its price by region below. */
const DEPLOY = [
  {
    name: "One server",
    how: "Docker Compose",
    figure: "One command",
    note: "Every service on one host you already have.",
    to: "/docs/self-hosting",
  },
  {
    name: "Kubernetes",
    how: "Helm",
    figure: "Your cluster",
    note: "Against your own PostgreSQL.",
    to: "/docs/self-hosting/kubernetes",
  },
] as const;

const OPERATING = [
  { text: "Each release tested against the one before it" },
  { text: "Live service health for administrators" },
  { text: "AI usage billed to you by your provider" },
] as const;

/** The licence's terms as the handbook states them; nothing beyond that. */
const LICENCE_TERMS = [
  "The administrator is free, for good",
  "Deactivating someone frees their seat",
  "Nothing is deleted when a licence ends",
  "Checked offline, on your own server",
] as const;

const KEY_STEPS = [
  "Copy the request on Admin → Licence",
  "Send it for a 30-day trial or a licence",
  "Paste the key: it applies at once",
] as const;

/** Where each role begins, every step a handbook page. */
const START = [
  {
    role: "Administrators",
    steps: [
      { label: "Apply a licence key", to: "/docs/license" },
      { label: "Connect your single sign-on", to: "/docs/iam" },
      { label: "Add an AI model provider", to: "/docs/integrations" },
      { label: "Set budgets for AI spending", to: "/docs/budgets" },
    ],
  },
  {
    role: "Analysts",
    steps: [
      { label: "Connect a data source", to: "/docs/data/connections" },
      { label: "Build a dashboard", to: "/docs/bi/building" },
      { label: "Ask the AI analyst", to: "/docs/bi/analyst" },
      { label: "Schedule a report to your inbox", to: "/docs/bi/reports" },
    ],
  },
  {
    role: "Builders",
    steps: [
      { label: "Create an agent", to: "/docs/agents" },
      { label: "Give it your documents", to: "/docs/knowledge" },
      { label: "Chain agents into a workflow with approvals", to: "/docs/swarms" },
      { label: "Load data on a schedule", to: "/docs/etl" },
    ],
  },
] as const;

// lucide-react no longer ships brand icons, so the GitHub mark is inlined.
export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "AgentSwarms — Self-hosted data, reports and AI agents for your business" },
      {
        name: "description",
        content:
          "A self-hosted platform for your company's data, dashboards, reports and AI agents. Connect your business apps and databases, report on them, and hand routine work to agents with a person approving, behind single sign-on, access rules and an audit trail, on infrastructure you control, with the AI models you choose.",
      },
      {
        name: "keywords",
        content:
          "self-hosted data platform, self-hosted BI, AI analyst, AI agents with approvals, lakehouse, data governance, single sign-on, audit trail, on-premises AI, bring your own model",
      },
      { property: "og:title", content: "AgentSwarms — Self-hosted data, reports and AI agents" },
      {
        property: "og:description",
        content:
          "Your data, dashboards, reports and AI agents on infrastructure you control: your database, your bucket, your sign-in, your model keys.",
      },
      { name: "twitter:title", content: "AgentSwarms — Self-hosted data, reports and AI agents" },
      {
        name: "twitter:description",
        content:
          "Dashboards, an AI analyst and agents with approvals, on your own infrastructure, with the AI models you choose.",
      },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:image", content: "/og-image.png" },
      { name: "twitter:image", content: "/og-image.png" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "SoftwareApplication",
          name: "AgentSwarms",
          applicationCategory: "BusinessApplication",
          operatingSystem: "Self-hosted (Docker, Node.js, Kubernetes)",
          description:
            "Self-hosted data and AI platform: connections, pipelines, a lakehouse, dashboards and reports, an AI analyst, and AI agents with approval steps, governed by single sign-on, access rules, budgets and an audit trail.",
          license: "https://www.elastic.co/licensing/elastic-license",
          codeRepository: GITHUB_URL,
        }),
      },
    ],
  }),
  component: LandingPage,
});

/** A section's heading: what it covers, then one sentence on it. */
function Heading({ title, lede, wide }: { title: string; lede?: string; wide?: boolean }) {
  return (
    <div className={wide ? "max-w-4xl" : "max-w-3xl"}>
      <h2 className="text-balance font-display text-3xl font-semibold tracking-[-0.025em] sm:text-[2.75rem] sm:leading-[1.08]">
        {title}
      </h2>
      {lede ? <p className="mt-4 text-lg leading-relaxed text-muted-foreground">{lede}</p> : null}
    </div>
  );
}

/**
 * One section of the page. Each sits on its own ground, so the page reads as
 * a run of distinct places: open on the silk, a dark ink band, a plain band,
 * a tinted band. The bands are full width; their content keeps a reading
 * measure.
 */
const GROUNDS = {
  open: "",
  ink: "landing-band-ink",
  plain: "landing-band-plain",
  tint: "landing-band-tint",
  cta: "landing-cta",
} as const;

function Section({
  id,
  ground = "open",
  children,
}: {
  id: string;
  ground?: keyof typeof GROUNDS;
  children: ReactNode;
}) {
  return (
    <section id={id} className={cn("relative scroll-mt-20 py-20 sm:py-28", GROUNDS[ground])}>
      <div className="relative mx-auto max-w-7xl px-6 sm:px-10">{children}</div>
    </section>
  );
}

/** A real screen in a window's frame. */
function Shot({ shot }: { shot: NonNullable<(typeof STOPS)[number]["shot"]> }) {
  return (
    <figure className="overflow-hidden rounded-xl border border-border bg-card">
      <figcaption className="flex items-center gap-1.5 border-b border-border px-3.5 py-2">
        <span className="size-2 rounded-full bg-foreground/20" />
        <span className="size-2 rounded-full bg-foreground/20" />
        <span className="size-2 rounded-full bg-foreground/20" />
        <span className="ml-2 truncate font-mono text-[11px] text-muted-foreground">
          {shot.path}
        </span>
      </figcaption>
      <div className="aspect-[16/9] bg-white">
        <img
          src={shot.src}
          alt={shot.alt}
          width={shot.width}
          height={shot.height}
          loading="lazy"
          className={cn("h-full w-full", shot.fit)}
        />
      </div>
    </figure>
  );
}

/** The walk, with the plan beside it following along. */
function Walk() {
  const { current, stepRef } = useCurrentStep();
  return (
    <div className="mt-12 grid gap-12 lg:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)] lg:gap-20">
      <div className="hidden lg:block">
        <div className="sec-paper sticky top-[max(5.5rem,calc(50vh-17rem))]">
          <GroundPlan active={current} className="w-full max-w-[40rem]" />
        </div>
      </div>
      <ol className="lg:py-[10vh]">
        {STOPS.map((s, i) => (
          <li
            key={s.title}
            ref={stepRef(i)}
            className="flex flex-col justify-center border-t border-border py-10 first:border-t-0 lg:min-h-[76vh] lg:border-t-0 lg:py-6"
          >
            <p
              className={cn(
                "text-sm font-semibold text-primary transition-colors duration-500",
                i === current ? "lg:text-primary" : "lg:text-muted-foreground",
              )}
            >
              {ROOM_NAMES[i]}
            </p>
            <h3 className="mt-2 text-balance font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              {s.title}
            </h3>
            <p className="mt-3 max-w-xl text-lg leading-relaxed text-muted-foreground">{s.body}</p>
            <Link
              to={s.link.to}
              className="mt-3 inline-flex items-center gap-1 self-start text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              {s.link.label} <ArrowRight className="size-3.5" />
            </Link>
            <div className="mt-6">
              {s.shot ? <Shot shot={s.shot} /> : s.Visual ? <s.Visual /> : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Six teams in large type; the one picked shows what it gets. */
function Teams() {
  const [at, setAt] = useState(0);
  const team = TEAMS[at];
  return (
    <div className="mt-12 grid gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)] lg:gap-20">
      <div role="tablist" aria-label="Teams" aria-orientation="vertical">
        {TEAMS.map((t, i) => (
          <button
            key={t.team}
            type="button"
            role="tab"
            id={`team-tab-${i}`}
            aria-selected={i === at}
            aria-controls="team-panel"
            onClick={() => setAt(i)}
            className="group flex w-full items-center justify-between gap-4 border-b border-border py-4 text-left font-display text-2xl font-semibold tracking-tight text-muted-foreground transition-colors first:border-t hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-selected:text-foreground sm:text-[1.7rem]"
          >
            {t.team}
            <ArrowRight className="size-5 -translate-x-2 text-primary opacity-0 transition group-aria-selected:translate-x-0 group-aria-selected:opacity-100" />
          </button>
        ))}
      </div>
      <div
        id="team-panel"
        role="tabpanel"
        aria-labelledby={`team-tab-${at}`}
        className="self-start lg:sticky lg:top-28"
      >
        <team.Visual />
        <ul className="mt-6">
          {team.jobs.map((j) => (
            <li key={j} className="border-t border-border py-3.5 text-lg first:border-t-0">
              {j}
            </li>
          ))}
        </ul>
        <p className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-foreground/20 pt-4 text-sm">
          <span className="text-muted-foreground">
            <span className="font-medium text-foreground">{team.basis[0]}:</span> {team.basis[1]}
          </span>
          <Link
            to={team.link.to}
            className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
          >
            {team.link.label} <ArrowRight className="size-3.5" />
          </Link>
        </p>
      </div>
    </div>
  );
}

/** What AWS charges for it, in the reader's own region. */
function AwsPrice() {
  const [region, setRegion] = useState(AWS_BASE[0].id);
  const here = AWS_BASE.find((b) => b.id === region) ?? AWS_BASE[0];
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h3 className="font-display text-2xl font-semibold tracking-tight">AWS, with Terraform</h3>
        <Link
          to="/docs/self-hosting/aws"
          className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          The AWS guide <ArrowRight className="size-3.5" />
        </Link>
      </div>
      <Segmented
        label="AWS region"
        className="mt-6 sm:rounded-2xl xl:rounded-full"
        options={AWS_BASE.map((b) => ({ id: b.id, name: b.name }))}
        value={region}
        onChange={setRegion}
      />
      <dl className="mt-8 grid gap-8 sm:grid-cols-2" aria-live="polite">
        <div className="border-t border-foreground/20 pt-5">
          <dt className="text-muted-foreground">One machine, for a small team</dt>
          <dd className="mt-2 font-display text-5xl font-semibold tabular-nums tracking-tight">
            ${here.one}
            <span className="ml-2 text-base font-normal tracking-normal text-muted-foreground">
              a month
            </span>
          </dd>
        </div>
        <div className="border-t border-foreground/20 pt-5">
          <dt className="text-muted-foreground">Highly available, from</dt>
          <dd className="mt-2 font-display text-5xl font-semibold tabular-nums tracking-tight">
            ${here.ha}
            <span className="ml-2 text-base font-normal tracking-normal text-muted-foreground">
              a month
            </span>
          </dd>
        </div>
      </dl>
      <p className="mt-6 max-w-xl text-sm leading-relaxed text-muted-foreground">
        AWS&rsquo;s list prices for the base, in US dollars before tax. Data, storage, logs and AI
        models come on top, and you pay AWS, not us.
      </p>
    </div>
  );
}

function LandingPage() {
  const { isAuthenticated, loading } = useAuth();
  const showAuthed = isAuthenticated && !loading;
  return (
    <div className="landing-silk relative min-h-screen overflow-x-clip text-foreground">
      <SilkBackdrop />
      {/* Nav */}
      <div className="landing-band-ink contents">
        {/* A bar floating over the page, as the public site's has: the same
          pill, heights and type, so the two read as one product. */}
        <nav className="fixed inset-x-0 top-0 z-50 px-3 pt-3 sm:px-6 sm:pt-4">
          <div className="mx-auto grid h-14 max-w-7xl grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-full border border-foreground/10 bg-background/90 px-3 shadow-[0_8px_32px_-12px_rgba(0,0,0,0.45)] backdrop-blur-2xl sm:flex sm:h-16 sm:justify-between sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
              <Link to="/" className="flex min-w-0 items-center gap-2">
                <img
                  src={agentSwarmsLogo}
                  alt="AgentSwarms logo"
                  width={36}
                  height={36}
                  fetchPriority="high"
                  className="h-9 w-9 shrink-0 rounded-lg object-cover"
                />
                <span className="flex min-w-0 flex-col leading-none">
                  <span className="truncate text-base font-bold tracking-normal sm:text-lg">
                    AgentSwarms
                  </span>
                  <span className="mt-0.5 hidden truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground sm:inline">
                    Unified Agentic AI and Data Platform
                  </span>
                </span>
              </Link>
            </div>
            <SiteActions />
          </div>
        </nav>
      </div>

      <main id="main-content" className="relative z-10">
        {/* One dark ground for the opening and the walk, so the plan in the
            first screen is the plan the stops then follow. */}
        <div className="landing-band-ink relative overflow-x-clip">
          <div className="mx-auto grid max-w-7xl items-center gap-10 px-6 pb-16 pt-32 sm:px-10 sm:pt-36 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)] lg:gap-10 lg:pt-32">
            <div>
              <p className="font-semibold text-primary">Self-hosted data and AI platform</p>
              <h1 className="mt-4 text-balance font-display text-[2.6rem] font-semibold leading-[1.03] tracking-[-0.035em] sm:text-[3.6rem]">
                Your data, reports and AI agents, on infrastructure you control.
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground">
                Report on the systems you already run, and let AI agents take routine work, with a
                person approving what matters. All on your own servers, behind your own sign-in.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Button asChild size="lg">
                  <Link to={showAuthed ? "/dashboard" : "/login"}>
                    {showAuthed ? "Open dashboard" : "Sign in"} <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
                <Button asChild variant="outline" size="lg" className="bg-transparent">
                  <Link to="/docs">
                    <BookOpen className="h-4 w-4" /> Documentation
                  </Link>
                </Button>
              </div>
              <p className="mt-6 text-sm leading-relaxed text-muted-foreground">
                Free for the administrator who installs it. A licence key adds your team.
                Source-available under the Elastic License 2.0.
              </p>
            </div>
            <div className="sec-paper mx-auto w-full max-w-[36rem] lg:-mr-10 lg:ml-0 lg:w-[calc(100%+2.5rem)] lg:max-w-none xl:-mr-20 xl:w-[calc(100%+5rem)]">
              <GroundPlan className="w-full" />
            </div>
          </div>
          <Section id="how">
            <Heading
              title="Follow one number through it"
              lede="Last month's revenue, from the system it was booked in to the person who needed to know. One sign-in, one set of permissions and one audit trail, all the way."
            />
            <Walk />
          </Section>
        </div>

        <Section id="teams" ground="plain">
          <Heading
            title="What teams use it for"
            lede="Choose yours. The pictures are examples; the templates named ship with it."
          />
          <Teams />
        </Section>

        <Section id="platform">
          <Heading title="Everything in the building" />
          <div className="landing-panel mt-12 grid gap-x-10 gap-y-1 p-6 sm:grid-cols-2 sm:p-10 lg:grid-cols-3">
            {PARTS.map((p) => (
              <Link
                key={p.title}
                to={p.to}
                className="group flex items-baseline justify-between gap-4 border-b border-border py-4"
              >
                <span className="min-w-0">
                  <span className="block font-semibold transition-colors group-hover:text-primary">
                    {p.title}
                  </span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">{p.body}</span>
                </span>
                <ArrowRight className="size-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary" />
              </Link>
            ))}
          </div>
        </Section>

        {/* Security, with the drawing its own page opens with. */}
        <Section id="security" ground="ink">
          <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-20">
            <div className="lg:sticky lg:top-28 lg:self-start">
              <Heading title="What your IT and security teams will ask" />
              <div className="mt-6 flex flex-wrap gap-3">
                <Button asChild>
                  <Link to="/security">
                    Security, step by step <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
                <Button asChild variant="outline" className="bg-transparent">
                  <Link to="/architecture">Architecture</Link>
                </Button>
              </div>
              <div className="sec-paper mt-10 hidden max-w-[28rem] lg:block">
                <SecurityPlan className="w-full" />
              </div>
            </div>
            <dl>
              {QUESTIONS.map((q) => (
                <div key={q.q} className="border-t border-border py-6 first:border-t-0 first:pt-0">
                  <dt className="font-display text-xl font-semibold tracking-tight sm:text-2xl">
                    {q.q}
                  </dt>
                  <dd className="mt-2 text-lg leading-relaxed text-muted-foreground">{q.a}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Section>

        <Section id="running" ground="plain">
          <Heading title="Where it runs, and what that costs" />
          <div className="mt-12 grid gap-14 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:gap-20">
            <AwsPrice />
            <div className="space-y-10">
              {DEPLOY.map((d) => (
                <div key={d.name} className="border-t border-foreground/20 pt-5">
                  <h3 className="text-muted-foreground">
                    {d.name}, with {d.how}
                  </h3>
                  <p className="mt-2 font-display text-3xl font-semibold tracking-tight">
                    {d.figure}
                  </p>
                  <p className="mt-2 text-sm text-muted-foreground">{d.note}</p>
                  <Link
                    to={d.to}
                    className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
                  >
                    Guide <ArrowRight className="size-3.5" />
                  </Link>
                </div>
              ))}
            </div>
          </div>
          <ul className="mt-14 grid gap-x-10 gap-y-3 border-t border-border pt-6 text-sm text-muted-foreground sm:grid-cols-3">
            {OPERATING.map((o) => (
              <li key={o.text}>{o.text}</li>
            ))}
          </ul>
        </Section>

        {/* Licence: a tinted band with the seats drawn. */}
        <Section id="licence" ground="tint">
          <div className="grid items-start gap-10 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <Heading
                title="How licensing works"
                lede="Source-available under the Elastic License 2.0: run and change it for your business; don't resell it as a hosted service."
              />
              <div className="mt-8">
                <SeatsVisual />
              </div>
              <ul className="mt-5 grid gap-2.5 sm:grid-cols-2">
                {LICENCE_TERMS.map((t) => (
                  <li key={t} className="flex items-center gap-2 text-sm">
                    <CheckCircle2 className="size-4 shrink-0 text-primary" />
                    {t}
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-2xl border border-border bg-card p-7 lg:col-span-5 lg:mt-24">
              <h3 className="text-base font-semibold">Getting a key</h3>
              <ol className="mt-6">
                {KEY_STEPS.map((s, i) => (
                  <li key={s} className="relative flex gap-3 pb-6 last:pb-0">
                    <span className="relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                      {i + 1}
                    </span>
                    {i < KEY_STEPS.length - 1 ? (
                      <span className="absolute left-[13px] top-7 h-[calc(100%-1.75rem)] w-px bg-primary/30" />
                    ) : null}
                    <p className="pt-1 text-sm">{s}</p>
                  </li>
                ))}
              </ol>
              <div className="mt-7 flex flex-wrap gap-2">
                <Link to="/docs/license">
                  <Button size="sm">Licence &amp; seats guide</Button>
                </Link>
                <Link to="/license">
                  <Button size="sm" variant="outline">
                    Licensing terms
                  </Button>
                </Link>
                <Link to="/contact">
                  <Button size="sm" variant="ghost">
                    Contact
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </Section>

        <Section id="start">
          <Heading title="Your first hour on this installation" />
          <div className="mt-12 grid gap-x-12 gap-y-12 md:grid-cols-3">
            {START.map((role) => (
              <div key={role.role}>
                <h3 className="font-display text-2xl font-semibold tracking-tight">{role.role}</h3>
                <ol className="mt-4 border-t border-foreground/20">
                  {role.steps.map((s, i) => (
                    <li key={s.label} className="border-b border-border">
                      <Link to={s.to} className="group flex items-baseline gap-3 py-3.5">
                        <span className="w-4 shrink-0 text-sm tabular-nums text-muted-foreground">
                          {i + 1}
                        </span>
                        <span className="flex-1 transition-colors group-hover:text-primary">
                          {s.label}
                        </span>
                        <ArrowRight className="size-3.5 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary" />
                      </Link>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </Section>

        <Section id="open" ground="cta">
          <div className="grid items-end gap-10 lg:grid-cols-[minmax(0,1fr)_auto]">
            <Heading
              title="Your data, reports and agents, in one place you control."
              lede="The handbook covers every page of the app; the community and issues cover the rest."
            />
            <div className="flex flex-wrap gap-3">
              <Button asChild size="lg" className="bg-white text-slate-900 hover:bg-white/90">
                <Link to={showAuthed ? "/dashboard" : "/login"}>
                  {showAuthed ? "Open dashboard" : "Sign in"} <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className="border-white/50 bg-transparent text-white hover:bg-white/10 hover:text-white"
              >
                <Link to="/docs">
                  <BookOpen className="h-4 w-4" /> Documentation
                </Link>
              </Button>
            </div>
          </div>
          <div className="mt-12 flex flex-wrap gap-x-6 gap-y-2 border-t border-border pt-6 text-sm">
            <a
              href={DISCORD_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
            >
              <Discord className="h-4 w-4" /> Community on Discord
            </a>
            <a
              href={`${GITHUB_URL}/issues`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
            >
              <Github className="h-4 w-4" /> Report an issue
            </a>
            <Link
              to="/contact"
              className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
            >
              Contact <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </Section>
      </main>

      {/* Above the backdrop, as <main> is: SilkBackdrop is a fixed layer at
          z-0, which paints over anything not positioned, so the footer was
          laid out (and clickable) but hidden under the silk. */}
      <div className="relative z-10">
        <SiteFooter />
      </div>
    </div>
  );
}
