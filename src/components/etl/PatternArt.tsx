// A drawing of what each pipeline pattern does, for the ETL Start row
// (2026-12-17): one picture per pattern instead of the same flow on every
// tile. Plain shapes in the theme's colours, as the other Start drawings
// (src/components/list/StartRow.tsx), so they sit in light and dark alike.
import { useId, type ComponentType } from "react";

const LINK = { fill: "none", stroke: "var(--muted-foreground)", strokeOpacity: 0.45 } as const;

/** One messy source fans out to silver rows, gold KPIs and a quarantine. */
function Medallion() {
  return (
    <svg viewBox="0 0 96 64" className="h-full w-full" aria-hidden>
      <path d="M24 32 C 42 32, 44 12, 62 12 M24 32 H 62 M24 32 C 42 32, 44 52, 62 52" {...LINK} />
      <rect x="8" y="25" width="16" height="14" rx="3" className="fill-amber-700/70" />
      <rect x="62" y="6" width="24" height="12" rx="3" className="fill-slate-400/70" />
      <rect x="62" y="26" width="24" height="12" rx="3" className="fill-amber-400" />
      <rect x="62" y="46" width="24" height="12" rx="3" className="fill-destructive/60" />
    </svg>
  );
}

/** Two sources joined in full: what matches, and what is left on either side. */
function Reconciliation() {
  const clip = useId();
  return (
    <svg viewBox="0 0 96 64" className="h-full w-full" aria-hidden>
      <defs>
        <clipPath id={clip}>
          <circle cx="40" cy="32" r="19" />
        </clipPath>
      </defs>
      <circle cx="40" cy="32" r="19" className="fill-amber-400/25 stroke-amber-500/70" />
      <circle cx="56" cy="32" r="19" className="fill-amber-400/25 stroke-amber-500/70" />
      <circle cx="56" cy="32" r="19" clipPath={`url(#${clip})`} className="fill-primary/80" />
      <path d="M44 32 l3 3 l6 -7" fill="none" stroke="var(--primary-foreground)" strokeWidth="2" />
    </svg>
  );
}

/** A dimension's versions over time: each one closed when the next begins. */
function Scd2() {
  return (
    <svg viewBox="0 0 96 64" className="h-full w-full" aria-hidden>
      <path d="M38 8 V 56 M64 8 V 56" {...LINK} strokeDasharray="2 3" />
      <rect x="10" y="14" width="28" height="8" rx="4" className="fill-muted-foreground/35" />
      <rect x="38" y="28" width="26" height="8" rx="4" className="fill-muted-foreground/35" />
      <rect x="64" y="42" width="22" height="8" rx="4" className="fill-primary" />
      <path d="M86 46 l-4 -3 v6 z" className="fill-primary" />
    </svg>
  );
}

/** Rows arriving over time; only those past the last run's mark are loaded. */
function Watermark() {
  const bars = [14, 22, 18, 28, 20, 30, 24, 34, 26, 38];
  return (
    <svg viewBox="0 0 96 64" className="h-full w-full" aria-hidden>
      {bars.map((h, i) => (
        <rect
          key={i}
          x={8 + i * 8}
          y={56 - h}
          width="5"
          height={h}
          rx="1.5"
          className={i >= 7 ? "fill-primary" : "fill-muted-foreground/30"}
        />
      ))}
      <path d="M62 10 V 58" className="stroke-amber-500" strokeWidth="1.5" strokeDasharray="3 2" />
      <path d="M62 8 h9 l-3 3 l3 3 h-9 z" className="fill-amber-500" />
    </svg>
  );
}

/** Two copies of one contact, merged into a single golden record. */
function Dedupe() {
  const card = (x: number, y: number, golden = false) => (
    <g>
      <rect
        x={x}
        y={y}
        width="28"
        height="18"
        rx="3"
        fill="var(--card)"
        className={golden ? "stroke-primary" : "stroke-border"}
        strokeWidth={golden ? 1.5 : 1}
      />
      <circle
        cx={x + 7}
        cy={y + 9}
        r="3.5"
        className={golden ? "fill-primary" : "fill-muted-foreground/40"}
      />
      <rect
        x={x + 13}
        y={y + 5}
        width="11"
        height="2.5"
        rx="1"
        className="fill-muted-foreground/40"
      />
      <rect
        x={x + 13}
        y={y + 10.5}
        width="8"
        height="2.5"
        rx="1"
        className="fill-muted-foreground/30"
      />
    </g>
  );
  return (
    <svg viewBox="0 0 96 64" className="h-full w-full" aria-hidden>
      {card(6, 10)}
      {card(6, 36)}
      <path d="M34 19 C 44 19, 46 32, 56 32 M34 45 C 44 45, 46 32, 56 32" {...LINK} />
      {card(60, 23, true)}
    </svg>
  );
}

/** Clicks on a timeline, grouped into sessions by the gaps between them. */
function Sessions() {
  const groups = [
    { x: 8, w: 22, dots: [13, 19, 25] },
    { x: 36, w: 28, dots: [41, 47, 53, 59] },
    { x: 70, w: 18, dots: [75, 83] },
  ];
  return (
    <svg viewBox="0 0 96 64" className="h-full w-full" aria-hidden>
      {groups.map((g) => (
        <g key={g.x}>
          <rect
            x={g.x}
            y="18"
            width={g.w}
            height="18"
            rx="9"
            className="fill-primary/15 stroke-primary/50"
          />
          {g.dots.map((d) => (
            <circle key={d} cx={d} cy="27" r="2.5" className="fill-primary" />
          ))}
        </g>
      ))}
      <path d="M6 48 H 90" {...LINK} />
      {[8, 20, 32, 44, 56, 68, 80].map((x) => (
        <path key={x} d={`M${x} 46 V 50`} {...LINK} />
      ))}
    </svg>
  );
}

const ART: Record<string, ComponentType> = {
  medallion: Medallion,
  reconciliation: Reconciliation,
  scd2: Scd2,
  watermark: Watermark,
  "fuzzy-dedupe": Dedupe,
  sessionization: Sessions,
};

/** The drawing for one pattern in src/lib/etlTemplates.ts; null for an unknown id. */
export function PatternArt({ id }: { id: string }) {
  const Art = ART[id];
  return Art ? <Art /> : null;
}
