import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { headingText } from "./headingText";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Blocks,
  BookOpen,
  Bot,
  Boxes,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Compass,
  Database,
  GraduationCap,
  HeartPulse,
  Info,
  KeyRound,
  Layers,
  LayoutDashboard,
  Library,
  Lightbulb,
  List,
  MessageSquare,
  Network,
  Notebook,
  PieChart,
  Plug,
  Rocket,
  Server,
  Settings,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Table2,
  Wallet,
  Warehouse,
  Waypoints,
  Webhook,
  Workflow,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { WHATS_NEW } from "@/lib/whatsNew";
import { DocsSearch } from "./DocsSearch";
import { DOCS_GROUPS, DOCS_NAV, activeSectionOf, contentsEntries } from "./docsNav";

function SidebarLinks({ current }: { current: string }) {
  return (
    <div className="space-y-4">
      {DOCS_GROUPS.map((group) => (
        <div key={group.label}>
          <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {group.label}
          </p>
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const active = item.to === current;
              // A family is open while the reader is on the parent or any
              // of its sub-pages; a parent with the reader inside it is
              // marked lightly so the highlighted child has context.
              const inFamily = (parent: string) =>
                current === parent || current.startsWith(`${parent}/`);
              if (item.parent && !inFamily(item.parent)) return null;
              // Not the docs home: every page sits under /docs, so it read as
              // the parent of all of them and Introduction stayed marked on
              // every page of the handbook.
              const parentOfCurrent =
                !item.parent && item.to !== "/docs" && current !== item.to && inFamily(item.to);
              return (
                <li key={item.to}>
                  {/* TanStack's Link sets aria-current="page" itself, and by
                      default it fuzzy-matches — /docs is a parent of every
                      docs route, so Introduction announced itself as the
                      current page from everywhere. exact makes the built-in
                      announcement agree with the visual highlight. */}
                  <Link
                    to={item.to}
                    activeOptions={{ exact: true }}
                    className={
                      "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition " +
                      (item.parent ? "ml-5 border-l border-border/60 pl-3 text-[13px] " : "") +
                      (active
                        ? "bg-primary/12 text-primary font-semibold shadow-[inset_2px_0_0_var(--color-primary)]"
                        : parentOfCurrent
                          ? "text-foreground font-medium"
                          : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground")
                    }
                  >
                    {item.parent ? null : <item.icon className="h-3.5 w-3.5" />}
                    <span>{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function DocsSidebar({ current }: { current: string }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const currentItem = DOCS_NAV.find((d) => d.to === current);
  return (
    <nav aria-label="Documentation">
      <DocsSearch />
      {/* Mobile: collapsible disclosure so content stays above the fold */}
      <div className="lg:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          aria-expanded={mobileOpen}
          className="flex w-full items-center justify-between rounded-xl border border-border/50 bg-card/40 px-3 py-2.5 text-sm font-medium"
        >
          <span className="flex items-center gap-2 text-foreground">
            {currentItem ? <currentItem.icon className="h-4 w-4 text-primary" /> : null}
            {currentItem?.label ?? "Documentation"}
          </span>
          <ChevronDown
            className={cn(
              "h-4 w-4 text-muted-foreground transition-transform motion-reduce:transition-none",
              mobileOpen && "rotate-180",
            )}
          />
        </button>
        {mobileOpen && (
          <div className="mt-2 rounded-xl border border-border/50 bg-card/40 p-3">
            <SidebarLinks current={current} />
          </div>
        )}
      </div>
      {/* Desktop: always-visible grouped rail. The rail column itself is
          sticky and scrolls inside itself (docs.tsx) — it is ~1100px tall, so
          without that the last groups sat below the fold for the whole read on
          long pages (measured: on /docs/agents at mid-scroll the last item was
          480px past the viewport, unreachable until the article ended). */}
      <div className="hidden pt-1 lg:block">
        <SidebarLinks current={current} />
      </div>
    </nav>
  );
}

type Heading = { id: string; text: string; level: number };

/**
 * The page's headings plus whichever is currently in view.
 *
 * Shared so the sticky rail and the collapsible version below cannot drift:
 * they are the same list rendered twice at different widths, and a second
 * implementation would eventually disagree about what counts as a section.
 */
function useHeadings(pathname: string): { headings: Heading[]; activeId: string | null } {
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    const article = document.querySelector("article");
    if (!article) return;

    let intersection: IntersectionObserver | null = null;
    let lastKey = "";

    const scan = () => {
      const els = Array.from(article.querySelectorAll<HTMLHeadingElement>("h2[id], h3[id]"));
      // Re-observing on every mutation would thrash; the id list is a cheap
      // and exact test for "did the sections actually change".
      const key = els.map((el) => el.id).join("|");
      if (key === lastKey) return;
      lastKey = key;

      setHeadings(
        els.map((el) => ({
          id: el.id,
          text: headingText(el),
          level: el.tagName === "H3" ? 3 : 2,
        })),
      );

      intersection?.disconnect();
      if (els.length === 0) {
        setActiveId(null);
        return;
      }
      setActiveId(null);

      const visible = new Map<string, number>();
      intersection = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) visible.set(entry.target.id, entry.intersectionRatio);
            else visible.delete(entry.target.id);
          });
          for (const el of els) {
            if (visible.has(el.id)) {
              setActiveId(el.id);
              return;
            }
          }
        },
        { rootMargin: "-96px 0px -60% 0px", threshold: [0, 0.5, 1] },
      );
      els.forEach((el) => intersection!.observe(el));
    };

    // Scanning once on pathname change was the bug. Routes are lazily split,
    // so when this effect runs after a client-side navigation the new page's
    // content has usually not been committed yet — the scan then read the
    // PREVIOUS page's headings and the rail filled with links to ids that do
    // not exist here, which click and do nothing. Whether it happened at all
    // depended on whether the chunk was already cached, which is why it looked
    // intermittent and page-specific.
    scan();
    const mutation = new MutationObserver(scan);
    mutation.observe(article, { childList: true, subtree: true });
    return () => {
      mutation.disconnect();
      intersection?.disconnect();
    };
  }, [pathname]);

  return { headings, activeId };
}

export function DocsToc({ pathname }: { pathname: string }) {
  const { headings, activeId } = useHeadings(pathname);

  if (headings.length < 2) return null;
  const section = activeSectionOf(headings, activeId);
  let current: string | null = null;
  const shown = headings.filter((h) => {
    if (h.level === 2) current = h.id;
    return h.level === 2 || current === section;
  });

  return (
    <nav aria-label="On this page" className="text-sm">
      <p className="pb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        On this page
      </p>
      <ul className="space-y-1 border-l border-border/60">
        {shown.map((h) => (
          <li key={h.id}>
            <a
              href={`#${h.id}`}
              aria-current={activeId === h.id ? "location" : undefined}
              className={cn(
                "-ml-px block border-l py-0.5 leading-snug transition motion-reduce:transition-none",
                h.level === 3 ? "pl-6 text-[12px]" : "pl-3 text-[13px]",
                activeId === h.id
                  ? "border-primary font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {h.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * The same "on this page" list, as a disclosure for screens too narrow for the
 * sticky rail — which is everything below xl, i.e. every phone and tablet and
 * a split-screen laptop window.
 *
 * Worth having because the rail is not decoration on these pages: /docs/swarms
 * lists thirty sections, and without this a reader on a tablet had no way to
 * reach any of them except scrolling. Collapsed by default so it costs one
 * line above the article, and closes on selection so the page is not left with
 * a panel covering what was just jumped to.
 */
export function DocsTocCompact({ pathname }: { pathname: string }) {
  const { headings } = useHeadings(pathname);
  const [open, setOpen] = useState(false);

  // Reset when navigating: a panel left open from the previous page is noise.
  useEffect(() => setOpen(false), [pathname]);

  if (headings.length < 2) return null;

  return (
    <nav aria-label="On this page" className="mb-6 print:hidden xl:hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between rounded-xl border border-border/50 bg-card/40 px-3 py-2.5 text-sm"
      >
        <span className="flex items-center gap-2 font-medium text-foreground">
          <List className="h-4 w-4 text-primary" />
          On this page
          <span className="text-xs font-normal text-muted-foreground">({headings.length})</span>
        </span>
        <ChevronDown
          className={cn(
            "h-4 w-4 text-muted-foreground transition-transform motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </button>
      {open && (
        <ul className="mt-2 max-h-[50vh] space-y-1 overflow-y-auto rounded-xl border border-border/50 bg-card/40 p-3">
          {headings.map((h) => (
            <li key={h.id}>
              <a
                href={`#${h.id}`}
                onClick={() => setOpen(false)}
                className={cn(
                  "block rounded py-1 leading-snug text-muted-foreground hover:text-foreground",
                  h.level === 3 ? "pl-4 text-[12px]" : "text-[13px]",
                )}
              >
                {h.text}
              </a>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}

/** Where the docs home's tiles go: the four jobs the handbook is organised by. */
const BAND_TILES: {
  title: string;
  body: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    title: "Start",
    body: "An agent answering from your own data, and the words the handbook uses.",
    to: "/docs/quickstart",
    icon: Compass,
  },
  {
    title: "Build",
    body: "Agents, swarms, tools and notebooks, field by field.",
    to: "/docs/agents",
    icon: Bot,
  },
  {
    title: "Analyse",
    body: "Data, knowledge, pipelines, dashboards and models.",
    to: "/docs/data",
    icon: PieChart,
  },
  {
    title: "Operate",
    body: "Install, secure, budget and watch it for other people.",
    to: "/docs/self-hosting",
    icon: ShieldCheck,
  },
];

/**
 * The band under the docs bar: the handbook's one coloured surface.
 *
 * On the docs home it is the front door — what the handbook is, the four
 * jobs it is organised by, and the latest changes. On every other page it
 * is a strip that says where in the handbook the reader is, so a page
 * reached from search still says which guide it belongs to.
 */
export function DocsBand({ current }: { current: string }) {
  const group = DOCS_GROUPS.find((g) => g.items.some((i) => i.to === current));
  const home = current === "/docs";
  return (
    <div className="relative overflow-hidden bg-docs-band text-docs-band-foreground print:hidden">
      {/* A soft light from the top right, so the band has depth without a
          picture to load. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(60rem_24rem_at_85%_-10%,oklch(1_0_0/0.14),transparent_60%)]"
      />
      {home ? (
        <div className="relative grid gap-8 px-5 py-10 sm:px-8 lg:grid-cols-[minmax(0,1fr)_18rem] lg:px-12 lg:py-12">
          <div className="min-w-0">
            <p className="text-sm font-medium text-docs-band-muted">AgentSwarms</p>
            {/* Not a heading: the page's own title, under the band, is the h1. */}
            <p className="mt-1 text-3xl font-semibold tracking-tight sm:text-[2.5rem] sm:leading-tight">
              Documentation
            </p>
            <span
              aria-hidden
              className="mt-3 block h-0.5 w-10 rounded bg-docs-band-foreground/70"
            />
            <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-docs-band-muted">
              Build agents and swarms on your own data, put the answers in front of people, and run
              the whole platform on your own servers.
            </p>
            <ul className="mt-7 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {BAND_TILES.map((t) => (
                <li key={t.title}>
                  <Link
                    to={t.to}
                    className="group flex h-full flex-col rounded-lg border border-white/25 bg-white/[0.06] p-4 transition hover:border-white/60 hover:bg-white/[0.12] motion-reduce:transition-none"
                  >
                    <span className="flex items-center gap-2 text-lg font-semibold">
                      <t.icon className="h-4 w-4 opacity-80" />
                      {t.title}
                    </span>
                    <span className="mt-1.5 text-[13px] leading-relaxed text-docs-band-muted">
                      {t.body}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <BandWhatsNew />
        </div>
      ) : (
        <div className="relative flex items-center justify-between gap-4 px-5 py-4 sm:px-8 lg:px-12">
          <p className="min-w-0 truncate text-sm">
            <Link to="/docs" className="font-semibold hover:underline">
              AgentSwarms Documentation
            </Link>
            {group ? <span className="text-docs-band-muted"> / {group.label}</span> : null}
          </p>
          <Link
            to="/dashboard"
            className="shrink-0 rounded-md border border-white/30 px-3 py-1.5 text-[13px] font-medium transition hover:border-white/70 hover:bg-white/10 motion-reduce:transition-none"
          >
            Open the app
          </Link>
        </div>
      )}
    </div>
  );
}

/** The docs home band's right column: the three newest changes a guide covers. */
function BandWhatsNew() {
  const entries = WHATS_NEW.filter((e) => e.link.to.startsWith("/docs")).slice(0, 3);
  if (entries.length === 0) return null;
  return (
    <aside aria-label="What's new" className="min-w-0 lg:border-l lg:border-white/20 lg:pl-6">
      <p className="text-sm font-semibold">What&apos;s new</p>
      <ul className="mt-3 space-y-3">
        {entries.map((e) => (
          <li key={e.id}>
            <Link to={e.link.to} className="text-[13px] font-medium leading-snug hover:underline">
              {e.title}
            </Link>
          </li>
        ))}
      </ul>
      <a
        href="#whats-new"
        className="mt-4 inline-block text-[13px] text-docs-band-muted underline underline-offset-4 hover:text-docs-band-foreground"
      >
        All recent changes
      </a>
    </aside>
  );
}

export function DocsHeader({
  eyebrow,
  title,
  description,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
}) {
  return (
    <header className="mb-8">
      {eyebrow && (
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-primary">
          {eyebrow}
        </p>
      )}
      <h1 className="text-3xl font-semibold tracking-tight sm:text-[2.6rem] sm:leading-[1.15]">
        {title}
      </h1>
      {description && (
        <p className="mt-4 max-w-3xl text-[17px] leading-relaxed text-foreground/75">
          {description}
        </p>
      )}
      <DocsContents />
    </header>
  );
}

export function DocsContents() {
  const { pathname } = useLocation();
  const { headings } = useHeadings(pathname.replace(/\/$/, "") || "/docs");
  const entries = contentsEntries(headings);
  if (entries.length === 0) return null;
  const onlySections = entries.every((h) => h.level === 2);
  return (
    <nav aria-label="In this guide" className="mt-5 print:hidden">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        In this guide · {entries.length} {onlySections ? "sections" : "headings"}
      </p>
      <ol className="mt-2 flex flex-wrap gap-1.5">
        {entries.map((h) => (
          <li key={h.id}>
            <a
              href={`#${h.id}`}
              className="inline-block rounded-full border border-border/60 bg-card/40 px-2.5 py-1 text-[12px] leading-snug text-muted-foreground transition hover:border-primary/50 hover:text-foreground"
            >
              {h.text}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * Back to the top of a long page, shown once the reader is well into it.
 * The sticky rails are hidden below xl and lg, which is where the button
 * earns its place: a phone reader two thousand lines down has no other way
 * back to the map than scrolling.
 */
export function BackToTop() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const onScroll = () => setShown(window.scrollY > 600);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  if (!shown) return null;
  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      aria-label="Back to top"
      title="Back to top"
      className="fixed bottom-6 right-6 z-40 rounded-full border border-border/60 bg-card/90 p-2.5 text-muted-foreground shadow-md backdrop-blur transition hover:border-primary/50 hover:text-foreground print:hidden"
    >
      <ArrowUp className="h-4 w-4" />
    </button>
  );
}

/** A hover anchor on a heading: the section's link, one click away, no id-hunting. */
function Anchor({ id }: { id?: string }) {
  if (!id) return null;
  return (
    <a
      href={`#${id}`}
      data-heading-anchor=""
      aria-label="Link to this section"
      className="ml-2 text-primary/50 opacity-0 transition hover:text-primary focus:opacity-100 group-hover:opacity-100 motion-reduce:transition-none print:hidden"
    >
      #
    </a>
  );
}

export function H2({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <h2
      id={id}
      className="group mt-14 scroll-mt-20 border-t border-border/70 pt-8 text-[1.6rem] font-semibold tracking-tight text-foreground"
    >
      {children}
      <Anchor id={id} />
    </h2>
  );
}

export function H3({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <h3 id={id} className="group mt-9 scroll-mt-20 text-lg font-semibold text-foreground">
      {children}
      <Anchor id={id} />
    </h3>
  );
}

/**
 * Fourth level, for grouping inside a long H3 — the environment reference
 * clusters a dozen variables under one subsection and needs a break that is not
 * another rail entry. Deliberately has no id: the rail already carries H2 and
 * H3, and a third level would make it a wall.
 */
export function H4({ children }: { children: React.ReactNode }) {
  return <h4 className="mt-6 text-[15px] font-semibold text-foreground/90">{children}</h4>;
}

export function P({ children }: { children: React.ReactNode }) {
  // Near-foreground rather than muted grey: these pages are read at length.
  return <p className="mt-4 text-[15px] leading-7 text-foreground/80">{children}</p>;
}

/** `tight`: inside a table's cell, level with the text beside it. */
export function UL({ children, tight }: { children: React.ReactNode; tight?: boolean }) {
  return (
    <ul
      className={cn(
        "ml-5 list-disc text-muted-foreground marker:text-primary/60",
        tight ? "space-y-2" : "mt-4 space-y-3",
      )}
    >
      {children}
    </ul>
  );
}

export function Note({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-5 rounded-lg border-l-4 border-primary/60 bg-primary/5 px-4 py-3 text-sm text-foreground/90">
      {children}
    </div>
  );
}

/**
 * Callout with an explicit intent. `why` is the one we reach for most: these
 * docs are meant to teach, and the reason a thing works the way it does is
 * usually the part worth remembering.
 */
const CALLOUT_STYLES = {
  info: {
    icon: Info,
    ring: "border-sky-500/50 bg-sky-500/5",
    tint: "text-sky-600 dark:text-sky-400",
    label: "Note",
  },
  warn: {
    icon: AlertTriangle,
    ring: "border-amber-500/50 bg-amber-500/5",
    tint: "text-amber-600 dark:text-amber-400",
    label: "Careful",
  },
  why: {
    icon: Lightbulb,
    ring: "border-primary/50 bg-primary/5",
    tint: "text-primary",
    label: "Why it works this way",
  },
} as const;

export function Callout({
  kind = "info",
  title,
  children,
}: {
  kind?: keyof typeof CALLOUT_STYLES;
  title?: string;
  children: React.ReactNode;
}) {
  const s = CALLOUT_STYLES[kind];
  const Icon = s.icon;
  return (
    <div className={cn("mt-5 rounded-xl border px-4 py-3.5", s.ring)}>
      <p
        className={cn(
          "flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider",
          s.tint,
        )}
      >
        <Icon className="h-3.5 w-3.5" />
        {title ?? s.label}
      </p>
      <div className="mt-1.5 text-sm leading-relaxed text-foreground/90">{children}</div>
    </div>
  );
}

/** Numbered walkthrough — for "do this, then this" instructions. */
export function Steps({ items }: { items: { title: string; body?: React.ReactNode }[] }) {
  return (
    <ol className="mt-5 space-y-4">
      {items.map((step, i) => (
        <li key={step.title} className="flex gap-3.5">
          <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary/15 text-[12px] font-semibold text-primary">
            {i + 1}
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-medium text-foreground">{step.title}</p>
            {step.body && (
              <div className="mt-1 text-sm leading-relaxed text-muted-foreground">{step.body}</div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Reference table. Scrolls inside itself so the page never scrolls sideways. */
export function Table({ headers, rows }: { headers: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="mt-5 overflow-x-auto rounded-xl border border-border/60">
      <table className="w-full min-w-[32rem] text-sm">
        <thead>
          <tr className="border-b border-border/60 bg-card/40 text-left">
            {headers.map((h) => (
              <th key={h} className="px-4 py-2.5 font-semibold text-foreground">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/50">
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} className="px-4 py-2.5 align-top text-muted-foreground">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Inline literal — a field name, a path, an env var. */
export function C({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">
      {children}
    </code>
  );
}

/** Fenced block for commands and snippets. */
export function Code({ children, lang }: { children: string; lang?: string }) {
  return (
    <div className="mt-5 overflow-hidden rounded-xl border border-border/60 bg-card/40">
      {lang && (
        <div className="border-b border-border/50 px-4 py-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          {lang}
        </div>
      )}
      <pre className="overflow-x-auto px-4 py-3 text-[12.5px] leading-relaxed">
        <code className="font-mono text-foreground/90">{children}</code>
      </pre>
    </div>
  );
}

/**
 * One field of a form, as the reference describes it. `required` marks the
 * field Required (true) or Optional (false); left out, neither is shown.
 * `default`, `limits` and `example` are the facts a reader looks up most
 * when filling a form in, so each has its own line rather than hiding in
 * the prose.
 */
export type DocField = {
  name: string;
  body: React.ReactNode;
  required?: boolean;
  default?: React.ReactNode;
  limits?: React.ReactNode;
  example?: React.ReactNode;
};

/**
 * Definition-list style reference for configuration fields:
 * <FieldList items={[{ name: "Temperature", required: false, default: "0.7", body: <>…</> }, …]} />
 */
export function FieldList({ items }: { items: DocField[] }) {
  return (
    <dl className="mt-5 divide-y divide-border/50 rounded-xl border border-border/60 bg-card/30">
      {items.map((item) => {
        const facts = (
          [
            ["Default", item.default],
            ["Limits", item.limits],
            ["Example", item.example],
          ] as const
        ).filter(([, v]) => v !== undefined && v !== null && v !== "");
        return (
          <div key={item.name} className="grid gap-1 px-4 py-3 sm:grid-cols-[180px_1fr] sm:gap-4">
            <dt className="text-sm font-medium text-foreground">
              {item.name}
              {item.required !== undefined && (
                <span
                  className={cn(
                    "mt-1 block w-fit rounded-full px-2 py-px text-[10.5px] font-medium uppercase tracking-wider",
                    item.required ? "bg-primary/12 text-primary" : "bg-muted text-muted-foreground",
                  )}
                >
                  {item.required ? "Required" : "Optional"}
                </span>
              )}
            </dt>
            <dd className="text-sm leading-relaxed text-muted-foreground">
              {item.body}
              {facts.length > 0 && (
                <span className="mt-2 flex flex-col gap-1 text-[12.5px]">
                  {facts.map(([label, value]) => (
                    <span key={label}>
                      <span className="font-medium text-foreground/80">{label}:</span> {value}
                    </span>
                  ))}
                </span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/**
 * What to have in place before a task, as a checklist: the access, the
 * object to start from, the setting an administrator turns on. Written under
 * the page's own "Before you begin" heading.
 */
export function Prereqs({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="mt-4 space-y-2 rounded-xl border border-border/60 bg-card/30 px-4 py-3.5">
      {items.map((item, i) => (
        <li key={i} className="flex gap-2.5 text-sm leading-relaxed text-muted-foreground">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary/80" aria-hidden />
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ul>
  );
}

export type GuideLink = { to: string; hash?: string; label: string };

/**
 * A guide's map, on its overview: the tasks it covers, grouped by what the
 * reader is trying to do, each group a short list of links to the page (and
 * section) that does it. Reads as "what can I do here", where a list of
 * page titles reads as a table of contents.
 */
export function GuideMap({
  groups,
}: {
  groups: { title: string; body?: string; links: GuideLink[] }[];
}) {
  return (
    <div className="mt-6 grid gap-4 sm:grid-cols-2">
      {groups.map((g, i) => (
        <section
          key={g.title}
          className="relative overflow-hidden rounded-lg border border-border/70 bg-card px-5 pb-5 pt-5 shadow-[0_1px_2px_oklch(0_0_0/0.04)]"
        >
          {/* Each task group its own accent, from the chart palette (which
              has light and dark values), so a page of cards reads as several
              jobs rather than one grid. */}
          <span
            aria-hidden
            className="absolute inset-x-0 top-0 h-1"
            style={{ background: `var(--chart-${(i % 5) + 1})` }}
          />
          <p className="text-sm font-semibold text-foreground">{g.title}</p>
          {g.body && (
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{g.body}</p>
          )}
          <ul className="mt-2.5 space-y-1.5">
            {g.links.map((l) => (
              <li key={`${l.to}#${l.hash ?? ""}`}>
                <Link
                  to={l.to}
                  hash={l.hash}
                  className="group inline-flex items-start gap-1 text-sm text-primary underline-offset-4 hover:underline"
                >
                  <ChevronRight
                    className="mt-[3px] h-3.5 w-3.5 shrink-0 text-primary/60 transition group-hover:translate-x-0.5 motion-reduce:transition-none"
                    aria-hidden
                  />
                  <span>{l.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function Diagram({ children, caption }: { children: string; caption?: string }) {
  return (
    <figure className="mt-6 overflow-x-auto rounded-xl border border-border/60 bg-card/40 p-4">
      <pre className="text-[12px] leading-snug text-foreground/90 whitespace-pre font-mono">
        {children}
      </pre>
      {caption && <figcaption className="mt-2 text-xs text-muted-foreground">{caption}</figcaption>}
    </figure>
  );
}

/**
 * A screenshot of the app, from public/docs-shots/<page>/. Width and height
 * are the file's own, so the page does not jump as it loads; the image
 * scales DOWN to the column and never up — a 600px capture stretched to a
 * 900px column was the blur readers saw. Every screenshot is cropped to the
 * product itself: no account name, no address, no personal value (the repo
 * is public). scripts/check-docs.mjs checks that each one named exists.
 *
 * `full` is for a drawing too detailed to read at the column's width (an
 * architecture diagram): the image opens the file at its own size in a new
 * tab, and the caption says so with a link.
 */
export function Shot({
  src,
  alt,
  caption,
  width,
  height,
  full = false,
}: {
  src: string;
  alt: string;
  caption?: React.ReactNode;
  width: number;
  height: number;
  full?: boolean;
}) {
  const image = (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading="lazy"
      decoding="async"
      style={{ maxWidth: `${width}px` }}
      className="h-auto w-full rounded-lg border border-border/70 bg-card shadow-[0_1px_3px_oklch(0_0_0/0.08)]"
    />
  );
  return (
    <figure className="mt-6">
      {full ? (
        <a href={src} target="_blank" rel="noreferrer" className="block cursor-zoom-in">
          {image}
        </a>
      ) : (
        image
      )}
      {(caption || full) && (
        <figcaption className="mt-2 text-xs text-muted-foreground">
          {caption}
          {full && (
            <>
              {caption ? " " : null}
              <a
                href={src}
                target="_blank"
                rel="noreferrer"
                className="text-primary underline-offset-4 hover:underline"
              >
                Open it full size
              </a>
              .
            </>
          )}
        </figcaption>
      )}
    </figure>
  );
}

/** The icon each sidebar group carries on the docs home's directory. */
const GROUP_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  "Getting started": Compass,
  Build: Bot,
  "Data & analytics": Database,
  "Integrate & ship": Plug,
  "Govern & operate": ShieldCheck,
  "Self-hosting": Server,
};

/**
 * Every guide, by the sidebar's groups, with each guide's own pages under
 * it. Drawn from the sidebar's list itself, so a page added there is on the
 * docs home too, and the two can never disagree about what the handbook has.
 */
export function DocsDirectory() {
  return (
    <div className="mt-6 grid gap-x-8 gap-y-7 sm:grid-cols-2">
      {DOCS_GROUPS.map((group) => {
        const Icon = GROUP_ICONS[group.label] ?? BookOpen;
        const guides = group.items.filter((i) => !i.parent && i.to !== "/docs");
        if (guides.length === 0) return null;
        return (
          <section key={group.label} aria-labelledby={`dir-${group.label}`}>
            <p
              id={`dir-${group.label}`}
              className="flex items-center gap-2 text-[15px] font-semibold text-foreground"
            >
              <span className="grid h-7 w-7 place-items-center rounded-lg border border-border/60 bg-card/60">
                <Icon className="h-3.5 w-3.5 text-primary" />
              </span>
              {group.label}
            </p>
            <ul className="mt-3 space-y-2 border-l border-border/60 pl-4">
              {guides.map((guide) => {
                const pages = group.items.filter((i) => i.parent === guide.to);
                return (
                  <li key={guide.to}>
                    <Link
                      to={guide.to}
                      className="text-sm text-foreground underline-offset-4 hover:text-primary hover:underline"
                    >
                      {guide.label}
                    </Link>
                    {pages.length > 0 && (
                      <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">
                        {pages.map((page, i) => (
                          <span key={page.to}>
                            {i > 0 && <span aria-hidden> · </span>}
                            <Link
                              to={page.to}
                              className="underline-offset-4 hover:text-primary hover:underline"
                            >
                              {page.label}
                            </Link>
                          </span>
                        ))}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function DocLink({
  to,
  children,
  hash,
}: {
  to: string;
  children: React.ReactNode;
  hash?: string;
}) {
  return (
    <Link to={to} hash={hash} className="text-primary underline-offset-4 hover:underline">
      {children}
    </Link>
  );
}

export function NextPrev({ current }: { current: string }) {
  const idx = DOCS_NAV.findIndex((d) => d.to === current);
  const prev = idx > 0 ? DOCS_NAV[idx - 1] : null;
  const next = idx >= 0 && idx < DOCS_NAV.length - 1 ? DOCS_NAV[idx + 1] : null;
  return (
    <div className="mt-16 grid gap-4 border-t border-border/40 pt-8 sm:grid-cols-2">
      {prev ? (
        <Link
          to={prev.to}
          className="group flex flex-col rounded-xl border border-border/60 bg-card/40 p-4 hover:border-primary/50"
        >
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <ArrowLeft className="h-3 w-3" /> Previous
          </span>
          <span className="mt-1 font-medium text-foreground group-hover:text-primary">
            {prev.label}
          </span>
        </Link>
      ) : (
        <span />
      )}
      {next ? (
        <Link
          to={next.to}
          className="group flex flex-col items-end rounded-xl border border-border/60 bg-card/40 p-4 hover:border-primary/50 sm:text-right"
        >
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            Next <ArrowRight className="h-3 w-3" />
          </span>
          <span className="mt-1 font-medium text-foreground group-hover:text-primary">
            {next.label}
          </span>
        </Link>
      ) : (
        <span />
      )}
    </div>
  );
}
