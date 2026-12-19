// The built-in schema registry's rules, shared by the page, the server and
// the registry's API: the formats, the compatibility modes, reading a
// definition with its references, and whether a new version may follow the
// ones before it. Pure: no database, no network.

import {
  avroReadProblems,
  avroTypeName,
  parseAvro,
  SchemaDefinitionError,
  type AvroNamed,
  type AvroSchema,
} from "./avro";
import { jsonReadProblems, jsonTopFields, parseJsonSchema, type JsonSchemaDoc } from "./jsonSchema";
import {
  parseProtobuf,
  protobufReadProblems,
  protobufTopFields,
  type ProtoSchema,
} from "./protobuf";

export { SchemaDefinitionError };

export const SCHEMA_FORMATS = ["AVRO", "PROTOBUF", "JSON"] as const;
export type SchemaFormat = (typeof SCHEMA_FORMATS)[number];

export const FORMAT_LABELS: Record<SchemaFormat, string> = {
  AVRO: "Avro",
  PROTOBUF: "Protobuf",
  JSON: "JSON Schema",
};

/** The modes, by the names the registry API uses. */
export const COMPATIBILITY_MODES = [
  "BACKWARD",
  "BACKWARD_TRANSITIVE",
  "FORWARD",
  "FORWARD_TRANSITIVE",
  "FULL",
  "FULL_TRANSITIVE",
  "NONE",
] as const;
export type CompatibilityMode = (typeof COMPATIBILITY_MODES)[number];

/** How the page names each mode, and what it promises, in one line. */
export const COMPATIBILITY_LABELS: Record<CompatibilityMode, { label: string; hint: string }> = {
  BACKWARD: {
    label: "Backward",
    hint: "Readers on the new version read data written with the one before. Delete fields, or add optional ones. Recommended.",
  },
  BACKWARD_TRANSITIVE: {
    label: "Backward, all versions",
    hint: "The same, against every version since the checkpoint.",
  },
  FORWARD: {
    label: "Forward",
    hint: "Readers on the version before read data written with the new one. Add fields, or delete optional ones.",
  },
  FORWARD_TRANSITIVE: {
    label: "Forward, all versions",
    hint: "The same, against every version since the checkpoint.",
  },
  FULL: {
    label: "Full",
    hint: "Backward and forward against the version before: add or delete optional fields only.",
  },
  FULL_TRANSITIVE: {
    label: "Full, all versions",
    hint: "Backward and forward against every version since the checkpoint.",
  },
  NONE: { label: "None", hint: "No check: any definition is accepted as the next version." },
};

/** The eighth choice on the page: no versions after the ones there are. */
export const READ_ONLY_LABEL = {
  label: "Disabled",
  hint: "No new versions. The ones there are stay readable.",
};

export const DEFINITION_MAX_BYTES = 200_000;
export const METADATA_MAX_PAIRS = 10;

export type ResolvedReference = {
  /** As the definition names it: an Avro type's full name, an import path, a $ref. */
  name: string;
  subject: string;
  version: number;
  format: SchemaFormat;
  definition: string;
  references: ResolvedReference[];
};

export type ParsedSchema =
  | { format: "AVRO"; avro: AvroSchema }
  | { format: "JSON"; json: JsonSchemaDoc }
  | { format: "PROTOBUF"; proto: ProtoSchema };

/** Read a definition with the definitions its references resolved to. Throws SchemaDefinitionError. */
export function parseSchema(
  format: SchemaFormat,
  definition: string,
  references: ResolvedReference[] = [],
): ParsedSchema {
  if (new TextEncoder().encode(definition).length > DEFINITION_MAX_BYTES) {
    throw new SchemaDefinitionError(`a definition is at most ${DEFINITION_MAX_BYTES / 1000} KB`);
  }
  if (!definition.trim()) throw new SchemaDefinitionError("the definition is empty");
  for (const r of references) {
    if (r.format !== format) {
      throw new SchemaDefinitionError(
        `the reference "${r.name}" is ${FORMAT_LABELS[r.format]}, and this schema is ${FORMAT_LABELS[format]}`,
      );
    }
  }
  if (format === "AVRO") {
    const known = new Map<string, AvroNamed>();
    const add = (refs: ResolvedReference[], depth: number) => {
      if (depth > 16) throw new SchemaDefinitionError("references nest more than 16 deep");
      for (const r of refs) {
        add(r.references, depth + 1);
        const parsed = wrap(r, () => parseAvro(r.definition, known));
        for (const [k, v] of parsed.named) known.set(k, v);
      }
    };
    add(references, 0);
    return { format, avro: parseAvro(definition, known) };
  }
  if (format === "JSON") {
    const refs = new Map<string, boolean | Record<string, never>>();
    const add = (list: ResolvedReference[], depth: number) => {
      if (depth > 16) throw new SchemaDefinitionError("references nest more than 16 deep");
      for (const r of list) {
        add(r.references, depth + 1);
        const doc = wrap(r, () => parseJsonSchema(r.definition, refs as never));
        refs.set(r.name, doc.root as never);
      }
    };
    add(references, 0);
    return { format, json: parseJsonSchema(definition, refs as never) };
  }
  const known = new Map<string, "message" | "enum">();
  const add = (list: ResolvedReference[], depth: number) => {
    if (depth > 16) throw new SchemaDefinitionError("references nest more than 16 deep");
    for (const r of list) {
      add(r.references, depth + 1);
      const parsed = wrap(r, () => parseProtobuf(r.definition, known));
      for (const [k, v] of parsed.types) known.set(k, v);
    }
  };
  add(references, 0);
  const proto = parseProtobuf(definition, known);
  const names = new Set(references.map((r) => r.name));
  for (const imp of proto.file.imports) {
    if (!imp.startsWith("google/protobuf/") && !names.has(imp)) {
      throw new SchemaDefinitionError(
        `it imports "${imp}", which is not one of its references (add it as a reference named "${imp}")`,
      );
    }
  }
  return { format, proto };
}

