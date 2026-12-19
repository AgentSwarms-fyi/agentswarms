// Seat licensing is a rule applied in many places at once: the sign-in hook in
// every deploy, every route that accepts an API key, adding users, the
// scheduler, the sign-up page. These pin each one, so a new route or a deploy
// edit cannot quietly leave one out. What the rules DO is measured elsewhere:
// licenseKeys.test.ts, licenseServer.test.ts and deploy/ci/licensing/run.sh.
import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const rd = (p: string) => readFileSync(p, "utf8");
const MIGRATION = "supabase/migrations/20261231000000_seat_licensing.sql";
const HOOK_URI = "pg-functions://postgres/public/license_access_token_hook";

describe("the migration", () => {
  const sql = rd(MIGRATION);

  it("runs after the tables it reads", () => {
    // It was the newest when it shipped, and this asserted exactly that. The
    // claim is about order, though: a migration after it that creates nothing
    // it reads leaves the claim true, and `supabase db push` refuses a new
    // migration dated BEFORE one an install has already applied, so later ones
    // have to sort after it. What must not happen is a table it reads arriving
    // after it.
    const versions = readdirSync("supabase/migrations")
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const at = versions.indexOf(MIGRATION.split("/").pop()!);
    expect(at, "the seat licensing migration is missing").toBeGreaterThan(-1);
    const reads = new Set(
      [...sql.matchAll(/\b(?:public|auth)\.([a-z_][a-z0-9_]*)\b/g)].map((m) => m[1]),
    );
    expect(reads.has("user_roles"), "found none of the tables it reads").toBe(true);
    for (const later of versions.slice(at + 1)) {
      const src = rd(`supabase/migrations/${later}`);
      for (const m of src.matchAll(
        /CREATE TABLE(?: IF NOT EXISTS)?\s+(?:public|auth)\.([a-z_][a-z0-9_]*)/gi,
      )) {
        expect(
          reads.has(m[1]),
          `${later} creates ${m[1]}, which seat licensing reads, after it`,
        ).toBe(false);
      }
    }
  });

  it("keeps the licence and the seats from every client", () => {
    for (const t of ["license_state", "license_seats"]) {
      expect(sql).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`REVOKE ALL ON public.${t} FROM PUBLIC, anon, authenticated;`);
    }
    for (const fn of [
      "license_root_id()",
      "license_pin_root(text)",
      "license_admit(uuid)",
      "license_access_token_hook(jsonb)",
      "license_counts()",
      "license_seat_holders()",
    ])
      expect(sql).toContain(
        `REVOKE EXECUTE ON FUNCTION public.${fn} FROM PUBLIC, anon, authenticated;`,
      );
  });

  it("lets GoTrue's role call the hook, only where that role exists", () => {
    const guarded = sql.slice(sql.indexOf("rolname = 'supabase_auth_admin'"));
    expect(guarded).toContain(
      "GRANT EXECUTE ON FUNCTION public.license_access_token_hook(jsonb) TO supabase_auth_admin;",
    );
  });

  it("claims a seat when a user becomes admin-added, not only on insert (GoTrue writes app_metadata second)", () => {
    expect(sql).toContain("AFTER INSERT OR UPDATE OF raw_app_meta_data, invited_at ON auth.users");
    expect(sql).toMatch(/IF is_added AND NOT was_added THEN/);
  });

  it("frees a seat on deactivation and deletion; deletes nothing of the user's", () => {
    expect(sql).toContain("AFTER UPDATE OF banned_until ON auth.users");
    expect(sql).toContain("REFERENCES auth.users(id) ON DELETE CASCADE");
    // The only rows it ever deletes are seats.
    const deletes = sql.match(/DELETE FROM [a-z_.]+/g) ?? [];
    expect(new Set(deletes)).toEqual(new Set(["DELETE FROM public.license_seats"]));
  });

  it("gives an install that already has users two months' grace", () => {
    expect(sql).toMatch(/> 1\s+THEN now\(\) \+ interval '2 months'/);
  });
});

