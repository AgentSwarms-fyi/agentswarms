// JSON Schemas for the built-in schema registry: read, checked, and compared.
//
// A reader can read what a writer wrote when every document the writer's
// schema accepts, the reader's accepts too. That is checked keyword by
// keyword: types, required properties, open and closed objects
// (additionalProperties), bounds, enums, array items and the combinators.
// What cannot be proven (a keyword it does not model, changed) is a problem,
// named, rather than a silent pass. Pure; never a value from a document.

import { SchemaDefinitionError } from "./avro";

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Node = boolean | { [k: string]: Json };

export type JsonSchemaDoc = {
  root: Node;
  /** Other schemas this one references, by reference name. */
  refs: Map<string, Node>;
};

const TYPES = new Set(["null", "boolean", "object", "array", "number", "integer", "string"]);

/** Keywords that only annotate: they never change what a schema accepts. */
const ANNOTATIONS = new Set([
  "$schema",
  "$id",
  "id",
  "$comment",
  "title",
  "description",
  "default",
  "examples",
  "readOnly",
  "writeOnly",
  "deprecated",
  "definitions",
  "$defs",
  "javaType",
  "connect.type",
  "connect.index",
  "connect.parameters",
]);

/** Keywords compared below; any other one that differs is "cannot be proven". */
const MODELED = new Set([
  "type",
  "enum",
  "const",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "pattern",
  "format",
  "properties",
  "required",
  "additionalProperties",
  "minProperties",
  "maxProperties",
  "items",
  "minItems",
  "maxItems",
  "uniqueItems",
  "anyOf",
  "oneOf",
  "allOf",
  "$ref",
]);

export function parseJsonSchema(text: string, refs?: Map<string, Node>): JsonSchemaDoc {
  let tree: unknown;
  try {
    tree = JSON.parse(text);
  } catch (e) {
    throw new SchemaDefinitionError(`not JSON: ${(e as Error).message}`);
  }
  if (typeof tree !== "boolean" && (!tree || typeof tree !== "object" || Array.isArray(tree))) {
    throw new SchemaDefinitionError("a JSON Schema is an object (or true or false)");
  }
  const doc: JsonSchemaDoc = { root: tree as Node, refs: refs ?? new Map() };
  validate(doc, doc.root, "#", 0);
  return doc;
}

function validate(doc: JsonSchemaDoc, n: Node, at: string, depth: number): void {
  if (depth > 64 || typeof n === "boolean") return;
  const t = n.type;
  if (t !== undefined) {
    const list = Array.isArray(t) ? t : [t];
    for (const x of list) {
      if (typeof x !== "string" || !TYPES.has(x)) {
        throw new SchemaDefinitionError(`${at}: "${String(x)}" is not a JSON Schema type`);
      }
    }
  }
  if (n.required !== undefined && n.required !== true && n.required !== false) {
    if (!Array.isArray(n.required) || !n.required.every((r) => typeof r === "string")) {
      throw new SchemaDefinitionError(`${at}: required is a list of property names`);
    }
  }
  if (n.properties !== undefined) {
    if (!n.properties || typeof n.properties !== "object" || Array.isArray(n.properties)) {
      throw new SchemaDefinitionError(`${at}: properties is an object`);
    }
    for (const [k, v] of Object.entries(n.properties)) {
      validate(doc, asNode(v, `${at}/properties/${k}`), `${at}/properties/${k}`, depth + 1);
    }
  }
  if (typeof n.$ref === "string") resolveRef(doc, n.$ref, at);
  for (const k of ["anyOf", "oneOf", "allOf"]) {
    const v = n[k];
    if (v === undefined) continue;
    if (!Array.isArray(v) || !v.length)
      throw new SchemaDefinitionError(`${at}: ${k} is a non-empty list`);
    v.forEach((b, i) => validate(doc, asNode(b, `${at}/${k}/${i}`), `${at}/${k}/${i}`, depth + 1));
  }
  if (n.items !== undefined && !Array.isArray(n.items)) {
    validate(doc, asNode(n.items, `${at}/items`), `${at}/items`, depth + 1);
  }
  if (
    n.additionalProperties !== undefined &&
    typeof n.additionalProperties === "object" &&
    n.additionalProperties !== null
  ) {
    validate(
      doc,
      asNode(n.additionalProperties, `${at}/additionalProperties`),
      `${at}/additionalProperties`,
      depth + 1,
    );
  }
}

