// What Microsoft Entra ID needs of a SCIM server (2026-12-21): the direct checks
// of Microsoft's own validation template, by its pass criteria, with requests in
// the shapes Entra sends. Read from AzureAD/SCIMReferenceCode (MIT):
// Microsoft.SCIM.LogicAppValidationTemplate/StandardLogicApp/SCIM-Validation-Test-Overview.md
// and https://learn.microsoft.com/entra/identity/app-provisioning/use-scim-to-provision-users-and-groups
//
//   node entra.mjs <base url, …/api/scim/v2> <token>
//
// Makes users and groups of its own on example.com, and deletes them.
const [base, token] = process.argv.slice(2);
const tag = Math.random().toString(36).slice(2, 8);
const PATCH = "urn:ietf:params:scim:api:messages:2.0:PatchOp";
const USER = "urn:ietf:params:scim:schemas:core:2.0:User";
const GROUP = "urn:ietf:params:scim:schemas:core:2.0:Group";
let failed = 0;
const made = { Users: [], Groups: [] };

async function call(method, path, body) {
  const r = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/scim+json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  return { status: r.status, body: json, text, headers: r.headers };
}
function check(what, ok, got) {
  if (!ok) failed++;
  console.log(
    `  ${ok ? "ok" : "FAIL"}: ${what}${ok ? "" : `   got ${JSON.stringify(got)?.slice(0, 260)}`}`,
  );
}
const patch = (path, ops) => call("PATCH", path, { schemas: [PATCH], Operations: ops });
const newUser = async (n, over = {}) => {
  const r = await call("POST", "/Users", {
    schemas: [USER, "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User"],
    externalId: `ext-${tag}-${n}`,
    userName: `entra-${tag}-${n}@example.com`,
    active: true,
    displayName: `Entra ${n}`,
    name: { formatted: `Entra ${n}`, givenName: "Entra", familyName: `N${n}` },
    emails: [{ primary: true, type: "work", value: `entra-${tag}-${n}@example.com` }],
    meta: { resourceType: "User" },
    roles: [],
    ...over,
  });
  if (r.body?.id) made.Users.push(r.body.id);
  return r;
};
const newGroup = async (name, members = []) => {
  const r = await call("POST", "/Groups", {
    schemas: [GROUP, "http://schemas.microsoft.com/2006/11/ResourceManagement/ADSCIM/2.0/Group"],
    externalId: `gext-${tag}-${name}`,
    displayName: `${name} ${tag}`,
    meta: { resourceType: "Group" },
    members,
  });
  if (r.body?.id) made.Groups.push(r.body.id);
  return r;
};
const members = async (id) =>
  (await call("GET", `/Groups/${id}`)).body?.members?.map((m) => m.value).sort() ?? null;
const same = (a, b) => JSON.stringify(a) === JSON.stringify([...b].sort());

console.log("== discovery (15)");
let r = await call("GET", "/Schemas");
const schema = (id) => r.body?.Resources?.find((x) => x.id === id);
check("/Schemas lists User and Group", r.status === 200 && schema(USER) && schema(GROUP), r.text);
for (const a of ["userName", "active", "displayName", "externalId", "emails", "name"])
  check(
    `the User schema names ${a}`,
    schema(USER)?.attributes.some((x) => x.name === a),
    schema(USER)?.attributes.map((x) => x.name),
  );
check(
  "/ServiceProviderConfig says PATCH works",
  (await call("GET", "/ServiceProviderConfig")).body?.patch?.supported === true,
);
r = await call("GET", "/ResourceTypes");
check("/ResourceTypes", r.status === 200 && r.body?.totalResults >= 2, r.text);

console.log("== a connection test, and matching (Entra asks for someone who is not there)");
r = await call("GET", `/Users?filter=userName eq "${crypto.randomUUID()}"`);
check(
  "no match is 200 with an empty list, never 404",
  r.status === 200 && r.body?.totalResults === 0 && Array.isArray(r.body?.Resources),
  r.text,
);
r = await call("GET", `/Groups?excludedAttributes=members&filter=displayName eq "nobody ${tag}"`);
check(
  "the same for groups, without members",
  r.status === 200 && r.body?.totalResults === 0,
  r.text,
);