describe("every deploy turns the sign-in hook on", () => {
  for (const [file, line] of [
    ["scripts/setup-selfhosted.sh", `GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI: "${HOOK_URI}"`],
    [
      "deploy/aws/terraform/modules/app-vm/boot.sh.tftpl",
      `GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI=${HOOK_URI}`,
    ],
    [
      "deploy/aws/terraform/modules/supabase/main.tf",
      `{ name = "GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI", value = "${HOOK_URI}" }`,
    ],
    [
      "deploy/helm/agentswarms/templates/_helpers.tpl",
      `- { name: GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI, value: "${HOOK_URI}" }`,
    ],
    ["deploy/ci/licensing/run.sh", `GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI=${HOOK_URI}`],
  ]) {
    it(file, () => {
      const text = rd(file);
      expect(text).toContain(line);
      expect(text).toMatch(
        /GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_ENABLED(: "true"|=true|", value = "true"|, value: "true")/,
      );
    });
  }

  it("names the function the migration makes", () => {
    expect(rd(MIGRATION)).toContain(
      "CREATE OR REPLACE FUNCTION public.license_access_token_hook(event jsonb)",
    );
  });
});

describe("every route that accepts an API key asks about its owner", () => {
  for (const file of [
    "src/utils/gateway/api.server.ts",
    "src/utils/ml/api.server.ts",
    "src/routes/api/notebook.run.ts",
    "src/routes/api/notebook.run.status.ts",
    "src/routes/api/swarm.run.ts",
    "src/routes/api/mcp.s.$slug.ts",
  ]) {
    it(file, () => {
      const text = rd(file);
      const lookup = text.indexOf('.eq("key_hash"');
      const asked = text.indexOf("licenseAllowsUser(");
      expect(lookup).toBeGreaterThan(-1);
      expect(asked, "the owner is asked after the key is found").toBeGreaterThan(lookup);
    });
  }

  it("and no other route looks a key up by its hash without being listed above", () => {
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(p);
        else if (/\.tsx?$/.test(e.name) && rd(p).includes('.eq("key_hash"')) found.push(p);
      }
    };
    walk("src");
    expect(found.sort()).toEqual(
      [
        "src/routes/api/mcp.s.$slug.ts",
        "src/routes/api/notebook.run.status.ts",
        "src/routes/api/notebook.run.ts",
        "src/routes/api/swarm.run.ts",
        "src/utils/gateway/api.server.ts",
        "src/utils/ml/api.server.ts",
      ].sort(),
    );
  });
});

describe("the rest of the app", () => {
  it("adding a user checks for a seat before asking GoTrue", () => {
    const iam = rd("src/utils/iam.functions.ts");
    const create = iam.slice(iam.indexOf("export const iamCreateUser"));
    expect(create.indexOf("whyNoUserCanBeAdded()")).toBeGreaterThan(-1);
    expect(create.indexOf("whyNoUserCanBeAdded()")).toBeLessThan(
      create.indexOf("auth.admin.createUser("),
    );
  });

  it("the scheduler reconciles and reminds every pass", () => {
    const pass = rd("src/utils/bi/refresh.server.ts");
    expect(pass).toMatch(
      /step\(\s*"licensing",[\s\S]*?reconcileLicense\(\)[\s\S]*?sendLicenseReminders\(\)/,
    );
  });

  it("sign-up asks first, and the sign-in page shows a refusal a redirect brings back", () => {
    const login = rd("src/routes/login.tsx");
    expect(login).toContain('fetch("/api/license/joinable")');
    expect(login).toContain('params.get("error_description")');
  });

  it("nothing at run time can add a trusted signing key", () => {
    for (const f of readdirSync("src/lib/license"))
      expect(rd(`src/lib/license/${f}`), f).not.toMatch(/process\.env|import\.meta\.env/);
  });

  it("the setting is in .env.example, so the settings reference lists it", () => {
    expect(rd(".env.example")).toMatch(/^AGENTSWARMS_LICENSE_KEY=""$/m);
  });

  it("the public pages no longer promise there is no seat count or licence check", () => {
    expect(rd("src/routes/license.tsx")).not.toContain("There is no seat count");
    expect(rd("src/routes/about.tsx")).not.toContain("per-seat pricing");
    expect(rd("src/routes/architecture.tsx")).not.toContain("no licence check");
  });

  it("superadmins reach Admin → Licence and its handbook page", () => {
    expect(rd("src/lib/appNav.ts")).toContain('{ title: "Licence", url: "/admin/license"');
    expect(rd("src/components/docs/docsNav.ts")).toContain('to: "/docs/license"');
  });
});