function asNode(v: Json, at: string): Node {
  if (typeof v === "boolean") return v;
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    throw new SchemaDefinitionError(`${at}: a schema is an object (or true or false)`);
  }
  return v;
}

/** A $ref: "#/definitions/x", "#/$defs/x", or another schema by reference name. */
function resolveRef(doc: JsonSchemaDoc, ref: string, at: string, root: Node = doc.root): Node {
  const [file, frag = ""] = ref.split("#", 2) as [string, string?];
  let base: Node | undefined = root;
  if (file) {
    base = doc.refs.get(file);
    if (base === undefined) {
      throw new SchemaDefinitionError(
        `${at}: "${ref}" names a schema that is not a reference here`,
      );
    }
  }
  if (!frag || frag === "/") return base;
  let cur: Json = base as Json;
  for (const raw of frag.replace(/^\//, "").split("/")) {
    const key = decodeURIComponent(raw.replace(/~1/g, "/").replace(/~0/g, "~"));
    if (!cur || typeof cur !== "object" || Array.isArray(cur) || !Object.hasOwn(cur, key)) {
      throw new SchemaDefinitionError(`${at}: "${ref}" points at nothing in its schema`);
    }
    cur = (cur as Record<string, Json>)[key]!;
  }
  return asNode(cur, ref);
}

const isOpen = (n: Node): boolean =>
  n === true || (typeof n === "object" && Object.keys(n).every((k) => ANNOTATIONS.has(k)));

function typesOf(n: { [k: string]: Json }): Set<string> | null {
  if (n.type === undefined) return null;
  return new Set((Array.isArray(n.type) ? n.type : [n.type]) as string[]);
}

const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x as object)
            .sort()
            .map((k) => [k, (x as Record<string, unknown>)[k]]),
        )
      : x,
  );

/**
 * Does every document `writer` accepts satisfy `reader`? The problems that say
 * why not; none means it does.
 */
