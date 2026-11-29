// Sealed values stay on the server (R560, migration 20261214000000).
//
// A table that holds envelopes, and that someone other than a row's owner can
// read, hands that person the envelope with the row. These hold the repository
// to the rule from both sides: the migrations (which tables non-owners can
// read, which columns are closed, columns added later), and the code that
// reads those tables as the caller rather than as the server.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { ENCRYPTED_TABLES } from "@/utils/providers/keyRotation.server";
import { API_KEY_CATEGORIES } from "@/lib/apiKeyCategories";

/** The sealed column of each table a non-owner can read. */
const SEALED: Record<string, string> = {
  user_secrets: "value",
  catalog_sources: "credentials",
  kb_sources: "credentials",
};

const SEALING_MIGRATION = "20261214000000_sealed_values_stay_on_server.sql";
const DIR = path.resolve("supabase/migrations");
const migrations = readdirSync(DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => ({ file: f, sql: readFileSync(path.join(DIR, f), "utf8") }));

/** SQL with comments removed, so a commented-out statement counts for nothing. */
const stripComments = (sql: string) =>
  sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");

/** A policy lets someone other than the row's owner read the row. */
const NON_OWNER = /has_resource_access|is_sample|is_superadmin|\bOR\b|USING\s*\(\s*true\s*\)/i;

/**
 * The SELECT (or ALL) policies standing on each table after every migration,
 * by name: created, then dropped by name.
 */
