// The Agent Chat list's width and fold on a desktop: dragged by its edge,
// resized from the keyboard, folded to a rail and opened again, and kept per
// browser. The sizes and rules are in src/lib/chatSidebarPane.ts.
import { useCallback, useEffect, useRef, useState } from "react";
import type React from "react";

import {
  CHAT_RAIL_WIDTH,
  CHAT_SIDEBAR_MAX,
  CHAT_SIDEBAR_STORAGE_KEY,
  type ChatPane,
  dragChatPane,
  keyChatPane,
  readChatPane,
  shownWidth,
  writeChatPane,
} from "@/lib/chatSidebarPane";

/** A press that moves less than this is a click on the edge, not a drag. */
const DRAG_THRESHOLD = 4;

function readStored(): ChatPane {
  try {
    return readChatPane(window.localStorage.getItem(CHAT_SIDEBAR_STORAGE_KEY));
  } catch {
    return readChatPane(null);
  }
}

export function useChatSidebarPane() {
  const [pane, setPaneState] = useState<ChatPane>(readStored);
  const [dragging, setDragging] = useState(false);
  const paneRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [focusSearch, setFocusSearch] = useState(false);

  const setPane = useCallback((next: ChatPane) => {
    setPaneState(next);
    try {
      window.localStorage.setItem(CHAT_SIDEBAR_STORAGE_KEY, writeChatPane(next));
    } catch {
      /* private mode: it still resizes, it is just not kept */
    }
  }, []);

  /** Open the list and put the cursor in its search, from the rail's search icon. */
  const expandToSearch = useCallback(() => {
    setPane({ ...pane, collapsed: false });
    setFocusSearch(true);
  }, [pane, setPane]);
  useEffect(() => {
    if (!focusSearch || pane.collapsed) return;
    searchRef.current?.focus();
    setFocusSearch(false);
  }, [focusSearch, pane.collapsed]);

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    // No text selection, and no focus ring flash, from pressing the edge.
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture?.(e.pointerId);
    const start = pane;
    const startX = e.clientX;
    let lastX = startX;
    let live = start;
    let moved = false;
    let frame = 0;

    // Folding or opening mid-drag jumps about 70 pixels: that one step eases
    // instead of snapping, then the edge follows the pointer again.
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let snapTimer = 0;
    const snap = () => {
      const el = paneRef.current;
      if (!el || reduceMotion) return;
      el.style.transition = "width 160ms ease-out";
      window.clearTimeout(snapTimer);
      snapTimer = window.setTimeout(() => {
        el.style.transition = "";
      }, 180);
    };
    // While dragging, the width goes straight onto the element, once a frame.
    // Setting React state on every move would redraw the whole chat page,
    // messages and all, sixty times a second. State changes only when the
    // list folds or opens (the rail and the list are different contents) and
    // when the drag ends.
    const apply = () => {
      frame = 0;
      const next = dragChatPane(start, lastX - startX);
      if (next.collapsed !== live.collapsed) {
        snap();
        setPaneState(next);
      } else if (paneRef.current) paneRef.current.style.width = `${shownWidth(next)}px`;
      live = next;
    };
    const restoreBody = (() => {
      const { cursor, userSelect } = document.body.style;
      return () => {
        document.body.style.cursor = cursor;
        document.body.style.userSelect = userSelect;
      };
    })();
    const onMove = (ev: PointerEvent) => {
      lastX = ev.clientX;
      if (!moved) {
        if (Math.abs(lastX - startX) < DRAG_THRESHOLD) return;
        moved = true;
        setDragging(true);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const onEnd = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      if (frame) cancelAnimationFrame(frame);
      window.clearTimeout(snapTimer);
      if (paneRef.current) paneRef.current.style.transition = "";
      if (!moved) {
        // A click on the edge folds or opens the list, as the app's sidebar does.
        setPane({ ...start, collapsed: !start.collapsed });
        return;
      }
      apply();
      restoreBody();
      setDragging(false);
      setPane(live);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const next = keyChatPane(pane, e.key);
    if (!next) return;
    e.preventDefault();
    setPane(next);
  };

  /** Props for the list's right edge: a window splitter (WAI-ARIA). */
  const handleProps = {
    role: "separator" as const,
    tabIndex: 0,
    "aria-orientation": "vertical" as const,
    "aria-label": "Resize the chat list",
    "aria-valuemin": CHAT_RAIL_WIDTH,
    "aria-valuemax": CHAT_SIDEBAR_MAX,
    "aria-valuenow": shownWidth(pane),
    "aria-valuetext": pane.collapsed ? "Folded to icons" : `${pane.width} pixels wide`,
    title: pane.collapsed ? "Drag or click to open the chat list" : "Drag to resize, click to fold",
    "data-dragging": dragging || undefined,
    onPointerDown,
    onKeyDown,
  };

  return {
    pane,
    width: shownWidth(pane),
    dragging,
    paneRef,
    searchRef,
    handleProps,
    expandToSearch,
  };
}
