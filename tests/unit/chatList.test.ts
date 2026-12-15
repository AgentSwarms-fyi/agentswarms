// Agent Chat's list: search over the titles, and groups by when each chat was
// last used (Today, Yesterday, Previous 7 days, Previous 30 days, then by
// month), the way most chat apps show theirs.
//
// Before, the list was one long column in the order the server sent, with no
// way to find an old chat but scrolling, and "the order the server sent" was
// when the chat was started or renamed: a chat used every day stayed where it
// was started, because saving a message never moved it.
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CHAT_SEARCH_MAX,
  chatGroupLabel,
  groupChatsByDate,
  lastUsedAt,
  markChatUsed,
  matchesChatSearch,
  searchChats,
} from "@/lib/chatList";

// Local time, so the test means the same in every time zone it runs in.
const NOW = new Date(2026, 11, 2, 18, 30); // 2 December 2026, 18:30
const at = (y: number, m: number, d: number, h = 12, min = 0) =>
  new Date(y, m, d, h, min).toISOString();
const chat = (id: string, updated_at?: string | null, title = id, created_at?: string) => ({
  id,
  title,
  updated_at,
  created_at,
});

describe("search", () => {
  const chats = [
    chat("a", null, "Q3 sales report"),
    chat("b", null, "Holiday plan for Goa"),
    chat("c", null, "मेरी किताब की सूची"),
    chat("d", null, "Sales forecast"),
  ];

  it("matches every word, in any order and any case", () => {
    expect(searchChats(chats, "sales q3").map((c) => c.id)).toEqual(["a"]);
    expect(searchChats(chats, "SALES").map((c) => c.id)).toEqual(["a", "d"]);
    expect(searchChats(chats, "  goa   holiday ").map((c) => c.id)).toEqual(["b"]);
  });

  it("matches part of a word, as people type it", () => {
    expect(searchChats(chats, "fore").map((c) => c.id)).toEqual(["d"]);
  });

  it("finds Hindi titles as typed, vowel signs included", () => {
    expect(searchChats(chats, "किताब").map((c) => c.id)).toEqual(["c"]);
    // "कत" is किताब without its vowel sign; it is a different word.
    expect(searchChats(chats, "कत")).toEqual([]);
  });

  it("an empty search gives back the whole list, as it was", () => {
    expect(searchChats(chats, "")).toBe(chats);
    expect(searchChats(chats, "   ")).toBe(chats);
  });

  it("a word no title has gives nothing", () => {
    expect(searchChats(chats, "sales budget")).toEqual([]);
    expect(matchesChatSearch("Q3 sales report", "q4")).toBe(false);
  });
});

describe("the group a chat is in", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const label = (iso: string, now = NOW) => chatGroupLabel(Date.parse(iso), now);

  it("counts calendar days on this device's clock, not 24-hour blocks", () => {
    expect(label(at(2026, 11, 2, 0, 5))).toBe("Today");
    // 40 minutes before a 00:10 "now" is yesterday, not today.
    expect(label(at(2026, 11, 1, 23, 30), new Date(2026, 11, 2, 0, 10))).toBe("Yesterday");
    expect(label(at(2026, 11, 1, 0, 5))).toBe("Yesterday");
  });

  it("has the usual chat-app groups, and their edges", () => {
    expect(label(at(2026, 10, 30))).toBe("Previous 7 days"); // 2 days
    expect(label(at(2026, 10, 25))).toBe("Previous 7 days"); // 7 days
    expect(label(at(2026, 10, 24))).toBe("Previous 30 days"); // 8 days
    expect(label(at(2026, 10, 2))).toBe("Previous 30 days"); // 30 days
    expect(label(at(2026, 10, 1))).toBe("November 2026"); // 31 days
    expect(label(at(2026, 0, 15))).toBe("January 2026");
    expect(label(at(2025, 11, 31))).toBe("December 2025");
  });

  it("a time a little ahead of this clock is today, and no time at all is Older", () => {
    expect(label(at(2026, 11, 2, 18, 35))).toBe("Today");
    expect(chatGroupLabel(Number.NaN, NOW)).toBe("Older");
  });

  it("a day with a clock change is still one day", () => {
    // In London the clocks went forward on 29 March 2026: that day had 23 hours.
    vi.stubEnv("TZ", "Europe/London");
    const now = new Date(2026, 2, 30, 12);
    expect(label(new Date(2026, 2, 28, 12).toISOString(), now)).toBe("Previous 7 days");
    expect(label(new Date(2026, 2, 29, 12).toISOString(), now)).toBe("Yesterday");
  });
});

