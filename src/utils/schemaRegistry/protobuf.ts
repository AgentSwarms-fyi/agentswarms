// Protobuf schemas for the built-in schema registry: read, checked, compared.
//
// A .proto file's text is read here (proto2 and proto3: packages, imports,
// messages and nested messages, enums, oneofs, maps, labels), its type names
// resolved through its own scopes, its references' files and the well-known
// google.protobuf types. Compatibility is the wire's: fields are matched by
// number, and a field read as a kind of the same wire type is fine (int32 and
// int64, string and bytes); a message type may not disappear, a field may not
// change kind, a required field may not appear or vanish, and fields may not
// move together into a oneof. Pure; never a value from a message.

import { SchemaDefinitionError } from "./avro";

export type ProtoField = {
  name: string;
  number: number;
  label: "optional" | "required" | "repeated" | "";
  /** A scalar name, "map<k,v>", or a resolved full type name. */
  type: string;
  kind: "scalar" | "message" | "enum" | "map";
  oneof?: string;
};
export type ProtoMessage = { name: string; fields: ProtoField[]; oneofs: string[] };
export type ProtoEnum = { name: string; values: Map<string, number> };
export type ProtoFile = {
  syntax: "proto2" | "proto3";
  package: string;
  imports: string[];
  /** Full names, in the order they appear (the first is the default message). */
  messages: ProtoMessage[];
  enums: ProtoEnum[];
};
export type ProtoSchema = { file: ProtoFile; types: Map<string, "message" | "enum"> };

const SCALARS = new Set([
  "double",
  "float",
  "int32",
  "int64",
  "uint32",
  "uint64",
  "sint32",
  "sint64",
  "fixed32",
  "fixed64",
  "sfixed32",
  "sfixed64",
  "bool",
  "string",
  "bytes",
]);

/** The google.protobuf types an import of google/protobuf/... brings, by file. */
const WELL_KNOWN: Record<string, string[]> = {
  "google/protobuf/any.proto": ["Any"],
  "google/protobuf/duration.proto": ["Duration"],
  "google/protobuf/empty.proto": ["Empty"],
  "google/protobuf/field_mask.proto": ["FieldMask"],
  "google/protobuf/struct.proto": ["Struct", "Value", "ListValue", "NullValue"],
  "google/protobuf/timestamp.proto": ["Timestamp"],
  "google/protobuf/wrappers.proto": [
    "DoubleValue",
    "FloatValue",
    "Int64Value",
    "UInt64Value",
    "Int32Value",
    "UInt32Value",
    "BoolValue",
    "StringValue",
    "BytesValue",
  ],
};

type Tok = { t: string; line: number };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let line = 1;
  while (i < src.length) {
    const c = src[i]!;
    if (c === "\n") {
      line++;
      i++;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? src.length : end + 2;
      line += (src.slice(i, stop).match(/\n/g) ?? []).length;
      i = stop;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      out.push({ t: src.slice(i, j + 1), line });
      i = j + 1;
      continue;
    }
    const word =
      /^[A-Za-z_.][A-Za-z0-9_.]*|^-?(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(
        src.slice(i, i + 256),
      );
    if (word) {
      out.push({ t: word[0], line });
      i += word[0].length;
      continue;
    }
    out.push({ t: c, line });
    i++;
  }
  return out;
}

/**
 * Read a .proto file. `known` holds the full type names its references (and
 * their references) define; an import of a well-known google.protobuf file
 * needs no reference.
 */
