// The colours of the app sidebar: every page's icon sits in a tile of its own
// colour, and every group's heading has a dot in its first page's colour.
//
// A page's colour is its place in the menu, round the twelve: pages next to
// each other never share one, and one page keeps its colour as long as the
// pages above it stay where they are. The Admin group comes last, so showing
// it to a superadmin moves nobody else's colour.
import type { NavGroup } from "@/lib/appNav";

export type NavTone = {
  /** The icon's tile, at rest. */
  tile: string;
  /** The tile of the page you are on. */
  on: string;
  /** The bar at the rail's edge beside the page you are on, and the group's dot. */
  mark: string;
};

// Written out in full so Tailwind finds every class.
export const NAV_TONES: NavTone[] = [
  {
    tile: "border-violet-500/30 bg-violet-500/10 text-violet-600 dark:text-violet-400",
    on: "border-violet-500/70 bg-violet-500/20",
    mark: "bg-violet-500",
  },
  {
    tile: "border-orange-500/30 bg-orange-500/10 text-orange-600 dark:text-orange-400",
    on: "border-orange-500/70 bg-orange-500/20",
    mark: "bg-orange-500",
  },
  {
    tile: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    on: "border-emerald-500/70 bg-emerald-500/20",
    mark: "bg-emerald-500",
  },
  {
    tile: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400",
    on: "border-sky-500/70 bg-sky-500/20",
    mark: "bg-sky-500",
  },
  {
    tile: "border-teal-500/30 bg-teal-500/10 text-teal-600 dark:text-teal-400",
    on: "border-teal-500/70 bg-teal-500/20",
    mark: "bg-teal-500",
  },
  {
    tile: "border-indigo-500/30 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
    on: "border-indigo-500/70 bg-indigo-500/20",
    mark: "bg-indigo-500",
  },
  {
    tile: "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
    on: "border-rose-500/70 bg-rose-500/20",
    mark: "bg-rose-500",
  },
  {
    tile: "border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-600 dark:text-fuchsia-400",
    on: "border-fuchsia-500/70 bg-fuchsia-500/20",
    mark: "bg-fuchsia-500",
  },
  {
    tile: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
    on: "border-amber-500/70 bg-amber-500/20",
    mark: "bg-amber-500",
  },
  {
    tile: "border-lime-500/30 bg-lime-500/10 text-lime-700 dark:text-lime-400",
    on: "border-lime-500/70 bg-lime-500/20",
    mark: "bg-lime-500",
  },
  {
    tile: "border-cyan-500/30 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400",
    on: "border-cyan-500/70 bg-cyan-500/20",
    mark: "bg-cyan-500",
  },
  {
    tile: "border-pink-500/30 bg-pink-500/10 text-pink-600 dark:text-pink-400",
    on: "border-pink-500/70 bg-pink-500/20",
    mark: "bg-pink-500",
  },
];

/** Each page's colour, by url, from its place in the menu. */
export function navTones(groups: NavGroup[]): Map<string, NavTone> {
  const tones = new Map<string, NavTone>();
  let i = 0;
  for (const group of groups) {
    for (const item of group.items) {
      tones.set(item.url, NAV_TONES[i % NAV_TONES.length]!);
      i++;
    }
  }
  return tones;
}
