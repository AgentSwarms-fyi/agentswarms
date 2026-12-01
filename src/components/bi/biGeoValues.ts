// The value a filled or bubble map gives each place (R575), apart from the
// map component so it can be tested without drawing one.
import { combinedByKey } from "@/components/bi/biChartData";
import type { Combiner } from "@/lib/biCombine";
import type { GeoShape } from "./countryAtlas";

export type PlaceValue = { shape: GeoShape; value: number; raw: string };

/**
 * One value per place the rows name, the rows that match no place counted,
 * and the largest value. Rows for one place are added up unless the measure
 * says otherwise (R575): a country's life expectancy over 23 years is
 * averaged, its population is the latest year's.
 */
export function placeValues(
  rows: Record<string, unknown>[],
  lookup: (raw: unknown) => GeoShape | null,
  locationField: string,
  valueField: string,
  combiner?: Combiner,
): { values: Map<string, PlaceValue>; unmatched: number; max: number } {
  const values = new Map<string, PlaceValue>();
  let unmatched = 0;
  for (const row of rows) {
    const shape = lookup(row[locationField]);
    const v = Number(row[valueField]);
    if (!shape || !Number.isFinite(v)) {
      unmatched++;
      continue;
    }
    const prev = values.get(shape.key);
    values.set(shape.key, {
      shape,
      value: (prev?.value ?? 0) + v,
      raw: prev?.raw ?? String(row[locationField]),
    });
  }
  const combined = combinedByKey(
    rows,
    (r) => lookup(r[locationField])?.key ?? null,
    valueField,
    combiner,
  );
  if (combined) {
    for (const [k, e] of values) values.set(k, { ...e, value: combined.get(k) ?? 0 });
  }
  const max = Math.max(...[...values.values()].map((e) => e.value), 0);
  return { values, unmatched, max };
}
