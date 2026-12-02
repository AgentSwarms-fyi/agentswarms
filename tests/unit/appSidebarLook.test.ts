// The app sidebar: a colour for every page, and an edge that resizes it as
// smoothly as the chat list's.
//
// Before, every icon was the same grey; dragging the edge set React state and
// wrote localStorage on every pointer move (25 redraws and 24 writes for one
// 24-step drag, counted in Chrome); folding hid the sidebar entirely, and a
// folded sidebar could not be dragged back out. Now each page's icon sits in
// a tile of its own colour, each group's heading has a dot in its first
// page's colour, a bar at the rail's edge marks the page you are on, and the
// sidebar folds to a rail of those tiles. The same drag is 2 redraws and 1
// write.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { NAV_TONES, navTones } from "@/components/navTones";
import { ADMIN_GROUP, NAV_GROUPS } from "@/lib/appNav";
import {
  clampRailWidth,
  dragRail,
  foldAt,
  keyRail,
  shownRailWidth,
  type RailBounds,
} from "@/lib/sidebarResize";

const B: RailBounds = { min: 200, max: 400, icon: 64 };
const open = (width: number) => ({ width, open: true });
const folded = (width: number) => ({ width, open: false });

const sidebarUi = readFileSync("src/components/ui/sidebar.tsx", "utf8");
const appSidebar = readFileSync("src/components/AppSidebar.tsx", "utf8");

