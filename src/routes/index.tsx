import { useRef, useState, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import {
  Activity,
  ArrowRight,
  BadgeCheck,
  BarChart3,
  BookOpen,
  Bot,
  BrainCircuit,
  Briefcase,
  Boxes,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Cog,
  Container,
  Database,
  Headset,
  KeyRound,
  Landmark,
  LineChart,
  Menu,
  Network,
  NotebookPen,
  Plug,
  RefreshCw,
  ScrollText,
  Server,
  ShieldCheck,
  Sigma,
  Sparkles,
  TrendingUp,
  Users,
  Wallet,
  Warehouse,
  Workflow,
  LucideProps,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ThemeToggle";
import { SiteFooter } from "@/components/SiteChrome";
import { DataFlowDiagram } from "@/components/marketing/DataFlowDiagram";
import {
  AccessVisual,
  DataVisual,
  FinanceVisual,
  LeadershipVisual,
  OpsVisual,
  SalesVisual,
  SeatsVisual,
  SupportVisual,
} from "@/components/marketing/LandingVisuals";
import { SilkBackdrop } from "@/components/marketing/SilkBackdrop";
import agentSwarmsLogo from "@/assets/agentswarms-logo.jpg";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";

// Public source repository for this build. Self-hosters running a fork
// should point this at their own repo.
const GITHUB_URL = "https://github.com/AgentSwarms-fyi/agentswarms";
const DISCORD_URL = "https://discord.gg/ZYEYe9NqsS";

// The front page of an installation (2026-12-17). It is read by the people of
// the business that runs it: staff arriving at the address for the first
// time, and whoever is deciding whether to adopt it. So it says what the
// platform does for each team, where the data goes, what IT and security will
// ask, what it costs to run and license, and where each role begins. Every
// claim here is one the handbook or the Security page makes too, and links to
// it; the counts are held to the code by docsFactCheck and connectorCounts.

/** The answers a business asks for first, each opening where the detail is. */
const AT_A_GLANCE = [
  { icon: Server, label: "Runs on", value: "Docker, AWS or Kubernetes", to: "/docs/self-hosting" },
  { icon: Database, label: "Your data", value: "Your database and your bucket", to: "/security" },
  {
    icon: Sparkles,
    label: "AI models",
    value: "Any provider, or one you host",
    to: "/docs/integrations",
  },
  { icon: KeyRound, label: "Sign-in", value: "SAML single sign-on and SCIM", to: "/docs/iam" },
  { icon: Users, label: "Access", value: "Groups, row and column rules", to: "/docs/iam" },
  { icon: ScrollText, label: "Audit", value: "A tamper-evident trail", to: "/security" },
  { icon: Wallet, label: "AI spending", value: "Limits per person and group", to: "/docs/budgets" },
  {
    icon: BadgeCheck,
    label: "Licence",
    value: "Free for the admin, seats for the team",
    to: "/docs/license",
  },
] as const;

/** What each team does with it, shown first, then said in a few words. */
const TEAMS = [
  {
    team: "Finance",
    icon: Landmark,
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
    icon: TrendingUp,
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
    icon: Headset,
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
    icon: Cog,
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
    icon: Database,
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
    icon: Briefcase,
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

/** Real screens from the bundled samples: what people will see on day one. */
const SHOTS = [
  {
    src: "/landing/dashboard.png",
    width: 736,
    height: 732,
    icon: BarChart3,
    title: "Dashboards",
    blurb: "Pages, filters and 38 visual types, refreshed and sent on a schedule.",
    path: "/bi · Q3 Budget vs Actual (sample)",
    alt: "A budget-against-actual dashboard: budget, actual, net variance and utilisation, then budget against actual by department and a variance walk",
    fit: "object-cover object-top",
  },
  {
    src: "/landing/analyst.png",
    width: 736,
    height: 762,
    icon: BrainCircuit,
    title: "AI analyst",
    blurb: "A question in plain language, answered with the SQL, the chart and a check.",
    path: "/ai-analyst · saas_sales",
    alt: "The AI analyst answering a revenue question with the SQL it ran, a bar chart, the table behind it and a passed check",
    fit: "object-cover object-top",
  },
  {
    src: "/landing/workflow.png",
    width: 736,
    height: 422,
    icon: Headset,
    title: "Agent workflows",
    blurb: "Tickets classified, answered from your articles, held for a person's approval.",
    path: "/swarms · Customer Support Triage",
    alt: "The Customer Support Triage workflow: classifier, responder and QA reviewer agents, then a human approval step before the reply is sent",
    fit: "object-contain",
  },
  {
    src: "/landing/lakehouse.png",
    width: 736,
    height: 722,
    icon: Warehouse,
    title: "Lakehouse",
    blurb: "Tables in your own bucket, queried with governed SQL or plain language.",
    path: "/lakehouse · analytics.bi_demo_sales",
    alt: "The Lakehouse SQL editor with a revenue, units and gross-margin query by region and plan, and its results",
    fit: "object-cover object-top",
  },
] as const;

/** The parts of the platform, each opening its handbook chapter. */
const PARTS = [
  {
    icon: Plug,
    title: "Connections",
    body: "22 databases and warehouses, 18 apps",
    to: "/docs/data/connections",
  },
  { icon: Workflow, title: "Pipelines", body: "Visual or Python, on a schedule", to: "/docs/etl" },
  { icon: Warehouse, title: "Lakehouse", body: "Parquet in your bucket", to: "/docs/lakehouse" },
  { icon: Sigma, title: "Shared metrics", body: "Defined once, certified", to: "/docs/semantics" },
  {
    icon: BarChart3,
    title: "Dashboards & reports",
    body: "38 visual types, schedules, alerts",
    to: "/docs/bi",
  },
  {
    icon: BrainCircuit,
    title: "AI analyst",
    body: "Answers with the SQL shown",
    to: "/docs/bi/analyst",
  },
  {
    icon: Bot,
    title: "Agents & workflows",
    body: "Tools, documents, approvals",
    to: "/docs/swarms",
  },
  {
    icon: BookOpen,
    title: "Knowledge bases",
    body: "Answers from your documents",
    to: "/docs/knowledge",
  },
  {
    icon: NotebookPen,
    title: "Notebooks & sheets",
    body: "Python, SQL, spreadsheets",
    to: "/docs/notebooks",
  },
  {
    icon: LineChart,
    title: "Machine learning",
    body: "Predict and forecast, no code",
    to: "/docs/ml",
  },
  { icon: Network, title: "AI gateway", body: "One endpoint, keys, budgets", to: "/docs/gateway" },
  {
    icon: ShieldCheck,
    title: "Administration",
    body: "SSO, groups, audit, health",
    to: "/docs/iam",
  },
] as const;

/** What IT and security ask, answered as the Security page answers it. */
const QUESTIONS = [
  {
    icon: Database,
    q: "Where does our data live?",
    a: "In your database and your bucket. No copy anywhere else, and no call home.",
  },
  {
    icon: Sparkles,
    q: "What does the AI provider see?",
    a: "Only what each call sends, straight from your servers, under your key.",
  },
  {
    icon: ShieldCheck,
    q: "Can the AI change our systems?",
    a: "Connected databases are read-only. Agents' actions wait for a person.",
  },
  {
    icon: KeyRound,
    q: "How are credentials stored?",
    a: "AES-256-GCM, decrypted only on the server. The key can live in your KMS.",
  },
  {
    icon: ScrollText,
    q: "Can we audit it?",
    a: "A hash-chained audit trail, and every AI call traced with its cost.",
  },
  {
    icon: BadgeCheck,
    q: "Is it certified?",
    a: "No. You host it, so your own infrastructure is the certified boundary.",
  },
  {
    icon: Warehouse,
    q: "What if we stop using it?",
    a: "Your data stays as Postgres tables and Parquet files, readable without it.",
  },
] as const;

/** Where it can run. The AWS figures are the handbook's, for AWS charges alone. */
const DEPLOY = [
  {
    icon: Container,
    name: "One server",
    how: "Docker Compose",
    figure: "1 command",
    note: "Every service on one host",
    to: "/docs/self-hosting",
  },
  {
    icon: Cloud,
    name: "AWS",
    how: "Terraform",
    figure: "from $115 a month",
    note: "Highly available from about $235",
    to: "/docs/self-hosting/aws",
  },
  {
    icon: Boxes,
    name: "Kubernetes",
    how: "Helm chart",
    figure: "Your cluster",
    note: "Against your own PostgreSQL",
    to: "/docs/self-hosting/kubernetes",
  },
] as const;

const OPERATING = [
  { icon: RefreshCw, text: "Each release tested against the one before it" },
  { icon: Activity, text: "Live service health for administrators" },
  { icon: Sparkles, text: "AI usage billed to you by your provider" },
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
    icon: ShieldCheck,
    steps: [
      { label: "Apply a licence key", to: "/docs/license" },
      { label: "Connect your single sign-on", to: "/docs/iam" },
      { label: "Add an AI model provider", to: "/docs/integrations" },
      { label: "Set budgets for AI spending", to: "/docs/budgets" },
    ],
  },
  {
    role: "Analysts",
    icon: BarChart3,
    steps: [
      { label: "Connect a data source", to: "/docs/data/connections" },
      { label: "Build a dashboard", to: "/docs/bi/building" },
      { label: "Ask the AI analyst", to: "/docs/bi/analyst" },
      { label: "Schedule a report to your inbox", to: "/docs/bi/reports" },
    ],
  },
  {
    role: "Builders",
    icon: Bot,
    steps: [
      { label: "Create an agent", to: "/docs/agents" },
      { label: "Give it your documents", to: "/docs/knowledge" },
      { label: "Chain agents into a workflow with approvals", to: "/docs/swarms" },
      { label: "Load data on a schedule", to: "/docs/etl" },
    ],
  },
] as const;

// lucide-react no longer ships brand icons, so the GitHub mark is inlined.
function Github({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

function Discord(props: LucideProps) {
  return (
    <svg {...props} viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
      <path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.419-2.1568 2.419zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.419-2.1568 2.419z" />
    </svg>
  );
}

function HoverMoreMenu() {
  // Docs deliberately absent: it has its own top-level link in the header, and
  // listing it here too showed the same destination twice on sm+ widths.
  // Architecture/Security/Licensing were in the MOBILE menu only, which left
  // the pages written for desktop procurement reviewers with no desktop link
  // anywhere on the site.
  const items = [
    { to: "/architecture", label: "Architecture" },
    { to: "/security", label: "Security" },
    { to: "/license", label: "Licensing" },
    { to: "/about", label: "About" },
    { to: "/contact", label: "Contact" },
  ] as const;
  // The menu opens for the pointer and for focus. Escape closes it where it
  // is, focus going back to More, until the pointer or focus leaves; More
  // pressed again opens it. FOUND IN R609 on 8080: once Tab could open it,
  // nothing but moving away closed it, and it covers the page beneath.
  const [dismissed, setDismissed] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div
      className="group relative hidden sm:inline-flex"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || dismissed) return;
        setDismissed(true);
        trigger.current?.focus();
      }}
      onMouseLeave={() => setDismissed(false)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDismissed(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        onClick={() => setDismissed(false)}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        More
        <ChevronDown
          className={
            dismissed
              ? "h-3 w-3 transition"
              : "h-3 w-3 transition group-hover:rotate-180 group-focus-within:rotate-180"
          }
        />
      </button>
      {/* invisible bridge so the menu doesn't collapse between trigger & panel */}
      <div className="pointer-events-none absolute left-0 right-0 top-full h-2 group-hover:pointer-events-auto" />
      <div
        className={
          dismissed
            ? "invisible absolute right-0 top-[calc(100%+0.5rem)] z-50 w-48 rounded-xl border border-border/60 bg-popover/95 p-1 opacity-0 shadow-2xl backdrop-blur-xl transition-all duration-150"
            : "invisible absolute right-0 top-[calc(100%+0.5rem)] z-50 w-48 rounded-xl border border-border/60 bg-popover/95 p-1 opacity-0 shadow-2xl backdrop-blur-xl transition-all duration-150 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100"
        }
        role="menu"
      >
        {items.map((it) => (
          <Link
            key={it.to}
            to={it.to}
            role="menuitem"
            className="block rounded-md px-2 py-1.5 text-sm text-foreground/90 transition hover:bg-accent hover:text-foreground"
          >
            {it.label}
          </Link>
        ))}
      </div>
    </div>
  );
}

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
function Heading({
  eyebrow,
  title,
  lede,
  center,
}: {
  eyebrow: string;
  title: string;
  lede?: string;
  center?: boolean;
}) {
  return (
    <div className={cn("max-w-3xl", center && "mx-auto text-center")}>
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">{eyebrow}</p>
      <h2 className="mt-3 text-balance font-display text-3xl font-semibold tracking-[-0.025em] sm:text-[2.6rem] sm:leading-[1.1]">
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
    <section id={id} className={cn("relative scroll-mt-20 py-20 sm:py-24", GROUNDS[ground])}>
      <div className="relative mx-auto max-w-7xl px-6 sm:px-10">{children}</div>
    </section>
  );
}

/** Real screens, one at a time, picked from the list beside them. */
function ProductTour() {
  const [at, setAt] = useState(0);
  const shot = SHOTS[at];
  return (
    <div className="grid items-start gap-8 lg:grid-cols-12">
      <div
        role="tablist"
        aria-label="Screens"
        className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 lg:col-span-4 lg:flex-col lg:overflow-visible"
      >
        {SHOTS.map((s, i) => (
          <button
            key={s.src}
            type="button"
            role="tab"
            id={`tour-tab-${i}`}
            aria-selected={i === at}
            aria-controls="tour-panel"
            onClick={() => setAt(i)}
            className="group min-w-[15rem] rounded-2xl border border-transparent p-4 text-left transition-colors hover:bg-card/70 aria-selected:border-border aria-selected:bg-card aria-selected:shadow-[0_12px_32px_-18px_rgb(16_24_40/0.35)] lg:min-w-0"
          >
            <span className="flex items-center gap-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <s.icon className="size-4" />
              </span>
              <span className="text-sm font-semibold">{s.title}</span>
            </span>
            <span className="mt-2 block text-sm leading-snug text-muted-foreground">{s.blurb}</span>
          </button>
        ))}
      </div>
      <figure
        id="tour-panel"
        role="tabpanel"
        aria-labelledby={`tour-tab-${at}`}
        className="lg:col-span-8"
      >
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_40px_90px_-45px_rgb(16_24_40/0.55)]">
          <div className="flex items-center gap-1.5 border-b border-border bg-muted/50 px-4 py-2.5">
            <span className="size-2.5 rounded-full bg-foreground/15" />
            <span className="size-2.5 rounded-full bg-foreground/15" />
            <span className="size-2.5 rounded-full bg-foreground/15" />
            <span className="ml-3 truncate font-mono text-[11px] text-muted-foreground">
              {shot.path}
            </span>
          </div>
          <div className="aspect-[16/10] bg-card">
            <img
              key={shot.src}
              src={shot.src}
              alt={shot.alt}
              width={shot.width}
              height={shot.height}
              className={cn("h-full w-full", shot.fit)}
            />
          </div>
        </div>
      </figure>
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
      {/* A bar floating over the page, as the public site's has: the same
          pill, heights and type, so the two read as one product. */}
      <nav className="fixed inset-x-0 top-0 z-50 px-3 pt-3 sm:px-6 sm:pt-4">
        <div className="mx-auto grid h-14 max-w-7xl grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-full border border-foreground/10 bg-background/55 px-3 shadow-[0_8px_32px_-12px_rgba(0,0,0,0.45)] backdrop-blur-2xl sm:flex sm:h-16 sm:justify-between sm:px-6">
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
          <div className="flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-3">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-1.5 rounded-md border border-border/60 bg-card/60 px-2.5 py-1.5 text-xs font-medium text-foreground transition hover:border-primary/50 hover:bg-card hover:text-primary sm:inline-flex"
            >
              <Github className="h-3.5 w-3.5" />
              GitHub
            </a>
            <a
              href={DISCORD_URL}
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-1.5 rounded-md border border-border/60 bg-card/60 px-2.5 py-1.5 text-xs font-medium text-foreground transition hover:border-primary/50 hover:bg-card hover:text-primary sm:inline-flex"
            >
              <Discord className="h-3.5 w-3.5" />
              Discord
            </a>
            <Link
              to="/docs"
              className="hidden text-sm text-muted-foreground hover:text-foreground sm:inline"
            >
              Docs
            </Link>
            {/* Secondary destinations live in a compact "More" menu so the
                bar stays scannable between sm and xl widths. */}
            <HoverMoreMenu />
            <ThemeToggle />
            {/* Mobile menu */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Open menu"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border/60 bg-card/60 text-foreground transition hover:border-primary/50 hover:bg-card sm:hidden"
                >
                  <Menu className="h-4 w-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem asChild>
                  <a href={GITHUB_URL} target="_blank" rel="noreferrer">
                    GitHub
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/docs">Docs</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/architecture">Architecture</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/security">Security</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/license">Licensing</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/about">About</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/contact">Contact</Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {showAuthed ? (
                  <DropdownMenuItem asChild>
                    <Link to="/dashboard">Open dashboard</Link>
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem asChild>
                    <Link to="/login">Sign in</Link>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            {/* Signed in, the way in is the dashboard: your account (picture,
                name, settings, sign out) is inside the app, at the bottom of
                its sidebar. The avatar here showed the email's first letter
                while the app showed the name's. On a phone, the menu above has
                "Open dashboard". */}
            {showAuthed ? (
              <Link to="/dashboard" className="hidden sm:inline">
                <Button size="sm" className="h-8 gap-1.5 px-3 text-xs">
                  Open dashboard <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </Link>
            ) : (
              <>
                <Link to="/login" className="hidden sm:inline">
                  <Button variant="ghost" size="sm" className="h-8 px-3 text-xs">
                    Sign in
                  </Button>
                </Link>
                <Link to="/login" className="hidden sm:inline-flex">
                  <Button size="sm" className="h-8 gap-1.5 px-3 text-xs">
                    Get started <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </Link>
              </>
            )}
          </div>
        </div>
      </nav>

      <main id="main-content" className="relative z-10">
        {/* Hero, on the silk: what it is, then where the data goes. */}
        <section className="relative px-6 pb-20 pt-32 sm:px-10 sm:pt-36">
          <div className="relative z-10 mx-auto grid w-full min-w-0 max-w-7xl grid-cols-1 items-center gap-12 lg:grid-cols-2 lg:gap-16">
            <div className="space-y-8">
              <motion.div
                className="space-y-5"
                initial={{ y: 12 }}
                animate={{ y: 0 }}
                transition={{ duration: 0.5, ease: [0.21, 0.47, 0.32, 0.98] }}
              >
                <p className="font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-primary">
                  Self-hosted data and AI platform
                </p>
                <h1 className="text-balance font-display text-[2.6rem] font-semibold leading-[1.05] tracking-[-0.035em] text-foreground sm:text-[3.5rem]">
                  Your data, reports and AI agents, on infrastructure you control.
                </h1>
                <p className="max-w-xl text-lg leading-relaxed text-muted-foreground">
                  Report on the systems you already run, and let AI agents take routine work, with a
                  person approving what matters. All on your own servers, behind your own sign-in.
                </p>
              </motion.div>

              <div className="flex flex-wrap items-center gap-3">
                <Link to={showAuthed ? "/dashboard" : "/login"}>
                  <Button size="lg" className="gap-2 px-7 text-base">
                    {showAuthed ? "Open dashboard" : "Sign in"} <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
                <Link to="/docs">
                  <Button
                    variant="outline"
                    size="lg"
                    className="gap-2 bg-background/70 px-7 text-base backdrop-blur"
                  >
                    <BookOpen className="h-4 w-4" /> Documentation
                  </Button>
                </Link>
              </div>

              <p className="text-sm text-muted-foreground">
                Free for the administrator who installs it · a licence key adds your team ·
                source-available under the Elastic License 2.0
              </p>
            </div>

            <motion.figure
              className="landing-panel mx-auto hidden w-full max-w-[560px] p-4 sm:p-5 md:block lg:mr-0"
              initial={{ y: 12 }}
              animate={{ y: 0 }}
              transition={{ duration: 0.5, delay: 0.1 }}
            >
              <figcaption className="mb-4 flex items-baseline justify-between gap-3">
                <span className="text-sm font-semibold">Where your data goes</span>
                <Link
                  to="/architecture"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  How it fits together <ArrowRight className="h-3 w-3" />
                </Link>
              </figcaption>
              <DataFlowDiagram className="block h-auto w-full" />
            </motion.figure>
          </div>
        </section>

        {/* At a glance: a dark band, a spec sheet of eight answers. */}
        <Section id="at-a-glance" ground="ink">
          <Heading eyebrow="At a glance" title="What your business needs to know" />
          <div className="mt-12 grid gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
            {AT_A_GLANCE.map((f) => (
              <Link
                key={f.label}
                to={f.to}
                className="group flex flex-col gap-5 bg-background p-6 transition-colors hover:bg-card"
              >
                <f.icon className="size-6 text-primary" />
                <span>
                  <span className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    {f.label}
                  </span>
                  <span className="mt-1.5 block text-base font-semibold leading-snug">
                    {f.value}
                  </span>
                </span>
                <ArrowRight className="mt-auto size-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary" />
              </Link>
            ))}
          </div>
        </Section>

        {/* Teams: open on the silk, each with a picture of what it gets. */}
        <Section id="teams">
          <Heading
            center
            eyebrow="By team"
            title="What teams use it for"
            lede="Pictures are examples; the templates named ship with it."
          />
          <div className="mt-14 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {TEAMS.map((t) => (
              <article
                key={t.team}
                className="flex flex-col rounded-3xl border border-border/70 bg-card/85 p-4 shadow-[0_24px_60px_-40px_rgb(16_24_40/0.45)] backdrop-blur"
              >
                <t.Visual />
                <div className="mt-5 flex items-center gap-2.5 px-2">
                  <t.icon className="size-4 text-primary" />
                  <h3 className="text-base font-semibold">{t.team}</h3>
                </div>
                <ul className="mt-3 flex-1 space-y-2 px-2">
                  {t.jobs.map((j) => (
                    <li key={j} className="flex items-start gap-2 text-sm text-muted-foreground">
                      <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-primary/70" />
                      {j}
                    </li>
                  ))}
                </ul>
                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border px-2 pt-3 text-xs">
                  <p className="text-muted-foreground">
                    <span className="font-medium text-foreground">{t.basis[0]}:</span> {t.basis[1]}
                  </p>
                  <Link
                    to={t.link.to}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    {t.link.label} <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </Section>

        {/* The platform: a plain band with a tour of real screens. */}
        <Section id="platform" ground="plain">
          <Heading
            eyebrow="The platform"
            title="One platform in place of a stack of separate tools"
            lede="One sign-in, one set of permissions, one audit trail, the same data."
          />
          <div className="mt-12">
            <ProductTour />
          </div>
          <div className="mt-16 grid gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-4">
            {PARTS.map((p) => (
              <Link
                key={p.title}
                to={p.to}
                className="group flex items-start gap-3 border-t border-border pt-4"
              >
                <p.icon className="mt-0.5 size-4 shrink-0 text-primary" />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold transition-colors group-hover:text-primary">
                    {p.title}
                  </span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">{p.body}</span>
                </span>
              </Link>
            ))}
          </div>
        </Section>

        {/* Security: open and editorial, the questions down one column. */}
        <Section id="security">
          <div className="grid gap-12 lg:grid-cols-12 lg:gap-16">
            <div className="lg:sticky lg:top-28 lg:col-span-5 lg:self-start">
              <Heading
                eyebrow="Security and data handling"
                title="What your IT and security teams will ask"
              />
              <div className="mt-6 flex flex-wrap gap-2">
                <Link to="/security">
                  <Button variant="outline" className="gap-2 bg-background/70">
                    Security <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
                <Link to="/architecture">
                  <Button variant="outline" className="gap-2 bg-background/70">
                    Architecture <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
              </div>
              <div className="mt-10">
                <AccessVisual />
                <p className="mt-3 text-sm text-muted-foreground">
                  <span className="font-semibold text-foreground">Who sees what:</span> access by
                  group, with row filters and column masks applied by the database.
                </p>
              </div>
            </div>
            <dl className="divide-y divide-border/80 lg:col-span-7">
              {QUESTIONS.map((q) => (
                <div key={q.q} className="flex gap-5 py-6 first:pt-0">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-full border border-border bg-card shadow-sm">
                    <q.icon className="size-[18px] text-primary" />
                  </span>
                  <div className="min-w-0">
                    <dt className="text-lg font-semibold tracking-tight">{q.q}</dt>
                    <dd className="mt-1 leading-relaxed text-muted-foreground">{q.a}</dd>
                  </div>
                </div>
              ))}
            </dl>
          </div>
        </Section>

        {/* Running it: a dark band, led by what each option costs. */}
        <Section id="running" ground="ink">
          <Heading eyebrow="Running it" title="Where it runs, and what that costs" />
          <div className="mt-12 grid overflow-hidden rounded-2xl border border-border md:grid-cols-3">
            {DEPLOY.map((d) => (
              <Link
                key={d.name}
                to={d.to}
                className="group flex flex-col border-border p-7 transition-colors hover:bg-card max-md:border-b max-md:last:border-b-0 md:border-r md:last:border-r-0"
              >
                <div className="flex items-center justify-between">
                  <d.icon className="size-7 text-primary" />
                  <span className="rounded-full border border-border px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {d.how}
                  </span>
                </div>
                <h3 className="mt-8 text-sm font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  {d.name}
                </h3>
                <p className="mt-2 font-display text-[2rem] font-semibold leading-tight tracking-tight">
                  {d.figure}
                </p>
                <p className="mt-2 text-sm text-muted-foreground">{d.note}</p>
                <span className="mt-8 inline-flex items-center gap-1 text-sm font-medium text-primary">
                  Guide{" "}
                  <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
                </span>
              </Link>
            ))}
          </div>
          <div className="mt-6 flex flex-wrap gap-2">
            {OPERATING.map((o) => (
              <span
                key={o.text}
                className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground"
              >
                <o.icon className="size-3.5 text-primary" />
                {o.text}
              </span>
            ))}
          </div>
        </Section>

        {/* Licence: a tinted band with the seats drawn. */}
        <Section id="licence" ground="tint">
          <div className="grid items-start gap-10 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <Heading
                eyebrow="Licence"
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
            <div className="rounded-3xl border border-border bg-card p-7 shadow-[0_24px_60px_-40px_rgb(16_24_40/0.5)] lg:col-span-5 lg:mt-24">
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

        {/* Getting started: open, then the closing call to action. */}
        <Section id="start">
          <Heading center eyebrow="Getting started" title="Your first hour on this installation" />
          <div className="mt-14 grid gap-5 md:grid-cols-3">
            {START.map((r) => (
              <div
                key={r.role}
                className="rounded-3xl border border-border/70 bg-card/85 p-6 shadow-[0_24px_60px_-40px_rgb(16_24_40/0.45)] backdrop-blur"
              >
                <div className="flex items-center gap-3">
                  <span className="inline-flex size-10 items-center justify-center rounded-xl bg-primary/10">
                    <r.icon className="size-5 text-primary" />
                  </span>
                  <h3 className="text-base font-semibold">{r.role}</h3>
                </div>
                <ol className="mt-4 divide-y divide-border">
                  {r.steps.map((s, i) => (
                    <li key={s.label}>
                      <Link to={s.to} className="group flex items-center gap-3 py-3 text-sm">
                        <span className="w-4 font-mono text-xs text-muted-foreground">{i + 1}</span>
                        <span className="flex-1 transition-colors group-hover:text-primary">
                          {s.label}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground transition-colors group-hover:text-primary" />
                      </Link>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>

          <div className="landing-cta relative mt-16 overflow-hidden rounded-[2rem] px-8 py-12 shadow-[0_40px_90px_-45px_rgb(16_24_40/0.6)] sm:px-14 sm:py-16">
            <div className="grid gap-8 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-7">
                <h2 className="text-balance font-display text-3xl font-semibold tracking-[-0.025em] sm:text-4xl">
                  Your data, reports and agents, in one place you control.
                </h2>
                <p className="mt-3 text-muted-foreground">
                  The handbook covers every page of the app; the community and issues cover the
                  rest.
                </p>
              </div>
              <div className="flex flex-wrap gap-3 lg:col-span-5 lg:justify-end">
                <Link to={showAuthed ? "/dashboard" : "/login"}>
                  <Button
                    size="lg"
                    className="gap-2 bg-white px-6 text-[oklch(0.3_0.07_230)] hover:bg-white/90"
                  >
                    {showAuthed ? "Open dashboard" : "Sign in"} <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
                <Link to="/docs">
                  <Button
                    size="lg"
                    variant="outline"
                    className="gap-2 border-white/40 bg-white/10 px-6 text-white hover:bg-white/20 hover:text-white"
                  >
                    <BookOpen className="h-4 w-4" /> Documentation
                  </Button>
                </Link>
              </div>
            </div>
            <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2 border-t border-border pt-6 text-sm">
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
