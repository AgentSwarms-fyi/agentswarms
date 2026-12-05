// How a warehouse result's cells read once a driver has returned them.
//
// One place, because two callers must agree on it to the byte. The agent's
// warehouse_query tool fingerprints the rows executeWarehouseQuery hands it,
// and replay fingerprints a re-run of the same query later; if the two shape
// the rows differently, every replay of an untouched table reads as "does NOT
// match the record" (R614: the lakehouse returns a DECIMAL as text, "310.0000",
// and these rules made it the number 310 before the tool took its digest).
//
// Pure, with no server imports, so replay can use it without pulling in every
// driver.

/** A column type whose text values are numbers, in any engine's spelling. */
const NUMERIC_TYPE_RE = /INT|NUM|DEC|FLOAT|DOUBLE|REAL|FIXED|LONG|BIGNUMERIC/i;

/** A numeric column's text value as a number; anything else unchanged. */
export function coerceValue(value: unknown, typeName: string): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && NUMERIC_TYPE_RE.test(typeName)) {
    const n = Number(value);
    return Number.isNaN(n) ? value : n;
  }
  return value;
}

/** A driver's rows of cells as the objects every warehouse caller is given. */
export function toObjects(
  columns: readonly { name: string; type: string }[],
  data: readonly unknown[][],
): Record<string, unknown>[] {
  return data.map((row) => {
    const obj: Record<string, unknown> = {};
    columns.forEach((c, i) => {
      obj[c.name] = coerceValue(row[i], c.type);
    });
    return obj;
  });
}
