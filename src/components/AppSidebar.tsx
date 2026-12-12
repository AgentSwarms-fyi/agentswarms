// The app's left rail.
//
// THIRTY-FIVE PAGES DO NOT FIT ON A SCREEN. Rendered flat, the rail was a
// list you scrolled to navigate, which is the one thing a navigation rail
// must not be. Every group is a disclosure now: closed, the whole product is
// one row per job; open, it is the group you are working in. What is
// open is remembered per browser, and the group holding the page you are on
// opens itself and is scrolled into view, so the rail always shows where you
// are without being asked.
//
// EVERY PAGE'S ICON SITS IN A TILE, black and white like the rest of the app:
// the same quiet grey for every page, and the reverse (a dark tile with a
// light icon, or light on dark in the dark theme) for the page you are on,
// with a bar in the same ink at the rail's edge. Folded (Ctrl+B, the edge, or
// the button in the header), the rail is those tiles alone: every page of
// every group, a short line between groups, and the page's name when pointed
// at.
import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";

import { Link, useLocation, useRouter } from "@tanstack/react-router";
import agentSwarmsLogo from "@/assets/agentswarms-logo.jpg";
import { ADMIN_GROUP, NAV_GROUPS, navItemForPath, type NavGroup, type NavItem } from "@/lib/appNav";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarHeader,
  SidebarFooter,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { UserMenu } from "@/components/UserMenu";
import { revealDelta } from "@/lib/railScroll";
import { cn } from "@/lib/utils";
import { useIsSuperadmin } from "@/hooks/use-iam";
import { useWhatsNewUnseen } from "@/hooks/use-whats-new";

/** Which groups the reader last had open. Per browser, not per account. */
const STORAGE_KEY = "agentswarms:nav-groups.v1";

/**
 * How long after a page change the rail keeps the current row in view while
 * groups open around it. Long enough for a slow first paint, short enough
 * that opening a group a few seconds later does not move the rail.
 */
const FOLLOW_MS = 2500;

/** What the reader does to a rail with their own hands: after any of it, the rail is left alone. */
const READER_INPUT = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** Open on a first visit, whichever page you land on: the way back out. */
const DEFAULT_OPEN = new Set(["Overview"]);

// A page's icon tile: one quiet grey for every page, and the reverse for the
// page you are on.
const TILE = "border-sidebar-border bg-sidebar-accent/60 text-sidebar-foreground/75";
const TILE_ON = "border-sidebar-foreground bg-sidebar-foreground text-sidebar";

