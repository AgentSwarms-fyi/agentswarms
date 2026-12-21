// Reusable site footer — visible on landing/about/contact/privacy pages.
// Keeps the public marketing pages credible: links to legal pages, contact,
// and the project's home base. The admin email is intentionally NOT exposed
// here — visitors reach us through the contact form only.
import { Link } from "@tanstack/react-router";
import { Mail } from "lucide-react";
import { SiteActions } from "@/components/SiteBar";
import agentSwarmsLogo from "@/assets/agentswarms-logo.jpg";

function XIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M18.244 2H21l-6.52 7.45L22.5 22h-6.86l-4.78-6.27L5.4 22H2.64l6.97-7.96L1.5 2h6.99l4.32 5.71L18.244 2Zm-1.2 18h1.62L7.04 4H5.32l11.72 16Z" />
    </svg>
  );
}

export function SiteFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="border-t border-border/40 bg-background">
      <div className="mx-auto max-w-7xl px-6 py-12">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
          {/* Brand */}
          <div>
            <Link to="/" className="inline-flex items-center gap-2 font-semibold">
              <img
                src={agentSwarmsLogo}
                alt="AgentSwarms logo"
                width={24}
                height={24}
                className="h-6 w-6 shrink-0 rounded-md object-cover"
              />
              AgentSwarms
            </Link>
            <p className="mt-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Unified Agentic AI and Data Platform
            </p>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              Agents, multi-agent swarms and an AI-native BI suite — deployed on your own
              infrastructure, with your database and your model keys. Source-available (Elastic
              License 2.0).
            </p>
          </div>

          {/* Learn — the handbook, blog, lessons and glossary live on the
              hosted project site at agentswarms.fyi, so link out to them. */}
          <div>
            <h4 className="text-sm font-semibold text-foreground">Learn</h4>
            <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
              <li>
                <a href="https://agentswarms.fyi/learn" className="hover:text-foreground">
                  Full handbook
                </a>
              </li>
              <li>
                <a href="https://agentswarms.fyi/blog" className="hover:text-foreground">
                  Blog
                </a>
              </li>
              <li>
                <a href="https://agentswarms.fyi/lessons" className="hover:text-foreground">
                  Lessons
                </a>
              </li>
              <li>
                <a href="https://agentswarms.fyi/learn#glossary" className="hover:text-foreground">
                  Glossary
                </a>
              </li>
              <li>
                <a
                  href="https://agentswarms.fyi/interview-questions"
                  className="hover:text-foreground"
                >
                  Interview Questions
                </a>
              </li>
            </ul>
          </div>

          {/* Product. The trust pages (architecture/security/licensing) are
              listed here because the footer is the one surface present on
              every public page — before this they were reachable only from
              the landing page's mobile menu. */}
          <div>
            <h4 className="text-sm font-semibold text-foreground">Product</h4>
            <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
              <li>
                <Link to="/architecture" className="hover:text-foreground">
                  Architecture
                </Link>
              </li>
              <li>
                <Link to="/security" className="hover:text-foreground">
                  Security
                </Link>
              </li>
              <li>
                <Link to="/license" className="hover:text-foreground">
                  Licensing
                </Link>
              </li>
              <li>
                <Link to="/about" className="hover:text-foreground">
                  About
                </Link>
              </li>
              <li>
                <Link to="/contact" className="hover:text-foreground">
                  Contact
                </Link>
              </li>
              <li>
                <Link to="/login" className="hover:text-foreground">
                  Sign in
                </Link>
              </li>
            </ul>
          </div>

          {/* Legal & Contact */}
          <div>
            <h4 className="text-sm font-semibold text-foreground">Legal & Contact</h4>
            <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
              <li>
                <Link to="/privacy" className="hover:text-foreground">
                  Privacy
                </Link>
              </li>
              <li>
                <Link to="/terms" className="hover:text-foreground">
                  Terms of Use
                </Link>
              </li>
              <li>
                <a
                  href="mailto:hello@agentswarms.fyi"
                  className="inline-flex items-center gap-1.5 hover:text-foreground"
                >
                  <Mail className="h-3 w-3" />
                  <span>hello@agentswarms.fyi</span>
                </a>
              </li>
              <li>
                <Link
                  to="/contact"
                  className="inline-flex items-center gap-1 hover:text-foreground"
                >
                  <Mail className="h-3 w-3" /> Report an issue
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-center justify-between gap-3 border-t border-border/40 pt-6 text-xs text-muted-foreground sm:flex-row">
          <span>© {year} AgentSwarms — Unified Agentic AI and Data Platform.</span>
          <span>Self-hosted · Source-available (ELv2) · Your data, your models.</span>
        </div>
      </div>
    </footer>
  );
}

// The bar of every public page (2026-12-21): the front page's, floating over
// the page on a dark ground of its own. The others had a flat strip across the
// window instead, which over their dark openings was a box in a band. The
// handbook keeps the app's own chrome.
//
//   over   the page's opening runs up behind the bar and leaves it room;
//          without it the header leaves that room itself.
export function SiteHeader({
  variant = "site",
  over = false,
}: {
  variant?: "site" | "docs";
  over?: boolean;
}) {
  if (variant === "docs") return <DocsHeader />;
  return (
    <>
      {/* No box of its own: it lends the bar the dark ground's colours. */}
      <div className="landing-band-ink contents">
        {/* The standard spacing step whatever density the reader picked for the
            app: compact left the bar too short for its two lines. */}
        <nav className="pointer-events-none fixed inset-x-0 top-0 z-50 px-3 pt-3 [--spacing:0.25rem] sm:px-6 sm:pt-4">
          <div className="pointer-events-auto mx-auto grid h-14 max-w-7xl grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-full border border-foreground/20 bg-[color-mix(in_oklch,var(--bar)_95%,transparent)] px-3 text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_14px_40px_-14px_rgba(0,0,0,0.6)] backdrop-blur-2xl sm:flex sm:h-16 sm:justify-between sm:px-6">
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
            <SiteActions />
          </div>
        </nav>
      </div>
      {over ? null : <div aria-hidden className="h-[4.75rem] sm:h-24" />}
    </>
  );
}

// The handbook's bar is the app's own chrome (near-black, full width), so the
// docs read as part of the product rather than a marketing page, and the page
// under it can use the whole window.
function DocsHeader() {
  return (
    <nav
      data-docs-chrome=""
      className="sticky top-0 z-50 border-b border-white/10 bg-docs-chrome text-docs-chrome-foreground"
    >
      <div className="flex h-14 items-center justify-between px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Link to="/" className="inline-flex items-center gap-2 font-semibold">
            <img
              src={agentSwarmsLogo}
              alt="AgentSwarms logo"
              width={32}
              height={32}
              className="h-7 w-7 shrink-0 rounded-lg object-cover"
            />
            <span>AgentSwarms</span>
          </Link>
          <span aria-hidden className="h-5 w-px bg-white/20" />
          <Link
            to="/docs"
            className="truncate text-sm font-medium text-docs-chrome-muted hover:text-docs-chrome-foreground"
          >
            Documentation
          </Link>
        </div>
        <SiteActions inDocs />
      </div>
    </nav>
  );
}
