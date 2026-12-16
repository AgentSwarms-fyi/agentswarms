// A licence key: what it says, and how it is written down.
//
//   AGS1.<payload>.<signature>
//
// payload   the JSON below, base64url
// signature Ed25519 over the ASCII of "AGS1.<payload>", base64url
//
// The key tool (a private repository, run on the vendor's own machine) signs
// keys; this app only checks them, offline, with the public keys in
// publicKeys.ts. A key is for one installation (its install ID, shown on
// Admin → Licence) and says how many users it adds: the root admin, who
// installed the instance, is free and never counts.
//
// Pure and dependency-free, so the page, the server and the tests share it.

export const KEY_PREFIX = "AGS1";

export type LicenseKind = "trial" | "paid";

export type LicensePayload = {
  v: 1;
  /** Which signing key signed it (publicKeys.ts). */
  kid: string;
  /** This key's own id, for the vendor's log and the Licence page. */
  id: string;
  kind: LicenseKind;
  /** Who it is for: an organisation's name. */
  licensee: string;
  /** The installation it is for (license_state.install_id). */
  installId: string;
  /** How many users besides the root admin. */
  seats: number;
  issuedAt: string;
  notBefore: string;
  expiresAt: string;
};

/** Pasted keys arrive wrapped across lines, in quotes, or with spaces. */
export function normaliseKey(text: string): string {
  return text.replace(/[\s"'`]+/g, "");
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The payload's fields, each the right shape, or a reason it is not. */
export function readPayload(value: unknown): { ok: true; payload: LicensePayload } | { ok: false } {
  if (!value || typeof value !== "object") return { ok: false };
  const p = value as Record<string, unknown>;
  const text = (k: string, max = 200) =>
    typeof p[k] === "string" && (p[k] as string).length > 0 && (p[k] as string).length <= max;
  if (p.v !== 1) return { ok: false };
  if (!text("kid", 64) || !text("id", 64) || !text("licensee")) return { ok: false };
  if (p.kind !== "trial" && p.kind !== "paid") return { ok: false };
  if (typeof p.installId !== "string" || !UUID.test(p.installId)) return { ok: false };
  if (
    typeof p.seats !== "number" ||
    !Number.isInteger(p.seats) ||
    p.seats < 1 ||
    p.seats > 1_000_000
  )
    return { ok: false };
  for (const k of ["issuedAt", "notBefore", "expiresAt"])
    if (typeof p[k] !== "string" || !ISO.test(p[k] as string)) return { ok: false };
  if (Date.parse(p.expiresAt as string) <= Date.parse(p.notBefore as string)) return { ok: false };
  return {
    ok: true,
    payload: {
      v: 1,
      kid: p.kid as string,
      id: p.id as string,
      kind: p.kind,
      licensee: (p.licensee as string).trim(),
      installId: (p.installId as string).toLowerCase(),
      seats: p.seats,
      issuedAt: p.issuedAt as string,
      notBefore: p.notBefore as string,
      expiresAt: p.expiresAt as string,
    },
  };
}
