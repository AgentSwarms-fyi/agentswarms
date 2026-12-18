// A registered schema's fields, and the changes between two, in words.
//
// Shared by the registry check (registryCheck.server.ts), the alerts a run
// raises (streamFindings.server.ts) and the tests. Pure: text in, text out.
// Field names and types only, never a value from a message.

/** A schema's top-level fields and their types, read from its text. */
export function schemaFields(type: string, text: string): Record<string, string> | null {
  try {
    if (type === "AVRO") {
      const tree = JSON.parse(text) as {
        type?: unknown;
        fields?: { name: string; type: unknown }[];
      };
      if (!tree || typeof tree !== "object" || !Array.isArray(tree.fields)) return null;
      const name = (t: unknown): string => {
        if (Array.isArray(t)) return t.map(name).join("|");
        if (t && typeof t === "object") {
          const o = t as { type?: unknown; logicalType?: string };
          return o.logicalType ?? name(o.type);
        }
        return String(t);
      };
      return Object.fromEntries(tree.fields.map((f) => [f.name, name(f.type)]));
    }
    if (type === "JSON") {
      const tree = JSON.parse(text) as {
        properties?: Record<string, { type?: unknown; $ref?: string }>;
      };
      if (!tree?.properties || typeof tree.properties !== "object") return null;
      return Object.fromEntries(
        Object.entries(tree.properties).map(([k, p]) => [
          k,
          typeof p?.type === "string"
            ? p.type
            : Array.isArray(p?.type)
              ? (p.type as string[]).join("|")
              : p?.$ref
                ? "ref"
                : "any",
        ]),
      );
    }
    if (type === "PROTOBUF") {
      // The first message's own fields: comments out, nested blocks skipped.
      const src = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
      const start = /\bmessage\s+\w+\s*\{/.exec(src);
      if (!start) return null;
      let depth = 1;
      let i = start.index + start[0].length;
      let body = "";
      for (; i < src.length && depth > 0; i++) {
        const ch = src[i];
        if (ch === "{") depth++;
        else if (ch === "}") depth--;
        if (depth === 1 && ch !== "}") body += ch;
        else if (depth === 1 && ch === "}") body += " ";
      }
      const out: Record<string, string> = {};
      const field =
        /(?:^|[;{}\s])(repeated\s+|optional\s+|required\s+)?(map\s*<\s*[\w.]+\s*,\s*[\w.]+\s*>|[\w.]+)\s+(\w+)\s*=\s*\d+/g;
      for (const m of body.matchAll(field)) {
        const [, label, type, fname] = m;
        if (["message", "enum", "oneof", "option", "reserved", "extensions"].includes(type))
          continue;
        out[fname] = `${type.replace(/\s+/g, "")}${label?.trim() === "repeated" ? "[]" : ""}`;
      }
      return Object.keys(out).length ? out : null;
    }
  } catch {
    return null;
  }
  return null;
}

/** The field changes between two schemas, in words: column names and types, never values. */
export function describeFieldChanges(
  before: Record<string, string> | undefined,
  after: Record<string, string> | undefined,
): string {
  const a = before ?? {};
  const b = after ?? {};
  const added = Object.keys(b).filter((k) => !(k in a));
  const removed = Object.keys(a).filter((k) => !(k in b));
  const changed = Object.keys(b).filter((k) => k in a && a[k] !== b[k]);
  const parts: string[] = [];
  if (added.length) parts.push(`added ${added.map((k) => `${k} (${b[k]})`).join(", ")}`);
  if (removed.length) parts.push(`removed ${removed.join(", ")}`);
  if (changed.length) {
    parts.push(`changed ${changed.map((k) => `${k} from ${a[k]} to ${b[k]}`).join(", ")}`);
  }
  return parts.join("; ");
}