function standingReadPolicies(): Map<string, Map<string, string>> {
  const byTable = new Map<string, Map<string, string>>();
  const re =
    /CREATE\s+POLICY\s+("[^"]+"|[A-Za-z0-9_]+)\s+ON\s+(?:public\.)?([A-Za-z0-9_]+)\s+(?:AS\s+\w+\s+)?FOR\s+(SELECT|ALL)\b([\s\S]*?);|DROP\s+POLICY\s+(?:IF\s+EXISTS\s+)?("[^"]+"|[A-Za-z0-9_]+)\s+ON\s+(?:public\.)?([A-Za-z0-9_]+)/gi;
  for (const m of migrations) {
    for (const x of stripComments(m.sql).matchAll(re)) {
      if (x[1]) {
        const t = x[2].toLowerCase();
        if (!byTable.has(t)) byTable.set(t, new Map());
        byTable.get(t)!.set(x[1].replace(/"/g, ""), x[4]);
      } else {
        byTable.get(x[6].toLowerCase())?.delete(x[5].replace(/"/g, ""));
      }
    }
  }
  return byTable;
}

describe("the tables that hold sealed values", () => {
  it("seal the value of every one a non-owner can read, and only those", () => {
    const policies = standingReadPolicies();
    const readByOthers = ENCRYPTED_TABLES.filter((t) =>
      [...(policies.get(t)?.values() ?? [])].some((using) => NON_OWNER.test(using)),
    );
    expect(policies.get("user_secrets")?.size, "the policy reader found nothing").toBeGreaterThan(
      0,
    );
    expect([...readByOthers].sort()).toEqual(Object.keys(SEALED).sort());
  });

  it("are closed by the sealing migration, column by column", () => {
    const sql = stripComments(migrations.find((m) => m.file === SEALING_MIGRATION)!.sql);
    const calls = [
      ...sql.matchAll(
        /SELECT\s+public\.keep_sealed_column_on_server\('public\.(\w+)',\s*'(\w+)'\)/g,
      ),
    ].map((m) => [m[1], m[2]]);
    expect(Object.fromEntries(calls)).toEqual(SEALED);
  });

  it("are closed again by any later migration that adds them a column", () => {
    const later = migrations.filter((m) => m.file > SEALING_MIGRATION);
    const missing: string[] = [];
    for (const m of later) {
      const sql = stripComments(m.sql);
      for (const table of Object.keys(SEALED)) {
        const added = new RegExp(
          `ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?(?:public\\.)?${table}\\b[^;]*\\bADD\\s+(?:COLUMN\\b)?`,
          "i",
        ).exec(sql);
        if (!added) continue;
        const after = sql.slice(added.index);
        if (!new RegExp(`keep_sealed_column_on_server\\('public\\.${table}'`).test(after)) {
          missing.push(`${m.file}: ${table}`);
        }
      }
    }
    expect(missing, "a column added to these tables has no rights until the helper runs").toEqual(
      [],
    );
  });
});

/** Every source file under src. */
function sourceFiles(dir = path.resolve("src")): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

/** Receivers that are the server's own role, where the sealed column is open. */
const SERVER_ROLE = /^(supabaseAdmin|admin|serviceRole)$/;

/**
 * Each read or write of a sealed table, with the client it goes through and
 * its chain up to the end of the statement.
 */
function sealedTableUses() {
  const uses: Array<{ where: string; receiver: string; table: string; chain: string }> = [];
  for (const file of sourceFiles()) {
    if (file.includes(`${path.sep}integrations${path.sep}supabase${path.sep}types`)) continue;
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/\.from\(\s*"(user_secrets|catalog_sources|kb_sources)"\s*\)/g)) {
      const before = src.slice(Math.max(0, m.index - 80), m.index);
      const receiver = /([A-Za-z_$][\w$]*)\s*\)?\s*$/.exec(before)?.[1] ?? "?";
      const rest = src.slice(m.index);
      const end = rest.search(/;\s*(\n|$)/);
      uses.push({
        where: `${path.relative(process.cwd(), file)}:${src.slice(0, m.index).split("\n").length}`,
        receiver,
        table: m[1],
        chain: rest.slice(0, end < 0 ? 600 : end),
      });
    }
  }
  return uses;
}

describe("code that reads the sealed tables as the caller", () => {
  const uses = sealedTableUses();

  it("finds the uses it is meant to check", () => {
    expect(uses.length).toBeGreaterThan(20);
    expect(uses.some((u) => !SERVER_ROLE.test(u.receiver))).toBe(true);
  });

  it("never selects `*` or names the sealed column", () => {
    const bad = uses
      .filter((u) => !SERVER_ROLE.test(u.receiver))
      .filter((u) => {
        const col = SEALED[u.table];
        return (
          /\.select\(\s*\)/.test(u.chain) ||
          /\.select\(\s*["'`]\*["'`]/.test(u.chain) ||
          new RegExp(`["'\`\\s,{]${col}["'\`\\s,:}]`).test(u.chain.replace(/^\.from\([^)]*\)/, ""))
        );
      })
      .map((u) => `${u.where} (${u.receiver})`);
    expect(bad, "a browser role is refused the sealed column and `*` on these tables").toEqual([]);
  });

  it("counts on the Settings page without filtering on a sealed column", () => {
    const bad = API_KEY_CATEGORIES.flatMap((c) =>
      c.sources
        .filter((s) => SEALED[s.table])
        .flatMap((s) => (s.filters ?? []).filter((f) => f.column === SEALED[s.table]))
        .map((f) => `${c.id}: ${f.column}`),
    );
    expect(bad).toEqual([]);
  });
});

describe("the service role's uses of a source's credentials", () => {
  // Under the service role, row-level security is off: the owner filter is
  // the code's. Pinned where the row read is the one the credentials come from.
  const body = (file: string, start: RegExp) => {
    const src = readFileSync(file, "utf8");
    const at = src.search(start);
    expect(at, `${file}: ${start}`).toBeGreaterThan(-1);
    return src.slice(at, at + 1500);
  };

  it("crawls a pipeline's destination only when the pipeline's owner owns it", () => {
    const fn = body("src/utils/etl/service.server.ts", /async function crawlDestination\(/);
    expect(fn).toMatch(
      /\.from\("catalog_sources"\)[\s\S]*?\.eq\("user_id", pipeline\.user_id\)[\s\S]*?runCrawl\(/,
    );
  });

  it("mounts a lake schema's source only when the schema's owner owns it", () => {
    const fn = body(
      "src/utils/lakehouse/core.server.ts",
      /\.select\("id, name, user_id, lake_source_id"\)/,
    );
    expect(fn).toMatch(
      /\.from\("catalog_sources"\)[\s\S]*?\.eq\("user_id", mount\.user_id\)[\s\S]*?loadStorageConfig\(/,
    );
  });
});
