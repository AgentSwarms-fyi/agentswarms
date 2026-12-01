// How often a dashboard refreshes on its own (R576), and when it next does.
//
// Hourly was the most often a schedule could run, so a dashboard over a table
// that fills all day was up to an hour behind it. A schedule can now run every
// 5, 15 or 30 minutes too. The scheduler pass runs once a minute across the
// fleet (R564), so a five-minute schedule lands within a minute of its slot.
//
// Pure, so the schedule dialog shows the same next run the server will keep.

export type BiCadence = "5min" | "15min" | "30min" | "hourly" | "daily" | "weekly";

/** In the order the dialog offers them. */
export const CADENCES: readonly BiCadence[] = [
  "5min",
  "15min",
  "30min",
  "hourly",
  "daily",
  "weekly",
];

export const CADENCE_LABELS: Record<BiCadence, string> = {
  "5min": "Every 5 minutes",
  "15min": "Every 15 minutes",
  "30min": "Every 30 minutes",
  hourly: "Hourly",
  daily: "Daily",
  weekly: "Weekly",
};

const MINUTES: Partial<Record<string, number>> = { "5min": 5, "15min": 15, "30min": 30 };

export function isCadence(v: unknown): v is BiCadence {
  return typeof v === "string" && (CADENCES as readonly string[]).includes(v);
}

/** Minutes between runs for a schedule shorter than an hour, else null. */
export function cadenceMinutes(cadence: string): number | null {
  return MINUTES[cadence] ?? null;
}

/**
 * A schedule frequent enough that a message per run would be noise: it
 * refreshes the data, checks alerts, and sends no "what changed" note or
 * e-mailed report.
 */
export function isFrequentCadence(cadence: string): boolean {
  return cadenceMinutes(cadence) !== null;
}

/** How the dashboard says it: "every 5 min", "hourly", "daily at 06:00 UTC". */
export function cadenceText(cadence: string, atHour = 0, weekday = 1): string {
  const m = cadenceMinutes(cadence);
  if (m !== null) return `every ${m} min`;
  if (cadence === "hourly") return "hourly";
  const at = `${String(atHour).padStart(2, "0")}:00 UTC`;
  if (cadence === "daily") return `daily at ${at}`;
  const days = [
    "Sundays",
    "Mondays",
    "Tuesdays",
    "Wednesdays",
    "Thursdays",
    "Fridays",
    "Saturdays",
  ];
  return `${days[weekday] ?? "weekly"} at ${at}`;
}

/**
 * The next run strictly after `from`, in UTC. A minute schedule runs on the
 * clock's own marks (:00, :05, :10…), so every dashboard on one cadence
 * refreshes together and a viewer can tell when the next one is due.
 */
export function nextRunAfter(cadence: string, atHour: number, weekday: number, from: Date): Date {
  const m = cadenceMinutes(cadence);
  if (m !== null) {
    const step = m * 60_000;
    return new Date((Math.floor(from.getTime() / step) + 1) * step);
  }
  const next = new Date(from.getTime());
  if (cadence === "hourly") {
    next.setUTCMinutes(0, 0, 0);
    next.setUTCHours(next.getUTCHours() + 1);
    return next;
  }
  next.setUTCHours(atHour, 0, 0, 0);
  if (cadence === "daily") {
    if (next <= from) next.setUTCDate(next.getUTCDate() + 1);
    return next;
  }
  // weekly
  const delta = (weekday - next.getUTCDay() + 7) % 7;
  next.setUTCDate(next.getUTCDate() + delta);
  if (next <= from) next.setUTCDate(next.getUTCDate() + 7);
  return next;
}
