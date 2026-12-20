import { useId } from "react";
import { cn } from "@/lib/utils";
import { roundedPath, type Point } from "@/components/marketing/planPath";
import type { Event, Part } from "@/lib/architecturePage";

// The architecture page's drawing (2026-12-20): the highly available design,
// as two of the same building behind one gate, with a database and its standby
// below and one bucket under both.
//
// It is drawn to be broken. `event` takes a machine or a zone away, or ships a
// release, and the requests take the ways that are left. `focus` lights one
// part, for the walk through them. Both buildings come from one function, so
// they cannot differ.

const GATE = { x: 60, y: 92, w: 640, h: 34 };
const A = 60;
const B = 400;
const WIDE = 300;
const TOP = 172;
const APP = 74;
const MID = 92;
const API = 70;
const FOOT = TOP + APP + MID + API;
/** The corridor down each building, which the requests take. */
const HALL = 140;
const DB = { y: 458, h: 54, w: 176 };
const STORE = { y: 556, h: 44 };

const way = (points: Point[]) => roundedPath(points, 16);
const down = (zone: number): Point[] => [
  [380, 14],
  [380, GATE.y + GATE.h / 2],
  [zone + HALL, GATE.y + GATE.h / 2],
];
/** From the gate through zone A to the database. */
const VIA_A = way([...down(A), [A + HALL, DB.y]]);
/** Through zone B, and across to the database in A. */
const VIA_B = way([...down(B), [B + HALL, FOOT + 25], [A + HALL, FOOT + 25], [A + HALL, DB.y]]);
/** Through zone B to the standby, once it is the database. */
const ONLY_B = way([...down(B), [B + HALL, DB.y]]);

function Requests({ d, delay }: { d: string; delay: number }) {
  return (
    <>
      <path className="zp-way" d={d} />
      {[0, 1].map((n) =>
        [5.5, 4.2, 3.2, 2.2].map((r, i) => (
          <circle
            key={`${n}-${r}`}
            className={i ? "sec-packet sec-trail" : "sec-packet"}
            r={r}
            style={{
              offsetPath: `path("${d}")`,
              animationDuration: "6s",
              animationDelay: `${(delay + n * 3 + i * 0.06).toFixed(2)}s`,
            }}
          />
        )),
      )}
    </>
  );
}

/** One zone's building. `x` is its left wall; nothing else differs. */
function Building({
  x,
  name,
  gone,
  machineGone,
  release,
}: {
  x: number;
  name: string;
  gone: boolean;
  machineGone: boolean;
  release: boolean;
}) {
  const hurt = machineGone ? "" : undefined;
  return (
    <g className="zp-zone" data-gone={gone ? "" : undefined}>
      <text className="zp-label" x={x} y={TOP - 12}>
        {name}
      </text>
      <rect className="zp-room zp-app" data-gone={hurt} x={x} y={TOP} width={WIDE} height={APP} />
      <rect
        className="zp-room zp-app"
        data-gone={hurt}
        x={x}
        y={TOP + APP}
        width={HALL - 20}
        height={MID}
      />
      <rect
        className="zp-room zp-code"
        x={x + HALL + 20}
        y={TOP + APP}
        width={WIDE - HALL - 20}
        height={MID}
      />
      <rect
        className="zp-room zp-app"
        data-gone={hurt}
        x={x}
        y={TOP + APP + MID}
        width={WIDE}
        height={API}
      />
      {/* The fence round people's code: a second line inside the wall. */}
      <rect
        className="zp-fence"
        x={x + HALL + 27}
        y={TOP + APP + 7}
        width={WIDE - HALL - 34}
        height={MID - 14}
        rx={3}
      />
      <text className="zp-name" x={x + 14} y={TOP + 25}>
        {machineGone ? "Being replaced" : "App"}
      </text>
      <text className="zp-name" x={x + 14} y={TOP + APP + 25}>
        Scheduled
      </text>
      <text className="zp-name" x={x + 14} y={TOP + APP + 43}>
        work
      </text>
      <text className="zp-name zp-code-name" x={x + HALL + 38} y={TOP + APP + 33}>
        People&apos;s code
      </text>
      <text className="zp-name" x={x + 14} y={TOP + APP + MID + 25}>
        Sign-in and API
      </text>
      {/* A release: the new copy stands beside the old until it answers. */}
      <g className="zp-release" data-on={release ? "" : undefined}>
        <rect className="zp-old" x={x + 14} y={TOP + 35} width={104} height={28} rx={5} />
        <text className="zp-tag" x={x + 66} y={TOP + 53.5} textAnchor="middle">
          This version
        </text>
        <rect className="zp-new" x={x + HALL + 24} y={TOP + 35} width={104} height={28} rx={5} />
        <text className="zp-tag zp-tag-new" x={x + HALL + 76} y={TOP + 53.5} textAnchor="middle">
          The next one
        </text>
      </g>
      <rect className="zp-outer" x={x} y={TOP} width={WIDE} height={FOOT - TOP} rx={3} />
    </g>
  );
}

