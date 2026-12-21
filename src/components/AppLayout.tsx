import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/AppSidebar";
import { ApprovalInbox } from "@/components/ApprovalInbox";
import { NotificationBell } from "@/components/NotificationBell";
import { ThemeToggle } from "@/components/ThemeToggle";
import { OnboardingDialog } from "@/components/OnboardingDialog";
import { MobileLabNotice } from "@/components/MobileLabNotice";
import { LicenseBanner } from "@/components/LicenseBanner";
import { GlobalCreateMenu } from "@/components/GlobalCreateMenu";
import { CommandPalette } from "@/components/CommandPalette";
import { useCommandPalette } from "@/hooks/use-command-palette";
import { ShortcutsHelpDialog } from "@/components/ShortcutsHelpDialog";
import { useGlobalShortcuts } from "@/hooks/use-global-shortcuts";
import { Button } from "@/components/ui/button";
import { Search } from "lucide-react";
import { Outlet } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useSessionRestore } from "@/hooks/use-session-restore";
import { SessionRestoreBanner } from "@/components/SessionRestoreBanner";
import { AssistantPanel, AssistantToggle } from "@/components/assistant/AssistantPanel";
import { useAssistant } from "@/hooks/use-assistant";
import { TutorialGuide } from "@/components/learn/TutorialGuide";

export function AppLayout() {
  // Route-change motion is the router's defaultViewTransition (see
  // router.tsx) — a browser-level cross-fade with no blank frame. The keyed
  // CSS enter-animation that used to live here flashed and jumped.
  const palette = useCommandPalette();
  // The welcome box goes first: the shortcuts list waits until it is done.
  const [welcomePending, setWelcomePending] = useState(true);
  const shortcuts = useGlobalShortcuts({ welcomePending });
  const isMac =
    typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform || "");
  const { orphanedSession, restore, startFresh } = useSessionRestore();
  // Held here, above every page, so the conversation follows the reader.
  const assistant = useAssistant();

  /**
   * How much chrome sits above the routed page: the header, plus the
   * session-restore banner when it is up.
   *
   * Published as `--app-chrome-h` so a full-height route can say
   * `calc(100dvh - var(--app-chrome-h))` and be right in both states. Canvas
   * routes used to hard-code 3rem, the header alone — correct until the
   * banner appears, and then off by exactly its height, which pushes the
   * bottom row of the page under the fold. A chat composer nobody could reach
   * without scrolling is what found this.
   *
   * Measured from where <main> actually starts rather than from a constant,
   * so nothing has to be kept in sync with the header's styling.
   */
  const colRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const [chromeH, setChromeH] = useState("3rem");
  useEffect(() => {
    const col = colRef.current;
    const main = mainRef.current;
    if (!col || !main || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const gap = main.getBoundingClientRect().top - col.getBoundingClientRect().top;
      if (gap >= 0) setChromeH(`${Math.round(gap)}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(col);
    ro.observe(main);
    return () => ro.disconnect();
  }, [orphanedSession]);

  return (
    <SidebarProvider>
      <div className="flex min-h-screen w-full">
        <AppSidebar onShowShortcuts={() => shortcuts.setHelpOpen(true)} />
        <div
          ref={colRef}
          className="flex flex-1 flex-col min-w-0"
          style={{ "--app-chrome-h": chromeH } as React.CSSProperties}
        >
          {orphanedSession && (
            <SessionRestoreBanner
              session={orphanedSession}
              onRestore={restore}
              onStartFresh={startFresh}
            />
          )}
          {/* Sticky: on window-scrolling pages (dashboard, lists) the create/
              approvals/alerts controls otherwise leave the screen one scroll
              in. Canvas-style routes pin their own height and never scroll
              the window, so this changes nothing for them. */}
          <header
            data-app-header
            className="sticky top-0 z-40 flex h-12 items-center gap-3 border-b border-header-border bg-header px-4 text-header-foreground backdrop-blur-md"
          >
            <SidebarTrigger />
            {/* Search sits in the middle of the bar and is shaped like the
                field it opens: it is the one control every page shares, so it
                gets the room, and the affordance teaches the shortcut. New sits
                beside it: find something, or make something. */}
            <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => palette.setOpen(true)}
                aria-label="Search your work, pages and actions"
                className="hidden h-8 w-full max-w-md items-center gap-2 rounded-lg border border-border/60 bg-card/60 px-3 text-xs text-muted-foreground transition hover:border-primary/40 hover:text-foreground sm:flex"
              >
                <Search className="h-3.5 w-3.5 shrink-0" />
                <span className="flex-1 truncate text-left">Search your work…</span>
                <kbd className="shrink-0 rounded border border-border/60 bg-muted px-1 font-mono text-[10px]">
                  {isMac ? "⌘" : "Ctrl"} K
                </kbd>
              </button>
              {/* Below `sm` the field is hidden; an icon keeps search reachable. */}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Search"
                className="h-8 w-8 sm:hidden"
                onClick={() => palette.setOpen(true)}
              >
                <Search className="h-4 w-4" />
              </Button>
              <GlobalCreateMenu />
            </div>
            {/* Your account is at the bottom of the sidebar now, and the
                keyboard shortcuts are in its menu ("?" still opens them). */}
            <div className="flex shrink-0 items-center gap-2">
              <AssistantToggle state={assistant} isMac={isMac} />
              <ApprovalInbox />
              <NotificationBell />
              {/* The theme, in reach on every page (user, 2026-12-18): inside
                  the app it was only in Settings → Appearance and the
                  command palette. */}
              <ThemeToggle variant="ghost" className="h-8 w-8" />
            </div>
          </header>
          <LicenseBanner />
          {/* The page, and the assistant beside it when it is open: the page
              gives up the panel's width rather than being covered by it. */}
          <div className="flex min-w-0 flex-1">
            <main ref={mainRef} className="flex-1 min-w-0 overflow-hidden">
              <Outlet />
              <TutorialGuide />
            </main>
            <AssistantPanel state={assistant} />
          </div>
        </div>
      </div>
      <CommandPalette open={palette.open} onOpenChange={palette.setOpen} />
      <ShortcutsHelpDialog open={shortcuts.helpOpen} onOpenChange={shortcuts.setHelpOpen} />
      <OnboardingDialog onPendingChange={setWelcomePending} />
      <MobileLabNotice />
    </SidebarProvider>
  );
}