describe("the grouped list", () => {
  it("is newest first, in groups in that order, the unreadable time last", () => {
    const chats = [
      chat("older-month", at(2026, 8, 3)),
      chat("today-early", at(2026, 11, 2, 9)),
      chat("no-time", "not a date"),
      chat("yesterday", at(2026, 11, 1)),
      chat("today-late", at(2026, 11, 2, 17)),
      chat("last-week", at(2026, 10, 28)),
      chat("last-month", at(2026, 10, 10)),
    ];
    expect(groupChatsByDate(chats, NOW).map((g) => [g.label, g.chats.map((c) => c.id)])).toEqual([
      ["Today", ["today-late", "today-early"]],
      ["Yesterday", ["yesterday"]],
      ["Previous 7 days", ["last-week"]],
      ["Previous 30 days", ["last-month"]],
      ["September 2026", ["older-month"]],
      ["Older", ["no-time"]],
    ]);
  });

  it("keeps the server's order for chats used at the same time", () => {
    const t = at(2026, 11, 2, 10);
    const groups = groupChatsByDate([chat("x", t), chat("y", t), chat("z", t)], NOW);
    expect(groups[0]!.chats.map((c) => c.id)).toEqual(["x", "y", "z"]);
  });

  it("uses when the chat started when it has no last-used time", () => {
    const c = chat("old", undefined, "old", at(2026, 11, 1));
    expect(lastUsedAt(c)).toBe(Date.parse(at(2026, 11, 1)));
    expect(groupChatsByDate([c], NOW)[0]!.label).toBe("Yesterday");
  });

  it("is empty for no chats", () => {
    expect(groupChatsByDate([], NOW)).toEqual([]);
  });
});

describe("a chat just used", () => {
  it("moves to the top with its new time; the rest keep their order", () => {
    const list = [chat("a", at(2026, 11, 2, 9)), chat("b", at(2026, 11, 1)), chat("c", null)];
    const now = new Date(2026, 11, 2, 18, 30).toISOString();
    const next = markChatUsed(list, "b", now);
    expect(next.map((c) => [c.id, c.updated_at])).toEqual([
      ["b", now],
      ["a", list[0]!.updated_at],
      ["c", null],
    ]);
    expect(list[1]!.updated_at).toBe(at(2026, 11, 1)); // the old list is not changed
  });

  it("an id not in the list leaves the list as it was", () => {
    const list = [chat("a", null)];
    expect(markChatUsed(list, "gone", at(2026, 11, 2))).toBe(list);
  });
});

describe("the chat page uses it", () => {
  const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");
  const sidebar = page.slice(page.indexOf("function ChatSidebar("));

  it("the list shows the search's chats, in date groups, each with a heading", () => {
    expect(sidebar).toContain("groupChatsByDate(searchChats(conversations, query))");
    expect(sidebar).toMatch(/groups\.map\(\(g, gi\)[\s\S]*?<h3[\s\S]*?\{g\.label\}/);
    expect(sidebar).toContain('aria-label="Search chats by title"');
    expect(sidebar).toContain("maxLength={CHAT_SEARCH_MAX}");
    expect(CHAT_SEARCH_MAX).toBeGreaterThanOrEqual(80); // a whole title can be pasted
  });

  it("says when nothing matches, and how to get the list back", () => {
    expect(sidebar).toMatch(/searching && found === 0[\s\S]*?No chats match/);
    expect(sidebar).toMatch(/aria-live="polite"[\s\S]*?chats"\} found/);
  });

  it("a saved message, a saved document and a rename move the chat to the top", () => {
    const persist = page.slice(page.indexOf("async function persistMessage("));
    // …and says whether it now waits on its person: a reply that asked a
    // question does, anything else after it does not (src/lib/askUser.ts).
    expect(persist.slice(0, persist.indexOf("\n  }\n"))).toMatch(
      /noteChatUsed\(\s*row\.conversation_id,\s*row\.role === "system" \? undefined : askOf\(row\.metadata\) !== null,?\s*\)/,
    );
    expect(page).toMatch(
      /dbIdMap\.current\.set\(docId, savedDoc\.id\);\s*noteChatUsed\(activeConvo\)/,
    );
    const rename = page.slice(page.indexOf("async function renameConversation("));
    expect(rename.slice(0, rename.indexOf("\n  }\n"))).toContain("markChatUsed(");
  });
});
