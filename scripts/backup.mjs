#!/usr/bin/env node
// Back up everything a self-hosted AgentSwarms cannot regenerate.
//
//   npm run backup                       # -> backups/<timestamp>/
//   npm run backup -- --out /mnt/nas/as  # elsewhere
//   npm run backup -- --dry-run          # show what would be captured
//   npm run backup -- --lake-mirror /mnt/nas/lake-mirror
//                                        # copy only NEW Parquet into one mirror
//
// Five things are stateful (see scripts/lib/backup-core.mjs for why each one
// matters): the Supabase database, its file storage, the lakehouse catalog
// Postgres, the Parquet files in the lake bucket, and the secrets in .env.
// This captures the first four and writes a manifest naming the fifth --
// names only, never values.
//
//   catalog   docker compose exec lakehouse-catalog pg_dump  (custom format)
//             or a local pg_dump when the catalog is an external Postgres
//   lake      every object under LAKEHOUSE_DATA_URL, mirrored byte-for-byte —
//             into the backup directory, or with --lake-mirror into one
//             standing mirror where only objects not already there (by key
//             and size) are copied. DuckLake never rewrites a data file, so
//             that identity is sound; the backup's lake-objects.json names
//             the objects THIS backup needs, and restore reads them from
//             wherever they were put. The mirror only grows: prune keys no
//             retained backup lists (see docs/DEPLOYMENT.md).
//   check     after the dump, every data file the catalog still references
//             must appear in the bucket listing — a catalog pointing at
//             files nobody can restore is a failed backup, not a surprise
//             on restore day
//   supabase  pg_dump against --db-url / SUPABASE_DB_URL (self-hosted), or
//             `supabase db dump` for a linked hosted project when
//             SUPABASE_DB_PASSWORD is set; otherwise skipped with the exact
//             command to run -- this script never prompts and never hangs
//   storage   every file in every Storage bucket (the documents agents made,
//             uploaded datasets' copies, avatars), through the Storage API
//             with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, into
//             storage/<bucket>/<path>, listed in storage-objects.json. What
//             the app encrypted is copied as stored. --skip-storage leaves it
//             out (a large install may copy the bucket or volume instead)
//
// Exit code is non-zero if any step that was attempted failed. Skipped steps
// are recorded in manifest.json, so a scheduled backup that silently lost a
// component is visible the next time anyone looks.
import { execFileSync, spawnSync } from "node:child_process";
import {
  createWriteStream,
  mkdirSync,
  writeFileSync,
  existsSync,
  readFileSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  loadEnv,
  lakeS3Config,
  parsePostgresUrl,
  resolveCatalogRunner,
  checkCatalogDump,
  secretsManifest,
  s3List,
  s3Get,
  safeBucketId,
  safeStoragePath,
  storageBuckets,
  storageConfig,
  storageDownload,
  storageListObjects,
  withStorageRetry,
} from "./lib/backup-core.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const env = { ...loadEnv(".env"), ...process.env };
const dryRun = flag("--dry-run");
const stamp = new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
const out = path.resolve(opt("--out") ?? path.join("backups", stamp));
const log = (m) => console.log(m);

