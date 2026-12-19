// Avro schemas for the built-in schema registry: read, checked, and compared.
//
// Pure: text in, a model or problems out. The compatibility rule is Avro's
// own schema resolution (the specification's "Schema Resolution" section):
// whether a reader holding one schema can read data written with another.
// Every problem names the place in the schema and the rule, never a value.

export class SchemaDefinitionError extends Error {}

type Primitive = "null" | "boolean" | "int" | "long" | "float" | "double" | "bytes" | "string";
const PRIMITIVES = new Set<string>([
  "null",
  "boolean",
  "int",
  "long",
  "float",
  "double",
  "bytes",
  "string",
]);

export type AvroType =
  | { kind: "primitive"; type: Primitive; logical?: string }
  | { kind: "named"; name: string }
  | { kind: "array"; items: AvroType }
  | { kind: "map"; values: AvroType }
  | { kind: "union"; branches: AvroType[] };

export type AvroNamed =
  | {
      kind: "record";
      name: string;
      aliases: string[];
      fields: { name: string; aliases: string[]; type: AvroType; hasDefault: boolean }[];
    }
  | { kind: "enum"; name: string; aliases: string[]; symbols: string[]; default?: string }
  | { kind: "fixed"; name: string; aliases: string[]; size: number; logical?: string };

export type AvroSchema = { root: AvroType; named: Map<string, AvroNamed> };

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function fullName(name: string, namespace: string | undefined): string {
  if (name.includes(".")) return name;
  return namespace ? `${namespace}.${name}` : name;
}

function shortName(full: string): string {
  const i = full.lastIndexOf(".");
  return i >= 0 ? full.slice(i + 1) : full;
}

function checkName(full: string, what: string): void {
  for (const part of full.split(".")) {
    if (!NAME_RE.test(part)) {
      throw new SchemaDefinitionError(`${what} "${full}" is not a valid Avro name`);
    }
  }
}

/**
 * Read an Avro schema. `known` holds named types other schemas define (a
 * reference's types), by full name; this schema may use them and may not
 * define them again.
 */
