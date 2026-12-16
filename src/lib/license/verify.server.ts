// Checking a licence key, offline: its signature against the public keys
// this version knows, that it is for this installation, and that today is
// inside its dates. No network call, so an installation with no way out
// (air-gapped) checks a key exactly as any other does.
import { createPublicKey, verify } from "node:crypto";

import { KEY_PREFIX, normaliseKey, readPayload, type LicensePayload } from "./format";
import { LICENSE_PUBLIC_KEYS } from "./publicKeys";

export type VerifyFailure =
  "format" | "unknown_signer" | "signature" | "other_install" | "not_yet" | "expired";

export type VerifyResult =
  | { ok: true; license: LicensePayload }
  | {
      ok: false;
      code: VerifyFailure;
      reason: string;
      /** Present when the key is genuine (its signature checks) but cannot be used now. */
      license?: LicensePayload;
    };

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

export function verifyLicenseKey(
  text: string,
  opts: { installId: string; now?: Date; keys?: Readonly<Record<string, string>> },
): VerifyResult {
  const keys = opts.keys ?? LICENSE_PUBLIC_KEYS;
  const now = opts.now ?? new Date();
  const damaged = {
    ok: false as const,
    code: "format" as const,
    reason:
      "This is not a complete licence key. Copy the whole key, from AGS1. to its last character, and paste it again.",
  };
  const key = normaliseKey(text);
  const parts = key.split(".");
  if (parts.length !== 3 || parts[0] !== KEY_PREFIX || !parts[1] || !parts[2]) return damaged;

  let payload: LicensePayload;
  try {
    const read = readPayload(JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")));
    if (!read.ok) return damaged;
    payload = read.payload;
  } catch {
    return damaged;
  }

  const spki = keys[payload.kid];
  if (!spki)
    return {
      ok: false,
      code: "unknown_signer",
      reason:
        "This key was signed by a key this version of AgentSwarms does not know. Check it came from AgentSwarms, or update AgentSwarms.",
    };
  let genuine = false;
  try {
    const publicKey = createPublicKey({
      key: Buffer.from(spki, "base64"),
      format: "der",
      type: "spki",
    });
    genuine = verify(
      null,
      Buffer.from(`${KEY_PREFIX}.${parts[1]}`, "ascii"),
      publicKey,
      Buffer.from(parts[2], "base64url"),
    );
  } catch {
    genuine = false;
  }
  if (!genuine)
    return {
      ok: false,
      code: "signature",
      reason:
        "This key's signature does not match what it says: it has been changed, or it was not issued by AgentSwarms.",
    };

  if (payload.installId !== opts.installId.toLowerCase())
    return {
      ok: false,
      code: "other_install",
      reason: `This key is for another installation (${payload.installId}). Ask for a key for this one; its install ID is on this page.`,
      license: payload,
    };
  if (Date.parse(payload.notBefore) > now.getTime())
    return {
      ok: false,
      code: "not_yet",
      reason: `This key starts on ${day(payload.notBefore)}. Apply it then, or ask for one that starts now.`,
      license: payload,
    };
  if (Date.parse(payload.expiresAt) <= now.getTime())
    return {
      ok: false,
      code: "expired",
      reason: `This key ended on ${day(payload.expiresAt)}.`,
      license: payload,
    };
  return { ok: true, license: payload };
}
