import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/**
 * Keeps a chat scrolled to its newest message only while the reader is
 * already there, as most chat apps do.
 *
 * FOUND FROM THE UI. Agent Chat scrolled to the bottom on every change to
 * the messages, and a streamed answer changes them many times a second. So
 * scrolling up to read the start of a long answer, or an older message,
 * was undone at once: the page pulled the reader back down until the
 * answer ended, and there was no quick way back to the bottom either.
 *
 * Now: the chat follows new text only while the reader is at the bottom.
 * Scrolling up stops it; coming back down (or the "Jump to latest" button,
 * or sending a message) starts it again. It follows growth of any kind (a
 * streamed word, a diagram or an image that finishes loading), not only
 * new messages, because it watches the content's size.
 */

/** How close to the bottom still counts as "at the bottom", in pixels. */
export const NEAR_BOTTOM_PX = 80;

type ScrollBox = { scrollTop: number; scrollHeight: number; clientHeight: number };

export function distanceFromBottom(el: ScrollBox): number {
  return el.scrollHeight - el.scrollTop - el.clientHeight;
}

/**
 * Whether the chat should keep following new text after a scroll.
 *
 * Near the bottom: yes. Moved up: no, the reader is reading. Moved down
 * but not there yet (a smooth scroll on its way down): unchanged, so the
 * "Jump to latest" animation is not taken for the reader leaving.
 */
export function followsAfterScroll(
  following: boolean,
  previousTop: number,
  el: ScrollBox,
  nearPx: number = NEAR_BOTTOM_PX,
): boolean {
  if (distanceFromBottom(el) <= nearPx) return true;
  if (el.scrollTop < previousTop - 1) return false;
  return following;
}

/**
 * For a Radix ScrollArea: pass a ref to its root. Returns whether the
 * reader is at the bottom, and a way to take them there and follow again.
 */
export function useStickToBottom(rootRef: RefObject<HTMLElement | null>) {
  const [atBottom, setAtBottom] = useState(true);
  // Read by the size observer, which must not wait for a render.
  const followingRef = useRef(true);

  const setFollowing = useCallback((next: boolean) => {
    followingRef.current = next;
    setAtBottom((prev) => (prev === next ? prev : next));
  }, []);

  const viewport = useCallback(
    () => rootRef.current?.querySelector<HTMLElement>("[data-radix-scroll-area-viewport]") ?? null,
    [rootRef],
  );

  useEffect(() => {
    const el = viewport();
    if (!el) return;
    let previousTop = el.scrollTop;
    const onScroll = () => {
      setFollowing(followsAfterScroll(followingRef.current, previousTop, el));
      previousTop = el.scrollTop;
    };
    // The content grew (or shrank): stay at the bottom if the reader is there.
    const observer = new ResizeObserver(() => {
      if (followingRef.current) el.scrollTop = el.scrollHeight;
    });
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [viewport, setFollowing]);

  /** Go to the newest message and follow new text again. */
  const jumpToLatest = useCallback(
    (behavior: ScrollBehavior = "auto") => {
      setFollowing(true);
      const el = viewport();
      el?.scrollTo({ top: el.scrollHeight, behavior });
    },
    [viewport, setFollowing],
  );

  return { atBottom, jumpToLatest };
}
