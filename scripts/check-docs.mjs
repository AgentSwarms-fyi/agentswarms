#!/usr/bin/env node
// Consistency checks for the in-app documentation (src/routes/docs.*.tsx).
//
// These pages make thousands of factual claims about the app: which tab comes
// third, what a default is, which sidebar group holds a page, which
// environment variables exist. Prose review does not catch a claim that was
// true when written and stopped being true when something was renamed, and
// that is where every documentation bug found so far has come from — never
// from careless writing, always from drift.
//
// So this checks the claims that can be checked mechanically, against the code
// as ground truth. It cannot judge whether an explanation is any good; it can
// promise that a link resolves, an anchor exists, a documented tool id is real,
// and a documented environment variable is one the runtime actually reads.
//
//   node scripts/check-docs.mjs          list every finding
//   node scripts/check-docs.mjs --quiet   summary only
//
// Exits non-zero when anything fails, so CI can gate on it.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

import { PAGE_TABS, navPathProblem, navSegments, readAppNav } from "./lib/navPaths.mjs";

const ROUTES = "src/routes";
const DOCS = fs.readdirSync(ROUTES).filter((f) => /^docs\./.test(f));
const read = (p) => fs.readFileSync(p, "utf8");
const quiet = process.argv.includes("--quiet");

const findings = [];
const fail = (check, detail) => findings.push({ check, detail });

// ── Ground truth ────────────────────────────────────────────────────────────

const docRoutes = new Set(
  DOCS.filter((f) => f !== "docs.tsx").map((f) =>
    f === "docs.index.tsx"
      ? "/docs"
      : "/docs/" +
        f
          .replace(/^docs\./, "")
          .replace(/\.tsx$/, "")
          // docs.ml_.training.tsx is /docs/ml/training (the `_` escape).
          .replace(/_\./g, ".")
          .replace(/\./g, "/"),
  ),
);

const idsOf = (route) => {
  // A sub-page's file carries the `_` escape (docs.ml_.training.tsx); a
  // top-level page's does not. Try the escaped spelling first.
  const segments = route
    .replace(/^\/docs\/?/, "")
    .split("/")
    .filter(Boolean);
  const candidates =
    route === "/docs"
      ? ["docs.index.tsx"]
      : segments.length > 1
        ? [
            "docs." + segments.slice(0, -1).join("_.") + "_." + segments.at(-1) + ".tsx",
            "docs." + segments.join(".") + ".tsx",
          ]
        : ["docs." + segments.join(".") + ".tsx"];
  for (const file of candidates) {
    const p = path.join(ROUTES, file);
    if (!fs.existsSync(p)) continue;
    const ids = new Set([...read(p).matchAll(/<H[23]\s+id="([^"]+)"/g)].map((m) => m[1]));
    // All settings renders its headings, and an anchor per setting, from the
    // data generated out of .env.example: its source has none of them.
    if (file === "docs.self-hosting_.settings.tsx") {
      const ref = read("src/components/docs/settingsReference.ts");
      for (const t of JSON.parse(ref.slice(ref.indexOf("= [") + 2).replace(/;\s*$/, ""))) {
        ids.add(t.id);
        for (const s of t.sections) {
          ids.add(s.id);
          for (const e of s.entries) for (const x of e.settings) ids.add(`setting-${x.name}`);
        }
      }
    }
    return ids;
  }
  return null;
};

/** Sidebar groups, read from the rail's own module so the docs' nav is the source. */
const groupOfRoute = new Map();
for (const g of read("src/components/docs/docsNav.ts").matchAll(
  /label: "([^"]+)",\s*items: \[([\s\S]*?)\],\s*\}/g,
)) {
  for (const i of g[2].matchAll(/to: "([^"]+)"/g)) groupOfRoute.set(i[1], g[1]);
}
// R346 moved the rail out of DocsShell.tsx, and this read found nothing while
// every check that uses it still passed. A rail with no groups is a broken read.
if (groupOfRoute.size === 0) {
  console.error("docs check: no sidebar groups found in src/components/docs/docsNav.ts");
  process.exit(1);
}

