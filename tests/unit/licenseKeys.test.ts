// Licence keys: what a genuine one looks like to this app, and every way one
// can be refused, with the words the admin then reads. The signing keys here
// are made for the test, so nothing in the repository can sign a real key.
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";

import { describe, expect, it } from "vitest";

import { readPayload, type LicensePayload } from "@/lib/license/format";
import { LICENSE_PUBLIC_KEYS } from "@/lib/license/publicKeys";
import { bannerFor, licenseStatus, reminderDue, daysUntil } from "@/lib/license/rules";
import { verifyLicenseKey } from "@/lib/license/verify.server";

const INSTALL = "6f1c2c0e-8f53-4a43-9c55-1a2b3c4d5e6f";
const pair = generateKeyPairSync("ed25519");
const other = generateKeyPairSync("ed25519");
const spki = (k: KeyObject) => k.export({ type: "spki", format: "der" }).toString("base64");
const KEYS = { "test-1": spki(pair.publicKey) };

function payload(over: Partial<LicensePayload> = {}): LicensePayload {
  return {
    v: 1,
    kid: "test-1",
    id: "lic_0001",
    kind: "paid",
    licensee: "Example Ltd",
    installId: INSTALL,
    seats: 5,
    issuedAt: "2026-12-01T00:00:00Z",
    notBefore: "2026-12-01T00:00:00Z",
    expiresAt: "2027-12-01T00:00:00Z",
    ...over,
  };
}
function keyFor(p: object, privateKey = pair.privateKey): string {
  const body = Buffer.from(JSON.stringify(p)).toString("base64url");
  const sig = sign(null, Buffer.from(`AGS1.${body}`, "ascii"), privateKey).toString("base64url");
  return `AGS1.${body}.${sig}`;
}
const NOW = new Date("2026-12-16T12:00:00Z");
const check = (key: string, installId = INSTALL, now = NOW) =>
  verifyLicenseKey(key, { installId, now, keys: KEYS });

describe("a licence key", () => {
  it("is accepted when genuine, for this install and in its dates", () => {
    const r = check(keyFor(payload()));
    expect(r).toEqual({ ok: true, license: payload() });
  });

  it("is accepted however it was pasted: wrapped, quoted, upper-case install id", () => {
    const k = keyFor(payload());
    const wrapped = `"${k.slice(0, 40)}\n  ${k.slice(40, 90)}\r\n${k.slice(90)}"`;
    expect(check(wrapped).ok).toBe(true);
    expect(check(k, INSTALL.toUpperCase()).ok).toBe(true);
  });

  it("is refused when changed after signing (more seats, a later end)", () => {
    const k = keyFor(payload());
    const [, , sig] = k.split(".");
    const forged = `AGS1.${Buffer.from(JSON.stringify(payload({ seats: 500 }))).toString("base64url")}.${sig}`;
    const r = check(forged);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("signature");
      expect(r.reason).toMatch(/has been changed, or it was not issued by AgentSwarms/);
      expect(r.license).toBeUndefined(); // nothing in a forged key is shown as if it were true
    }
  });

  it("is refused when signed by a key the app does not trust", () => {
    const r = check(keyFor(payload(), other.privateKey));
    expect(r.ok === false && r.code).toBe("signature");
    const unknown = check(keyFor(payload({ kid: "someone-else" })));
    expect(unknown.ok === false && unknown.code).toBe("unknown_signer");
  });

  it("is refused for another installation, and says which install it is for", () => {
    const r = check(keyFor(payload({ installId: "00000000-0000-4000-8000-000000000000" })));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("other_install");
      expect(r.reason).toContain("00000000-0000-4000-8000-000000000000");
      expect(r.license?.seats).toBe(5); // genuine: its details may be shown
    }
  });

  it("is refused before it starts and after it ends, with the date", () => {
    const early = check(keyFor(payload({ notBefore: "2027-01-01T00:00:00Z" })));
    expect(early.ok === false && early.code).toBe("not_yet");
    expect(early.ok === false && early.reason).toContain("1 January 2027");
    const late = check(keyFor(payload({ expiresAt: "2026-12-10T00:00:00Z" })));
    expect(late.ok === false && late.code).toBe("expired");
    expect(late.ok === false && late.reason).toContain("10 December 2026");
    // At the very instant it ends it has ended.
    const edge = check(keyFor(payload()), INSTALL, new Date("2027-12-01T00:00:00Z"));
    expect(edge.ok === false && edge.code).toBe("expired");
  });

  it("is refused, with one plain sentence, when it is not a key at all", () => {
    for (const junk of [
      "",
      "hello",
      "AGS1..",
      "AGS2.e30.e30",
      "AGS1.not-json.xx",
      keyFor({ v: 1 }),
    ]) {
      const r = check(junk);
      expect(r.ok === false && r.code, junk).toBe("format");
    }
  });

  it("names a reason for every refusal", () => {
    expect(readPayload(payload({ seats: 0 })).ok).toBe(false);
    expect(readPayload(payload({ seats: 1.5 })).ok).toBe(false);
    expect(readPayload(payload({ expiresAt: "2026-11-01T00:00:00Z" })).ok).toBe(false);
    expect(readPayload({ ...payload(), kind: "forever" }).ok).toBe(false);
  });

  it("is checked only against the keys built into the app; nothing can add one at run time", () => {
    expect(Object.isFrozen(LICENSE_PUBLIC_KEYS)).toBe(true);
    // No key given: the built-in list, which does not hold the test key.
    const r = verifyLicenseKey(keyFor(payload()), { installId: INSTALL, now: NOW });
    expect(r.ok === false && r.code).toBe("unknown_signer");
  });
});

