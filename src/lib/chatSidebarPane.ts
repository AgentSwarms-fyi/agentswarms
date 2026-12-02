// How wide the Agent Chat list is on a desktop, and its folded rail.
//
// The list is dragged by its right edge between CHAT_SIDEBAR_MIN and
// CHAT_SIDEBAR_MAX, the bounds the app's own sidebar uses (ui/sidebar.tsx).
// Dragged narrower than CHAT_SIDEBAR_FOLD_AT it folds to a rail of chat
// icons, and dragged out of the rail past that point it opens again. The
// width and the fold are kept per browser, as the inspector's open state is.

export const CHAT_SIDEBAR_DEFAULT = 256;
export const CHAT_SIDEBAR_MIN = 200;
export const CHAT_SIDEBAR_MAX = 400;
/** The folded rail: one 40 px icon with room around it. */
export const CHAT_RAIL_WIDTH = 64;
/** Narrower than this while dragging, the list folds: half way from the rail to the narrowest list. */
export const CHAT_SIDEBAR_FOLD_AT = (CHAT_RAIL_WIDTH + CHAT_SIDEBAR_MIN) / 2;
/** One arrow key press on the edge. */
export const CHAT_SIDEBAR_KEY_STEP = 16;
export const CHAT_SIDEBAR_STORAGE_KEY = "agentswarms.chat_sidebar";

export type ChatPane = {
  /** The open list's width, kept while folded so opening it again restores it. */
  width: number;
  collapsed: boolean;
};

export const DEFAULT_CHAT_PANE: ChatPane = { width: CHAT_SIDEBAR_DEFAULT, collapsed: false };

export function clampChatSidebar(width: number): number {
  if (!Number.isFinite(width)) return CHAT_SIDEBAR_DEFAULT;
  return Math.round(Math.min(CHAT_SIDEBAR_MAX, Math.max(CHAT_SIDEBAR_MIN, width)));
}

/** The width the list takes on screen: the rail's when folded. */
export function shownWidth(pane: ChatPane): number {
  return pane.collapsed ? CHAT_RAIL_WIDTH : pane.width;
}

/** The saved choice, or the default for nothing saved or anything unreadable. */
export function readChatPane(stored: string | null | undefined): ChatPane {
  if (!stored) return DEFAULT_CHAT_PANE;
  try {
    const v = JSON.parse(stored) as { width?: unknown; collapsed?: unknown } | null;
    if (!v || typeof v !== "object") return DEFAULT_CHAT_PANE;
    return {
      width: typeof v.width === "number" ? clampChatSidebar(v.width) : CHAT_SIDEBAR_DEFAULT,
      collapsed: v.collapsed === true,
    };
  } catch {
    return DEFAULT_CHAT_PANE;
  }
}

export function writeChatPane(pane: ChatPane): string {
  return JSON.stringify({ width: pane.width, collapsed: pane.collapsed });
}

/** Where a drag that started at `start` leaves the list, `dx` pixels later. */
export function dragChatPane(start: ChatPane, dx: number): ChatPane {
  const raw = shownWidth(start) + dx;
  if (raw < CHAT_SIDEBAR_FOLD_AT) return { width: start.width, collapsed: true };
  return { width: clampChatSidebar(raw), collapsed: false };
}

/**
 * A key on the focused edge, as a window splitter takes it: arrows resize
 * (Left at the narrowest folds, Right on the rail opens), Home folds, End is
 * the widest, Enter folds or opens. Null for a key it does not use.
 */
export function keyChatPane(pane: ChatPane, key: string): ChatPane | null {
  switch (key) {
    case "ArrowLeft":
      if (pane.collapsed) return null;
      if (pane.width <= CHAT_SIDEBAR_MIN) return { ...pane, collapsed: true };
      return { ...pane, width: clampChatSidebar(pane.width - CHAT_SIDEBAR_KEY_STEP) };
    case "ArrowRight":
      if (pane.collapsed) return { ...pane, collapsed: false };
      return { ...pane, width: clampChatSidebar(pane.width + CHAT_SIDEBAR_KEY_STEP) };
    case "Home":
      return pane.collapsed ? null : { ...pane, collapsed: true };
    case "End":
      return { width: CHAT_SIDEBAR_MAX, collapsed: false };
    case "Enter":
      return { ...pane, collapsed: !pane.collapsed };
    default:
      return null;
  }
}

/** How many colours the rail's chat icons come in. */
export const CHAT_TONE_COUNT = 12;

/**
 * A chat's colour on the rail, from its id: the same chat keeps its colour
 * as the list reorders, and neighbours mostly differ. Every chat has the same
 * icon, so the colour is what tells them apart at a glance.
 */
export function chatTone(id: string): number {
  // FNV-1a, 32-bit.
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % CHAT_TONE_COUNT;
}
