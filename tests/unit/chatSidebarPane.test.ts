// Agent Chat's list on a desktop: dragged wider or narrower by its edge, and
// folded to a rail of chat icons (one icon for every chat, in a colour of its
// own) by the same edge. Before, it was a fixed 256 px and could not be folded.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { RAIL_TONES, railTone } from "@/components/playground/chatRailTones";
import {
  CHAT_RAIL_WIDTH,
  CHAT_SIDEBAR_DEFAULT,
  CHAT_SIDEBAR_FOLD_AT,
  CHAT_SIDEBAR_KEY_STEP,
  CHAT_SIDEBAR_MAX,
  CHAT_SIDEBAR_MIN,
  CHAT_TONE_COUNT,
  DEFAULT_CHAT_PANE,
  chatTone,
  clampChatSidebar,
  dragChatPane,
  keyChatPane,
  readChatPane,
  shownWidth,
  writeChatPane,
} from "@/lib/chatSidebarPane";

const open = (width: number) => ({ width, collapsed: false });
const folded = (width: number) => ({ width, collapsed: true });

describe("the sizes", () => {
  it("are the app sidebar's bounds, with the fold half way from the rail to the narrowest", () => {
    expect([CHAT_SIDEBAR_MIN, CHAT_SIDEBAR_DEFAULT, CHAT_SIDEBAR_MAX]).toEqual([200, 256, 400]);
    expect(CHAT_RAIL_WIDTH).toBe(64);
    expect(CHAT_SIDEBAR_FOLD_AT).toBe(132);
    const appSidebar = readFileSync("src/components/ui/sidebar.tsx", "utf8");
    expect(appSidebar).toContain("const SIDEBAR_WIDTH_MIN = 200;");
    expect(appSidebar).toContain("const SIDEBAR_WIDTH_MAX = 400;");
  });

  it("a width is kept between the bounds, in whole pixels", () => {
    expect(clampChatSidebar(150)).toBe(200);
    expect(clampChatSidebar(999)).toBe(400);
    expect(clampChatSidebar(300.6)).toBe(301);
    expect(clampChatSidebar(Number.NaN)).toBe(256);
  });

  it("folded, the list takes the rail's width and remembers its own", () => {
    expect(shownWidth(folded(320))).toBe(64);
    expect(shownWidth(open(320))).toBe(320);
  });
});

describe("what is kept in the browser", () => {
  it("reads back what it wrote", () => {
    expect(readChatPane(writeChatPane(open(312)))).toEqual(open(312));
    expect(readChatPane(writeChatPane(folded(280)))).toEqual(folded(280));
  });

  it("anything missing, broken or out of bounds falls back to something usable", () => {
    expect(readChatPane(null)).toEqual(DEFAULT_CHAT_PANE);
    expect(readChatPane("")).toEqual(DEFAULT_CHAT_PANE);
    expect(readChatPane("{not json")).toEqual(DEFAULT_CHAT_PANE);
    expect(readChatPane("null")).toEqual(DEFAULT_CHAT_PANE);
    expect(readChatPane('"wide"')).toEqual(DEFAULT_CHAT_PANE);
    expect(readChatPane('{"width":"300","collapsed":"yes"}')).toEqual(open(256));
    expect(readChatPane('{"width":5000,"collapsed":true}')).toEqual(folded(400));
    expect(readChatPane('{"width":12}')).toEqual(open(200));
  });
});

describe("dragging the edge", () => {
  it("follows the pointer between the bounds", () => {
    expect(dragChatPane(open(256), 50)).toEqual(open(306));
    expect(dragChatPane(open(256), -40)).toEqual(open(216));
    expect(dragChatPane(open(256), 500)).toEqual(open(400));
    // Below the narrowest but above the fold: it stops at the narrowest.
    expect(dragChatPane(open(256), -100)).toEqual(open(200));
  });

  it("past the fold, folds, and keeps the width it had for when it opens", () => {
    expect(dragChatPane(open(256), -124)).toEqual(open(200)); // 132: not yet
    expect(dragChatPane(open(256), -125)).toEqual(folded(256)); // 131
    expect(dragChatPane(open(320), -1000)).toEqual(folded(320));
  });

  it("out of the rail, opens once past the fold, at least at the narrowest", () => {
    expect(dragChatPane(folded(300), 60)).toEqual(folded(300)); // 124
    expect(dragChatPane(folded(300), 68)).toEqual(open(200)); // 132
    expect(dragChatPane(folded(300), 250)).toEqual(open(314));
  });

  it("dragged back to where it started, is where it started", () => {
    expect(dragChatPane(open(256), 0)).toEqual(open(256));
    expect(dragChatPane(folded(256), 0)).toEqual(folded(256));
  });
});

describe("the edge from the keyboard", () => {
  it("arrows resize a step at a time; Left at the narrowest folds, Right on the rail opens", () => {
    expect(CHAT_SIDEBAR_KEY_STEP).toBe(16);
    expect(keyChatPane(open(256), "ArrowLeft")).toEqual(open(240));
    expect(keyChatPane(open(210), "ArrowLeft")).toEqual(open(200));
    expect(keyChatPane(open(200), "ArrowLeft")).toEqual(folded(200));
    expect(keyChatPane(folded(200), "ArrowLeft")).toBeNull();
    expect(keyChatPane(open(392), "ArrowRight")).toEqual(open(400));
    expect(keyChatPane(folded(288), "ArrowRight")).toEqual(open(288));
  });

  it("Home folds, End is the widest, Enter folds and opens, other keys are left alone", () => {
    expect(keyChatPane(open(256), "Home")).toEqual(folded(256));
    expect(keyChatPane(folded(256), "Home")).toBeNull();
    expect(keyChatPane(folded(256), "End")).toEqual(open(400));
    expect(keyChatPane(open(256), "Enter")).toEqual(folded(256));
    expect(keyChatPane(folded(256), "Enter")).toEqual(open(256));
    expect(keyChatPane(open(256), "a")).toBeNull();
    expect(keyChatPane(open(256), "Tab")).toBeNull();
  });
});