export function parseAvro(text: string, known?: Map<string, AvroNamed>): AvroSchema {
  let tree: unknown;
  try {
    tree = JSON.parse(text);
  } catch (e) {
    throw new SchemaDefinitionError(`not JSON: ${(e as Error).message}`);
  }
  const named = new Map<string, AvroNamed>(known ?? []);

  const define = (n: AvroNamed) => {
    if (named.has(n.name)) throw new SchemaDefinitionError(`the name "${n.name}" is defined twice`);
    named.set(n.name, n);
  };

  const walk = (t: unknown, ns: string | undefined, where: string): AvroType => {
    if (typeof t === "string") {
      if (PRIMITIVES.has(t)) return { kind: "primitive", type: t as Primitive };
      const full = fullName(t, ns);
      if (named.has(full)) return { kind: "named", name: full };
      if (named.has(t)) return { kind: "named", name: t };
      throw new SchemaDefinitionError(
        `${where}: the type "${t}" is not defined here or in a reference`,
      );
    }
    if (Array.isArray(t)) {
      const branches = t.map((b, i) => walk(b, ns, `${where} (union branch ${i + 1})`));
      const seen = new Set<string>();
      for (const b of branches) {
        if (b.kind === "union") {
          throw new SchemaDefinitionError(`${where}: a union cannot hold another union directly`);
        }
        const key = b.kind === "primitive" ? b.type : b.kind === "named" ? b.name : b.kind;
        if (seen.has(key))
          throw new SchemaDefinitionError(`${where}: the union holds ${key} twice`);
        seen.add(key);
      }
      return { kind: "union", branches };
    }
    if (!t || typeof t !== "object") {
      throw new SchemaDefinitionError(`${where}: a type is a name, a union or an object`);
    }
    const o = t as Record<string, unknown>;
    const type = o.type;
    if (typeof type === "string" && PRIMITIVES.has(type)) {
      return {
        kind: "primitive",
        type: type as Primitive,
        ...(typeof o.logicalType === "string" ? { logical: o.logicalType } : {}),
      };
    }
    if (type === "array") {
      if (o.items === undefined) throw new SchemaDefinitionError(`${where}: an array needs items`);
      return { kind: "array", items: walk(o.items, ns, `${where}[]`) };
    }
    if (type === "map") {
      if (o.values === undefined) throw new SchemaDefinitionError(`${where}: a map needs values`);
      return { kind: "map", values: walk(o.values, ns, `${where}{}`) };
    }
    if (type === "record" || type === "error" || type === "enum" || type === "fixed") {
      if (typeof o.name !== "string" || !o.name) {
        throw new SchemaDefinitionError(`${where}: a ${type} needs a name`);
      }
      const space =
        typeof o.namespace === "string" && o.namespace
          ? o.namespace
          : o.name.includes(".")
            ? undefined
            : ns;
      const full = fullName(o.name, space);
      checkName(full, `${where}: the name`);
      const childNs = full.includes(".") ? full.slice(0, full.lastIndexOf(".")) : undefined;
      const aliases = Array.isArray(o.aliases)
        ? o.aliases
            .filter((a): a is string => typeof a === "string")
            .map((a) => fullName(a, childNs))
        : [];
      if (type === "enum") {
        if (!Array.isArray(o.symbols) || !o.symbols.length) {
          throw new SchemaDefinitionError(`enum ${full}: it needs symbols`);
        }
        const symbols = o.symbols.map((s) => {
          if (typeof s !== "string" || !NAME_RE.test(s)) {
            throw new SchemaDefinitionError(`enum ${full}: "${String(s)}" is not a valid symbol`);
          }
          return s;
        });
        if (new Set(symbols).size !== symbols.length) {
          throw new SchemaDefinitionError(`enum ${full}: a symbol appears twice`);
        }
        if (
          o.default !== undefined &&
          (typeof o.default !== "string" || !symbols.includes(o.default))
        ) {
          throw new SchemaDefinitionError(`enum ${full}: its default is not one of its symbols`);
        }
        define({
          kind: "enum",
          name: full,
          aliases,
          symbols,
          ...(typeof o.default === "string" ? { default: o.default } : {}),
        });
        return { kind: "named", name: full };
      }
      if (type === "fixed") {
        if (typeof o.size !== "number" || !Number.isInteger(o.size) || o.size < 0) {
          throw new SchemaDefinitionError(`fixed ${full}: its size must be a whole number`);
        }
        define({
          kind: "fixed",
          name: full,
          aliases,
          size: o.size,
          ...(typeof o.logicalType === "string" ? { logical: o.logicalType } : {}),
        });
        return { kind: "named", name: full };
      }
      // A record is defined before its fields are read, so a field may name it.
      const rec: Extract<AvroNamed, { kind: "record" }> = {
        kind: "record",
        name: full,
        aliases,
        fields: [],
      };
      define(rec);
      if (!Array.isArray(o.fields))
        throw new SchemaDefinitionError(`record ${full}: it needs fields`);
      const names = new Set<string>();
      for (const [i, f] of o.fields.entries()) {
        const fo = f as Record<string, unknown>;
        if (
          !fo ||
          typeof fo !== "object" ||
          typeof fo.name !== "string" ||
          !NAME_RE.test(fo.name)
        ) {
          throw new SchemaDefinitionError(`record ${full}: field ${i + 1} has no valid name`);
        }
        if (names.has(fo.name)) {
          throw new SchemaDefinitionError(`record ${full}: the field "${fo.name}" appears twice`);
        }
        names.add(fo.name);
        if (fo.type === undefined) {
          throw new SchemaDefinitionError(`record ${full}: the field "${fo.name}" has no type`);
        }
        const ft = walk(fo.type, childNs, `${shortName(full)}.${fo.name}`);
        const hasDefault = Object.hasOwn(fo, "default");
        if (hasDefault && !defaultFits(ft, fo.default, named)) {
          throw new SchemaDefinitionError(
            `record ${full}: the default of "${fo.name}" does not match its type (in a union, the first branch decides)`,
          );
        }
        rec.fields.push({
          name: fo.name,
          aliases: Array.isArray(fo.aliases)
            ? fo.aliases.filter((a): a is string => typeof a === "string")
            : [],
          type: ft,
          hasDefault,
        });
      }
      return { kind: "named", name: full };
    }
    if (typeof type === "string" || Array.isArray(type) || (type && typeof type === "object")) {
      // {"type": "SomeNamedType"} or {"type": {...}}: the type itself.
      return walk(type, ns, where);
    }
    throw new SchemaDefinitionError(`${where}: "${String(type)}" is not an Avro type`);
  };

  const root = walk(tree, undefined, "the schema");
  return { root, named };
}

