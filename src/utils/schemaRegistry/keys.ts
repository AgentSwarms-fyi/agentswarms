// How the Schema Registry pages name a schema and a version, for both kinds
// of registry. A schema kept here is its row's id; a connected registry's
// schema is the registry's id and the subject's name, "<registry id>:<subject>"
// (subjects may hold any character, colons included, so the id comes first
// and is fixed-length). A connected version is "v<number>".

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SchemaKey =
  { kind: "builtin"; id: string } | { kind: "connected"; registryId: string; subject: string };

export function connectedSchemaKey(registryId: string, subject: string): string {
  return `${registryId}:${subject}`;
}

export function parseSchemaKey(key: string): SchemaKey | null {
  if (UUID.test(key)) return { kind: "builtin", id: key };
  const registryId = key.slice(0, 36);
  const subject = key.slice(37);
  if (key[36] === ":" && UUID.test(registryId) && subject.length >= 1 && subject.length <= 1000) {
    return { kind: "connected", registryId, subject };
  }
  return null;
}

export function connectedVersionId(version: number): string {
  return `v${version}`;
}

export function parseConnectedVersionId(id: string): number | null {
  const m = /^v(\d{1,9})$/.exec(id);
  return m ? Number(m[1]) : null;
}