export function jsonReadProblems(reader: JsonSchemaDoc, writer: JsonSchemaDoc): string[] {
  const problems: string[] = [];
  // Where problems go: the answer, or a trial of one reader branch.
  let sink = problems;
  // The comparisons under way, so a recursive $ref ends instead of looping.
  const active = new Set<string>();

  const deref = (
    doc: JsonSchemaDoc,
    n: Node,
    at: string,
    root: Node,
  ): { n: Node; root: Node; doc: JsonSchemaDoc } => {
    let cur = n;
    let curRoot = root;
    for (let i = 0; i < 32 && typeof cur === "object" && typeof cur.$ref === "string"; i++) {
      const ref = cur.$ref;
      const file = ref.split("#")[0];
      cur = resolveRef(doc, ref, at, curRoot);
      if (file) curRoot = doc.refs.get(file)!;
    }
    return { n: cur, root: curRoot, doc };
  };

  const sub = (w0: Node, r0: Node, at: string, wRoot: Node, rRoot: Node, depth: number): void => {
    if (sink.length >= 20 || depth > 48) return;
    const W = deref(writer, w0, at, wRoot);
    const R = deref(reader, r0, at, rRoot);
    const w = W.n;
    const r = R.n;
    const key = `${at}\u0000${stable(w)}\u0000${stable(r)}`;
    if (active.has(key)) return;
    active.add(key);
    try {
      compare(w, r, at, W.root, R.root, depth);
    } finally {
      active.delete(key);
    }
  };

  const compare = (w: Node, r: Node, at: string, wRoot: Node, rRoot: Node, depth: number): void => {
    const W = { root: wRoot };
    const R = { root: rRoot };
    if (isOpen(r) || w === false) return;
    if (r === false) {
      sink.push(`${at}: the reader accepts nothing here, and the writer may write something`);
      return;
    }
    if (w === true || isOpen(w)) {
      sink.push(`${at}: the writer leaves this open (any value), and the reader constrains it`);
      return;
    }
    // Both are objects from here on (isOpen is not a type guard).
    if (r === true) return;

    // Combinators. A writer's branches each must fit; a reader's union needs one branch that fits.
    for (const k of ["anyOf", "oneOf"] as const) {
      const branches = w[k];
      if (Array.isArray(branches)) {
        const rest = Object.fromEntries(Object.entries(w).filter(([x]) => x !== k));
        branches.forEach((b, i) =>
          sub(merge(rest, b as Node), r, `${at}/${k}/${i}`, W.root, R.root, depth + 1),
        );
        return;
      }
    }
    if (Array.isArray(w.allOf)) {
      const rest = Object.fromEntries(Object.entries(w).filter(([x]) => x !== "allOf"));
      const merged = (w.allOf as Node[]).reduce<Node>((acc, b) => merge(acc, b), rest);
      if (!Array.isArray((merged as Record<string, Json>).allOf)) {
        sub(merged, r, at, W.root, R.root, depth + 1);
        return;
      }
    }
    for (const k of ["anyOf", "oneOf"] as const) {
      const branches = r[k];
      if (Array.isArray(branches)) {
        const rest = Object.fromEntries(Object.entries(r).filter(([x]) => x !== k));
        const fits = branches.some((b) => {
          const saved = sink;
          const trial: string[] = [];
          sink = trial;
          try {
            sub(w, merge(rest, b as Node), at, W.root, R.root, depth + 1);
          } finally {
            sink = saved;
          }
          return trial.length === 0;
        });
        if (!fits)
          sink.push(`${at}: what the writer writes fits none of the reader's ${k} branches`);
        return;
      }
    }
    if (Array.isArray(r.allOf)) {
      const rest = Object.fromEntries(Object.entries(r).filter(([x]) => x !== "allOf"));
      sub(w, rest, at, W.root, R.root, depth + 1);
      (r.allOf as Node[]).forEach((b, i) =>
        sub(w, b, `${at}/allOf/${i}`, W.root, R.root, depth + 1),
      );
      return;
    }

    // Keywords this check does not model: equal, or not provable.
    for (const k of Object.keys(r)) {
      if (ANNOTATIONS.has(k) || MODELED.has(k)) continue;
      if (stable(r[k]) !== stable(w[k])) {
        sink.push(`${at}: the keyword ${k} differs, and this check cannot prove it compatible`);
      }
    }

    // Types: what the writer may produce, the reader must take (an integer is a number).
    const wt = typesOf(w);
    const rt = typesOf(r);
    if (rt) {
      if (!wt) {
        if (w.enum === undefined && w.const === undefined) {
          sink.push(
            `${at}: the reader requires ${[...rt].join(" or ")}, and the writer allows any type`,
          );
        }
      } else {
        for (const t of wt) {
          if (!rt.has(t) && !(t === "integer" && rt.has("number"))) {
            sink.push(
              `${at}: the writer may write ${t}, which the reader (${[...rt].join(" or ")}) does not take`,
            );
          }
        }
      }
    }

    // Enumerations.
    const rEnum = Array.isArray(r.enum) ? r.enum : r.const !== undefined ? [r.const] : null;
    if (rEnum) {
      const wEnum = Array.isArray(w.enum) ? w.enum : w.const !== undefined ? [w.const] : null;
      if (!wEnum) {
        sink.push(
          `${at}: the reader allows only listed values, and the writer is not limited to them`,
        );
      } else {
        const allowed = new Set(rEnum.map(stable));
        const extra = wEnum.filter((v) => !allowed.has(stable(v)));
        if (extra.length) {
          sink.push(
            `${at}: the writer allows ${extra.length} value${extra.length > 1 ? "s" : ""} the reader's list does not`,
          );
        }
      }
    }

    // Bounds: the reader's range must hold the writer's.
    const lower = (
      k: "minimum" | "exclusiveMinimum" | "minLength" | "minItems" | "minProperties",
    ) => {
      const rv = r[k];
      if (typeof rv !== "number") return;
      const wv = w[k];
      if (typeof wv !== "number" || wv < rv) {
        sink.push(`${at}: the reader's ${k} is ${rv}, and the writer allows less`);
      }
    };
    const upper = (
      k: "maximum" | "exclusiveMaximum" | "maxLength" | "maxItems" | "maxProperties",
    ) => {
      const rv = r[k];
      if (typeof rv !== "number") return;
      const wv = w[k];
      if (typeof wv !== "number" || wv > rv) {
        sink.push(`${at}: the reader's ${k} is ${rv}, and the writer allows more`);
      }
    };
    lower("minimum");
    lower("exclusiveMinimum");
    lower("minLength");
    lower("minItems");
    lower("minProperties");
    upper("maximum");
    upper("exclusiveMaximum");
    upper("maxLength");
    upper("maxItems");
    upper("maxProperties");
    if (typeof r.multipleOf === "number") {
      const wm = w.multipleOf;
      if (
        typeof wm !== "number" ||
        Math.abs(wm / r.multipleOf - Math.round(wm / r.multipleOf)) > 1e-9
      ) {
        sink.push(`${at}: the reader needs multiples of ${r.multipleOf}`);
      }
    }
    for (const k of ["pattern", "format"] as const) {
      if (r[k] !== undefined && r[k] !== w[k]) {
        sink.push(
          `${at}: the reader's ${k} is ${JSON.stringify(r[k])}, and the writer's is ${w[k] === undefined ? "absent" : JSON.stringify(w[k])}`,
        );
      }
    }
    if (r.uniqueItems === true && w.uniqueItems !== true) {
      sink.push(`${at}: the reader needs unique items, and the writer allows repeats`);
    }

    // Objects.
    const wProps = (w.properties ?? {}) as Record<string, Node>;
    const rProps = (r.properties ?? {}) as Record<string, Node>;
    const wAdd = (w.additionalProperties ?? true) as Node;
    const rAdd = (r.additionalProperties ?? true) as Node;
    const objectish =
      w.properties !== undefined ||
      r.properties !== undefined ||
      w.additionalProperties !== undefined ||
      r.additionalProperties !== undefined ||
      (wt?.has("object") ?? false);
    if (objectish) {
      for (const name of new Set([...Object.keys(wProps), ...Object.keys(rProps)])) {
        const inW = Object.hasOwn(wProps, name);
        const inR = Object.hasOwn(rProps, name);
        if (!inW && wAdd === false) continue; // the writer never writes it
        const ws = inW ? wProps[name]! : wAdd;
        const rs = inR ? rProps[name]! : rAdd;
        const here = `${at}/properties/${name}`;
        if (!inR && rAdd === false) {
          sink.push(
            `${here}: the writer may write "${name}", and the reader's object is closed (additionalProperties: false) without it`,
          );
          continue;
        }
        if (!inW && inR && !isOpen(rs)) {
          sink.push(
            `${here}: "${name}" is new to the reader, and the writer's object is open, so data may already hold "${name}" in another shape (close the writer with additionalProperties: false to allow this)`,
          );
          continue;
        }
        sub(ws, rs, here, W.root, R.root, depth + 1);
      }
      if (wAdd !== false) {
        if (rAdd === false) {
          sink.push(
            `${at}: the reader's object is closed (additionalProperties: false), and the writer's is open`,
          );
        } else if (!isOpen(rAdd)) {
          sub(wAdd, rAdd, `${at}/additionalProperties`, W.root, R.root, depth + 1);
        }
      }
      const wReq = new Set(Array.isArray(w.required) ? (w.required as string[]) : []);
      for (const name of Array.isArray(r.required) ? (r.required as string[]) : []) {
        if (!wReq.has(name)) {
          sink.push(`${at}: the reader requires "${name}", and the writer may leave it out`);
        }
      }
    }

    // Arrays.
    if (w.items !== undefined || r.items !== undefined) {
      if (Array.isArray(w.items) || Array.isArray(r.items)) {
        if (stable(w.items) !== stable(r.items)) {
          sink.push(`${at}/items: tuple items differ, and this check cannot prove them compatible`);
        }
      } else {
        sub(
          (w.items ?? true) as Node,
          (r.items ?? true) as Node,
          `${at}/items`,
          W.root,
          R.root,
          depth + 1,
        );
      }
    }
  };

  sub(writer.root, reader.root, "#", writer.root, reader.root, 0);
  return problems;
}

