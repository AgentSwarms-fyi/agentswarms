/**
 * Which of a user's datasets a SQL statement names (R566).
 *
 * The browser engine loads a dataset's rows when a query names it, so this
 * decides what is read before a query runs. It is generous on purpose: a
 * name that appears anywhere as a whole word counts, as a table, as a column
 * of the same name, or inside a string. One too many reads a dataset the
 * query did not need; one too few runs the query against a table that is not
 * there.
 *
 * Dataset names are SQL identifiers (safeTableName), and DuckDB compares
 * unquoted ones without regard to case, so this does too. A quote, a dot or
 * a bracket around a name does not hide it.
 */
const WORD = /[\p{L}\p{N}_$]/u;

export function datasetsNamedIn(sql: string, names: Iterable<string>): string[] {
  const text = sql.toLowerCase();
  const out: string[] = [];
  for (const name of names) {
    const wanted = name.toLowerCase();
    if (!wanted) continue;
    for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + 1)) {
      const before = at > 0 ? text[at - 1] : "";
      const after = text[at + wanted.length] ?? "";
      if (!WORD.test(before) && !WORD.test(after)) {
        out.push(name);
        break;
      }
    }
  }
  return out;
}
