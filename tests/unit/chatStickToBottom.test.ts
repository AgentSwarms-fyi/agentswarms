// Agent Chat follows new text only while the reader is at the bottom.
//
// FOUND FROM THE UI. The chat scrolled to the bottom on every change to the
// messages, and a streamed answer changes them many times a second, so
// scrolling up to read was undone at once, until the answer ended.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  NEAR_BOTTOM_PX,
  distanceFromBottom,
  followsAfterScroll,
} from "@/hooks/use-stick-to-bottom";

// A 1000px chat in a 400px window: the bottom is at scrollTop 600.
const box = (scrollTop: number) => ({ scrollTop, scrollHeight: 1000, clientHeight: 400 });

describe("following new text", () => {
  it("measures how far the reader is from the bottom", () => {
    expect(distanceFromBottom(box(600))).toBe(0);
    expect(distanceFromBottom(box(200))).toBe(400);
  });

  it("follows at the bottom, and a little above it", () => {
    expect(followsAfterScroll(false, 0, box(600))).toBe(true);
    expect(followsAfterScroll(false, 0, box(600 - NEAR_BOTTOM_PX))).toBe(true);
  });

  it("stops when the reader scrolls up", () => {
    expect(followsAfterScroll(true, 600, box(300))).toBe(false);
  });

  it("is not stopped by a smooth scroll still on its way down", () => {
    // Jump to latest animates from 100 to 600; halfway it is at 350.
    expect(followsAfterScroll(true, 100, box(350))).toBe(true);
  });

  it("stays stopped while the reader is up there", () => {
    expect(followsAfterScroll(false, 300, box(300))).toBe(false);
    expect(followsAfterScroll(false, 300, box(320))).toBe(false);
  });
});

describe("the hook", () => {
  const HOOK = readFileSync("src/hooks/use-stick-to-bottom.ts", "utf8");

  it("follows growth of any kind, by the content's size", () => {
    expect(HOOK).toContain("new ResizeObserver(");
    expect(HOOK).toContain("if (followingRef.current) el.scrollTop = el.scrollHeight;");
    expect(HOOK).toContain("observer.observe(el.firstElementChild)");
  });

  it("listens without blocking scrolling, and cleans up", () => {
    expect(HOOK).toContain('el.addEventListener("scroll", onScroll, { passive: true });');
    expect(HOOK).toContain('el.removeEventListener("scroll", onScroll);');
    expect(HOOK).toContain("observer.disconnect();");
  });
});

describe("Agent Chat", () => {
  const PAGE = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");

  it("uses the hook on its message list, and no longer scrolls on every change", () => {
    expect(PAGE).toContain("const { atBottom, jumpToLatest } = useStickToBottom(scrollAreaRef);");
    expect(PAGE).toMatch(/<ScrollArea\s+ref=\{scrollAreaRef\}/);
    // scrollIntoView also moved the page around the chat.
    expect(PAGE).not.toContain("scrollIntoView");
    expect(PAGE).not.toContain("}, [messages, thinking]);");
  });

  it("starts each conversation at its newest message", () => {
    expect(PAGE).toMatch(
      /useEffect\(\(\) => \{\s*jumpToLatest\(\);\s*\}, \[activeConvo, jumpToLatest\]\);/,
    );
  });

  it("goes to the newest message on send, edit, regenerate and document requests", () => {
    const tail = PAGE.slice(PAGE.indexOf("async function runAndHandleFallback("));
    expect(tail.slice(0, 600)).toMatch(
      /jumpToLatest\(\);\s*const result = await runChatRequest\(opts\);/,
    );
    expect(PAGE).toMatch(
      /jumpToLatest\(\);\s*setMessages\(\(prev\) => \[\.\.\.prev, docPrompt\]\);/,
    );
  });

  it("shows Jump to latest only once the reader has scrolled up", () => {
    expect(PAGE).toContain("{!atBottom && messages.length > 0 && (");
    expect(PAGE).toContain('onClick={() => jumpToLatest("smooth")}');
    expect(PAGE).toContain('aria-label="Jump to the latest message"');
  });
});
