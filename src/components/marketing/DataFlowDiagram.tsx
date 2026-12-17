import { useId } from "react";
import {
  AppWindow,
  Bot,
  Database,
  FileSpreadsheet,
  Layers,
  LayoutDashboard,
  MessageSquareText,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

// The front page's picture of where a business's data goes (2026-12-17).
//
// Everything is drawn in ONE coordinate system, the viewBox below, boxes and
// lines alike. The picture it replaced placed its boxes in pixels over lines
// drawn in a stretched viewBox, so at most window widths the lines stopped
// short of the boxes or ran under them. Here a line ends where a box's edge
// is by construction, at every size.
//
// Colours come from the theme's custom properties through `style`, which
// takes var() everywhere; presentation attributes are not relied on for it.

const W = 640;
const H = 478;

type Box = {
  x: number;
  y: number;
  w: number;
  h: number;
  icon: LucideIcon;
  title: string;
  sub: string;
  strong?: boolean;
};

const SOURCES: Box[] = [
  {
    x: 0,
    y: 0,
    w: 196,
    h: 62,
    icon: AppWindow,
    title: "Business apps",
    sub: "CRM, billing, support",
  },
  {
    x: 222,
    y: 0,
    w: 196,
    h: 62,
    icon: Database,
    title: "Databases",
    sub: "Postgres, MySQL, Oracle",
  },
  {
    x: 444,
    y: 0,
    w: 196,
    h: 62,
    icon: FileSpreadsheet,
    title: "Files",
    sub: "CSV, Excel, documents",
  },
];

const DATA: Box = {
  x: 20,
  y: 136,
  w: 600,
  h: 70,
  icon: Layers,
  title: "Your data, in one place",
  sub: "Scheduled pipelines · a lakehouse in your own bucket · metrics defined once",
  strong: true,
};

const OUTPUTS: Box[] = [
  {
    x: 20,
    y: 262,
    w: 188,
    h: 70,
    icon: LayoutDashboard,
    title: "Dashboards",
    sub: "Scheduled to inboxes",
  },
  {
    x: 226,
    y: 262,
    w: 188,
    h: 70,
    icon: MessageSquareText,
    title: "AI analyst",
    sub: "Shows the SQL it ran",
  },
  { x: 432, y: 262, w: 188, h: 70, icon: Bot, title: "Agents", sub: "Act after approval" },
];

const MODEL: Box = {
  x: 308,
  y: 414,
  w: 230,
  h: 62,
  icon: Sparkles,
  title: "AI model you choose",
  sub: "Your key, or one you host",
};

const BOUNDARY = { x: 0.75, y: 92, w: W - 1.5, h: 280 };

const centre = (b: Box) => b.x + b.w / 2;

function Node({ b }: { b: Box }) {
  const Icon = b.icon;
  const tile = 28;
  const ty = b.y + (b.h - tile) / 2;
  return (
    <g style={{ filter: "drop-shadow(0 4px 10px rgb(16 24 40 / 0.08))" }}>
      <rect
        x={b.x}
        y={b.y}
        width={b.w}
        height={b.h}
        rx={12}
        style={{
          fill: "var(--card)",
          stroke: b.strong
            ? "color-mix(in oklch, var(--primary) 45%, var(--border))"
            : "var(--border)",
          strokeWidth: 1,
        }}
      />
      <rect
        x={b.x + 12}
        y={ty}
        width={tile}
        height={tile}
        rx={7}
        style={{ fill: "color-mix(in oklch, var(--primary) 12%, transparent)" }}
      />
      <Icon
        x={b.x + 12 + (tile - 16) / 2}
        y={ty + (tile - 16) / 2}
        size={16}
        strokeWidth={2}
        style={{ color: "var(--primary)" }}
        aria-hidden
      />
      <text
        x={b.x + 50}
        y={b.y + b.h / 2 - 3}
        fontSize={13}
        fontWeight={600}
        style={{ fill: "var(--foreground)" }}
      >
        {b.title}
      </text>
      <text
        x={b.x + 50}
        y={b.y + b.h / 2 + 13}
        fontSize={10.5}
        style={{ fill: "var(--muted-foreground)" }}
      >
        {b.sub}
      </text>
    </g>
  );
}

/** A line the data travels along: a quiet base with dashes moving over it. */
function Flow({ x, y1, y2, marker }: { x: number; y1: number; y2: number; marker: string }) {
  const d = `M${x} ${y1} L${x} ${y2}`;
  return (
    <g>
      <path
        d={d}
        markerEnd={`url(#${marker})`}
        style={{
          stroke: "color-mix(in oklch, var(--primary) 40%, transparent)",
          strokeWidth: 1.5,
          fill: "none",
        }}
      />
      <path
        d={d}
        className="hero-animate-flow"
        style={{ stroke: "var(--primary)", strokeWidth: 1.5, fill: "none" }}
      />
    </g>
  );
}

export function DataFlowDiagram({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  const arrow = `df-arrow-${id}`;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className={className}
      role="img"
      aria-labelledby={`df-title-${id} df-desc-${id}`}
      fontFamily="inherit"
    >
      <title id={`df-title-${id}`}>Where your data goes</title>
      <desc id={`df-desc-${id}`}>
        Business apps, databases and files feed your data platform, which runs on your own
        infrastructure with scheduled pipelines, a lakehouse in your own bucket and metrics defined
        once. Dashboards, the AI analyst and agents work from it. Only calls to the AI model you
        choose leave your infrastructure, with your own key, or none at all with a model you host.
      </desc>
      <defs>
        <marker
          id={arrow}
          viewBox="0 0 10 10"
          refX={9}
          refY={5}
          markerWidth={7}
          markerHeight={7}
          orient="auto"
        >
          <path d="M0 1 L9 5 L0 9 z" style={{ fill: "var(--primary)" }} />
        </marker>
      </defs>

      {/* Your infrastructure: everything inside the dashed edge is yours. */}
      <rect
        x={BOUNDARY.x}
        y={BOUNDARY.y}
        width={BOUNDARY.w}
        height={BOUNDARY.h}
        rx={22}
        style={{
          fill: "color-mix(in oklch, var(--primary) 4%, transparent)",
          stroke: "color-mix(in oklch, var(--primary) 45%, var(--border))",
          strokeWidth: 1.25,
          strokeDasharray: "6 5",
        }}
      />
      <text
        x={22}
        y={BOUNDARY.y + 24}
        fontSize={10}
        fontWeight={600}
        letterSpacing="0.12em"
        style={{ fill: "var(--primary)" }}
      >
        RUNS ON YOUR INFRASTRUCTURE
      </text>
      <text
        x={W - 22}
        y={BOUNDARY.y + 24}
        fontSize={10.5}
        textAnchor="end"
        style={{ fill: "var(--muted-foreground)" }}
      >
        Your sign-in, access rules and audit trail
      </text>

      {/* Sources into the data platform, then out to what people use. */}
      {SOURCES.map((s) => (
        <Flow key={s.title} x={centre(s)} y1={s.y + s.h} y2={DATA.y} marker={arrow} />
      ))}
      {OUTPUTS.map((o) => (
        <Flow key={o.title} x={centre(o)} y1={DATA.y + DATA.h} y2={o.y} marker={arrow} />
      ))}

      {/* The one thing that leaves: calls to the model, from the analyst and agents. */}
      {OUTPUTS.slice(1).map((o) => (
        <path
          key={o.title}
          d={`M${centre(o)} ${o.y + o.h} L${centre(o)} ${MODEL.y}`}
          style={{
            stroke: "color-mix(in oklch, var(--muted-foreground) 70%, transparent)",
            strokeWidth: 1.5,
            strokeDasharray: "4 4",
            fill: "none",
          }}
        />
      ))}
      <text x={20} y={MODEL.y + 26} fontSize={10.5} style={{ fill: "var(--muted-foreground)" }}>
        Only model calls leave,
      </text>
      <text x={20} y={MODEL.y + 41} fontSize={10.5} style={{ fill: "var(--muted-foreground)" }}>
        straight to the provider.
      </text>

      {SOURCES.map((s) => (
        <Node key={s.title} b={s} />
      ))}
      <Node b={DATA} />
      {OUTPUTS.map((o) => (
        <Node key={o.title} b={o} />
      ))}
      <Node b={MODEL} />
    </svg>
  );
}
