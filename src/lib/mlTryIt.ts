// The value a model's "Try it" form starts each feature on.
//
// FOUND IN R656: a numeric feature started on String(median), and a median
// computed in floating point reads 429.00880000000006 — the box showed the
// noise of the arithmetic, not a number anyone would type. Twelve significant
// digits keep every real value a feature holds and drop that noise.
import { tidyNumber } from "@/lib/tidyNumber";
import type { MlFeatureSchemaEntry } from "@/utils/ml/types";

export { tidyNumber };

/** The starting text of one Try it field. `today` is YYYY-MM-DD. */
export function tryItStartValue(f: MlFeatureSchemaEntry, today: string): string {
  switch (f.dtype) {
    case "numeric": {
      const n = f.median ?? f.min ?? 0;
      return tidyNumber(n);
    }
    case "categorical":
      return f.categories?.[0] ?? "";
    case "boolean":
      return "true";
    case "datetime":
      return today;
    default:
      return "";
  }
}