// Docker probes for resolveCatalogRunner. Names only; nothing here reads data.
const catalogProbes = {
  containerExists: (name) =>
    spawnSync("docker", ["inspect", "--format", "{{.Name}}", name], { encoding: "utf8" }).status ===
    0,
  composeAliases: () => {
    if (!composeServiceRunning("lakehouse-catalog")) return [];
    const id = spawnSync("docker", ["compose", "ps", "-q", "lakehouse-catalog"], {
      encoding: "utf8",
    }).stdout.trim();
    const name = spawnSync("docker", ["inspect", "--format", "{{.Name}}", id], { encoding: "utf8" })
      .stdout.trim()
      .replace(/^\//, "");
    return ["lakehouse-catalog", name].filter(Boolean);
  },
};

const manifest = {
  createdAt: new Date().toISOString(),
  appVersion: JSON.parse(readFileSync("package.json", "utf8")).version,
  dryRun,
  catalog: { skipped: "not attempted" },
  lake: { skipped: "not attempted" },
  supabase: { skipped: "not attempted" },
  storage: { skipped: "not attempted" },
  secrets: secretsManifest(env),
};
let failed = false;
// Data-file names the catalog still references, filled by the catalog step
// and checked against the bucket by the lake step.
let referencedFiles = null;
const lakeMirror = opt("--lake-mirror") ? path.resolve(opt("--lake-mirror")) : null;

if (!dryRun) mkdirSync(out, { recursive: true });
log(`${dryRun ? "[dry-run] " : ""}backup -> ${out}`);

// ── 1. Lakehouse catalog ─────────────────────────────────────────────────────
if (flag("--skip-catalog")) {
  manifest.catalog = { skipped: "--skip-catalog" };
} else {
  const pg = parsePostgresUrl(env.LAKEHOUSE_CATALOG_URL);
  if (!pg) {
    manifest.catalog = { skipped: "LAKEHOUSE_CATALOG_URL not set (no lakehouse configured)" };
    log("catalog: skipped -- LAKEHOUSE_CATALOG_URL not set");
  } else {
    const file = path.join(out, "lakehouse-catalog.dump");
    const runner = resolveCatalogRunner(pg.host, catalogProbes);
    const plan =
      runner.kind === "local"
        ? `pg_dump --dbname=<LAKEHOUSE_CATALOG_URL> -Fc`
        : `${runner.via} pg_dump -U ${pg.user} -Fc ${pg.database}`;
    log(`catalog: ${plan}`);
    if (dryRun) {
      manifest.catalog = { planned: plan, file, via: runner.via };
    } else {
      try {
        const dump =
          runner.kind === "local"
            ? execFileSync("pg_dump", ["--dbname", env.LAKEHOUSE_CATALOG_URL, "-Fc"], {
                maxBuffer: 1 << 30,
              })
            : execFileSync(
                runner.bin,
                [...runner.prefix, "pg_dump", "-U", pg.user, "-Fc", pg.database],
                { maxBuffer: 1 << 30 },
              );
        writeFileSync(file, dump);
        // A DuckLake catalog is never tiny: the schema alone is ~70 tables.
        // A dump this small means the wrong Postgres answered.
        const toc = spawnSync(
          runner.kind === "local" ? "pg_restore" : runner.bin,
          runner.kind === "local" ? ["-l", file] : [...runner.prefix, "pg_restore", "-l"],
          { input: dump, maxBuffer: 1 << 30, encoding: "utf8" },
        );
        const { objects: entries } = checkCatalogDump(
          toc.stdout,
          `${pg.host}/${pg.database} via ${runner.via}`,
        );
        manifest.catalog = {
          file: path.basename(file),
          bytes: dump.length,
          objects: entries,
          via: runner.via,
          host: pg.host,
          database: pg.database,
        };
        log(`catalog: ${dump.length} bytes, ${entries} objects, via ${runner.via}`);
        // The live paths the catalog references, for the cross-check below.
        // Relative paths are resolved against the table's own path; matching
        // on the file NAME is enough because DuckLake names every data file
        // with a UUID.
        try {
          const sql =
            "SELECT path FROM ducklake_data_file WHERE end_snapshot IS NULL " +
            "UNION ALL SELECT path FROM ducklake_delete_file WHERE end_snapshot IS NULL";
          const listing =
            runner.kind === "local"
              ? execFileSync("psql", ["--dbname", env.LAKEHOUSE_CATALOG_URL, "-tAc", sql], {
                  encoding: "utf8",
                  maxBuffer: 1 << 28,
                })
              : execFileSync(
                  runner.bin,
                  [...runner.prefix, "psql", "-U", pg.user, "-d", pg.database, "-tAc", sql],
                  { encoding: "utf8", maxBuffer: 1 << 28 },
                );
          referencedFiles = listing
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean)
            .map((p) => p.split("/").pop());
          manifest.catalog.referencedFiles = referencedFiles.length;
        } catch (e) {
          log(
            `catalog: could not list referenced files -- ${String(e.message ?? e).slice(0, 200)}`,
          );
        }
      } catch (e) {
        failed = true;
        manifest.catalog = { error: String(e.message ?? e).slice(0, 500), via: runner.via };
        log(`catalog: FAILED -- ${manifest.catalog.error}`);
      }
    }
  }
}