describe("the rail's colours", () => {
  const ids = Array.from(
    { length: 200 },
    (_, i) => `${i.toString(16).padStart(8, "0")}-1111-4111-8111-111111111111`,
  );

  it("a chat keeps its colour, and the colours are spread over the chats", () => {
    expect(chatTone(ids[0]!)).toBe(chatTone(ids[0]!));
    const seen = new Set(ids.map(chatTone));
    expect([...seen].every((t) => t >= 0 && t < CHAT_TONE_COUNT)).toBe(true);
    expect(seen.size).toBe(CHAT_TONE_COUNT);
    // No colour takes more than a quarter of 200 chats.
    const counts = new Map<number, number>();
    for (const id of ids) counts.set(chatTone(id), (counts.get(chatTone(id)) ?? 0) + 1);
    expect(Math.max(...counts.values())).toBeLessThan(50);
  });

  it("there is one tone for every colour, each its own", () => {
    expect(RAIL_TONES).toHaveLength(CHAT_TONE_COUNT);
    expect(new Set(RAIL_TONES.map((t) => t.bar)).size).toBe(CHAT_TONE_COUNT);
    for (const t of RAIL_TONES) {
      const colour = /bg-([a-z]+)-500/.exec(t.bar)![1];
      expect(t.tile).toContain(`text-${colour}-`);
      expect(t.on).toContain(`border-${colour}-500/80`);
    }
  });

  it("a chat whose title cannot be read is grey", () => {
    expect(railTone({ id: ids[0]!, unreadable: "key erased" }).bar).toBe("bg-muted-foreground");
    expect(railTone({ id: ids[0]!, unreadable: null })).toBe(RAIL_TONES[chatTone(ids[0]!)]);
  });
});

describe("the chat page uses it", () => {
  const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");
  const desktop = page.slice(
    page.indexOf("{/* Desktop sidebar"),
    page.indexOf("{/* Main chat area"),
  );
  const mobile = page.slice(page.indexOf("<SheetContent"), page.indexOf("</SheetContent>"));
  const hook = readFileSync("src/hooks/use-chat-sidebar-pane.ts", "utf8");
  const rail = readFileSync("src/components/playground/ChatRail.tsx", "utf8");

  it("the desktop list takes the width, eases it except while dragged, and has an edge", () => {
    expect(desktop).toContain("ref={chatPane.paneRef}");
    expect(desktop).toContain("style={{ width: chatPane.width }}");
    expect(desktop).toMatch(/!chatPane\.dragging &&\s*"transition-\[width\] duration-200/);
    expect(desktop).toContain("motion-reduce:transition-none");
    expect(desktop).toContain("{...chatPane.handleProps}");
    expect(desktop).not.toContain("w-64");
  });

  it("folded, it is the rail; open, the list with its search", () => {
    expect(desktop).toMatch(/chatPane\.pane\.collapsed \?\s*\(\s*<ChatRail/);
    expect(desktop).toContain("searchRef={chatPane.searchRef}");
    expect(desktop).toContain("onSearch={chatPane.expandToSearch}");
    const sidebar = page.slice(page.indexOf("function ChatSidebar("));
    expect(sidebar).toMatch(/<Input\s+ref=\{searchRef\}/);
  });

  it("folds and opens from its edge alone: no fold or open button", () => {
    // The edge is the one control: drag, click, or Enter/Home/End/arrows.
    const sidebar = page.slice(page.indexOf("function ChatSidebar("));
    expect(sidebar).not.toMatch(/Fold the chat list|onCollapse/);
    expect(desktop).not.toMatch(/onCollapse|onExpand/);
    expect(rail).not.toMatch(/Open the chat list|PanelLeftOpen|onExpand/);
    expect(sidebar).toMatch(
      /<Button variant="outline" size="sm" className="w-full" onClick=\{onNew\}>/,
    );
    // A click on the edge still folds and opens it.
    expect(hook).toMatch(
      /if \(!moved\) \{[\s\S]*?setPane\(\{ \.\.\.start, collapsed: !start\.collapsed \}\)/,
    );
  });

  it("the phone's list is the sheet as before: it neither folds nor resizes", () => {
    expect(mobile).toContain("<ChatSidebar");
    expect(mobile).not.toContain("onCollapse");
    expect(mobile).not.toContain("chatPane");
  });

  it("a drag moves the element, not React state, on every frame", () => {
    const apply = hook.slice(hook.indexOf("const apply = () => {"));
    const body = apply.slice(0, apply.indexOf("\n    };"));
    expect(body).toContain("paneRef.current.style.width = `${shownWidth(next)}px`");
    // State only when the list folds or opens on the way.
    expect(body).toMatch(
      /if \(next\.collapsed !== live\.collapsed\) \{\s*snap\(\);\s*setPaneState\(next\);/,
    );
    expect(hook).toContain("requestAnimationFrame(apply)");
  });

  it("the edge is a window splitter a screen reader can use", () => {
    expect(hook).toContain('role: "separator" as const');
    expect(hook).toContain('"aria-orientation": "vertical" as const');
    expect(hook).toContain('"aria-valuenow": shownWidth(pane)');
    expect(hook).toContain("tabIndex: 0");
  });

  it("every chat on the rail is named, and the open one says so", () => {
    expect(rail).toContain("aria-label={c.title}");
    expect(rail).toContain('aria-current={active ? "true" : undefined}');
    expect(rail).toContain("<MessageSquare");
  });
});
