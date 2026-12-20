import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, ChevronDown, Menu, type LucideProps } from "lucide-react";

import { ThemeToggle } from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/use-auth";

// What stands on the right of the bar on every public page (2026-12-20).
//
// The front page had all of it. The other pages had a bar of their own with
// fewer links and, signed in, a button called "Lab", a name nothing else in the
// app uses. One set now, for the front page, About, Security, Architecture, the
// legal pages and the handbook, so they cannot differ: GitHub, Discord, Docs,
// More, the theme, and one way in: "Sign in", or "Open dashboard" once you are.

// Public source repository for this build. Self-hosters running a fork
// should point this at their own repo.
export const GITHUB_URL = "https://github.com/AgentSwarms-fyi/agentswarms";
export const DISCORD_URL = "https://discord.gg/ZYEYe9NqsS";

export function Github({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

export function Discord(props: LucideProps) {
  return (
    <svg {...props} viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
      <path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.419-2.1568 2.419zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.419-2.1568 2.419z" />
    </svg>
  );
}

/** The pages behind More, on a wide screen and in a phone's menu alike. */
const PAGES = [
  { to: "/architecture", label: "Architecture" },
  { to: "/security", label: "Security" },
  { to: "/license", label: "Licensing" },
  { to: "/about", label: "About" },
  { to: "/contact", label: "Contact" },
] as const;

function HoverMoreMenu() {
  // Docs is not in it: it has a link of its own in the bar, and the same
  // destination twice was shown on wide screens.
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
        {PAGES.map((it) => (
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

const OUTSIDE =
  "hidden items-center gap-1.5 rounded-md border border-border/60 bg-card/60 px-2.5 py-1.5 text-xs font-medium text-foreground transition hover:border-primary/50 hover:bg-card hover:text-primary sm:inline-flex";

/** `inDocs` leaves out the Docs link: the handbook's bar already names it. */
export function SiteActions({ inDocs = false }: { inDocs?: boolean }) {
  const { isAuthenticated, loading } = useAuth();
  const showAuthed = isAuthenticated && !loading;
  return (
    <div className="flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-3">
      <a href={GITHUB_URL} target="_blank" rel="noreferrer" className={OUTSIDE}>
        <Github className="h-3.5 w-3.5" />
        GitHub
      </a>
      <a href={DISCORD_URL} target="_blank" rel="noreferrer" className={OUTSIDE}>
        <Discord className="h-3.5 w-3.5" />
        Discord
      </a>
      {inDocs ? null : (
        <Link
          to="/docs"
          className="hidden text-sm text-muted-foreground hover:text-foreground sm:inline"
        >
          Docs
        </Link>
      )}
      <HoverMoreMenu />
      <ThemeToggle />
      {/* A phone's menu: everything above that does not fit. */}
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
            <a href={DISCORD_URL} target="_blank" rel="noreferrer">
              Discord
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/docs">Docs</Link>
          </DropdownMenuItem>
          {PAGES.map((p) => (
            <DropdownMenuItem key={p.to} asChild>
              <Link to={p.to}>{p.label}</Link>
            </DropdownMenuItem>
          ))}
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
      {/* Signed in, the way in is the dashboard: your account (picture, name,
          settings, sign out) is inside the app, at the bottom of its sidebar.
          Until the session is known the slot is held empty, so a signed-in
          reader does not see "Sign in" flash by. */}
      {loading ? (
        <span aria-hidden className="hidden h-8 w-[8.5rem] sm:inline-block" />
      ) : showAuthed ? (
        <Link to="/dashboard" className="hidden sm:inline">
          <Button size="sm" className="h-8 gap-1.5 px-3 text-xs">
            Open dashboard <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </Link>
      ) : (
        <Link to="/login" className="hidden sm:inline">
          <Button size="sm" className="h-8 gap-1.5 px-4 text-xs">
            Sign in <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </Link>
      )}
    </div>
  );
}
