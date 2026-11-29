// A small in-memory stand-in for the PostgREST client calls the key code
// makes (select/eq/neq/gt/is/in/not/or/order/limit, a jsonb key's ->>, not.cs on a jsonb object,
// select's count: "exact", order by one column or more, or() with lt/gt/is.null,
// quoted values and and() groups,
// insert/update/delete with .select(),
// maybeSingle/single, one rpc), with the unique constraints of migration
// 20261105000000, so tests run the real keyStore.server and the sweep
// against tables, not against a mock of each call.
//
// `client` is the service role. With `sealed` given, `signedIn` is a browser
// role over the same tables that may not touch a sealed column, as migration
// 20261214000000 has it (R560): a select of `*` or of the column, a filter on
// it, or a write of it fails with Postgres's 42501.
type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

export type FakeDb = ReturnType<typeof fakePostgrest>;

/**
 * What is unique per table: columns, or an expression (an index on
 * lower(btrim(name))), with a partial index's predicate.
 */
const UNIQUE: Record<
  string,
  Array<{ cols: string[]; key?: (r: Row) => unknown; where?: Filter }>
> = {
  user_keys: [{ cols: ["kid"] }, { cols: ["user_id"], where: (r) => r.erased_at == null }],
  customer_keys: [
    { cols: ["kid"] },
    {
      cols: [],
      key: (r) =>
        String(r.name ?? "")
          .trim()
          .toLowerCase(),
      where: (r) => r.destroyed_at == null,
    },
  ],
  customer_key_members: [
    { cols: ["user_id"], where: (r) => r.user_id != null },
    { cols: ["group_id"], where: (r) => r.group_id != null },
  ],
};

const EMBEDS: Record<string, string> = {
  customer_keys: "customer_key_id",
  iam_groups: "group_id",
  swarm_runs: "run_id",
};

function splitTop(expr: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const c of expr) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

// One condition of a logic tree: `col.op.value`, the value quoted or not, or
// an and(...) of conditions.
function condition(p: string): Filter {
  const group = /^and\((.*)\)$/s.exec(p);
  if (group) {
    const all = splitTop(group[1]).map(condition);
    return (r) => all.every((f) => f(r));
  }
  const [col, op, ...rest] = p.split(".");
  const value = rest.join(".").replace(/^"(.*)"$/s, "$1");
  if (op === "eq") return (r: Row) => String(r[col]) === value;
  if (op === "lt") return (r: Row) => r[col] != null && String(r[col]) < value;
  if (op === "gt") return (r: Row) => r[col] != null && String(r[col]) > value;
  if (op === "is" && value === "null") return (r: Row) => r[col] == null;
  if (op === "in") {
    const vals = value.replace(/^\(|\)$/g, "").split(",");
    return (r: Row) => vals.includes(String(r[col]));
  }
  throw new Error(`fakePostgrest: or() op ${op}`);
}

function orFilter(expr: string): Filter {
  const parts = splitTop(expr).map(condition);
  return (r) => parts.some((f) => f(r));
}

// A column, or a jsonb key of one (`request_payload->>pricing_missing`), as
// Postgres gives it: `->>` is text, so a true comes back as "true".
function cell(r: Row, col: string): unknown {
  const at = col.indexOf("->>");
  if (at < 0) return r[col];
  const v = (r[col.slice(0, at)] as Row | null | undefined)?.[col.slice(at + 3)];
  return v === null || v === undefined ? null : String(v);
}