// ── 2. Lake data (Parquet) ───────────────────────────────────────────────────
if (flag("--skip-lake")) {
  manifest.lake = { skipped: "--skip-lake" };
} else {
  const cfg = lakeS3Config(env);
  if (!cfg) {
    manifest.lake = {
      skipped: "LAKEHOUSE_DATA_URL / LAKEHOUSE_S3_KEY / LAKEHOUSE_S3_SECRET not set",
    };
    log("lake: skipped -- lake S3 settings not set");
  } else {
    try {
      const objects = await s3List(cfg);
      const bytes = objects.reduce((n, o) => n + o.size, 0);
      log(`lake: ${objects.length} objects, ${bytes} bytes under s3://${cfg.bucket}/${cfg.prefix}`);
      if (dryRun) {
        manifest.lake = {
          planned: true,
          objects: objects.length,
          bytes,
          source: `s3://${cfg.bucket}/${cfg.prefix}`,
        };
      } else {
        // Where the bytes go: this backup's own directory, or the standing
        // mirror, where anything already present at the same size is reused.
        const lakeDir = lakeMirror ?? path.join(out, "lake");
        let copied = 0;
        let reused = 0;
        let bytesCopied = 0;
        const queue = [...objects];
        const worker = async () => {
          for (let o = queue.shift(); o; o = queue.shift()) {
            const target = path.join(lakeDir, o.key);
            if (lakeMirror && existsSync(target) && statSync(target).size === o.size) {
              reused += 1;
              continue;
            }
            const body = await s3Get(cfg, o.key);
            mkdirSync(path.dirname(target), { recursive: true });
            writeFileSync(target, body);
            copied += 1;
            bytesCopied += body.length;
          }
        };
        await Promise.all(Array.from({ length: 4 }, worker));
        writeFileSync(
          path.join(out, "lake-objects.json"),
          JSON.stringify(
            {
              bucket: cfg.bucket,
              prefix: cfg.prefix,
              ...(lakeMirror ? { mirror: lakeMirror } : {}),
              objects,
            },
            null,
            2,
          ),
        );
        manifest.lake = {
          dir: lakeMirror ?? "lake",
          objects: copied + reused,
          copied,
          reused,
          bytes,
          bytesCopied,
          source: `s3://${cfg.bucket}/${cfg.prefix}`,
        };
        log(
          lakeMirror
            ? `lake: mirror has ${copied + reused} objects -- ${copied} copied (${bytesCopied} bytes), ${reused} already there`
            : `lake: mirrored ${copied} objects`,
        );
      }
      // The dump and the listing must describe the same lakehouse. A file
      // the catalog references that is not in the bucket cannot be restored
      // by anyone, and that is a failed backup — said now, not on the day.
      if (referencedFiles) {
        const names = new Set(objects.map((o) => o.key.split("/").pop()));
        const missing = referencedFiles.filter((f) => !names.has(f));
        manifest.lake.referenced = referencedFiles.length;
        manifest.lake.missingFromBucket = missing.length;
        if (missing.length) {
          failed = true;
          manifest.lake.missingSample = missing.slice(0, 10);
          log(
            `lake: FAILED -- the catalog references ${missing.length} data file(s) not in the bucket (e.g. ${missing[0]})`,
          );
        } else {
          log(
            `lake: every one of the ${referencedFiles.length} data files the catalog references is in the bucket`,
          );
        }
      }
    } catch (e) {
      failed = true;
      manifest.lake = { error: String(e.message ?? e).slice(0, 500) };
      log(`lake: FAILED -- ${manifest.lake.error}`);
    }
  }
}

// ── 3. Supabase database ─────────────────────────────────────────────────────
if (flag("--skip-supabase")) {
  manifest.supabase = { skipped: "--skip-supabase" };
} else {
  const dbUrl = opt("--db-url") ?? env.SUPABASE_DB_URL;
  const linked = existsSync(path.join("supabase", ".temp", "project-ref"));
  if (dbUrl) {
    const file = path.join(out, "supabase.dump");
    log("supabase: pg_dump --dbname=<db-url> -Fc");
    if (dryRun) {
      manifest.supabase = { planned: "pg_dump", file };
    } else {
      try {
        const dump = execFileSync(
          "pg_dump",
          ["--dbname", dbUrl, "-Fc", "--no-owner", "--no-privileges"],
          {
            maxBuffer: 1 << 30,
          },
        );
        writeFileSync(file, dump);
        manifest.supabase = { file: path.basename(file), bytes: dump.length, via: "pg_dump" };
        log(`supabase: ${dump.length} bytes`);
      } catch (e) {
        failed = true;
        manifest.supabase = { error: String(e.message ?? e).slice(0, 500) };
        log(`supabase: FAILED -- ${manifest.supabase.error}`);
      }
    }
  } else if (linked && env.SUPABASE_DB_PASSWORD) {
    const schema = path.join(out, "supabase-schema.sql");
    const data = path.join(out, "supabase-data.sql");
    log("supabase: npx supabase db dump (linked project)");
    if (dryRun) {
      manifest.supabase = {
        planned: "supabase db dump",
        files: ["supabase-schema.sql", "supabase-data.sql"],
      };
    } else {
      try {
        const run = (extra) =>
          execFileSync(
            "npx",
            ["supabase", "db", "dump", "-p", env.SUPABASE_DB_PASSWORD, ...extra],
            {
              stdio: ["ignore", "pipe", "pipe"],
              shell: process.platform === "win32",
            },
          );
        run(["-f", schema]);
        run(["--data-only", "-f", data]);
        manifest.supabase = {
          files: ["supabase-schema.sql", "supabase-data.sql"],
          bytes: statSync(schema).size + statSync(data).size,
          via: "supabase db dump",
        };
        log(`supabase: ${manifest.supabase.bytes} bytes`);
      } catch (e) {
        failed = true;
        manifest.supabase = { error: String(e.message ?? e).slice(0, 500) };
        log(`supabase: FAILED -- ${manifest.supabase.error}`);
      }
    }
  } else {
    const how = linked
      ? "set SUPABASE_DB_PASSWORD (Supabase dashboard -> Project Settings -> Database) or pass --db-url"
      : "pass --db-url postgresql://postgres:<POSTGRES_PASSWORD>@<db-host>:5432/postgres or set SUPABASE_DB_URL";
    manifest.supabase = { skipped: `no database credential: ${how}` };
    log(`supabase: SKIPPED -- ${how}`);
  }
}