function wrap<T>(r: ResolvedReference, read: () => T): T {
  try {
    return read();
  } catch (e) {
    if (e instanceof SchemaDefinitionError) {
      throw new SchemaDefinitionError(
        `the reference "${r.name}" (${r.subject} version ${r.version}): ${e.message}`,
      );
    }
    throw e;
  }
}

/** Why a reader holding `reader` cannot read data written with `writer`; none when it can. */
export function readProblems(reader: ParsedSchema, writer: ParsedSchema): string[] {
  if (reader.format === "AVRO" && writer.format === "AVRO")
    return avroReadProblems(reader.avro, writer.avro);
  if (reader.format === "JSON" && writer.format === "JSON")
    return jsonReadProblems(reader.json, writer.json);
  if (reader.format === "PROTOBUF" && writer.format === "PROTOBUF") {
    return protobufReadProblems(reader.proto, writer.proto);
  }
  return [
    `a ${FORMAT_LABELS[writer.format]} schema cannot follow a ${FORMAT_LABELS[reader.format]} one`,
  ];
}

export type CompatibilityResult = { compatible: boolean; messages: string[] };

/**
 * Whether `candidate` may follow `previous` (newest first, from the
 * checkpoint on) under `mode`. A plain mode compares with the newest only;
 * a transitive one with each.
 */
export function checkCompatibility(
  mode: CompatibilityMode,
  candidate: ParsedSchema,
  previous: { version: number; parsed: ParsedSchema }[],
): CompatibilityResult {
  if (mode === "NONE" || !previous.length) return { compatible: true, messages: [] };
  const against = mode.endsWith("_TRANSITIVE") ? previous : previous.slice(0, 1);
  const backward = mode.startsWith("BACKWARD") || mode.startsWith("FULL");
  const forward = mode.startsWith("FORWARD") || mode.startsWith("FULL");
  const messages: string[] = [];
  for (const p of against) {
    if (backward) {
      for (const m of readProblems(candidate, p.parsed)) {
        messages.push(`It cannot read data written with version ${p.version}: ${m}`);
      }
    }
    if (forward) {
      for (const m of readProblems(p.parsed, candidate)) {
        messages.push(`Version ${p.version} cannot read data written with it: ${m}`);
      }
    }
    if (messages.length >= 25) break;
  }
  return { compatible: messages.length === 0, messages: messages.slice(0, 25) };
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
 * A definition with its spacing, key order (JSON) and comments (Protobuf)
 * taken out: two texts that say the same thing are one version.
 */
export function canonicalDefinition(format: SchemaFormat, text: string): string {
  if (format === "PROTOBUF") {
    return text
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/\/\/[^\n]*/g, " ")
      .replace(/\s+/g, " ")
      .replace(/\s*([{}();=<>,[\]])\s*/g, "$1")
      .trim();
  }
  try {
    return stable(JSON.parse(text));
  } catch {
    return text.trim();
  }
}

/** A definition laid out for reading and comparing: JSON indented, Protobuf as written. */
export function prettyDefinition(format: SchemaFormat, text: string): string {
  if (format === "PROTOBUF") return text.replace(/\r\n/g, "\n").replace(/\s+$/, "");
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** The top-level fields and their types, for "added coupon (null|string)". */
export function topFields(parsed: ParsedSchema): Record<string, string> | null {
  if (parsed.format === "AVRO") {
    const root = parsed.avro.root;
    const rec = root.kind === "named" ? parsed.avro.named.get(root.name) : undefined;
    if (!rec || rec.kind !== "record") return null;
    // Unions written as the pipelines' alerts write them: null|string.
    return Object.fromEntries(
      rec.fields.map((f) => [f.name, avroTypeName(f.type).replace(/ \| /g, "|")]),
    );
  }
  if (parsed.format === "JSON") return jsonTopFields(parsed.json);
  return protobufTopFields(parsed.proto);
}
