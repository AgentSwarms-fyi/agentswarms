// The pure rules for a connected schema registry, apart from the server code
// that calls it (remote.server.ts), so they can be read and tested alone:
// what address is accepted, and what the app's own address for the registry
// passes on to it.

/** A reason the app will not call, or could not read, a connected registry; its message is for people. */
export class RemoteRefusal extends Error {}

/** The address as stored: http(s), no credentials in it, no trailing slash. */
export function cleanRegistryUrl(raw: string): string {
  const url = raw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s]+(\/\S*)?$/i.test(url)) {
    throw new RemoteRefusal(
      "The registry's address starts with http:// or https:// and has no spaces, like https://registry.example.com or http://schema-registry:8081.",
    );
  }
  if (/^https?:\/\/[^/]*@/i.test(url)) {
    throw new RemoteRefusal(
      "Put the registry's username and password in secrets, not in its address.",
    );
  }
  if (/[?#]/.test(url)) {
    throw new RemoteRefusal("The registry's address has no ? or # part: give its base address.");
  }
  if (url.length > 2000) throw new RemoteRefusal("The registry's address is too long.");
  return url;
}

/**
 * What the app's own address for a connected registry passes on: the reads a
 * serializer, a deserializer or a pipeline run makes, and the two lookups
 * that keep nothing (is this definition registered; would it be compatible).
 * Registering, configuring and deleting go to the registry's own address.
 */
const PASSED_GETS: RegExp[] = [
  /^$/,
  /^schemas$/,
  /^schemas\/types$/,
  /^schemas\/ids\/\d+$/,
  /^schemas\/ids\/\d+\/(schema|subjects|versions)$/,
  /^subjects$/,
  /^subjects\/[^/]+\/versions$/,
  /^subjects\/[^/]+\/versions\/(latest|-1|\d+)$/,
  /^subjects\/[^/]+\/versions\/(latest|-1|\d+)\/(schema|referencedby)$/,
  /^config$/,
  /^config\/[^/]+$/,
  /^mode$/,
  /^mode\/[^/]+$/,
];
const PASSED_POSTS: RegExp[] = [
  /^subjects\/[^/]+$/,
  /^compatibility\/subjects\/[^/]+\/versions$/,
  /^compatibility\/subjects\/[^/]+\/versions\/(latest|-1|\d+)$/,
];
const PASSED_QUERY = new Set([
  "deleted",
  "deletedOnly",
  "defaultToGlobal",
  "verbose",
  "normalize",
  "subject",
  "subjectPrefix",
  "latestOnly",
  "fetchMaxId",
  "format",
  "offset",
  "limit",
  "lookupDeletedSchema",
]);
/** The most of a lookup's body passed on. */
export const MAX_PASSED_BODY = 1024 * 1024;

/** The path's shape for matching: each decoded segment, its own slashes escaped. */
export function shapeOf(parts: string[]): string {
  return parts.map((p) => p.replace(/\//g, "%2F")).join("/");
}

/** Does the app's address pass this request on to a connected registry? */
export function connectedPassThrough(method: string, parts: string[]): boolean {
  const shape = shapeOf(parts);
  const m = method.toUpperCase();
  if (m === "GET") return PASSED_GETS.some((r) => r.test(shape));
  if (m === "POST") return PASSED_POSTS.some((r) => r.test(shape));
  return false;
}

/** The query a connected registry is sent: only the protocol's own keys. */
export function passedQuery(incoming: URLSearchParams): URLSearchParams {
  const query = new URLSearchParams();
  for (const [k, v] of incoming) if (PASSED_QUERY.has(k)) query.append(k, v);
  return query;
}
