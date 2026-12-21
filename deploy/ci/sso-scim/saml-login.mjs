// One sign-in through the identity provider, as a browser makes it, for
// deploy/ci/sso-scim/run.sh: GoTrue's /sso for the email domain, Keycloak's
// sign-in form, the signed assertion posted back to GoTrue's ACS, and where
// GoTrue then sends the browser.
//
//   node saml-login.mjs <public URL> <domain> <username> <password>
//
// Prints one line of JSON: { ok, access_token?, refresh_token?, error?, step? }.
// Exits 0 either way: whether a sign-in should work is the rig's to say.
const [base, domain, username, password] = process.argv.slice(2);
const jar = new Map(); // host -> Map(name -> value)

function remember(url, res) {
  const host = new URL(url).host;
  const cookies = jar.get(host) ?? new Map();
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const [pair] = c.split(";");
    const at = pair.indexOf("=");
    cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1));
  }
  jar.set(host, cookies);
}
function cookieFor(url) {
  const cookies = jar.get(new URL(url).host);
  return cookies ? [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") : "";
}
async function go(url, init = {}) {
  let at = url;
  for (let hops = 0; hops < 10; hops++) {
    const res = await fetch(at, {
      ...init,
      redirect: "manual",
      headers: { ...(init.headers ?? {}), cookie: cookieFor(at) },
      signal: AbortSignal.timeout(30_000),
    });
    remember(at, res);
    const next = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && next) {
      const to = new URL(next, at).toString();
      // GoTrue's last redirect: back to the app, with the session or an error.
      if (to.startsWith(`${base}/dashboard`) || /[#?&]error=/.test(to)) return { done: to };
      at = to;
      init = {};
      continue;
    }
    return { res, url: at, text: await res.text() };
  }
  throw new Error("too many redirects");
}
const field = (html, name) =>
  html.match(new RegExp(`name="${name}"\\s+value="([^"]*)"`))?.[1] ??
  html.match(new RegExp(`value="([^"]*)"\\s+name="${name}"`))?.[1];
const unescape = (s) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x2F;|&#47;/g, "/");
const out = (v) => {
  console.log(JSON.stringify(v));
  process.exit(0);
};
function fromFragment(to) {
  const u = new URL(to);
  const p = new URLSearchParams(u.hash.slice(1) || u.search.slice(1));
  return p.get("access_token")
    ? { ok: true, access_token: p.get("access_token"), refresh_token: p.get("refresh_token") }
    : { ok: false, step: "acs", error: p.get("error_description") || p.get("error") || to };
}

try {
  // 1. GoTrue: which provider has this domain, and the request to send it.
  const start = await fetch(`${base}/auth/v1/sso`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      domain,
      skip_http_redirect: true,
      redirect_to: `${base}/dashboard`,
    }),
  });
  const started = await start.json().catch(() => ({}));
  if (!started.url)
    out({ ok: false, step: "sso", error: started.msg || started.message || start.status });

  // 2. The identity provider's sign-in form.
  const form = await go(started.url);
  if (form.done) out(fromFragment(form.done));
  const action = form.text.match(/<form[^>]*id="kc-form-login"[^>]*action="([^"]+)"/)?.[1];
  if (!action) out({ ok: false, step: "idp form", error: form.text.slice(0, 200) });

  // 3. Sign in; the answer is a form that posts the assertion back.
  const signed = await go(unescape(action), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username, password, credentialId: "" }),
  });
  if (signed.done) out(fromFragment(signed.done));
  const saml = field(signed.text, "SAMLResponse");
  if (!saml)
    out({ ok: false, step: "idp sign-in", error: signed.text.replace(/\s+/g, " ").slice(0, 300) });
  const acs = unescape(signed.text.match(/<form[^>]*action="([^"]+)"/)?.[1] ?? "");
  const relay = field(signed.text, "RelayState");

  // 4. GoTrue's ACS: the session, or why not.
  const back = await go(acs, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      SAMLResponse: unescape(saml),
      ...(relay ? { RelayState: unescape(relay) } : {}),
    }),
  });
  if (back.done) out(fromFragment(back.done));
  out({ ok: false, step: "acs", error: `${back.res.status} ${back.text.slice(0, 300)}` });
} catch (e) {
  out({ ok: false, step: "error", error: String(e?.message ?? e) });
}
