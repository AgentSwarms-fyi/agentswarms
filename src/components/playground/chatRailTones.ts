// The colours of the chat icons on the folded Agent Chat list (ChatRail).
import { chatTone } from "@/lib/chatSidebarPane";

export type RailTone = { tile: string; on: string; bar: string };

// Written out in full so Tailwind finds every class. One per CHAT_TONE_COUNT
// (tests/unit/chatSidebarPane.test.ts checks the two agree).
export const RAIL_TONES: RailTone[] = [
  {
    tile: "border-violet-500/35 bg-violet-500/10 text-violet-600 hover:bg-violet-500/20 dark:text-violet-400",
    on: "border-violet-500/80 bg-violet-500/20 ring-2 ring-violet-500/25",
    bar: "bg-violet-500",
  },
  {
    tile: "border-orange-500/35 bg-orange-500/10 text-orange-600 hover:bg-orange-500/20 dark:text-orange-400",
    on: "border-orange-500/80 bg-orange-500/20 ring-2 ring-orange-500/25",
    bar: "bg-orange-500",
  },
  {
    tile: "border-emerald-500/35 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400",
    on: "border-emerald-500/80 bg-emerald-500/20 ring-2 ring-emerald-500/25",
    bar: "bg-emerald-500",
  },
  {
    tile: "border-sky-500/35 bg-sky-500/10 text-sky-600 hover:bg-sky-500/20 dark:text-sky-400",
    on: "border-sky-500/80 bg-sky-500/20 ring-2 ring-sky-500/25",
    bar: "bg-sky-500",
  },
  {
    tile: "border-teal-500/35 bg-teal-500/10 text-teal-600 hover:bg-teal-500/20 dark:text-teal-400",
    on: "border-teal-500/80 bg-teal-500/20 ring-2 ring-teal-500/25",
    bar: "bg-teal-500",
  },
  {
    tile: "border-indigo-500/35 bg-indigo-500/10 text-indigo-600 hover:bg-indigo-500/20 dark:text-indigo-400",
    on: "border-indigo-500/80 bg-indigo-500/20 ring-2 ring-indigo-500/25",
    bar: "bg-indigo-500",
  },
  {
    tile: "border-rose-500/35 bg-rose-500/10 text-rose-600 hover:bg-rose-500/20 dark:text-rose-400",
    on: "border-rose-500/80 bg-rose-500/20 ring-2 ring-rose-500/25",
    bar: "bg-rose-500",
  },
  {
    tile: "border-fuchsia-500/35 bg-fuchsia-500/10 text-fuchsia-600 hover:bg-fuchsia-500/20 dark:text-fuchsia-400",
    on: "border-fuchsia-500/80 bg-fuchsia-500/20 ring-2 ring-fuchsia-500/25",
    bar: "bg-fuchsia-500",
  },
  {
    tile: "border-amber-500/35 bg-amber-500/10 text-amber-600 hover:bg-amber-500/20 dark:text-amber-400",
    on: "border-amber-500/80 bg-amber-500/20 ring-2 ring-amber-500/25",
    bar: "bg-amber-500",
  },
  {
    tile: "border-lime-500/35 bg-lime-500/10 text-lime-700 hover:bg-lime-500/20 dark:text-lime-400",
    on: "border-lime-500/80 bg-lime-500/20 ring-2 ring-lime-500/25",
    bar: "bg-lime-500",
  },
  {
    tile: "border-cyan-500/35 bg-cyan-500/10 text-cyan-600 hover:bg-cyan-500/20 dark:text-cyan-400",
    on: "border-cyan-500/80 bg-cyan-500/20 ring-2 ring-cyan-500/25",
    bar: "bg-cyan-500",
  },
  {
    tile: "border-pink-500/35 bg-pink-500/10 text-pink-600 hover:bg-pink-500/20 dark:text-pink-400",
    on: "border-pink-500/80 bg-pink-500/20 ring-2 ring-pink-500/25",
    bar: "bg-pink-500",
  },
];

// A chat whose title cannot be read (its key is gone) is grey, not a colour.
const UNREADABLE: RailTone = {
  tile: "border-border bg-muted/40 text-muted-foreground hover:bg-muted",
  on: "border-muted-foreground/60 bg-muted ring-2 ring-muted-foreground/20",
  bar: "bg-muted-foreground",
};

/** The tone a chat's icon is drawn in. */
export function railTone(chat: { id: string; unreadable?: string | null }): RailTone {
  return chat.unreadable ? UNREADABLE : RAIL_TONES[chatTone(chat.id)]!;
}
