import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { progress, roundedPath, type Point } from "@/components/marketing/planPath";
import { ROOM_NAMES } from "@/components/marketing/planRooms";

// The front page's drawing (2026-12-20): the platform as the ground floor of a
// building, and one number walking through it. It comes in from the systems
// the business already runs, is kept in the lakehouse, given its meaning,
// put on a dashboard, picked up by an agent, read by a person, and sent.
//
// Walls, doors and the walk are one set of coordinates: a door is a gap in a
// wall where the walk crosses it, so the number always goes through the doors.

const DOOR = 19;
/** The building's walls, and the walls between its rooms. */
const L = 104;
const T = 64;
const R = 664;
const B = 506;
const V1 = 290;
const V2 = 464;
const H = 296;

/**
 * Where the walk goes, corner by corner. `stop` marks the six places it rests:
 * on straight stretches, so the pieces between them keep their rounded corners.
 */
const WALK: { p: Point; stop?: number }[] = [
  { p: [6, 404] },
  { p: [L, 404], stop: 0 },
  { p: [196, 404] },
  { p: [196, 276], stop: 1 },
  { p: [196, 152] },
  { p: [376, 152] },
  { p: [376, 190], stop: 2 },
  { p: [376, 228] },
  { p: [520, 228], stop: 3 },
  { p: [610, 228] },
  { p: [610, 372], stop: 4 },
  { p: [610, 452] },
  { p: [424, 452], stop: 5 },
  { p: [376, 452] },
  { p: [376, B] },
  { p: [376, 566] },
];
const POINTS = WALK.map((w) => w.p);
const FAR = progress(POINTS);
/** The walk in pieces, each ending where one of the steps stops. */
const STOPS = WALK.flatMap((w, i) => (w.stop === undefined ? [] : [i]));
const PIECES = STOPS.map((end, k) =>
  roundedPath(POINTS.slice(k ? STOPS[k - 1] : 0, end + 1), 15),
).concat(roundedPath(POINTS.slice(STOPS[STOPS.length - 1]), 15));

/** Where each room's name is written; the first stop is outside. */
const NAMED: (Point | null)[] = [
  null,
  [L + 14, T + 26],
  [V1 + 14, T + 26],
  [V2 + 14, T + 26],
  [V2 + 14, H + 26],
  [V1 + 14, H + 26],
];
const FLOOR: (readonly [number, number, number, number] | null)[] = [
  null,
  [L, T, V1 - L, B - T],
  [V1, T, V2 - V1, H - T],
  [V2, T, R - V2, H - T],
  [V2, H, R - V2, B - H],
  [V1, H, V2 - V1, B - H],
];