/** `onShowShortcuts` opens the keyboard shortcuts, from the account menu at the bottom. */
export function AppSidebar({ onShowShortcuts }: { onShowShortcuts?: () => void } = {}) {
  const { state, isMobile } = useSidebar();
  // Folded to icons. On a phone the menu is a sheet at full width, whatever
  // the desktop rail was left as.
  const collapsed = state === "collapsed" && !isMobile;
  const location = useLocation();
  const isSuperadmin = useIsSuperadmin();
  // What's new not yet seen in this browser: a dot beside Learn, no number.
  const whatsNew = useWhatsNewUnseen();

  const groups = useMemo(
    () => (isSuperadmin ? [...NAV_GROUPS, ADMIN_GROUP] : NAV_GROUPS),
    [isSuperadmin],
  );

  // The page you are on, by longest matching url, so a detail route like
  // /ml/<id> still lights up ML Models and opens Data science with it.
  const activeUrl = useMemo(
    () => navItemForPath(location.pathname, groups)?.url,
    [location.pathname, groups],
  );
  const activeGroup = useMemo(
    () => groups.find((g) => g.items.some((i) => i.url === activeUrl))?.label,
    [groups, activeUrl],
  );

  // Only the reader's explicit choices live here; everything else falls back
  // to DEFAULT_OPEN, so a group added later arrives closed rather than
  // silently "remembered" as open by an older stored object.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [hydrated, setHydrated] = useState(false);

  // Read after mount, never in a useState initialiser: the first paint has to
  // match the server's, and localStorage does not exist there.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const stored: unknown = raw ? JSON.parse(raw) : null;
      if (stored && typeof stored === "object" && !Array.isArray(stored)) {
        // Anything already set in this session (the active group, below) was
        // chosen by where the reader is now and outranks the stored copy.
        setOpenGroups((prev) => ({ ...(stored as Record<string, boolean>), ...prev }));
      }
    } catch {
      // Private mode, cleared storage, a corrupt value: defaults are fine.
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(openGroups));
    } catch {
      // Nothing to do: the rail still works, it just forgets.
    }
  }, [openGroups, hydrated]);

  // Navigating into a group opens it — otherwise the rail would hide the page
  // you just asked for. Written into state rather than forced at render time
  // so the chevron still works: collapse it and it stays collapsed until you
  // navigate into it again.
  useEffect(() => {
    if (!activeGroup) return;
    setOpenGroups((prev) => (prev[activeGroup] ? prev : { ...prev, [activeGroup]: true }));
  }, [activeGroup]);

  // With several groups open the rail scrolls, and the page you are on can
  // end up under its edge. Bring it back when the page changes.
  //
  // REVEALED MORE THAN ONCE, because the row keeps being moved after the page
  // changes, and each of these left it under the edge when it was missed:
  //   - the group holding it opens over 180 ms, and on a first load the groups
  //     above it open too, as late as the browser gets round to painting them.
  //     So it is revealed whenever a group changes height, for a short while;
  //   - the router puts every scrolling element back where it was once the new
  //     page has RENDERED — for the rail, where it was before this page was
  //     asked for — which can be seconds later on a slow connection. So it is
  //     revealed again after that, however long it took.
  // And never once the reader has scrolled or pressed in the rail since asking
  // for the page: from then on where it is scrolled to is theirs.
  const router = useRouter();
  // The rail is held in state, not in a ref, because it is not always there:
  // on a phone it lives in a sheet that mounts a render after it is opened,
  // and a ref read in the effect that opened it found nothing and never
  // looked again. Arriving is what runs this.
  const [rail, setRail] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!activeUrl || !hydrated || !rail) return;
    let theirs = false;
    let following = true;
    const reveal = () => {
      if (theirs) return;
      const row = rail.querySelector<HTMLElement>('[data-active="true"]');
      // Only the rail's own scroll is moved, never the page's.
      if (row) {
        rail.scrollTop += revealDelta(rail.getBoundingClientRect(), row.getBoundingClientRect());
      }
    };
    reveal();
    const watcher =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (following) reveal();
          });
    if (watcher) for (const group of Array.from(rail.children)) watcher.observe(group);
    const timer = window.setTimeout(() => {
      following = false;
      watcher?.disconnect();
    }, FOLLOW_MS);
    const offRendered = router.subscribe("onRendered", reveal);
    const touched = () => {
      theirs = true;
    };
    for (const type of READER_INPUT) rail.addEventListener(type, touched, { passive: true });
    return () => {
      watcher?.disconnect();
      window.clearTimeout(timer);
      offRendered();
      for (const type of READER_INPUT) rail.removeEventListener(type, touched);
    };
  }, [activeUrl, hydrated, router, rail]);

  const isOpen = (label: string) => openGroups[label] ?? DEFAULT_OPEN.has(label);

  const renderGroup = (group: NavGroup) => {
    const open = isOpen(group.label);
    const holdsActive = group.label === activeGroup;
    return (
      <Collapsible
        key={group.label}
        // Folded to icons there is no heading to open a group with, so every
        // group shows its pages; what the reader had open is kept for later.
        open={collapsed || open}
        onOpenChange={(next) => setOpenGroups((prev) => ({ ...prev, [group.label]: next }))}
      >
        {/* No side padding on the group itself: its pages sit in a box that
            clips (it animates their height), and the bar at the rail's edge
            beside the page you are on has to be inside that box. */}
        <SidebarGroup className="px-0 py-1">
          {/* Folded, a short line stands for the group's heading. */}
          <span
            aria-hidden="true"
            className="mx-auto mb-1 mt-1.5 hidden h-px w-6 bg-sidebar-border group-data-[collapsible=icon]:block"
          />
          <SidebarGroupLabel asChild>
            <CollapsibleTrigger
              // What the group is for, for anyone pointing at a closed row and
              // wondering which of them holds the page they want.
              title={group.hint}
              className={cn(
                "mx-2 justify-between gap-2 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                // Folded, the heading is gone rather than invisible: an
                // invisible trigger would still catch clicks over the icons.
                "group-data-[collapsible=icon]:hidden",
                holdsActive && !open && "text-sidebar-accent-foreground",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-sidebar-foreground/35"
                />
                <span className="truncate text-[11px] font-semibold uppercase tracking-wider">
                  {group.label}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {/* Closed, the count says how much is folded away — and turns
                    bold when the page you are on is one of them. */}
                {!open && (
                  <span
                    className={cn(
                      "text-[10px] tabular-nums",
                      holdsActive
                        ? "font-semibold text-sidebar-foreground"
                        : "text-sidebar-foreground/40",
                    )}
                  >
                    {group.items.length}
                  </span>
                )}
                <ChevronRight
                  className={cn(
                    "h-3.5 w-3.5 shrink-0 opacity-60 transition-transform duration-200",
                    open && "rotate-90",
                  )}
                />
              </span>
            </CollapsibleTrigger>
          </SidebarGroupLabel>
          <CollapsibleContent className="nav-group-content overflow-hidden">
            {/* Folded, 11 px a side centres a 40 px tile in the 63 px inside the rail's border.
                4 px above and below: the box around this hides what stands out
                of it, and a page's keyboard focus ring stands 2 px out of the
                page. With nothing below the last page, Tab to it showed a ring
                with no bottom edge, at the end of every open group. */}
            <SidebarGroupContent className="px-2 pb-1 pt-1 group-data-[collapsible=icon]:px-[11px]">
              <SidebarMenu>
                {group.items.map((item, i) => (
                  <Fragment key={item.title}>
                    {/* A group that is a sequence names its steps (R539),
                        once, above the first page of each; hidden when the
                        rail is folded to icons, where a word has no room. */}
                    {item.stage && item.stage !== group.items[i - 1]?.stage ? (
                      <li
                        className="nav-stage px-2 pb-0.5 pt-2 text-[10px] font-medium text-sidebar-foreground/45 first:pt-0.5 group-data-[collapsible=icon]:hidden"
                        aria-hidden="true"
                      >
                        {item.stage}
                      </li>
                    ) : null}
                    {renderItem(item)}
                  </Fragment>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </CollapsibleContent>
        </SidebarGroup>
      </Collapsible>
    );
  };

  const renderItem = (item: NavItem) => {
    const active = item.url === activeUrl;
    const isNew = item.url === "/learn" && whatsNew > 0;
    return (
      <SidebarMenuItem className="relative">
        {/* The page you are on: a bar at the rail's edge. */}
        {active && (
          <span
            aria-hidden="true"
            className="absolute -left-2 top-1/2 z-10 h-5 w-1 -translate-y-1/2 rounded-r-full bg-sidebar-foreground group-data-[collapsible=icon]:-left-[11px]"
          />
        )}
        <SidebarMenuButton
          asChild
          isActive={item.url === activeUrl}
          tooltip={item.title}
          // The bar above replaces the button's own. Folded, the tile is the
          // button, and the button lets the What's new dot stand out of its corner.
          className="before:hidden group-data-[collapsible=icon]:!size-10 group-data-[collapsible=icon]:!p-0 group-data-[collapsible=icon]:overflow-visible"
        >
          <Link to={item.url}>
            <span
              className={cn(
                "relative flex size-6 shrink-0 items-center justify-center rounded-md border transition-colors group-data-[collapsible=icon]:size-10 group-data-[collapsible=icon]:rounded-lg",
                active ? TILE_ON : TILE,
              )}
            >
              <item.icon className="size-3.5 group-data-[collapsible=icon]:size-5" />
              {/* Folded, there is no room for the word: a dot on the tile. */}
              {isNew && (
                <span
                  aria-hidden="true"
                  className="absolute -right-1 -top-1 hidden size-2.5 rounded-full bg-sidebar-foreground ring-2 ring-sidebar group-data-[collapsible=icon]:block"
                />
              )}
            </span>
            <span className="min-w-0 flex-1 truncate group-data-[collapsible=icon]:hidden">
              {item.title}
            </span>
            {/* What's new not yet seen in this browser. */}
            {isNew && (
              <span
                className="shrink-0 rounded border border-sidebar-foreground/30 px-1.5 py-px text-[9px] font-semibold tracking-wider text-sidebar-foreground/80 group-data-[collapsible=icon]:hidden"
                aria-label={`${whatsNew} new in What's new`}
                title="Something new on Learn"
              >
                NEW
              </span>
            )}
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  };

  return (
    <Sidebar collapsible="icon" className="border-r border-sidebar-border">
      <SidebarHeader className="shrink-0 border-b border-sidebar-border/60 p-4 group-data-[collapsible=icon]:px-0">
        <Link
          to="/"
          className="flex items-center gap-2 group-data-[collapsible=icon]:justify-center"
          title="Back to AgentSwarms home"
        >
          <img
            src={agentSwarmsLogo}
            alt="AgentSwarms"
            className="h-8 w-8 shrink-0 rounded-lg object-cover"
          />
          {!collapsed && (
            <div className="flex flex-col leading-tight">
              <span className="text-lg font-bold tracking-tight">AgentSwarms</span>
              <span className="text-[9px] uppercase leading-snug tracking-wider text-muted-foreground">
                Unified Agentic AI and Data Platform
              </span>
            </div>
          )}
        </Link>
      </SidebarHeader>

      <SidebarContent
        ref={setRail}
        // Folded, the rail scrolls without a scrollbar: there is no room for one.
        className="gap-0 py-1 group-data-[collapsible=icon]:[scrollbar-width:none] group-data-[collapsible=icon]:[&::-webkit-scrollbar]:hidden"
      >
        {groups.map(renderGroup)}
      </SidebarContent>

      <SidebarFooter className="shrink-0 border-t border-sidebar-border/60 p-2">
        {/* You: picture, name and email; a click opens the account menu. */}
        <UserMenu onShowShortcuts={onShowShortcuts} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