const toolIds = new Set(
  (read("src/lib/swarmRuntime.ts").match(/export type SwarmToolId =([\s\S]*?);/)?.[1] ?? "")
    .match(/"([a-z0-9_]+)"/g)
    ?.map((s) => s.replace(/"/g, "")) ?? [],
);

/** Signed-in app screens, e.g. /traces — docs deep-link into these. */
const appRoutes = new Set(
  fs
    .readdirSync(path.join(ROUTES, "_authenticated"))
    .filter((f) => f.endsWith(".tsx"))
    .map(
      (f) =>
        "/" +
        f
          .replace(/\.tsx$/, "")
          .replace(/_\./g, "/")
          .replace(/\./g, "/"),
    ),
);

/** Public pages, e.g. /engine-check. */
const publicRoutes = new Set(
  fs
    .readdirSync(ROUTES)
    .filter((f) => f.endsWith(".tsx") && !/^docs|^_/.test(f))
    .map((f) => "/" + f.replace(/\.tsx$/, "").replace(/\./g, "/")),
);

const APP_NAV = readAppNav();

/** Tabs within a screen, for "Integrations → Apps" style page → tab paths. */

// Every route file under src/routes/api, as the URL it serves. Folders and
// dots are both path segments to the router (api/kb/build-graph.ts and
// api/mcp.s.$slug.ts alike), so the walk descends: reading the top level only
// called every route in a folder an unknown endpoint.
const apiRoutes = (() => {
  const out = new Set();
  const walk = (dir, prefix) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(dir, e.name), `${prefix}/${e.name}`);
      else if (e.name.endsWith(".ts"))
        out.add(`${prefix}/${e.name.replace(/\.ts$/, "").split(".").join("/")}`);
    }
  };
  walk(path.join(ROUTES, "api"), "/api");
  return out;
})();

/** Everything the runtime and deployment config can read. */
const envHaystack = (() => {
  const parts = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (!/node_modules|dist|\.git/.test(p)) walk(p);
      } else if (/\.(ts|tsx|sh|yml|yaml)$/.test(e.name)) {
        // The doc pages themselves are not evidence. They live under
        // src/routes, so including them let a variable prove its own existence
        // by being mentioned — a typo validating against its own typo. Found
        // by mutating a documented variable and watching this check pass.
        if (!/^docs\./.test(e.name)) parts.push(read(p));
      }
    }
  };
  walk("src");
  walk("scripts");
  // server.mjs is the production entry — PORT, HOST and WEB_CONCURRENCY are
  // read there and nowhere under src/, so without it a correctly documented
  // variable would be reported as one the runtime never reads.
  for (const f of ["server.mjs", ".env.example", "docker-compose.yml", "Dockerfile"])
    if (fs.existsSync(f)) parts.push(read(f));
  return parts.join("\n");
})();

// ── Checks ──────────────────────────────────────────────────────────────────