// ── File storage: every bucket, file by file ─────────────────────────────────
if (flag("--skip-storage")) {
  manifest.storage = { skipped: "--skip-storage" };
  log("storage: skipped (--skip-storage)");
} else {
  const cfg = storageConfig(env);
  if (!cfg) {
    manifest.storage = { skipped: "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set" };
    log("storage: SKIPPED -- SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set");
  } else {
    try {
      const buckets = await storageBuckets(cfg);
      const listed = [];
      const refused = [];
      for (const b of buckets) {
        if (!safeBucketId(b.id)) {
          refused.push(`${b.id} (bucket name)`);
          continue;
        }
        for (const o of await storageListObjects(cfg, b.id)) {
          if (safeStoragePath(o.path)) listed.push({ bucket: b.id, ...o });
          else refused.push(`${b.id}/${o.path}`);
        }
      }
      const bytes = listed.reduce((n, o) => n + (o.size ?? 0), 0);
      if (dryRun) {
        manifest.storage = {
          planned: true,
          buckets: buckets.length,
          objects: listed.length,
          bytes,
        };
        log(
          `storage: would copy ${listed.length} file(s), ${bytes} bytes, from ${buckets.length} bucket(s)`,
        );
      } else {
        const root = path.join(out, "storage");
        const written = [];
        for (const o of listed) {
          const dest = path.join(root, o.bucket, ...o.path.split("/"));
          mkdirSync(path.dirname(dest), { recursive: true });
          // Streamed to disk: an uploaded dataset can be a gigabyte. A
          // dropped connection, even part way, starts that file again.
          await withStorageRetry(async () => {
            const res = await storageDownload(cfg, o.bucket, o.path);
            await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
          });
          written.push({ ...o, size: statSync(dest).size });
        }
        writeFileSync(
          path.join(out, "storage-objects.json"),
          JSON.stringify({ buckets, objects: written }, null, 2),
        );
        manifest.storage = {
          file: "storage-objects.json",
          buckets: buckets.length,
          objects: written.length,
          bytes: written.reduce((n, o) => n + o.size, 0),
        };
        log(
          `storage: ${written.length} file(s), ${manifest.storage.bytes} bytes, from ${buckets.length} bucket(s)`,
        );
      }
      // A file whose name would land outside the backup folder is not
      // written, and the backup says it is incomplete.
      if (refused.length) {
        failed = true;
        manifest.storage.refused = refused.length;
        manifest.storage.refusedSample = refused.slice(0, 10);
        log(
          `storage: ${refused.length} file(s) NOT copied, their names are unsafe: ${refused.slice(0, 3).join(", ")}`,
        );
      }
    } catch (e) {
      failed = true;
      manifest.storage = { error: String(e.message ?? e).slice(0, 500) };
      log(`storage: FAILED -- ${manifest.storage.error}`);
    }
  }
}

// ── 4. Secrets: names only ───────────────────────────────────────────────────
const missing = manifest.secrets.filter((s) => s.set);
const secretsText = [
  "Secrets this backup CANNOT contain -- store them in your secret manager.",
  "A restored database is unreadable for credentials without PROVIDER_CREDS_SECRET",
  "and every Answer Passport is unverifiable without PROVENANCE_SIGNING_SECRET.",
  "",
  ...manifest.secrets.map((s) => `${s.set ? "[set]  " : "[unset]"} ${s.name.padEnd(28)} ${s.why}`),
  "",
].join("\n");
if (!dryRun) {
  writeFileSync(path.join(out, "SECRETS-REQUIRED.txt"), secretsText);
  writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 2));
}
log(
  `secrets: ${missing.length} set in .env -- listed by NAME in SECRETS-REQUIRED.txt, back them up separately`,
);
log(failed ? "backup finished WITH ERRORS" : "backup finished");
process.exitCode = failed ? 1 : 0;

function composeServiceRunning(service) {
  const r = spawnSync("docker", ["compose", "ps", "--services", "--status", "running"], {
    encoding: "utf8",
  });
  return r.status === 0 && r.stdout.split(/\r?\n/).includes(service);
}
