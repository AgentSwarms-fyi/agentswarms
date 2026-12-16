// The public halves of the keys that sign licence keys, by key id.
//
// The private halves never come near this repository: the key tool keeps
// them, encrypted with a passphrase, on the vendor's own machine. A key id
// stays here for as long as keys it signed may still be in use, so rotating
// means adding a new id, not replacing one.
//
// Nothing at run time can add to this list (no setting, no environment
// variable): a list that could be extended would let anyone sign their own
// keys. Tests pass their own keys to verifyLicenseKey instead.
//
// Values: the Ed25519 public key as SPKI DER, base64.
export const LICENSE_PUBLIC_KEYS: Readonly<Record<string, string>> = Object.freeze({
  // The first signing key, made with the key tool's keygen on 2026-12-17.
  // A PUBLIC key, meant to be published; not a secret. gitleaks:allow
  "k-1cc6d0e8e9a8": "MCowBQYDK2VwAyEAaLiKwdOa1yLskq2Zod3tGUXlvu+IgjzmghMbCdSTtB0=", // gitleaks:allow
});