export function fakePostgrest(
  seed: Record<string, Row[]> = {},
  opts: { sealed?: Record<string, string> } = {},
) {
  const sealed = opts.sealed ?? {};
  const tables: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map((r) => ({ ...r }));
  let seq = 0;
  const log: string[] = [];

  function missing(name: string) {
    return {
      code: "PGRST205",
      message: `Could not find the table 'public.${name}' in the schema cache`,
    };
  }

  function violates(name: string, rows: Row[], candidate: Row, self?: Row): boolean {
    for (const u of UNIQUE[name] ?? []) {
      if (u.where && !u.where(candidate)) continue;
      const clash = rows.some(
        (r) =>
          r !== self &&
          (!u.where || u.where(r)) &&
          (u.key
            ? u.key(r) === u.key(candidate)
            : u.cols.every((c) => r[c] != null && r[c] === candidate[c])),
      );
      if (clash) return true;
    }
    return false;
  }

  function from(name: string, role: "service" | "signedIn" = "service") {
    const filters: Filter[] = [];
    let mode: "select" | "insert" | "update" | "delete" = "select";
    let payload: Row | Row[] | null = null;
    let selectCols = "*";
    let single: "one" | "maybe" | null = null;
    let returning = false;
    let window: [number, number] | null = null;
    // select(…, { count: "exact" }): the matching rows, counted before the window.
    let counting = false;
    const sorts: Array<{ col: string; asc: boolean }> = [];
    // A signed-in role touching the table's sealed column (R560).
    const closed = role === "signedIn" ? sealed[name] : undefined;
    let denied = false;
    const touches = (col: string) => {
      if (closed && col === closed) denied = true;
    };
    const writes = (p: Row | Row[]) => {
      for (const r of Array.isArray(p) ? p : [p]) for (const k of Object.keys(r)) touches(k);
    };

    const embed = (r: Row): Row => {
      const out = { ...r };
      for (const m of selectCols.matchAll(/(\w+)\(([^)]*)\)/g)) {
        const [, rel, cols] = m;
        const fk = EMBEDS[rel];
        const target = (tables[rel] ?? []).find((x) => x.id === r[fk]);
        out[rel] = target
          ? Object.fromEntries(cols.split(",").map((c) => [c.trim(), target[c.trim()]]))
          : null;
      }
      return out;
    };

    function run(): { data: unknown; error: unknown } {
      if (denied) {
        return {
          data: null,
          error: { code: "42501", message: `permission denied for table ${name}` },
        };
      }
      const rows = tables[name];
      if (!rows) return { data: null, error: missing(name) };
      const match = (r: Row) => filters.every((f) => f(r));
      let result: Row[] = [];
      let count: number | null = null;
      if (mode === "select") {
        result = rows.filter(match).map(embed);
        count = result.length;
        if (sorts.length) {
          result = result.slice().sort((a, b) => {
            for (const { col, asc } of sorts) {
              const x = a[col] ?? null;
              const y = b[col] ?? null;
              if (x === y) continue;
              // Postgres puts NULLs last ascending, first descending.
              if (x === null) return asc ? 1 : -1;
              if (y === null) return asc ? -1 : 1;
              const c = x < y ? -1 : 1;
              return asc ? c : -c;
            }
            return 0;
          });
        }
        if (window) result = result.slice(window[0], window[1] + 1);
      }
      if (mode === "insert") {
        const list = Array.isArray(payload) ? payload : [payload as Row];
        const added: Row[] = [];
        for (const p of list) {
          const row: Row = {
            id: p.id ?? crypto.randomUUID(),
            created_at: new Date(1_700_000_000_000 + ++seq * 1000).toISOString(),
            ...p,
          };
          if (name === "user_keys") row.erased_at ??= null;
          if (name === "customer_keys") row.destroyed_at ??= null;
          if (violates(name, [...rows, ...added], row)) {
            return {
              data: null,
              error: { code: "23505", message: `duplicate key value violates unique constraint` },
            };
          }
          added.push(row);
        }
        rows.push(...added);
        result = added.map((r) => ({ ...r }));
      }
      if (mode === "update") {
        const hit = rows.filter(match);
        for (const r of hit) {
          const next = { ...r, ...(payload as Row) };
          if (violates(name, rows, next, r)) {
            return { data: null, error: { code: "23505", message: "duplicate key value" } };
          }
        }
        for (const r of hit) Object.assign(r, payload as Row);
        result = hit.map((r) => ({ ...r }));
      }
      if (mode === "delete") {
        const keep = rows.filter((r) => !match(r));
        result = rows.filter(match).map((r) => ({ ...r }));
        tables[name] = keep;
      }
      log.push(`${mode} ${name}`);
      if (mode !== "select" && !returning && !single) return { data: null, error: null };
      if (single) {
        if (result.length > 1)
          return { data: null, error: { code: "PGRST116", message: "multiple rows" } };
        if (result.length === 0) {
          return single === "maybe"
            ? { data: null, error: null }
            : { data: null, error: { code: "PGRST116", message: "no rows" } };
        }
        return { data: result[0], error: null };
      }
      return counting ? { data: result, error: null, count } : { data: result, error: null };
    }

    const q = {
      select(cols = "*", o?: { count?: "exact" }) {
        selectCols = cols;
        if (o?.count === "exact") counting = true;
        if (closed) {
          const named = cols.split(",").map((c) => c.trim().split(/[:(\s]/)[0]);
          if (named.includes("*") || named.includes(closed)) denied = true;
        }
        if (mode !== "select") returning = true;
        return q;
      },
      insert(p: Row | Row[]) {
        mode = "insert";
        payload = p;
        writes(p);
        return q;
      },
      upsert(p: Row | Row[]) {
        mode = "insert";
        payload = p;
        writes(p);
        return q;
      },
      update(p: Row) {
        mode = "update";
        payload = p;
        writes(p);
        return q;
      },
      delete() {
        mode = "delete";
        return q;
      },
      eq(col: string, v: unknown) {
        touches(col);
        filters.push((r) => cell(r, col) === v);
        return q;
      },
      is(col: string, v: null) {
        touches(col);
        filters.push((r) => (cell(r, col) ?? null) === v);
        return q;
      },
      in(col: string, vals: unknown[]) {
        touches(col);
        filters.push((r) => vals.includes(r[col]));
        return q;
      },
      // A jsonb column compares as JSON ("{}" is an empty object), any other as text.
      neq(col: string, v: unknown) {
        touches(col);
        filters.push((r) => {
          const x = r[col] ?? null;
          if (x === null) return false;
          return typeof x === "object" ? JSON.stringify(x) !== String(v) : String(x) !== String(v);
        });
        return q;
      },
      // An array column sharing any element with `vals` (Postgres `&&`).
      overlaps(col: string, vals: unknown[]) {
        filters.push(
          (r) => Array.isArray(r[col]) && (r[col] as unknown[]).some((x) => vals.includes(x)),
        );
        return q;
      },
      gte(col: string, v: unknown) {
        filters.push((r) => r[col] != null && String(r[col]) >= String(v));
        return q;
      },
      gt(col: string, v: unknown) {
        filters.push((r) => r[col] != null && String(r[col]) > String(v));
        return q;
      },
      // NOT LIKE on a NULL is NULL in Postgres: the row is left out, as here.
      not(col: string, op: string, v: unknown) {
        touches(col);
        if (op === "like") {
          const pattern = String(v)
            .split("")
            .map((ch) =>
              ch === "%" ? ".*" : ch === "_" ? "." : ch.replace(/[^A-Za-z0-9]/, "\\$&"),
            )
            .join("");
          const re = new RegExp("^" + pattern + "$", "s");
          filters.push((r) => r[col] != null && !re.test(String(r[col])));
        } else if (op === "is") {
          filters.push((r) => (cell(r, col) ?? null) !== v);
        } else if (op === "cs") {
          // NOT (a jsonb object @> v): each of v's keys holds the same JSON. A
          // NULL column leaves the row out, as Postgres does.
          const want = JSON.parse(String(v)) as Row;
          filters.push((r) => {
            const x = r[col];
            if (x == null) return false;
            const has =
              typeof x === "object" &&
              Object.entries(want).every(
                ([k, w]) => JSON.stringify((x as Row)[k]) === JSON.stringify(w),
              );
            return !has;
          });
        } else {
          throw new Error(`fakePostgrest: not.${op} is not supported`);
        }
        return q;
      },
      or(expr: string) {
        filters.push(orFilter(expr));
        return q;
      },
      order(col?: string, o?: { ascending?: boolean }) {
        if (col) sorts.push({ col, asc: o?.ascending ?? true });
        return q;
      },
      range(from: number, to: number) {
        window = [from, to];
        return q;
      },
      limit(n?: number) {
        if (typeof n === "number") window = [window?.[0] ?? 0, (window?.[0] ?? 0) + n - 1];
        return q;
      },
      maybeSingle() {
        single = "maybe";
        return Promise.resolve(run());
      },
      single() {
        single = "one";
        return Promise.resolve(run());
      },
      then<T>(ok: (v: { data: unknown; error: unknown }) => T, bad?: (e: unknown) => T) {
        return Promise.resolve(run()).then(ok, bad);
      },
    };
    return q;
  }

  async function rpc(fn: string, args: Record<string, unknown>) {
    if (fn !== "destroy_customer_key") throw new Error(`fakePostgrest: rpc ${fn}`);
    const key = (tables.customer_keys ?? []).find((c) => c.id === args.p_id && !c.destroyed_at);
    if (!key) return { data: null, error: { code: "P0002", message: "does not exist" } };
    tables.customer_key_members = (tables.customer_key_members ?? []).filter(
      (m) => m.customer_key_id !== args.p_id,
    );
    let erased = 0;
    const now = new Date().toISOString();
    for (const k of tables.user_keys ?? []) {
      if (k.customer_key_id === args.p_id && !k.erased_at) {
        Object.assign(k, { material: null, iv: null, erased_at: now, erased_by: args.p_by });
        erased++;
      }
    }
    Object.assign(key, { material: null, iv: null, destroyed_at: now, destroyed_by: args.p_by });
    return { data: erased, error: null };
  }

  return {
    tables,
    log,
    client: { from: (name: string) => from(name), rpc },
    signedIn: { from: (name: string) => from(name, "signedIn"), rpc },
  };
}