describe("where an install stands", () => {
  const key = payload({ expiresAt: "2027-01-20T00:00:00Z" });
  const base = { graceUntil: null, otherUsers: 0, seatsUsed: 0, now: NOW };

  it("a one-user install is free and shows nothing", () => {
    const s = licenseStatus({ ...base, key: null });
    expect(s).toEqual({ state: "free" });
    expect(bannerFor(s, NOW)).toBeNull();
    expect(reminderDue(s, null, NOW)).toBe(false);
  });

  it("other users without a key: grace first, then only the root admin", () => {
    const grace = licenseStatus({
      ...base,
      key: null,
      otherUsers: 3,
      graceUntil: "2027-02-16T00:00:00Z",
    });
    expect(grace.state).toBe("grace");
    expect(bannerFor(grace, NOW)?.text).toMatch(
      /free for one user\. The 3 other users here can sign in until 16 February 2027/,
    );
    const after = licenseStatus({
      ...base,
      key: null,
      otherUsers: 3,
      graceUntil: "2026-12-01T00:00:00Z",
    });
    expect(after).toEqual({ state: "admin_only", otherUsers: 3 });
    expect(bannerFor(after, NOW)?.tone).toBe("critical");
  });

  it("a key in its dates; the banner from 60 days before its end", () => {
    const far = licenseStatus({ ...base, key: payload(), seatsUsed: 2 });
    expect(far.state).toBe("active");
    expect(bannerFor(far, NOW)).toBeNull();
    const near = licenseStatus({ ...base, key });
    expect(daysUntil(key.expiresAt, NOW)).toBe(35);
    expect(bannerFor(near, NOW)?.text).toMatch(/^The licence ends on 20 January 2027, in 35 days/);
    // In the reader's calendar: 21:21 UTC on 15 January is the 16th in Kolkata.
    const late = licenseStatus({ ...base, key: payload({ expiresAt: "2027-01-15T21:21:39Z" }) });
    expect(bannerFor(late, NOW)?.text).toMatch(/ends on 15 January 2027/);
    expect(bannerFor(late, NOW, "Asia/Kolkata")?.text).toMatch(/ends on 16 January 2027/);
    expect(bannerFor(late, NOW, "Not/AZone")?.text).toMatch(/ends on 15 January 2027/);
  });

  it("an ended key, a trial included, keeps everyone's work and says so", () => {
    const s = licenseStatus({
      ...base,
      key: payload({ kind: "trial", expiresAt: "2026-12-10T00:00:00Z" }),
    });
    expect(s.state).toBe("expired");
    expect(bannerFor(s, NOW)?.text).toMatch(
      /^The trial ended on 10 December 2026\. Only you can sign in .* everyone's work is kept\./,
    );
  });

  it("reminds weekly from 60 days before the end, and on after it, until a new key", () => {
    const near = licenseStatus({ ...base, key });
    expect(reminderDue(near, null, NOW)).toBe(true);
    expect(reminderDue(near, "2026-12-12T12:00:00Z", NOW)).toBe(false); // four days ago
    expect(reminderDue(near, "2026-12-09T12:00:00Z", NOW)).toBe(true); // a week ago
    const far = licenseStatus({ ...base, key: payload() });
    expect(reminderDue(far, null, NOW)).toBe(false);
    const ended = licenseStatus({ ...base, key: payload({ expiresAt: "2026-12-01T00:00:00Z" }) });
    expect(reminderDue(ended, "2026-12-01T12:00:00Z", NOW)).toBe(true);
  });
});
