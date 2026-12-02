// The Agent Chat list: a search over the titles, and the chats grouped by when
// each was last used (Today, Yesterday, Previous 7 days, Previous 30 days,
// then one group per month), newest first.
//
// "Last used" is the conversation's updated_at. The server moves it when a
// message is saved (chatHistory.functions saveMessage) and the database moves
// it on every update of the row, a rename included. The page moves its own
// copy the same way (markChatUsed), so the list does not jump on a reload.
import { format } from "date-fns";

export type ListedChat = {
  id: string;
  title: string;
  updated_at?: string | null;
  created_at?: string | null;
};

export type ChatGroup<T> = { label: string; chats: T[] };

/** Longest search kept: a title is at most 80 characters. */
export const CHAT_SEARCH_MAX = 100;

const DAY_MS = 86_400_000;

function searchWords(query: string): string[] {
  return query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
}

/** Every word of the search is somewhere in the title, in any order or case. */
export function matchesChatSearch(title: string, query: string): boolean {
  const t = title.toLocaleLowerCase();
  return searchWords(query).every((w) => t.includes(w));
}

/** The chats whose title matches; all of them for an empty search. */
export function searchChats<T extends ListedChat>(chats: T[], query: string): T[] {
  if (searchWords(query).length === 0) return chats;
  return chats.filter((c) => matchesChatSearch(c.title, query));
}

/** When the chat was last used, in ms; NaN when it carries no readable time. */
export function lastUsedAt(chat: ListedChat): number {
  return Date.parse(chat.updated_at || chat.created_at || "");
}

function startOfDay(t: number): number {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * The group a time falls in, by calendar days on this device's clock: a chat
 * from 23:50 last night is Yesterday at 00:10, not Today. Rounding keeps a day
 * with a clock change (23 or 25 hours) one day.
 */
export function chatGroupLabel(t: number, now: Date = new Date()): string {
  if (Number.isNaN(t)) return "Older";
  const days = Math.round((startOfDay(now.getTime()) - startOfDay(t)) / DAY_MS);
  // A time a little ahead of this device's clock is still today.
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days <= 7) return "Previous 7 days";
  if (days <= 30) return "Previous 30 days";
  return format(t, "MMMM yyyy");
}

/** The chats newest first, in their groups; a chat with no readable time last. */
export function groupChatsByDate<T extends ListedChat>(
  chats: T[],
  now: Date = new Date(),
): ChatGroup<T>[] {
  // Array sort is stable, so chats used at the same time keep the server's order.
  const sorted = chats
    .map((chat) => ({ chat, t: lastUsedAt(chat) }))
    .sort((a, b) => {
      const an = Number.isNaN(a.t);
      const bn = Number.isNaN(b.t);
      if (an !== bn) return an ? 1 : -1;
      return an ? 0 : b.t - a.t;
    });
  const groups: ChatGroup<T>[] = [];
  for (const { chat, t } of sorted) {
    const label = chatGroupLabel(t, now);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.chats.push(chat);
    else groups.push({ label, chats: [chat] });
  }
  return groups;
}

/** The list after a chat was used at `at`: its time moves, and so does it, to the top. */
export function markChatUsed<T extends ListedChat>(chats: T[], id: string, at: string): T[] {
  const i = chats.findIndex((c) => c.id === id);
  if (i < 0) return chats;
  return [{ ...chats[i], updated_at: at }, ...chats.slice(0, i), ...chats.slice(i + 1)];
}