describe("the sidebar's edge", () => {
  it("uses the sidebar's own numbers, and folds half way from the rail to the narrowest", () => {
    expect(sidebarUi).toContain("const SIDEBAR_WIDTH_MIN = 200;");
    expect(sidebarUi).toContain("const SIDEBAR_WIDTH_MAX = 400;");
    // The rail was 3rem (48 px), too narrow; 4rem takes a 40 px tile and the bar.
    expect(sidebarUi).toContain('const SIDEBAR_WIDTH_ICON = "4rem";');
    expect(sidebarUi).toContain("const SIDEBAR_WIDTH_ICON_PX = 64;");
    expect(foldAt(B)).toBe(132);
    expect(clampRailWidth(150, B)).toBe(200);
    expect(clampRailWidth(999, B)).toBe(400);
    expect(clampRailWidth(Number.NaN, B)).toBe(200);
    expect(shownRailWidth(folded(300), B)).toBe(64);
  });

  it("a drag follows the pointer between the bounds", () => {
    expect(dragRail(open(256), 44, B)).toEqual(open(300));
    expect(dragRail(open(256), 999, B)).toEqual(open(400));
    expect(dragRail(open(256), -100, B)).toEqual(open(200));
    expect(dragRail(open(256), 0, B)).toEqual(open(256));
  });

  it("past the fold, folds, keeping the width it had for when it opens", () => {
    expect(dragRail(open(256), -124, B)).toEqual(open(200)); // 132: not yet
    expect(dragRail(open(256), -125, B)).toEqual(folded(256));
    expect(dragRail(open(320), -1000, B)).toEqual(folded(320));
  });

  it("out of the folded rail, opens once past the fold, at least at the narrowest", () => {
    expect(dragRail(folded(300), 67, B)).toEqual(folded(300)); // 131
    expect(dragRail(folded(300), 68, B)).toEqual(open(200)); // 132
    expect(dragRail(folded(300), 236, B)).toEqual(open(300));
  });

  it("from the keyboard: arrows step, fold at the narrowest and open from the rail; Home and End", () => {
    expect(keyRail(open(256), "ArrowLeft", B, 16)).toEqual(open(240));
    expect(keyRail(open(208), "ArrowLeft", B, 16)).toEqual(open(200));
    expect(keyRail(open(200), "ArrowLeft", B, 16)).toEqual(folded(200));
    expect(keyRail(folded(200), "ArrowLeft", B, 16)).toBeNull();
    expect(keyRail(open(392), "ArrowRight", B, 16)).toEqual(open(400));
    expect(keyRail(folded(288), "ArrowRight", B, 16)).toEqual(open(288));
    expect(keyRail(open(256), "Home", B, 16)).toEqual(folded(256));
    expect(keyRail(folded(256), "Home", B, 16)).toBeNull();
    expect(keyRail(folded(256), "End", B, 16)).toEqual(open(400));
    // Enter and Space are the edge's click (fold or open); not handled twice.
    expect(keyRail(open(256), "Enter", B, 16)).toBeNull();
    expect(keyRail(open(256), " ", B, 16)).toBeNull();
  });

  const rail = sidebarUi.slice(sidebarUi.indexOf("const SidebarRail = "));
  const down = rail.slice(0, rail.indexOf("const handleKeyDown"));

  it("while dragged, puts the width on the page once a frame, not into React state", () => {
    const move = down.slice(
      down.indexOf("const handlePointerMove"),
      down.indexOf("const handlePointerUp"),
    );
    expect(move).toContain("requestAnimationFrame(apply)");
    expect(move).not.toContain("setWidth(");
    const apply = down.slice(
      down.indexOf("const apply = () => {"),
      down.indexOf("const handlePointerMove"),
    );
    expect(apply).toContain("dragRail(start, direction * (lastX - startX), RAIL_BOUNDS)");
    expect(apply).toContain("if (next.open) previewWidth(next.width);");
    expect(apply).not.toContain("setWidth(");
    expect(sidebarUi).toMatch(
      /const previewWidth = React\.useCallback\(\(value: number\) => \{\s*wrapperRef\.current\?\.style\.setProperty\("--sidebar-width", `\$\{value\}px`\);/,
    );
  });

  it("saves the width once, when the drag ends, and puts the open width back when it ended folded", () => {
    const up = down.slice(down.indexOf("const handlePointerUp"));
    expect(up).toContain("if (live.open) setWidth(live.width);");
    expect(up).toContain("previewWidth(live.open ? live.width : start.width);");
  });

  it("drags out of the folded rail: being folded no longer stops a drag", () => {
    expect(down).toContain("if (event.defaultPrevented || event.button !== 0) return;");
    expect(down).not.toMatch(/collapsed \|\| event\.button/);
  });

  it("eases the fold and the width, except while dragged, and not at all for reduced motion", () => {
    expect(sidebarUi).toContain(
      "transition-[width] duration-200 ease-out motion-reduce:transition-none",
    );
    expect(sidebarUi).toContain(
      "transition-[left,right,width] duration-200 ease-out motion-reduce:transition-none",
    );
    expect(sidebarUi).toContain("group-data-[resizing=true]:transition-none");
  });

  it("is a window splitter a screen reader can use", () => {
    expect(rail).toContain('role="separator"');
    expect(rail).toContain("aria-valuenow={shownRailWidth({ width, open }, RAIL_BOUNDS)}");
    expect(rail).toContain(
      'aria-valuetext={collapsed ? "Folded to icons" : `${width} pixels wide`}',
    );
  });
});

describe("the colours", () => {
  const all = [...NAV_GROUPS, ADMIN_GROUP];
  const tones = navTones(all);
  const pages = all.flatMap((g) => g.items);

  it("every page has one, and no page shares its colour with the page beside it", () => {
    expect(new Set(pages.map((p) => p.url)).size).toBe(pages.length);
    for (const p of pages) expect(tones.get(p.url), p.title).toBeDefined();
    for (let i = 1; i < pages.length; i++) {
      expect(tones.get(pages[i]!.url), pages[i]!.title).not.toBe(tones.get(pages[i - 1]!.url));
    }
  });

  it("showing the Admin group to a superadmin moves nobody else's colour", () => {
    const without = navTones(NAV_GROUPS);
    for (const p of NAV_GROUPS.flatMap((g) => g.items)) {
      expect(without.get(p.url), p.title).toBe(tones.get(p.url));
    }
  });

  it("twelve colours, each its own, with matching tile, open tile and mark", () => {
    expect(NAV_TONES).toHaveLength(12);
    expect(new Set(NAV_TONES.map((t) => t.mark)).size).toBe(12);
    for (const t of NAV_TONES) {
      const colour = /^bg-([a-z]+)-500$/.exec(t.mark)![1];
      expect(t.tile).toContain(`border-${colour}-500/30`);
      expect(t.tile).toContain(`text-${colour}-`);
      expect(t.on).toContain(`bg-${colour}-500/20`);
    }
  });
});

describe("the sidebar uses them", () => {
  it("folds to a rail of icons, not away", () => {
    expect(appSidebar).toContain('<Sidebar collapsible="icon"');
    expect(appSidebar).not.toContain('collapsible="offcanvas"');
  });

  it("folded, shows every group's pages, with a line in the group's colour for its heading", () => {
    expect(appSidebar).toContain("open={collapsed || open}");
    expect(appSidebar).toMatch(
      /hidden h-1 w-5 rounded-full opacity-70 group-data-\[collapsible=icon\]:block",\s*groupTone\?\.mark/,
    );
    // The heading is gone, not invisible, so it cannot catch clicks over the icons.
    expect(appSidebar).toMatch(
      /<CollapsibleTrigger[\s\S]*?"group-data-\[collapsible=icon\]:hidden"/,
    );
  });

  it("on a phone the menu is the full sheet, whatever the desktop rail was left as", () => {
    expect(appSidebar).toContain('const collapsed = state === "collapsed" && !isMobile;');
  });

  it("every page's icon in its tile, the group's dot in its first page's colour", () => {
    expect(appSidebar).toContain("const tones = useMemo(() => navTones(groups), [groups]);");
    expect(appSidebar).toContain('const groupTone = tones.get(group.items[0]?.url ?? "");');
    expect(appSidebar).toMatch(/"h-1\.5 w-1\.5 shrink-0 rounded-full", groupTone\?\.mark/);
    expect(appSidebar).toMatch(/tone\?\.tile,\s*active && tone\?\.on,/);
  });

  it("the page you are on has a bar at the rail's edge, in its colour", () => {
    expect(appSidebar).toMatch(
      /\{active && \(\s*<span\s+aria-hidden="true"\s+className=\{cn\(\s*"absolute -left-2 top-1\/2 z-10 h-5 w-1 -translate-y-1\/2 rounded-r-full group-data-\[collapsible=icon\]:-left-\[11px\]",\s*tone\?\.mark,/,
    );
    // Its group has no side padding, so the clipping box of its pages holds the bar.
    expect(appSidebar).toContain('<SidebarGroup className="px-0 py-1">');
  });

  it("What's new not yet seen is a NEW badge, and a dot on the tile when folded", () => {
    expect(appSidebar).toContain('const isNew = item.url === "/learn" && whatsNew > 0;');
    expect(appSidebar).toMatch(
      /aria-label=\{`\$\{whatsNew\} new in What's new`\}[\s\S]*?NEW\s*<\/span>/,
    );
  });
});

describe("folded, the What's new dot is whole", () => {
  it("the button no longer cuts it off, and hides the page name and the badge instead", () => {
    // The dot stands out of the tile's corner. The button around the tile hid
    // what stood out of it, so the dot was cut in half.
    expect(appSidebar).toContain("group-data-[collapsible=icon]:overflow-visible");
    expect(appSidebar).toContain(
      "absolute -right-1 -top-1 hidden size-2.5 rounded-full bg-emerald-500 ring-2 ring-sidebar group-data-[collapsible=icon]:block",
    );
    expect(appSidebar).toMatch(
      /<span className="min-w-0 flex-1 truncate group-data-\[collapsible=icon\]:hidden">\s*\{item\.title\}/,
    );
    expect(appSidebar).toMatch(
      /tracking-wider text-emerald-600 group-data-\[collapsible=icon\]:hidden/,
    );
  });
});

describe("your account, at the bottom of the sidebar", () => {
  const layout = readFileSync("src/components/AppLayout.tsx", "utf8");
  const userMenu = readFileSync("src/components/UserMenu.tsx", "utf8");
  const header = layout.slice(layout.indexOf("<header"), layout.indexOf("</header>"));

  it("is the account menu, opened from your picture, name and email", () => {
    expect(appSidebar).toMatch(
      /<SidebarFooter[^>]*>[\s\S]*?<UserMenu onShowShortcuts=\{onShowShortcuts\} \/>[\s\S]*?<\/SidebarFooter>/,
    );
    expect(userMenu).toMatch(
      /<DropdownMenuTrigger asChild>\s*<button[\s\S]*?<Avatar[\s\S]*?\{user\.email\}/,
    );
    // Folded, the menu opens beside the rail; open, above your name.
    expect(userMenu).toContain('side={rail ? "right" : "top"}');
    // Sign out is in the menu, not a second button under it.
    expect(appSidebar).not.toContain("signOut");
    expect(userMenu).toContain("void signOut();");
  });

  it("is not in the header any more, and neither is the shortcuts button", () => {
    expect(layout).not.toContain("<UserMenu");
    expect(header).not.toContain('aria-label="Keyboard shortcuts"');
    expect(header).not.toContain("<Keyboard");
  });

  it('has the keyboard shortcuts in its menu, opening the same dialog as "?"', () => {
    expect(layout).toContain("<AppSidebar onShowShortcuts={() => shortcuts.setHelpOpen(true)} />");
    expect(userMenu).toMatch(
      /\{onShowShortcuts && \(\s*<DropdownMenuItem onSelect=\{onShowShortcuts\}[\s\S]*?Keyboard shortcuts[\s\S]*?<DropdownMenuShortcut>\?<\/DropdownMenuShortcut>/,
    );
  });

  it("New sits in the middle of the header, just after the search", () => {
    const middle = header.slice(header.indexOf('justify-center gap-2">'));
    const search = middle.indexOf('aria-label="Search your work, pages and actions"');
    const create = middle.indexOf("<GlobalCreateMenu />");
    const right = middle.indexOf('<div className="flex shrink-0 items-center gap-2">');
    expect(search).toBeGreaterThan(-1);
    expect(create).toBeGreaterThan(search);
    expect(create).toBeLessThan(right);
    expect(header.match(/<GlobalCreateMenu \/>/g)).toHaveLength(1);
  });
});