/** Two schemas' keywords together (allOf, or a branch with what surrounds it). */
function merge(a: Node, b: Node): Node {
  if (a === false || b === false) return false;
  if (a === true) return b;
  if (b === true) return a;
  const out: Record<string, Json> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (k === "properties" && out.properties && typeof out.properties === "object") {
      out.properties = {
        ...(out.properties as Record<string, Json>),
        ...(v as Record<string, Json>),
      };
    } else if (k === "required" && Array.isArray(out.required) && Array.isArray(v)) {
      out.required = [...new Set([...(out.required as string[]), ...(v as string[])])];
    } else {
      out[k] = v;
    }
  }
  return out;
}

/** The top-level properties and their types, as the field summary shows them. */
export function jsonTopFields(doc: JsonSchemaDoc): Record<string, string> | null {
  const r = doc.root;
  if (typeof r !== "object" || !r.properties || typeof r.properties !== "object") return null;
  return Object.fromEntries(
    Object.entries(r.properties as Record<string, Node>).map(([k, p]) => [
      k,
      typeof p === "object" && typeof p.type === "string"
        ? p.type
        : typeof p === "object" && Array.isArray(p.type)
          ? (p.type as string[]).join("|")
          : typeof p === "object" && typeof p.$ref === "string"
            ? "ref"
            : "any",
    ]),
  );
}