console.log("== users (17, 18, 16, 3, 6, 4)");
r = await newUser(1);
const u1 = r.body?.id;
check(
  "create: 201, an id, the userName as sent",
  r.status === 201 && u1 && r.body.userName === `entra-${tag}-1@example.com`,
  r.text,
);
r = await newUser(1);
check("again: 409", r.status === 409, r.text);
r = await call("GET", `/Users?filter=userName eq "entra-${tag}-1@example.com"`);
check("found by userName", r.body?.totalResults === 1 && r.body.Resources[0].id === u1, r.text);
r = await call("GET", `/Users?filter=externalId eq "ext-${tag}-1"`);
check("found by externalId", r.body?.totalResults === 1, r.text);
r = await call("GET", `/Users?filter=emails[type eq "work"].value eq "entra-${tag}-1@example.com"`);
check("found by work email", r.status === 200 && r.body?.totalResults === 1, r.text);
r = await patch(`/Users/${u1}`, [
  { op: "Replace", path: "displayName", value: "Changed Name" },
  { op: "Replace", path: "name.givenName", value: "Changed" },
  { op: "Replace", path: "name.familyName", value: "Name" },
  { op: "Replace", path: 'emails[type eq "work"].value', value: `entra-${tag}-1b@example.com` },
  { op: "Add", path: "externalId", value: `ext-${tag}-1b` },
]);
check("PATCH by path: 200 or 204", [200, 204].includes(r.status), r.text);
r = await call("GET", `/Users/${u1}`);
check(
  "every value reads back",
  r.body?.displayName === "Changed Name" &&
    r.body?.name?.givenName === "Changed" &&
    r.body?.name?.familyName === "Name" &&
    r.body?.externalId === `ext-${tag}-1b`,
  r.text,
);
check(
  "the work email too",
  r.body?.emails?.some((e) => e.value === `entra-${tag}-1b@example.com`),
  r.body?.emails,
);
r = await patch(`/Users/${u1}`, [
  { op: "Replace", path: "userName", value: `entra-${tag}-1c@example.com` },
]);
check(
  "a new userName reads back",
  [200, 204].includes(r.status) &&
    (await call("GET", `/Users/${u1}`)).body?.userName === `entra-${tag}-1c@example.com`,
  r.text,
);
r = await patch(`/Users/${u1}`, [
  { op: "Add", value: { "name.givenName": "Dotted", displayName: "No Path" } },
]);
check(
  "PATCH without a path, dotted names",
  [200, 204].includes(r.status) &&
    (await call("GET", `/Users/${u1}`)).body?.name?.givenName === "Dotted",
  r.text,
);
r = await patch(`/Users/${u1}`, [
  {
    op: "Replace",
    path: "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:department",
    value: "Tech",
  },
  { op: "Add", path: "title", value: "Lead" },
]);
check("attributes we do not keep are accepted", [200, 204].includes(r.status), r.text);
for (const empty of ["", null]) {
  r = await patch(
    `/Users/${u1}`,
    ["displayName", "name.givenName", "name.familyName"].map((path) => ({
      op: "Replace",
      path,
      value: empty,
    })),
  );
  const g = await call("GET", `/Users/${u1}`);
  check(
    `${JSON.stringify(empty)} clears optional attributes`,
    [200, 204].includes(r.status) && !g.body?.name?.givenName && !g.body?.name?.familyName,
    { patch: r.text, name: g.body?.name },
  );
}
for (const [say, value, want] of [
  ["False", "False", false],
  ["True", "True", true],
  ["false", false, false],
  ["true", true, true],
]) {
  r = await patch(`/Users/${u1}`, [{ op: "Replace", path: "active", value }]);
  check(
    `active: ${say} (${typeof value})`,
    [200, 204].includes(r.status) && (await call("GET", `/Users/${u1}`)).body?.active === want,
    r.text,
  );
}

console.log("== groups (19, 20, 11, 12)");
const u2 = (await newUser(2)).body?.id,
  u3 = (await newUser(3)).body?.id;
