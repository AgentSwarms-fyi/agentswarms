// How the Deploy dialog offers and lists a swarm schedule's interval.
// The schedule runner (utils/swarmSchedules.server.ts) counts each wait from
// when the previous run finished, so these are intervals, not times of day.

export const INTERVAL_PRESETS: { label: string; minutes: number }[] = [
  { label: "Every 15 minutes", minutes: 15 },
  { label: "Every hour", minutes: 60 },
  { label: "Every 6 hours", minutes: 360 },
  { label: "Daily", minutes: 1440 },
  { label: "Weekly", minutes: 10080 },
];

/**
 * A schedule's interval as the list says it: the preset it was made from
 * ("daily"), else whole minutes. The list said "every 1440 min" for Daily.
 */
export function scheduleIntervalText(minutes: number): string {
  const preset = INTERVAL_PRESETS.find((p) => p.minutes === minutes);
  if (preset) return preset.label.charAt(0).toLowerCase() + preset.label.slice(1);
  return `every ${minutes} min`;
}