function defaultFits(t: AvroType, v: unknown, named: Map<string, AvroNamed>, depth = 0): boolean {
  if (depth > 64) return true;
  switch (t.kind) {
    case "primitive":
      switch (t.type) {
        case "null":
          return v === null;
        case "boolean":
          return typeof v === "boolean";
        case "int":
        case "long":
          return typeof v === "number" && Number.isInteger(v);
        case "float":
        case "double":
          return typeof v === "number" || v === "NaN" || v === "Infinity" || v === "-Infinity";
        case "bytes":
        case "string":
          return typeof v === "string";
      }
      return false;
    case "union":
      return defaultFits(t.branches[0]!, v, named, depth + 1);
    case "array":
      return Array.isArray(v) && v.every((x) => defaultFits(t.items, x, named, depth + 1));
    case "map":
      return (
        !!v &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        Object.values(v).every((x) => defaultFits(t.values, x, named, depth + 1))
      );
    case "named": {
      const n = named.get(t.name);
      if (!n) return true;
      if (n.kind === "enum") return typeof v === "string" && n.symbols.includes(v);
      if (n.kind === "fixed") return typeof v === "string";
      if (!v || typeof v !== "object" || Array.isArray(v)) return false;
      const o = v as Record<string, unknown>;
      return n.fields.every((f) =>
        Object.hasOwn(o, f.name) ? defaultFits(f.type, o[f.name], named, depth + 1) : f.hasDefault,
      );
    }
  }
}

/** A type in words, for a problem's sentence. */
export function avroTypeName(t: AvroType): string {
  switch (t.kind) {
    case "primitive":
      return t.logical ? `${t.type} (${t.logical})` : t.type;
    case "named":
      return t.name;
    case "array":
      return `array of ${avroTypeName(t.items)}`;
    case "map":
      return `map of ${avroTypeName(t.values)}`;
    case "union":
      return t.branches.map(avroTypeName).join(" | ");
  }
}

/** What a writer's primitive may be read as (the specification's promotions). */
const PROMOTES: Record<Primitive, Primitive[]> = {
  null: ["null"],
  boolean: ["boolean"],
  int: ["int", "long", "float", "double"],
  long: ["long", "float", "double"],
  float: ["float", "double"],
  double: ["double"],
  bytes: ["bytes", "string"],
  string: ["string", "bytes"],
};

function sameName(r: { name: string; aliases: string[] }, w: { name: string }): boolean {
  return (
    shortName(r.name) === shortName(w.name) ||
    r.name === w.name ||
    r.aliases.some((a) => a === w.name || shortName(a) === shortName(w.name))
  );
}

/**
 * Can a reader holding `reader` read data written with `writer`? The problems
 * that say why not; none means it can.
 */
