import { useId } from "react";
import { BOUNDARIES } from "@/lib/securityPage";
import { cn } from "@/lib/utils";

// The security page's picture: a floor plan (2026-12-20).
//
// Six walls, one inside the other, each with a single door, and the data in
// the middle. The doors are a quarter turn apart, so a request cannot go
// straight in: it walks the corridor to the next door, which is what the six
// checks do to it. Everything is computed from the wall sizes below, so the
// path goes through the doors by construction and not by eye.

const SIZE = 640;
const C = SIZE / 2;
/** Half the side of each wall, outermost first. */
const WALLS = [276, 233, 190, 147, 104, 61];
const GAP = (WALLS[0] - WALLS[1]) / 2;
const DOOR = 17;
const CORE = { w: 34, h: 16 };

/** A point drawn for a door at the top, turned to door `k`'s side. */
function at(k: number, x: number, y: number): string {
  const [rx, ry] = [
    [x, y],
    [-y, x],
    [-x, -y],
    [y, -x],
  ][k % 4];
  return `${+(C + rx).toFixed(1)} ${+(C + ry).toFixed(1)}`;
}

function wall(k: number): string {
  const h = WALLS[k];
  const r = Math.min(22, h / 3);
  const p = (x: number, y: number) => at(k, x, y);
  return [
    `M${p(DOOR, -h)}L${p(h - r, -h)}Q${p(h, -h)} ${p(h, -h + r)}`,
    `L${p(h, h - r)}Q${p(h, h)} ${p(h - r, h)}`,
    `L${p(-h + r, h)}Q${p(-h, h)} ${p(-h, h - r)}`,
    `L${p(-h, -h + r)}Q${p(-h, -h)} ${p(-h + r, -h)}L${p(-DOOR, -h)}`,
  ].join("");
}

/** The walk from door `k` round its corridor to the next door. */
function corridor(k: number, from: "M" | "L"): string {
  const h = WALLS[k];
  const c = h - GAP;
  const r = 13;
  const p = (x: number, y: number) => at(k, x, y);
  return [
    `${from}${p(0, -h)}L${p(0, -c - r)}Q${p(0, -c)} ${p(r, -c)}`,
    `L${p(c - r, -c)}Q${p(c, -c)} ${p(c, -c + r)}`,
    `L${p(c, -r)}Q${p(c, 0)} ${p(c - r, 0)}L${p(WALLS[k + 1], 0)}`,
  ].join("");
}

const LAST = WALLS.length - 1;
/** The route in pieces: up to the first door, then door to door, then in. */
const LEGS: string[] = [
  `M${at(0, 0, -C)}L${at(0, 0, -WALLS[0])}`,
  ...WALLS.slice(0, LAST).map((_, k) => corridor(k, "M")),
  `M${at(LAST, 0, -WALLS[LAST])}L${at(LAST, 0, -(LAST % 2 ? CORE.w : CORE.h))}`,
];
const ROUTE = [
  `M${at(0, 0, -C)}L${at(0, 0, -WALLS[0])}`,
  ...WALLS.slice(0, LAST).map((_, k) => corridor(k, "L")),
  `L${at(LAST, 0, -(LAST % 2 ? CORE.w : CORE.h))}`,
].join("");

/** When the walking request is at each door, as a share of its round. */
const WALK = 0.9;
const PASS: number[] = (() => {
  const legs = [C - WALLS[0], ...WALLS.slice(0, LAST).map((h) => 2 * h), WALLS[LAST] - CORE.w];
  const whole = legs.reduce((a, b) => a + b, 0);
  let gone = 0;
  return WALLS.map((_, k) => +(((gone += legs[k]) / whole) * WALK).toFixed(4));
})();
const ROUND = 18;
/** The request and what trails behind it. */
const TRAIL = [6.5, 5, 4.2, 3.4, 2.6, 1.8];

/**
 * The plan. With no `active`, the whole route is drawn and a request walks it
 * over and over; with one, the request stands at that door.
 */
export function SecurityPlan({ active, className }: { active?: number; className?: string }) {
  const id = useId();
  const walking = active === undefined;
  const reached = (leg: number) =>
    walking || leg <= active || (active === LAST && leg === LAST + 1);
  return (
    <svg
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      className={cn("sec-plan", className)}
      role="img"
      aria-labelledby={`${id}-t`}
    >
      <title id={`${id}-t`}>
        {`A floor plan of six walls around your data, each with one door: ${BOUNDARIES.join(", ")}. A request goes through each door on its way to the middle.`}
      </title>
      {WALLS.map((h, k) => (
        <rect
          key={h}
          className="sec-floor"
          x={C - h}
          y={C - h}
          width={h * 2}
          height={h * 2}
          rx={Math.min(22, h / 3)}
          data-lit={!walking && k <= active ? "" : undefined}
        />
      ))}
      {LEGS.map((d, k) => (
        <path
          key={d}
          className="sec-route"
          d={d}
          pathLength={1}
          data-on={reached(k) ? "" : undefined}
        />
      ))}
      {WALLS.map((h, k) => (
        <g key={h} data-here={k === active ? "" : undefined} className="sec-ring">
          <path
            className="sec-wall"
            d={wall(k)}
            data-passed={!walking && k < active ? "" : undefined}
            data-walked={walking ? "" : undefined}
            style={walking ? { animationDelay: `${(PASS[k] * ROUND).toFixed(2)}s` } : undefined}
          />
          <text
            className="sec-name"
            x={k === LAST ? C : C - h + Math.min(22, h / 3) - 4}
            y={k === LAST ? C + h - 13 : C - h + 17}
            textAnchor={k === LAST ? "middle" : "start"}
          >
            {BOUNDARIES[k]}
          </text>
        </g>
      ))}
      <rect
        className="sec-core"
        x={C - CORE.w}
        y={C - CORE.h}
        width={CORE.w * 2}
        height={CORE.h * 2}
        rx={9}
      />
      <text className="sec-core-name" x={C} y={C + 4.5} textAnchor="middle">
        Your data
      </text>
      {walking ? (
        TRAIL.map((r, i) => (
          <circle
            key={r}
            className={i ? "sec-packet sec-trail" : "sec-packet"}
            r={r}
            style={{ offsetPath: `path("${ROUTE}")`, animationDelay: `${(i * 0.09).toFixed(2)}s` }}
          />
        ))
      ) : (
        <g transform={`translate(${at(active, 0, -WALLS[active])})`}>
          <circle key={active} className="sec-ping" r={7} />
          <circle className="sec-stand" r={7} />
        </g>
      )}
    </svg>
  );
}