function Database({
  x,
  name,
  state,
}: {
  x: number;
  name: string;
  state: "on" | "standby" | "gone";
}) {
  return (
    <g className="zp-db" data-state={state}>
      <rect x={x} y={DB.y} width={DB.w} height={DB.h} rx={8} />
      <text x={x + DB.w / 2} y={DB.y + DB.h / 2 + 5} textAnchor="middle">
        {name}
      </text>
    </g>
  );
}

export function ZonesPlan({
  event = "running",
  focus,
  className,
}: {
  event?: Event;
  focus?: Part;
  className?: string;
}) {
  const id = useId();
  const zoneGone = event === "zone";
  const ways = event === "zone" ? [ONLY_B] : event === "machine" ? [VIA_B] : [VIA_A, VIA_B];
  const said = {
    running: "Requests pass one load balancer into two matching zones, and both use one database.",
    machine: "A machine in zone A has failed. Requests go through zone B while it is replaced.",
    zone: "Zone A is lost. Requests go through zone B, and its standby is now the database.",
    release: "In both zones a copy of the next version starts beside the one that is running.",
  }[event];
  return (
    <svg
      viewBox="0 0 760 614"
      className={cn("sec-plan zp", className)}
      data-focus={focus}
      role="img"
      aria-labelledby={`${id}-t`}
    >
      <title id={`${id}-t`}>{said}</title>

      <text className="zp-label" x={394} y={22}>
        People
      </text>
      <g className="zp-gate">
        <rect x={GATE.x} y={GATE.y} width={GATE.w} height={GATE.h} rx={8} />
        <text x={GATE.x + 16} y={GATE.y + 22}>
          Load balancer
        </text>
      </g>

      {/* Both buildings write to the one bucket, and each has a way out. */}
      <path className="zp-pipe zp-files-line" d={`M${A + 34} ${FOOT}V${STORE.y}`} />
      <path className="zp-pipe zp-files-line" d={`M${B + WIDE - 34} ${FOOT}V${STORE.y}`} />
      <path className="zp-pipe zp-out-line" d={`M${A} ${TOP + 150}H22m7-6-7 6 7 6`} />
      <path className="zp-pipe zp-out-line" d={`M${B + WIDE} ${TOP + 150}h38m-7-6 7 6-7 6`} />

      <Building
        x={A}
        name="Zone A"
        gone={zoneGone}
        machineGone={event === "machine"}
        release={event === "release"}
      />
      <Building
        x={B}
        name="Zone B"
        gone={false}
        machineGone={false}
        release={event === "release"}
      />

      <path
        className="zp-mirror"
        data-off={zoneGone ? "" : undefined}
        d={`M${A + HALL + DB.w / 2 + 10} ${DB.y + DB.h / 2}H${B + HALL - DB.w / 2 - 10}`}
      />
      <Database x={A + HALL - DB.w / 2} name="Database" state={zoneGone ? "gone" : "on"} />
      <Database
        x={B + HALL - DB.w / 2}
        name={zoneGone ? "Database" : "Standby"}
        state={zoneGone ? "on" : "standby"}
      />

      <g className="zp-store">
        <rect x={GATE.x} y={STORE.y} width={GATE.w} height={STORE.h} rx={8} />
        <text x={380} y={STORE.y + 27} textAnchor="middle">
          Your bucket, kept across every zone
        </text>
      </g>

      {focus ? null : ways.map((d, i) => <Requests key={d} d={d} delay={i * 1.5} />)}
      {focus ? ways.map((d) => <path key={d} className="zp-way" d={d} />) : null}
    </svg>
  );
}
