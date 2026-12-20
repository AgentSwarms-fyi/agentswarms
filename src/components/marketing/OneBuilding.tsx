import { useId } from "react";
import { cn } from "@/lib/utils";
import { roundedPath, type Point } from "@/components/marketing/planPath";

// The About page's picture (2026-12-20): why this exists, as five small
// buildings that become one.
//
// Apart, each stands on its own plot with its own door, lock and meter, and
// wires run between them. Together, they share walls: one door, one lock, no
// meters, on ground that is yours. Both are the same five shapes, moved, so
// the change is seen happening. Where they stand together is computed from
// their sizes; nothing is placed by eye against something else.

type Unit = {
  id: string;
  name: string;
  w: number;
  h: number;
  /** Where its top left corner is when it stands alone. */
  apart: [number, number];
  /** Where it is in the one building, in the parts' own measure. */
  x: number;
  y: number;
};

/** The one building's corner, and how much larger it is drawn than its parts. */
const K = 1.36;
const X = 128;
const Y = 118;
const UNITS: Unit[] = [
  { id: "agents", name: "Agents", w: 150, h: 112, apart: [26, 64], x: 0, y: 0 },
  { id: "bi", name: "Dashboards", w: 190, h: 112, apart: [262, 22], x: 150, y: 0 },
  { id: "rag", name: "Documents", w: 120, h: 122, apart: [560, 92], x: 0, y: 112 },
  { id: "gateway", name: "Model gateway", w: 126, h: 122, apart: [80, 330], x: 120, y: 112 },
  { id: "traces", name: "Traces", w: 94, h: 122, apart: [482, 348], x: 246, y: 112 },
];
const WIDE = 340 * K;
const TALL = 234 * K;
/** A point of the building, from the parts' own measure to the drawing's. */
const on = (x: number, y: number): Point => [X + x * K, Y + y * K];

/** The doors between rooms, and the round a question makes through them. */
const DOORS: [Point, Point][] = [
  [on(150, 72), on(150, 94)],
  [on(97, 112), on(117, 112)],
  [on(120, 186), on(120, 208)],
  [on(246, 186), on(246, 208)],
  [on(310, 112), on(334, 112)],
];
/** Where the street door is, along the front. */
const FRONT = 270;
const ROUND = roundedPath(
  [
    [on(FRONT, 0)[0], Y - 74],
    on(FRONT, 83),
    on(107, 83),
    on(107, 197),
    on(322, 197),
    on(322, 83),
    on(FRONT + 18, 83),
  ],
  16,
);

const at = (id: string): [number, number] => {
  const u = UNITS.find((x) => x.id === id)!;
  return [u.apart[0] + u.w / 2, u.apart[1] + u.h / 2];
};
/** The wiring somebody has to keep alive: each pair, bowed a little. */
const WIRES: [string, string, number][] = [
  ["agents", "bi", -40],
  ["agents", "gateway", 46],
  ["agents", "rag", 92],
  ["bi", "rag", -34],
  ["bi", "traces", 60],
  ["gateway", "traces", 54],
  ["rag", "traces", 36],
  ["gateway", "rag", -70],
];
function wire([a, b, bow]: [string, string, number]): string {
  const [x1, y1] = at(a);
  const [x2, y2] = at(b);
  const long = Math.hypot(x2 - x1, y2 - y1);
  const mx = (x1 + x2) / 2 - ((y2 - y1) / long) * bow;
  const my = (y1 + y2) / 2 + ((x2 - x1) / long) * bow;
  return `M${x1} ${y1}Q${mx.toFixed(1)} ${my.toFixed(1)} ${x2} ${y2}`;
}

/** A padlock, its body's top left at 0,0. */
function Lock() {
  return (
    <>
      <path className="one-ink" d="M3.5 7V5a3.5 3.5 0 0 1 7 0v2" />
      <rect className="one-fill" y={7} width={14} height={10} rx={2} />
    </>
  );
}

/** A meter with its needle: each tool bills by its own. */
function Meter() {
  return (
    <>
      <circle className="one-ink" cx={9} cy={9} r={8.5} />
      <path className="one-ink one-needle" d="M9 9 13 4.5" />
    </>
  );
}

export function OneBuilding({ together, className }: { together: boolean; className?: string }) {
  const id = useId();
  return (
    <svg
      viewBox="0 0 720 500"
      className={cn("one-plan", className)}
      data-together={together ? "" : undefined}
      role="img"
      aria-labelledby={`${id}-t`}
    >
      <title id={`${id}-t`}>
        {together
          ? "The five tools as rooms of one building, with one door, one sign-in, standing on your own infrastructure."
          : "Five separate tools, each a building with its own door, lock and meter, and wires running between all of them."}
      </title>

      <g className="one-apart">
        {WIRES.map((w) => (
          <path key={w[0] + w[1]} className="one-wire" d={wire(w)} />
        ))}
      </g>

      {/* The ground it stands on, which is there once there is one building. */}
      <g className="one-shared">
        <rect
          className="one-ground"
          x={X - 44}
          y={Y + TALL}
          width={WIDE + 88}
          height={48}
          rx={10}
        />
        <text className="one-ground-name" x={X + WIDE / 2} y={Y + TALL + 30} textAnchor="middle">
          Your servers, your database, your model keys
        </text>
      </g>

      {UNITS.map((u, i) => (
        <g
          key={u.id}
          className="one-unit"
          style={{
            transform: together
              ? `translate(${on(u.x, u.y).join("px, ")}px) scale(${K})`
              : `translate(${u.apart[0]}px, ${u.apart[1]}px) scale(1)`,
            transitionDelay: `${i * 70}ms`,
          }}
        >
          <rect className="one-room" width={u.w} height={u.h} rx={together ? 2 : 10} />
          <text className="one-name" x={12} y={52}>
            {u.name}
          </text>
          <g className="one-own">
            <g transform="translate(12 12)">
              <Lock />
            </g>
            <g transform={`translate(${u.w - 30} 12)`}>
              <Meter />
            </g>
            <path className="one-door" d={`M${u.w / 2 - 13} ${u.h}h26`} />
          </g>
        </g>
      ))}

      <g className="one-shared">
        <rect className="one-outline" x={X} y={Y} width={WIDE} height={TALL} rx={6} />
        {DOORS.map(([from, to]) => (
          <path key={from.join()} className="one-door" d={`M${from.join(" ")}L${to.join(" ")}`} />
        ))}
        {/* One door to the street, with the one lock beside it. */}
        <path
          className="one-door"
          d={`M${on(FRONT - 14, 0).join(" ")}L${on(FRONT + 14, 0).join(" ")}`}
        />
        <path className="one-walk" d={ROUND} />
        {together
          ? [6, 4.6, 3.6, 2.6, 1.8].map((r, i) => (
              <circle
                key={r}
                className={i ? "sec-packet sec-trail" : "sec-packet"}
                r={r}
                style={{
                  offsetPath: `path("${ROUND}")`,
                  animationDuration: "12s",
                  animationDelay: `${(1.8 + i * 0.08).toFixed(2)}s`,
                }}
              />
            ))
          : null}
        <g transform={`translate(${on(FRONT, 0)[0] + 20} ${Y - 48})`}>
          <Lock />
        </g>
        <text className="one-label" x={on(FRONT, 0)[0] + 43} y={Y - 34}>
          One sign-in
        </text>
      </g>
    </svg>
  );
}
