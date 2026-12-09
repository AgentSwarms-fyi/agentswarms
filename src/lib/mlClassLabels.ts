// Class names for a classifier's per-class probability columns (R663).
//
// The scorer names one column per class, `proba_<class>`, with the class
// cleaned to fit a column name: every run of characters other than letters,
// digits and _ becomes a single _, then it is cut to 40 characters
// (src/utils/ml/pyTrain.ts, where the scored output is built). Try it
// labelled its bars with that cleaned name, so a model that predicted
// "(unknown)" showed the answer as (unknown) and its own bar as _unknown_.
// These map each column back to the class it was made from.

const COLUMN_PREFIX = "proba_";

/** The column suffix the scorer makes for a class. Mirrors pyTrain.ts. */
export function probaSuffix(cls: string): string {
  return cls.replace(/[^0-9A-Za-z_]+/g, "_").slice(0, 40);
}

/**
 * The classes a version was trained on, as training recorded them: the labels
 * of its confusion matrix, written for up to 20 classes (the same limit the
 * proba_ columns have). Empty when the metrics do not hold them.
 */
export function trainedClasses(metrics: unknown): string[] {
  const cm = (metrics as { confusion_matrix?: { labels?: unknown } } | null)?.confusion_matrix;
  const labels = cm?.labels;
  if (!Array.isArray(labels)) return [];
  return labels.filter((l) => l !== null && l !== undefined).map((l) => String(l));
}

/**
 * One bar per `proba_` column, labelled with the class it belongs to: a class
 * the version was trained on, or the predicted class, whose cleaned name is
 * the column's suffix. When two classes clean to the same name the scorer
 * keeps the later one's probability, so the later class names the bar. A
 * column no known class matches keeps its suffix.
 */
export function probaBars(
  columns: string[],
  row: readonly unknown[] | null | undefined,
  classes: string[],
  predicted: string | null = null,
): { label: string; p: number }[] {
  const bySuffix = new Map<string, string>();
  if (predicted !== null) bySuffix.set(probaSuffix(predicted), predicted);
  // Trained classes win over the prediction, and a later class over an
  // earlier one with the same suffix, as in the scorer's own columns.
  for (const c of classes) bySuffix.set(probaSuffix(c), c);
  const bars: { label: string; p: number }[] = [];
  columns.forEach((col, i) => {
    if (!col.startsWith(COLUMN_PREFIX)) return;
    const suffix = col.slice(COLUMN_PREFIX.length);
    bars.push({ label: bySuffix.get(suffix) ?? suffix, p: Number(row?.[i] ?? 0) });
  });
  return bars;
}
