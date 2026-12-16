// What each kind of step looks like.
//
// Colour is doing real work here, not decoration. A graph of fifteen possible
// step types is unreadable in one grey; giving each family its own hue means
// "the data steps are green, the control flow is purple" is legible at a
// glance, before you have read a single label. The families are the same ones
// the palette groups by, so the canvas and the picker teach each other.
import {
  ArrowBigUpDash,
  Bell,
  Blocks,
  Boxes,
  Brain,
  Braces,
  CheckSquare,
  Database,
  GitBranch,
  Globe,
  HeartPulse,
  LayoutDashboard,
  Network,
  NotebookPen,
  Rocket,
  Timer,
  Wand2,
  Waypoints,
  Workflow as WorkflowIcon,
  type LucideIcon,
} from "lucide-react";

import type { WorkflowNodeKind } from "@/lib/workflows";

export type KindStyle = {
  icon: LucideIcon;
  /** Border on the canvas node. */
  ring: string;
  /** The icon's own chip. */
  chip: string;
  /** The palette button, tinted so a family reads as one. */
  tile: string;
  /** One line saying what it does, shown in the palette. */
  blurb: string;
};

export const KIND_STYLE: Record<WorkflowNodeKind, KindStyle> = {
  pipeline: {
    icon: Waypoints,
    ring: "border-emerald-500/60",
    chip: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    tile: "border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300",
    blurb: "Run one of your ETL pipelines",
  },
  sql_models: {
    icon: Blocks,
    ring: "border-sky-500/60",
    chip: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
    tile: "border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300",
    blurb: "Build models, in dependency order",
  },
  sql: {
    icon: Database,
    ring: "border-cyan-500/60",
    chip: "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400",
    tile: "border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-700 dark:text-cyan-300",
    blurb: "One statement on the lakehouse",
  },
  prep_flow: {
    icon: Wand2,
    ring: "border-teal-500/60",
    chip: "bg-teal-500/15 text-teal-600 dark:text-teal-400",
    tile: "border-teal-500/40 bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300",
    blurb: "Refresh a data-prep flow",
  },
  ml_schedule: {
    icon: Brain,
    ring: "border-violet-500/60",
    chip: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
    tile: "border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 text-violet-700 dark:text-violet-300",
    blurb: "Retrain, or predict a batch",
  },
  ml_promote: {
    icon: ArrowBigUpDash,
    ring: "border-blue-500/60",
    chip: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
    tile: "border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-700 dark:text-blue-300",
    blurb: "Put the newest version in production",
  },
  ml_deploy: {
    icon: Rocket,
    ring: "border-green-500/60",
    chip: "bg-green-500/15 text-green-600 dark:text-green-400",
    tile: "border-green-500/40 bg-green-500/10 hover:bg-green-500/20 text-green-700 dark:text-green-300",
    blurb: "Serve it, or try it on some traffic",
  },
  notebook: {
    icon: NotebookPen,
    ring: "border-amber-500/60",
    chip: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
    tile: "border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300",
    blurb: "Run a notebook in a sandbox",
  },
  swarm: {
    icon: Network,
    ring: "border-fuchsia-500/60",
    chip: "bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-400",
    tile: "border-fuchsia-500/40 bg-fuchsia-500/10 hover:bg-fuchsia-500/20 text-fuchsia-700 dark:text-fuchsia-300",
    blurb: "Run one of your agent swarms",
  },
  dashboard_refresh: {
    icon: LayoutDashboard,
    ring: "border-indigo-500/60",
    chip: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400",
    tile: "border-indigo-500/40 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300",
    blurb: "Refresh a dashboard snapshot",
  },
  data_monitor: {
    icon: HeartPulse,
    ring: "border-rose-500/60",
    chip: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
    tile: "border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300",
    blurb: "Stop if the data is wrong",
  },
  http: {
    icon: Globe,
    ring: "border-orange-500/60",
    chip: "bg-orange-500/15 text-orange-600 dark:text-orange-400",
    tile: "border-orange-500/40 bg-orange-500/10 hover:bg-orange-500/20 text-orange-700 dark:text-orange-300",
    blurb: "Call somebody else's API",
  },
  kubeflow_run: {
    icon: Boxes,
    ring: "border-teal-500/60",
    chip: "bg-teal-500/15 text-teal-600 dark:text-teal-400",
    tile: "border-teal-500/40 bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300",
    blurb: "Run a pipeline on your Kubeflow",
  },
  notify: {
    icon: Bell,
    ring: "border-yellow-500/60",
    chip: "bg-yellow-500/15 text-yellow-600 dark:text-yellow-400",
    tile: "border-yellow-500/40 bg-yellow-500/10 hover:bg-yellow-500/20 text-yellow-700 dark:text-yellow-300",
    blurb: "Tell someone it happened",
  },
  condition: {
    icon: GitBranch,
    ring: "border-purple-500/60",
    chip: "bg-purple-500/15 text-purple-600 dark:text-purple-400",
    tile: "border-purple-500/40 bg-purple-500/10 hover:bg-purple-500/20 text-purple-700 dark:text-purple-300",
    blurb: "Branch on a parameter",
  },
  wait: {
    icon: Timer,
    ring: "border-slate-400/60",
    chip: "bg-slate-500/15 text-slate-600 dark:text-slate-300",
    tile: "border-slate-400/40 bg-slate-500/10 hover:bg-slate-500/20 text-slate-700 dark:text-slate-300",
    blurb: "Pause before carrying on",
  },
  approval: {
    icon: CheckSquare,
    ring: "border-pink-500/60",
    chip: "bg-pink-500/15 text-pink-600 dark:text-pink-400",
    tile: "border-pink-500/40 bg-pink-500/10 hover:bg-pink-500/20 text-pink-700 dark:text-pink-300",
    blurb: "Wait for a person to say yes",
  },
  sub_workflow: {
    icon: WorkflowIcon,
    ring: "border-lime-500/60",
    chip: "bg-lime-500/15 text-lime-600 dark:text-lime-400",
    tile: "border-lime-500/40 bg-lime-500/10 hover:bg-lime-500/20 text-lime-700 dark:text-lime-300",
    blurb: "Run another workflow whole",
  },
};