for (const f of DOCS) {
  const src = read(path.join(ROUTES, f));
  const page = f.replace(/^docs\.?/, "").replace(/\.tsx$/, "") || "index";

  // Links and anchors. Both spellings are in use: an inline "#hash" and
  // TanStack's own hash prop.
  const links = [
    ...[...src.matchAll(/to="(\/docs[^"#]*)#([^"]+)"/g)].map((m) => [m[1], m[2]]),
    ...[...src.matchAll(/to="(\/docs[^"#]*)"\s+hash="([^"]+)"/g)].map((m) => [m[1], m[2]]),
  ];
  for (const m of src.matchAll(/\bto="(\/docs[^"]*)"/g)) {
    const route = m[1].split("#")[0];
    if (!docRoutes.has(route)) fail("dead link", `${page}: ${m[1]}`);
  }

  // Docs also link straight into the app — "open /traces" — and those were
  // unchecked because they do not start with /docs. Same failure, different
  // prefix: the route gets renamed and the link rots.
  for (const m of src.matchAll(/<DocLink[^>]*to="(\/[a-z0-9-]+)"/g)) {
    const t = m[1];
    if (t.startsWith("/docs")) continue;
    if (!appRoutes.has(t) && !publicRoutes.has(t)) fail("dead app link", `${page}: ${t}`);
  }
  for (const [route, hash] of links) {
    const ids = idsOf(route);
    if (ids && !ids.has(hash)) fail("dead anchor", `${page}: ${route}#${hash}`);
  }

  // A plain <a href="#id"> points at its own page. FOUND after the family
  // splits: six of them named sections that had moved to a sibling page
  // (the row cap, fiscal calendars, trust checks), and went nowhere. Such a
  // link must be a DocLink to the page that now holds it.
  const ownIds = new Set([...src.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const m of src.matchAll(/href="#([^"]+)"/g))
    if (!ownIds.has(m[1])) fail("dead anchor", `${page}: #${m[1]} is not on this page`);

  // The on-this-page rail keys off ids, so a duplicate collides and a heading
  // without one is unreachable from the rail.
  const h2 = [...src.matchAll(/<H2 id="([^"]+)"/g)].map((m) => m[1]);
  const dupes = [...new Set(h2.filter((id, i) => h2.indexOf(id) !== i))];
  if (dupes.length) fail("duplicate heading id", `${page}: ${dupes.join(", ")}`);
  for (const tag of ["H2", "H3"]) {
    const bare = (src.match(new RegExp(`<${tag}>`, "g")) || []).length;
    if (bare) fail("heading without id", `${page}: ${bare} <${tag}> absent from the rail`);
  }

  // A page's eyebrow should name the sidebar group it is filed under.
  if (f !== "docs.tsx") {
    const route =
      f === "docs.index.tsx"
        ? "/docs"
        : "/docs/" +
          f
            .replace(/^docs\./, "")
            .replace(/\.tsx$/, "")
            .replace(/_\./g, ".")
            .replace(/\./g, "/");
    const eyebrow = src.match(/eyebrow="([^"]+)"/)?.[1];
    const group = groupOfRoute.get(route);
    if (group && eyebrow && eyebrow !== group)
      fail("eyebrow mismatch", `${page}: "${eyebrow}" but filed under "${group}"`);
  }

  // "Open Observe → Budgets" is a claim about the app's sidebar, and it was
  // wrong on both halves: the group is Observability and the item is AI
  // Budgets. Checked from APP_NAV below, which mirrors the real rail.
  //
  // Only claims whose left side is a known group are judged, because the same
  // arrow is also used for page → tab paths ("Integrations → Apps") and for
  // prose. A wrong group name therefore has to be caught by its right side —
  // which is why the item list is checked in both directions.
  // Scoped to <strong>…</strong>, which is how these pages write a nav path.
  // Matching bare prose instead made the capture run into the sentence and
  // could not tell a route from a turn of phrase.
  for (const m of src.matchAll(/<strong>([^<]*(?:→|&rarr;)[^<]*)<\/strong>/g)) {
    const problem = navPathProblem(navSegments(m[1]), APP_NAV, PAGE_TABS);
    if (problem) fail("bad nav path", `${page}: ${problem}`);
  }

  // Every widget the BI picker offers should appear on the BI page. The two
  // that plot nothing — a Markdown text block and an image — were missing for
  // exactly the reason they are easy to miss: the page is organised around
  // chart types, and these are not charts.
  // The BI guide is a family of pages (docs.bi.tsx and docs.bi_.*.tsx); the
  // widgets are listed on its visuals page, so the whole family is read.
  if (page === "bi") {
    const family = DOCS.filter((f) => f === "docs.bi.tsx" || f.startsWith("docs.bi_."))
      .map((f) => read(path.join(ROUTES, f)))
      .join("\n");
    const meta = read("src/lib/biVizMeta.ts");
    const seg = meta.slice(
      meta.indexOf("VIZ_REQUIREMENTS"),
      meta.indexOf("\n};", meta.indexOf("VIZ_REQUIREMENTS")),
    );
    const widgets = [...new Set([...seg.matchAll(/^\s{2}([a-z_]+):\s*\{/gm)].map((m) => m[1]))];
    const absent = widgets.filter((w) => !new RegExp(`<C[^>]*>${w}</C>`).test(family));
    if (absent.length) fail("undocumented widget", `${page}: ${absent.join(", ")}`);
  }

  // Tool ids named in prose must exist in the registry.
  for (const m of src.matchAll(/<C[^>]*>([a-z][a-z0-9_]{3,})<\/C>/g)) {
    if (/^(kb|web|mcp|sql|metric|n8n)_/.test(m[1]) && !toolIds.has(m[1]))
      fail("unknown tool id", `${page}: ${m[1]}`);
  }

  // Where a page promises the whole list, it has to be the whole list. Core
  // concepts introduced seven of the eleven tools under "Tools available
  // here", which reads as complete and quietly taught that four do not exist.
  if (page === "concepts") {
    const seg = src.slice(src.indexOf('<H2 id="tools">'), src.indexOf('<H2 id="retrieval">'));
    const listed = new Set([...seg.matchAll(/<C[^>]*>([a-z][a-z0-9_]+)<\/C>/g)].map((m) => m[1]));
    const absent = [...toolIds].filter((t) => !listed.has(t));
    if (absent.length) fail("incomplete tool table", `${page}: missing ${absent.join(", ")}`);
  }

  // Endpoints must resolve to a route file, allowing for path params written
  // as a placeholder.
  for (const m of src.matchAll(/\/api\/[a-z0-9/._$-]+/g)) {
    const ep = m[0].replace(/[.,)]+$/, "");
    if (apiRoutes.has(ep)) continue;
    if (ep.endsWith("/") && [...apiRoutes].some((r) => r.startsWith(ep))) continue;
    // A BASE url, which is a real thing to document: SCIM is configured in an
    // IdP by pasting /api/scim/v2, and the IdP appends /Users and /Groups
    // itself. Accepted only when routes sit DIRECTLY under it, one segment
    // down — so a genuine base passes and a truncated path like /api/scim,
    // whose routes are two levels below, still fails.
    if ([...apiRoutes].some((r) => r.startsWith(ep + "/") && !r.slice(ep.length + 1).includes("/")))
      continue;
    const matches = [...apiRoutes].some((r) =>
      new RegExp("^" + r.replace(/\$[a-z]+/gi, "[^/]+") + "$", "i").test(ep),
    );
    if (!matches) fail("unknown endpoint", `${page}: ${ep}`);
  }

  // A documented variable the runtime never reads is worse than an
  // undocumented one: it gets set, nothing happens, and there is nothing to
  // search for.
  //
  // Not every SHOUTING_NAME is one, though. The docs also teach users to name
  // their OWN things in the same style — a Secrets entry, a binding on an MCP
  // deploy — and those are examples that should not resolve to anything. They
  // are recognisable by the {{secret:NAME}} syntax that references them, so
  // any name used that way on the page is treated as the user's, not ours.
  const userNamed = new Set(
    [...src.matchAll(/\{\{secret:([A-Z][A-Z0-9_]*)\}\}/g)].map((m) => m[1]),
  );
  const teachesSecretNaming = /secret:/.test(src);
  for (const m of src.matchAll(/<C[^>]*>([A-Z][A-Z0-9_]{5,})<\/C>/g)) {
    const v = m[1];
    if (
      /^(SELECT|INSERT|UPDATE|DELETE|CREATE|GROUP|ORDER|WHERE|DONE|PASS|FAIL|TODO|NOTE|JSON|HTTP|HTTPS|POST|GET)$/.test(
        v,
      )
    )
      continue;
    if (userNamed.has(v)) continue;
    if (envHaystack.includes(v)) continue;
    // On a page whose whole subject is naming your own secrets, an unknown
    // name is the example working as intended.
    if (teachesSecretNaming && page === "secrets") continue;
    fail("unknown env var", `${page}: ${v}`);
  }
}

// Screenshots. A <Shot> names a file under public/docs-shots/, and a renamed
// or deleted file would show a broken image with nothing to say so; a file
// no page names is dead weight in a public repository. Each Shot's width and
// height must be the file's own, or the page jumps as it loads.
{
  const SHOTS = "public/docs-shots";
  const named = new Set();
  const jpegSize = (buf) => {
    // Walk the JPEG markers to the first start-of-frame, which holds the size.
    let i = 2;
    while (i < buf.length) {
      if (buf[i] !== 0xff) return null;
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
    return null;
  };
  const pngSize = (buf) => ({ width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) });
  for (const f of DOCS) {
    const src = read(path.join(ROUTES, f));
    for (const m of src.matchAll(/<Shot\b([\s\S]*?)\/>/g)) {
      const attrs = m[1];
      const file = attrs.match(/src="\/docs-shots\/([^"]+)"/)?.[1];
      if (!file) {
        fail("screenshot", `${f}: a <Shot> whose src is not under /docs-shots/`);
        continue;
      }
      named.add(file);
      const full = path.join(SHOTS, file);
      if (!fs.existsSync(full)) {
        fail("screenshot", `${f}: ${file} does not exist`);
        continue;
      }
      const buf = fs.readFileSync(full);
      const size = /\.png$/i.test(file) ? pngSize(buf) : jpegSize(buf);
      const w = Number(attrs.match(/width=\{(\d+)\}/)?.[1]);
      const h = Number(attrs.match(/height=\{(\d+)\}/)?.[1]);
      if (!size || size.width !== w || size.height !== h) {
        fail(
          "screenshot",
          `${f}: ${file} is ${size?.width}x${size?.height}, the page says ${w}x${h}`,
        );
      }
    }
  }
  const walk = (dir) =>
    fs.existsSync(dir)
      ? fs
          .readdirSync(dir, { withFileTypes: true })
          .flatMap((e) =>
            e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
          )
      : [];
  for (const full of walk(SHOTS)) {
    const file = path.relative(SHOTS, full).split(path.sep).join("/");
    if (!named.has(file)) fail("screenshot", `${file} is in ${SHOTS} but no page shows it`);
  }
}

// The search box filters a generated index. If a heading is added and the
// index is not rebuilt, that section is simply unfindable — silently, since
// the page itself looks perfect.
{
  const gen = spawnSync(process.execPath, ["scripts/build-docs-index.mjs", "--check"], {
    encoding: "utf8",
  });
  if (gen.status !== 0) fail("stale search index", "run: npm run docs:index");
}

// The assistant answers from the handbook's words, generated beside the
// index. A page changed without regenerating would have it quote the old text.
{
  const gen = spawnSync(process.execPath, ["scripts/build-docs-text.mjs", "--check"], {
    encoding: "utf8",
  });
  if (gen.status !== 0) fail("stale handbook text", "run: npm run docs:index");
}

// Everything above proves what the pages say is true. This is the other
// direction (R485): every variable the server reads is in .env.example, which
// All settings is generated from, and the generated page is current.
{
  const gen = spawnSync(process.execPath, ["scripts/build-settings-reference.mjs", "--check"], {
    encoding: "utf8",
  });
  if (gen.status !== 0)
    for (const line of (gen.stderr || "settings reference failed").trim().split("\n"))
      fail("settings reference", line);
}

// ── Report ──────────────────────────────────────────────────────────────────

const byCheck = new Map();
for (const x of findings) byCheck.set(x.check, [...(byCheck.get(x.check) ?? []), x.detail]);

if (!findings.length) {
  console.log(`docs check: ${DOCS.length} pages, no problems found.`);
  process.exit(0);
}
for (const [check, list] of byCheck) {
  console.log(`\n${check} (${list.length})`);
  if (!quiet) for (const d of list) console.log(`  ${d}`);
}
console.log(`\n${findings.length} problem(s) across ${DOCS.length} doc pages.`);
process.exit(1);
