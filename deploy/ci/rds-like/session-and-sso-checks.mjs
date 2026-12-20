// Two things a managed PostgreSQL does not give by itself, and the deploys set
// (found on a real RDS): the token of a session that has ended is refused by
// the data API, and single sign-on is there to be set up.
//
//   node session-and-sso-checks.mjs <PostgREST> <GoTrue>
const [rest, auth] = process.argv.slice(2);
let failed = 0;
const check = (name, ok, saw) => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${saw}`}`);
  if (!ok) failed += 1;
};
const call = async (url, init = {}) => {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  const text = await r.text();
  return { status: r.status, text, json: () => JSON.parse(text) };
};

const email = `ended-${Date.now()}@example.test`;
const signUp = await call(`${auth}/signup`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, password: `Pw-${Math.random().toString(36).slice(2)}-9` }),
});
const token = signUp.status === 200 ? signUp.json().access_token : null;
check("GoTrue signs a person up", Boolean(token), `${signUp.status} ${signUp.text.slice(0, 200)}`);

const bearer = { headers: { authorization: `Bearer ${token}` } };
const before = await call(`${rest}/agents?select=id&limit=1`, bearer);
check("their token reads the data API", before.status === 200, `${before.status} ${before.text}`);
const out = await call(`${auth}/logout?scope=global`, { method: "POST", ...bearer });
check("they sign out everywhere", out.status === 204, out.status);
const after = await call(`${rest}/agents?select=id&limit=1`, bearer);
check(
  "the same token, not yet expired, is refused",
  after.status === 401 || after.status === 403,
  `${after.status} ${after.text.slice(0, 200)}`,
);

const meta = await call(`${auth}/sso/saml/metadata`);
check(
  "GoTrue serves its single sign-on metadata, signed with the key the deploy makes",
  meta.status === 200 && /EntityDescriptor/.test(meta.text) && /X509Certificate/.test(meta.text),
  `${meta.status} ${meta.text.slice(0, 200)}`,
);
process.exitCode = failed ? 1 : 0;