export function parseProtobuf(text: string, known?: Map<string, "message" | "enum">): ProtoSchema {
  const toks = tokenize(text);
  let p = 0;
  const peek = () => toks[p]?.t;
  const fail = (msg: string, line?: number): never => {
    throw new SchemaDefinitionError(
      `line ${line ?? toks[Math.min(p, toks.length - 1)]?.line ?? 1}: ${msg}`,
    );
  };
  const next = () => {
    if (p >= toks.length) fail("the file ends too early");
    return toks[p++]!.t;
  };
  const expect = (t: string) => {
    const got = next();
    if (got !== t) fail(`expected "${t}", found "${got}"`);
  };
  const skipStatement = () => {
    // Up to and including the next ";" at this depth, or a whole { } block.
    let depth = 0;
    while (p < toks.length) {
      const t = next();
      if (t === "{") depth++;
      else if (t === "}") {
        depth--;
        if (depth <= 0) return;
      } else if (t === ";" && depth === 0) return;
    }
  };
  const skipOptions = () => {
    if (peek() !== "[") return;
    let depth = 0;
    while (p < toks.length) {
      const t = next();
      if (t === "[") depth++;
      else if (t === "]" && --depth === 0) return;
    }
  };

  const file: ProtoFile = { syntax: "proto2", package: "", imports: [], messages: [], enums: [] };
  const types = new Map<string, "message" | "enum">(known ?? []);
  // Fields whose type is resolved once every name in the file is known.
  const pending: { field: ProtoField; scope: string; line: number }[] = [];

  const unquote = (s: string) => s.replace(/^["']|["']$/g, "");
  const qualify = (scope: string, name: string) => (scope ? `${scope}.${name}` : name);

  const define = (full: string, kind: "message" | "enum") => {
    if (types.has(full) && !known?.has(full)) fail(`the name "${full}" is defined twice`);
    if (known?.has(full)) fail(`"${full}" is already defined by a reference`);
    types.set(full, kind);
  };

  const parseEnum = (scope: string) => {
    const name = next();
    if (!/^[A-Za-z_]\w*$/.test(name)) fail(`"${name}" is not a valid enum name`);
    const full = qualify(scope, name);
    define(full, "enum");
    const values = new Map<string, number>();
    expect("{");
    while (peek() !== "}") {
      const t = next();
      if (t === "option" || t === "reserved") {
        skipStatement();
        continue;
      }
      if (t === ";") continue;
      expect("=");
      const n = Number(next());
      if (!Number.isInteger(n)) fail(`enum ${name}: the value of ${t} is not a whole number`);
      skipOptions();
      expect(";");
      values.set(t, n);
    }
    expect("}");
    if (!values.size) fail(`enum ${name} has no values`);
    file.enums.push({ name: full, values });
  };

  const parseField = (msg: ProtoMessage, scope: string, first: string, oneof?: string) => {
    // The line the field starts on: what a problem with it names.
    const at = toks[p - 1]?.line ?? 1;
    let label: ProtoField["label"] = "";
    let type = first;
    if (first === "optional" || first === "required" || first === "repeated") {
      label = first;
      type = next();
    }
    let kind: ProtoField["kind"] = "scalar";
    if (type === "map") {
      expect("<");
      const k = next();
      expect(",");
      const v = next();
      expect(">");
      type = `map<${k},${v}>`;
      kind = "map";
    }
    const name = next();
    if (!/^[A-Za-z_]\w*$/.test(name)) fail(`"${name}" is not a valid field name`);
    expect("=");
    const number = Number(next());
    if (!Number.isInteger(number) || number < 1 || number > 536870911) {
      fail(`field ${name}: its number must be from 1 to 536870911`);
    }
    if (number >= 19000 && number <= 19999)
      fail(`field ${name}: numbers 19000 to 19999 are reserved`);
    skipOptions();
    expect(";");
    if (msg.fields.some((f) => f.number === number)) {
      fail(`message ${msg.name}: the number ${number} is used twice`, at);
    }
    if (msg.fields.some((f) => f.name === name)) {
      fail(`message ${msg.name}: the field ${name} appears twice`, at);
    }
    const field: ProtoField = { name, number, label, type, kind, ...(oneof ? { oneof } : {}) };
    msg.fields.push(field);
    if (kind === "map") {
      const v = type.slice(type.indexOf(",") + 1, -1);
      if (!SCALARS.has(v)) pending.push({ field, scope, line: toks[p - 1]?.line ?? 1 });
    } else if (!SCALARS.has(type)) {
      pending.push({ field, scope, line: toks[p - 1]?.line ?? 1 });
    }
  };

  const parseMessage = (scope: string) => {
    const name = next();
    if (!/^[A-Za-z_]\w*$/.test(name)) fail(`"${name}" is not a valid message name`);
    const full = qualify(scope, name);
    define(full, "message");
    const msg: ProtoMessage = { name: full, fields: [], oneofs: [] };
    file.messages.push(msg);
    expect("{");
    while (peek() !== "}") {
      if (p >= toks.length) fail(`message ${name} is not closed`);
      const t = next();
      if (t === ";") continue;
      if (t === "message") parseMessage(full);
      else if (t === "enum") parseEnum(full);
      else if (t === "option" || t === "reserved" || t === "extensions" || t === "extend")
        skipStatement();
      else if (t === "oneof") {
        const oname = next();
        msg.oneofs.push(oname);
        expect("{");
        while (peek() !== "}") {
          const f = next();
          if (f === "option") {
            skipStatement();
            continue;
          }
          if (f === ";") continue;
          parseField(msg, full, f, oname);
        }
        expect("}");
      } else if (t === "group") fail(`message ${name}: groups are not supported`);
      else parseField(msg, full, t);
    }
    expect("}");
  };

  while (p < toks.length) {
    const t = next();
    if (t === ";") continue;
    if (t === "syntax" || t === "edition") {
      expect("=");
      const v = unquote(next());
      expect(";");
      if (t === "edition") fail("editions are not supported; use syntax proto2 or proto3");
      if (v !== "proto2" && v !== "proto3") fail(`"${v}" is not a syntax this registry reads`);
      file.syntax = v as ProtoFile["syntax"];
    } else if (t === "package") {
      file.package = next();
      expect(";");
    } else if (t === "import") {
      let path = next();
      if (path === "public" || path === "weak") path = next();
      expect(";");
      file.imports.push(unquote(path));
    } else if (t === "option") skipStatement();
    else if (t === "message") parseMessage(file.package);
    else if (t === "enum") parseEnum(file.package);
    else if (t === "service" || t === "extend") skipStatement();
    else fail(`"${t}" is not expected here`);
  }
  if (!file.messages.length) throw new SchemaDefinitionError("the file defines no message");

  for (const imp of file.imports) {
    for (const n of WELL_KNOWN[imp] ?? []) {
      types.set(`google.protobuf.${n}`, n === "NullValue" ? "enum" : "message");
    }
  }

  // Protobuf's scoping: the innermost enclosing scope first, then outward.
  const resolve = (name: string, scope: string): string | null => {
    if (name.startsWith(".")) return types.has(name.slice(1)) ? name.slice(1) : null;
    let s = scope;
    for (;;) {
      const cand = s ? `${s}.${name}` : name;
      if (types.has(cand)) return cand;
      if (!s) return null;
      const i = s.lastIndexOf(".");
      s = i >= 0 ? s.slice(0, i) : "";
    }
  };
  for (const { field, scope, line } of pending) {
    if (field.kind === "map") {
      const v = field.type.slice(field.type.indexOf(",") + 1, -1);
      const full = resolve(v, scope);
      if (!full)
        throw new SchemaDefinitionError(
          `line ${line}: the type "${v}" is not defined here or in a reference`,
        );
      field.type = `${field.type.slice(0, field.type.indexOf(",") + 1)}${full}>`;
      continue;
    }
    const full = resolve(field.type, scope);
    if (!full) {
      throw new SchemaDefinitionError(
        `line ${line}: the type "${field.type}" is not defined here or in a reference`,
      );
    }
    field.type = full;
    field.kind = types.get(full)!;
  }
  return { file, types };
}

/** Kinds that read each other's bytes (the same wire type, the same meaning). */
function wireGroup(type: string): string {
  if (["int32", "int64", "uint32", "uint64", "bool"].includes(type)) return "varint";
  if (["sint32", "sint64"].includes(type)) return "zigzag";
  if (["fixed32", "sfixed32"].includes(type)) return "fixed32";
  if (["fixed64", "sfixed64"].includes(type)) return "fixed64";
  if (["string", "bytes"].includes(type)) return "bytes";
  return type;
}

/**
 * Can a reader holding `reader` read messages written with `writer`? The
 * problems that say why not; none means it can.
 */
export function protobufReadProblems(reader: ProtoSchema, writer: ProtoSchema): string[] {
  const problems: string[] = [];
  const rMsgs = new Map(reader.file.messages.map((m) => [m.name, m]));
  for (const wm of writer.file.messages) {
    if (problems.length >= 20) break;
    const rm = rMsgs.get(wm.name);
    if (!rm) {
      problems.push(`message ${wm.name}: the writer has it, and the reader does not`);
      continue;
    }
    const rByNum = new Map(rm.fields.map((f) => [f.number, f]));
    const wByNum = new Map(wm.fields.map((f) => [f.number, f]));
    for (const wf of wm.fields) {
      const rf = rByNum.get(wf.number);
      if (!rf) continue; // an unknown field is skipped by the reader
      const at = `${shortName(wm.name)}.${rf.name} (field ${wf.number})`;
      if ((rf.label === "repeated") !== (wf.label === "repeated")) {
        if (!(rf.label === "repeated" && wf.kind === "scalar" && wireGroup(wf.type) === "bytes")) {
          problems.push(
            `${at}: ${wf.label === "repeated" ? "repeated" : "single"} to the writer, ${rf.label === "repeated" ? "repeated" : "single"} to the reader`,
          );
          continue;
        }
      }
      if (rf.kind !== wf.kind) {
        problems.push(
          `${at}: a ${wf.kind} to the writer (${wf.type}), a ${rf.kind} to the reader (${rf.type})`,
        );
        continue;
      }
      if (rf.kind === "scalar" && wireGroup(rf.type) !== wireGroup(wf.type)) {
        problems.push(`${at}: a ${wf.type} cannot be read as a ${rf.type}`);
      } else if (
        (rf.kind === "message" || rf.kind === "enum" || rf.kind === "map") &&
        rf.type !== wf.type
      ) {
        problems.push(`${at}: the type changed from ${wf.type} to ${rf.type}`);
      }
      if (rf.label === "required" && wf.label !== "required") {
        problems.push(`${at}: required by the reader, and the writer may leave it out`);
      }
    }
    for (const rf of rm.fields) {
      if (rf.label === "required" && !wByNum.has(rf.number)) {
        problems.push(
          `${shortName(rm.name)}.${rf.name} (field ${rf.number}): required by the reader, and the writer does not write it`,
        );
      }
    }
    // Fields that were separate and now share a oneof: setting one clears the other.
    for (const o of rm.oneofs) {
      const joined = rm.fields.filter((f) => f.oneof === o && wByNum.has(f.number));
      const fromOutside = joined.filter((f) => wByNum.get(f.number)!.oneof !== o);
      const existed = wm.oneofs.includes(o);
      if (fromOutside.length >= 2 || (fromOutside.length && existed)) {
        problems.push(
          `${shortName(rm.name)}: ${fromOutside.map((f) => f.name).join(", ")} moved into the oneof ${o}, so a message that set ${fromOutside.length >= 2 ? "them together" : "it alongside the others"} reads differently`,
        );
      }
    }
  }
  return problems;
}

function shortName(full: string): string {
  const i = full.lastIndexOf(".");
  return i >= 0 ? full.slice(i + 1) : full;
}

/** The first message's fields and their types, as the field summary shows them. */
export function protobufTopFields(s: ProtoSchema): Record<string, string> | null {
  const m = s.file.messages[0];
  if (!m) return null;
  return Object.fromEntries(
    m.fields.map((f) => [
      f.name,
      `${f.kind === "scalar" || f.kind === "map" ? f.type : shortName(f.type)}${f.label === "repeated" ? "[]" : ""}`,
    ]),
  );
}