/** The palette's groups, in the order somebody builds a graph. */
export const KIND_GROUPS: { label: string; hint: string; kinds: WorkflowNodeKind[] }[] = [
  {
    label: "Move and shape data",
    hint: "The work that produces tables",
    kinds: ["pipeline", "sql_models", "sql", "prep_flow"],
  },
  {
    label: "Models and agents",
    hint: "What runs on top of those tables",
    kinds: ["ml_schedule", "ml_promote", "ml_deploy", "kubeflow_run", "notebook", "swarm"],
  },
  {
    label: "Publish and check",
    hint: "What people and systems see",
    kinds: ["dashboard_refresh", "data_monitor", "notify", "http"],
  },
  {
    label: "Control flow",
    hint: "Shape the run itself",
    kinds: ["condition", "wait", "approval", "sub_workflow"],
  },
];

/**
 * Where the work a step started keeps its own logs.
 *
 * A workflow step is a remote control, not the machine: when `SQL models`
 * fails, the reason is in the model build's log, not in the orchestrator. The
 * run view records the id it started, and this turns that id into somewhere to
 * go — without it, a failed step is a dead end with a UUID on it.
 *
 * Only two subsystems have a per-run page today, so the rest link to the page
 * that owns the run and the id is shown beside it to correlate against. That
 * is honest about the platform rather than inventing routes that 404.
 */
export function stepRunLink(
  kind: WorkflowNodeKind,
  targetRunId: string | null | undefined,
  output?: Record<string, unknown> | null,
): { href: string; label: string; external?: true } | null {
  // "detached" is the sentinel for work that settles its own step and never
  // had a run row to point at.
  if (!targetRunId || targetRunId === "detached") return null;
  switch (kind) {
    case "kubeflow_run": {
      // The run's own page on the team's Kubeflow (R540), from the address
      // the server built; anything but http(s) is not a link.
      const url = typeof output?.url === "string" ? output.url : "";
      return /^https?:\/\//i.test(url)
        ? { href: url, label: "Open in Kubeflow", external: true }
        : null;
    }
    case "swarm":
      // The one true deep link: a swarm run has its own observability page.
      return { href: `/analytics/observability/${targetRunId}`, label: "Trace" };
    case "pipeline":
      return { href: "/etl", label: "Logs" };
    case "sql_models":
      return { href: "/sql-models", label: "Logs" };
    case "ml_schedule":
      return { href: "/ml", label: "Logs" };
    case "notebook":
      // The run view opens a notebook run's own logs in place
      // (NotebookRunLogs.tsx); a link to /notebooks showed none of them.
      return null;
    case "sub_workflow":
      return { href: "/workflows", label: "Run" };
    default:
      return null;
  }
}

export { Braces };