export function avroReadProblems(reader: AvroSchema, writer: AvroSchema): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();

  // Whether a writer's (non-union) type is one a reader's type can take at all:
  // the test the specification uses to pick a reader union's branch.
  const matches = (r: AvroType, w: AvroType): boolean => {
    if (r.kind === "primitive" && w.kind === "primitive") return PROMOTES[w.type].includes(r.type);
    if (r.kind === "named" && w.kind === "named") {
      const rn = reader.named.get(r.name);
      const wn = writer.named.get(w.name);
      return !!rn && !!wn && rn.kind === wn.kind && sameName(rn, wn);
    }
    return r.kind === w.kind && (r.kind === "array" || r.kind === "map");
  };

  const check = (r: AvroType, w: AvroType, where: string): void => {
    if (problems.length >= 20) return;
    if (w.kind === "union") {
      for (const b of w.branches) {
        if (r.kind === "union" ? !r.branches.some((rb) => matches(rb, b)) : !matches(r, b)) {
          problems.push(
            `${where}: the writer may write ${avroTypeName(b)}, which the reader's ${avroTypeName(r)} cannot take`,
          );
          continue;
        }
        check(r, b, where);
      }
      return;
    }
    if (r.kind === "union") {
      const branch = r.branches.find((rb) => matches(rb, w));
      if (!branch) {
        problems.push(
          `${where}: the writer writes ${avroTypeName(w)}, which none of the reader's ${avroTypeName(r)} can take`,
        );
        return;
      }
      check(branch, w, where);
      return;
    }
    if (r.kind === "primitive" && w.kind === "primitive") {
      if (!PROMOTES[w.type].includes(r.type)) {
        problems.push(`${where}: a ${w.type} cannot be read as a ${r.type}`);
      }
      return;
    }
    if (r.kind === "array" && w.kind === "array") return check(r.items, w.items, `${where}[]`);
    if (r.kind === "map" && w.kind === "map") return check(r.values, w.values, `${where}{}`);
    if (r.kind === "named" && w.kind === "named") {
      const rn = reader.named.get(r.name);
      const wn = writer.named.get(w.name);
      if (!rn || !wn) return;
      if (rn.kind !== wn.kind || !sameName(rn, wn)) {
        problems.push(
          `${where}: the writer's ${wn.kind} ${wn.name} cannot be read as the ${rn.kind} ${rn.name}`,
        );
        return;
      }
      const key = `${rn.name}\u0000${wn.name}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (rn.kind === "fixed" && wn.kind === "fixed") {
        if (rn.size !== wn.size) {
          problems.push(
            `${where}: fixed ${rn.name} is ${rn.size} bytes to the reader and ${wn.size} to the writer`,
          );
        }
        return;
      }
      if (rn.kind === "enum" && wn.kind === "enum") {
        const missing = wn.symbols.filter((s) => !rn.symbols.includes(s));
        if (missing.length && rn.default === undefined) {
          problems.push(
            `${where}: the writer's symbol${missing.length > 1 ? "s" : ""} ${missing.join(", ")} ${missing.length > 1 ? "are" : "is"} not in the reader's enum ${rn.name}, which has no default`,
          );
        }
        return;
      }
      if (rn.kind === "record" && wn.kind === "record") {
        for (const rf of rn.fields) {
          const wf =
            wn.fields.find((f) => f.name === rf.name) ??
            wn.fields.find((f) => rf.aliases.includes(f.name));
          const at = `${shortName(rn.name)}.${rf.name}`;
          if (wf) check(rf.type, wf.type, at);
          else if (!rf.hasDefault) {
            problems.push(
              `${at}: the reader needs this field, it has no default, and the writer does not write it`,
            );
          }
        }
      }
      return;
    }
    problems.push(`${where}: a ${avroTypeName(w)} cannot be read as a ${avroTypeName(r)}`);
  };

  check(reader.root, writer.root, rootName(reader));
  return problems;
}

function rootName(s: AvroSchema): string {
  return s.root.kind === "named" ? shortName(s.root.name) : "the schema";
}

/** Every named type a schema defines or uses, for a schema that references it. */
export function avroNamedTypes(s: AvroSchema): Map<string, AvroNamed> {
  return s.named;
}
