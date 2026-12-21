// HS256 JWTs the way Supabase issues them. Usage: node jwt.mjs <secret> <role> [sub]
import { createHmac } from "node:crypto";

const [, , secret, role, sub] = process.argv;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
// A day: a rig left running for a browser (KEEP=1) outlives an hour, and every
// server-side read then fails with "JWT expired".
const header = b64({ alg: "HS256", typ: "JWT" });
const payload = b64({
  role,
  iss: "supabase",
  iat: now,
  exp: now + 86_400,
  ...(sub ? { sub, aud: "authenticated" } : {}),
});
const sig = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
process.stdout.write(`${header}.${payload}.${sig}`);