/** What stands in each room, drawn as a plan draws furniture. */
function Furniture() {
  const bars = [26, 44, 34, 58, 48, 70];
  return (
    <g className="gp-furniture">
      {/* Outside, the systems a business already has. */}
      {["CRM", "Billing", "Files"].map((t, i) => (
        <g key={t} transform={`translate(0 ${i * 34 + 448})`}>
          <rect width={76} height={26} rx={6} />
          <text x={38} y={17.5} textAnchor="middle">
            {t}
          </text>
        </g>
      ))}
      <path d="M38 440V404" />
      {/* Lakehouse: shelves of tables. */}
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(${L + 22} ${206 + i * 52})`}>
          <rect width={48} height={38} rx={4} />
          <path d="M0 12H48M0 25H48M17 12V38" />
        </g>
      ))}
      {/* Shared metrics: the one definition, on the one ruler. */}
      <g transform={`translate(${V1 + 16} 196)`}>
        <rect width={80} height={26} rx={5} />
        <text x={40} y={18} textAnchor="middle">
          revenue
        </text>
        <path d="M0 42H80M0 42V52M13.3 42V47M26.6 42V52M40 42V47M53.3 42V52M66.6 42V47M80 42V52" />
      </g>
      {/* Dashboards: a chart on the wall. */}
      <g transform={`translate(${V2 + 20} 178)`}>
        {bars.map((h, i) => (
          <rect
            key={i}
            className="gp-bar"
            x={i * 13}
            y={-h * 0.72}
            width={8}
            height={h * 0.72}
            rx={1.5}
          />
        ))}
      </g>
      {/* Agents: three desks that talk to each other. */}
      <g transform={`translate(${V2 + 26} 340)`}>
        <path d="M10 10 44 40M10 70 44 40" />
        <circle cx={10} cy={10} r={9} />
        <circle cx={10} cy={70} r={9} />
        <circle cx={44} cy={40} r={9} />
      </g>
      {/* Approval: a person at a desk, and the form. */}
      <g transform={`translate(${V1 + 20} 346)`}>
        <circle cx={17} cy={8} r={8} />
        <path d="M2 34a15 15 0 0 1 30 0" />
        <rect x={54} y={2} width={28} height={34} rx={4} />
        <path d="m61 20 5 5 9-11" />
      </g>
      {/* Outside again: the inbox it was for. */}
      <g transform="translate(344 576)">
        <rect width={64} height={38} rx={5} />
        <path d="m2 4 30 20L62 4" />
      </g>
    </g>
  );
}

/** A wall from one point to the other, open at each door along it. */
function Wall({
  from,
  to,
  doors,
  outer,
}: {
  from: Point;
  to: Point;
  doors: number[];
  outer?: boolean;
}) {
  const across = from[1] === to[1];
  const [a, b] = across ? [from[0], to[0]] : [from[1], to[1]];
  const cuts = [...doors].sort((x, y) => x - y);
  let d = "";
  let at = a;
  for (const c of [...cuts, null]) {
    const end = c === null ? b : c - DOOR;
    d += across ? `M${at} ${from[1]}H${end}` : `M${from[0]} ${at}V${end}`;
    if (c !== null) at = c + DOOR;
  }
  return <path className={outer ? "gp-wall gp-outer" : "gp-wall"} d={d} />;
}

/**
 * The floor. With no `active`, the number walks the whole way over and over;
 * with one, it stands in that step's room and the rooms behind it stay lit.
 */
export function GroundPlan({
  active,
  className,
  children,
}: {
  active?: number;
  className?: string;
  children?: ReactNode;
}) {
  const id = useId();
  const walking = active === undefined;
  const route = roundedPath(POINTS, 15);
  return (
    <svg
      viewBox="0 0 720 624"
      className={cn("sec-plan gp", className)}
      role="img"
      aria-labelledby={`${id}-t`}
    >
      <title id={`${id}-t`}>
        A floor plan of your installation. A number comes in from your own systems, and passes
        through the lakehouse, the shared metrics, a dashboard, an agent and a person&apos;s
        approval before it leaves for an inbox.
      </title>
      {FLOOR.map((f, k) =>
        f ? (
          <rect
            key={k}
            className="gp-floor"
            x={f[0]}
            y={f[1]}
            width={f[2]}
            height={f[3]}
            data-lit={!walking && k <= active ? "" : undefined}
            data-here={k === active ? "" : undefined}
            data-walked={walking ? "" : undefined}
            style={
              walking
                ? { animationDelay: `${(FAR[STOPS[k]] * 0.9 * 18 - 1).toFixed(2)}s` }
                : undefined
            }
          />
        ) : null,
      )}
      <Furniture />
      <Wall outer from={[L, T]} to={[R, T]} doors={[]} />
      <Wall outer from={[R, T]} to={[R, B]} doors={[]} />
      <Wall outer from={[L, B]} to={[R, B]} doors={[376]} />
      <Wall outer from={[L, T]} to={[L, B]} doors={[404]} />
      <Wall from={[V1, T]} to={[V1, B]} doors={[152]} />
      <Wall from={[V2, T]} to={[V2, B]} doors={[228, 452]} />
      <Wall from={[V1, H]} to={[R, H]} doors={[610]} />
      {NAMED.map((at, k) =>
        at ? (
          <text
            key={ROOM_NAMES[k]}
            className="gp-name"
            x={at[0]}
            y={at[1]}
            data-here={k === active ? "" : undefined}
          >
            {ROOM_NAMES[k]}
          </text>
        ) : null,
      )}
      <text className="gp-outside" x={L} y={T - 18}>
        Your infrastructure
      </text>
      {PIECES.map((d, k) => (
        <path
          key={d}
          className="sec-route"
          d={d}
          pathLength={1}
          data-on={walking || k <= active || (active === 5 && k === 6) ? "" : undefined}
        />
      ))}
      {walking ? (
        [6.5, 5, 4.2, 3.4, 2.6, 1.8].map((r, i) => (
          <circle
            key={r}
            className={i ? "sec-packet sec-trail" : "sec-packet"}
            r={r}
            style={{ offsetPath: `path("${route}")`, animationDelay: `${(i * 0.09).toFixed(2)}s` }}
          />
        ))
      ) : (
        <g transform={`translate(${POINTS[STOPS[active]].join(" ")})`}>
          <circle key={active} className="sec-ping" r={7} />
          <circle className="sec-stand" r={7} />
        </g>
      )}
      {children}
    </svg>
  );
}