r = await newGroup("Team");
const g1 = r.body?.id;
check(
  "create: 201, an id, the displayName as sent",
  r.status === 201 && g1 && r.body.displayName === `Team ${tag}`,
  r.text,
);
r = await call("GET", `/Groups/${g1}?excludedAttributes=members`);
check(
  "read without its members, as Entra asks",
  r.status === 200 && r.body?.members === undefined,
  r.text,
);
r = await call("GET", `/Groups?excludedAttributes=members&filter=displayName eq "Team ${tag}"`);
check(
  "found by displayName, without its members",
  r.body?.totalResults === 1 && r.body.Resources[0].members === undefined,
  r.text,
);
r = await patch(`/Groups/${g1}`, [
  { op: "Replace", path: "displayName", value: `Team B ${tag}` },
  { op: "Replace", path: "externalId", value: `gext-${tag}-b` },
]);
const g = await call("GET", `/Groups/${g1}`);
check(
  "a new name and externalId read back",
  [200, 204].includes(r.status) &&
    g.body?.displayName === `Team B ${tag}` &&
    g.body?.externalId === `gext-${tag}-b`,
  r.text,
);
r = await patch(`/Groups/${g1}`, [
  {
    op: "Add",
    path: "members",
    value: [
      { $ref: null, value: u1 },
      { $ref: null, value: u2 },
      { $ref: null, value: u3 },
    ],
  },
]);
check(
  "three members added in one PATCH",
  [200, 204].includes(r.status) && same(await members(g1), [u1, u2, u3]),
  await members(g1),
);
r = await patch(`/Groups/${g1}`, [
  { op: "Remove", path: "members", value: [{ $ref: null, value: u1 }] },
]);
check(
  "one removed the way Entra removes: the others stay",
  [200, 204].includes(r.status) && same(await members(g1), [u2, u3]),
  await members(g1),
);
r = await patch(`/Groups/${g1}`, [{ op: "Remove", path: `members[value eq "${u2}"]` }]);
check(
  "one removed by filter",
  [200, 204].includes(r.status) && same(await members(g1), [u3]),
  await members(g1),
);
r = await patch(`/Groups/${g1}`, [
  { op: "Remove", path: "members", value: [{ value: u3 }, { value: u1 }] },
]);
check(
  "the last removed, with one who was not in it",
  [200, 204].includes(r.status) && same(await members(g1), []),
  await members(g1),
);

console.log("== pages (23, 24)");
// At once, as Entra makes people on its first sync. An answer that is an error
// for an account that was made (Auth's own ten seconds ran out, on a machine
// under load) is a failure here, though a provider would ask again and match.
const burst = await Promise.all(Array.from({ length: 11 }, (_, i) => newUser(20 + i)));
check(
  "eleven people made at once",
  burst.every((b) => b.status === 201),
  burst.map((b) => b.status),
);
for (const kind of ["Users", "Groups"]) {
  if (kind === "Groups") for (let i = 0; i < 6; i++) await newGroup(`Page${i}`);
  const seen = [];
  let total = 1,
    bad = null,
    pages = 0;
  for (let start = 1; start <= total && pages < 40; start += 5, pages++) {
    const p = await call("GET", `/${kind}?startIndex=${start}&count=5`);
    if (
      p.status !== 200 ||
      p.body.startIndex !== start ||
      p.body.itemsPerPage !== p.body.Resources.length ||
      p.body.Resources.length > 5
    )
      bad = {
        start,
        status: p.status,
        startIndex: p.body?.startIndex,
        itemsPerPage: p.body?.itemsPerPage,
        n: p.body?.Resources?.length,
      };
    total = p.body?.totalResults ?? 0;
    seen.push(...(p.body?.Resources ?? []).map((x) => x.id));
  }
  check(
    `${kind}: ${pages} pages of 5, each once`,
    !bad && pages >= 2 && new Set(seen).size === seen.length && seen.length === total,
    bad ?? { seen: seen.length, distinct: new Set(seen).size, total },
  );
}

console.log("== what is refused, and how");
r = await call("POST", "/Users", { schemas: [USER], displayName: "No userName" });
check(
  "a user without a userName: 400 in SCIM's words",
  r.status === 400 && r.body?.schemas?.[0]?.includes("Error"),
  r.text,
);
r = await call("POST", "/Users", "{ not json");
check("not JSON: 400", r.status === 400, r.text);
r = await call("GET", `/Users/${crypto.randomUUID()}`);
check("an unknown user: 404", r.status === 404, r.text);
r = await call("GET", '/Users?filter=userName sw "O"');
check("a filter we do not do is refused, not answered with everyone", r.status === 400, r.text);

console.log("== delete (4, 10)");
r = await call("DELETE", `/Users/${u2}`);
check(
  "a user: 204, then 404",
  r.status === 204 && (await call("GET", `/Users/${u2}`)).status === 404,
  r.text,
);
r = await call("DELETE", `/Groups/${g1}`);
check(
  "a group: 204, then 404",
  r.status === 204 && (await call("GET", `/Groups/${g1}`)).status === 404,
  r.text,
);

// Those deleted above answer 404.
const left = [];
for (const kind of ["Groups", "Users"])
  for (const id of made[kind]) {
    const d = await call("DELETE", `/${kind}/${id}`);
    if (d.status !== 204 && d.status !== 404) left.push([kind, id, d.status, d.text.slice(0, 160)]);
  }
check("everything made here is deleted again", left.length === 0, left);

console.log(failed ? `${failed} check(s) failed` : "Entra's checks pass.");
process.exitCode = failed ? 1 : 0;
