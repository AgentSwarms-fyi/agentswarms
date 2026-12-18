// Backup & restore: the pure core, and the doc claims that used to be wrong.
//
// The deployment docs said Postgres was "the single stateful component" and
// the in-app page said "Supabase holds all durable state". A self-hosted
// install has four unrecoverable things (application DB, lakehouse catalog,
// lake Parquet, .env secrets); an operator who believed the old sentence and
// backed up one of them would restore a lakehouse with no data. These tests
// pin the core's judgements and keep both doc sets honest.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  parseEnvFile,
  parseS3Url,
  lakeS3Config,
  parsePostgresUrl,
  secretsManifest,
  UNRECOVERABLE_SECRETS,
  signS3,
  s3Target,
  resolveCatalogRunner,
  withDatabase,
  checkCatalogDump,
  STORAGE_LIST_PAGE,
  safeBucketId,
  safeStoragePath,
  storageBuckets,
  storageConfig,
  storageCopyProblems,
  storageCreateBucket,
  storageListObjects,
  storageObjectUrl,
  storageUpload,
  isTransientStorageError,
  withStorageRetry,
} from "../../scripts/lib/backup-core.mjs";
import { docsFamily } from "./docsPages";

const REPO = path.resolve(__dirname, "../..");
const rd = (p: string) => readFileSync(path.join(REPO, p), "utf8");

describe("backup core: environment", () => {
  it("parses .env quoting and ignores comments", () => {
    const env = parseEnvFile(`# comment\nA=1\nB="two words"\nC='x=y'\n\nJUNK\n`);
    expect(env).toEqual({ A: "1", B: "two words", C: "x=y" });
  });

  it("derives the lake S3 config from the app's own LAKEHOUSE_* variables", () => {
    const cfg = lakeS3Config({
      LAKEHOUSE_DATA_URL: "s3://lakehouse/main/",
      LAKEHOUSE_S3_ENDPOINT: "http://minio:9000",
      LAKEHOUSE_S3_KEY_ID: "k",
      LAKEHOUSE_S3_SECRET: "s",
      LAKEHOUSE_S3_USE_SSL: "false",
      LAKEHOUSE_S3_URL_STYLE: "path",
    });
    expect(cfg).toMatchObject({
      bucket: "lakehouse",
      prefix: "main",
      pathStyle: true,
      useSsl: false,
      region: "us-east-1",
    });
    expect(s3Target(cfg!)).toEqual({
      origin: "http://minio:9000",
      host: "minio:9000",
      basePath: "/lakehouse",
    });
  });

  it("returns null when the lake is not configured, so backup skips instead of failing", () => {
    expect(lakeS3Config({})).toBeNull();
    expect(lakeS3Config({ LAKEHOUSE_DATA_URL: "s3://b/p" })).toBeNull();
    expect(parseS3Url("gs://nope")).toBeNull();
    expect(parseS3Url("s3://bucket")).toEqual({ bucket: "bucket", prefix: "" });
  });

  it("splits the catalog URL for pg_dump", () => {
    expect(parsePostgresUrl("postgresql://lake:p%40ss@catalog:5433/lakehouse_catalog")).toEqual({
      host: "catalog",
      port: "5433",
      user: "lake",
      password: "p@ss",
      database: "lakehouse_catalog",
    });
    expect(parsePostgresUrl(undefined)).toBeNull();
  });
});

describe("backup core: secrets are named, never copied", () => {
  it("lists the two keys whose loss makes a restore useless", () => {
    const names = UNRECOVERABLE_SECRETS.map(([n]) => n);
    expect(names).toContain("PROVIDER_CREDS_SECRET");
    expect(names).toContain("PROVENANCE_SIGNING_SECRET");
  });

  it("manifest entries carry name/why/set only -- no values", () => {
    const m = secretsManifest({ PROVIDER_CREDS_SECRET: "hunter2", LAKEHOUSE_S3_KEY_ID: "" });
    for (const row of m) expect(Object.keys(row).sort()).toEqual(["name", "set", "why"]);
    expect(m.find((r) => r.name === "PROVIDER_CREDS_SECRET")?.set).toBe(true);
    expect(m.find((r) => r.name === "LAKEHOUSE_S3_KEY_ID")?.set).toBe(false);
    expect(JSON.stringify(m)).not.toContain("hunter2");
  });
});

describe("backup core: a dump must be a DuckLake catalog", () => {
  const toc = (tables: string[]) =>
    [
      "; Archive created",
      ...tables.map((n, i) => `${i + 1}; 1259 ${16400 + i} TABLE public ${n} lakehouse`),
    ].join("\n");

  it("accepts a TOC that has ducklake_snapshot and counts its objects", () => {
    expect(
      checkCatalogDump(toc(["ducklake_snapshot", "ducklake_table", "ducklake_data_file"]), "x"),
    ).toEqual({
      objects: 3,
    });
  });

  it("refuses an empty or foreign Postgres -- the wrong-target failure exits non-zero", () => {
    expect(() => checkCatalogDump("", "host/db via docker exec twin")).toThrow(
      /0 objects and no ducklake_snapshot/,
    );
    expect(() => checkCatalogDump(toc(["users", "orders"]), "x")).toThrow(
      /not the catalog the app uses/,
    );
  });
});

describe("backup core: which Postgres is the catalog", () => {
  // The bug this guards: an idle compose twin of the real catalog container
  // got dumped (0 tables, exit 0) because "the service is running" was taken
  // as "this is the catalog". The URL's host decides, in a fixed order.
  const probes = (containers: string[], aliases: string[]) => ({
    containerExists: (n: string) => containers.includes(n),
    composeAliases: () => aliases,
  });

  it("a container named after the host wins, even when the compose service is up", () => {
    const r = resolveCatalogRunner(
      "agentswarms-lakehouse-catalog",
      probes(
        ["agentswarms-lakehouse-catalog"],
        ["lakehouse-catalog", "agentswarms-lakehouse-catalog"],
      ),
    );
    expect(r.kind).toBe("container");
    expect(r.prefix).toEqual(["exec", "-i", "agentswarms-lakehouse-catalog"]);
  });

  it("the compose service is used only when the host is one of its aliases", () => {
    expect(
      resolveCatalogRunner(
        "lakehouse-catalog",
        probes([], ["lakehouse-catalog", "proj-lakehouse-catalog-1"]),
      ).kind,
    ).toBe("compose");
    expect(resolveCatalogRunner("db.internal", probes([], ["lakehouse-catalog"])).kind).toBe(
      "local",
    );
  });

  it("falls back to local client binaries for an external Postgres", () => {
    const r = resolveCatalogRunner("pg.example.com", probes([], []));
    expect(r).toMatchObject({ kind: "local", bin: null, prefix: [] });
  });

  it("swaps only the database in the catalog URL", () => {
    expect(withDatabase("postgres://u:p@h:5432/lakehouse_catalog", "lakehouse_catalog_drill")).toBe(
      "postgres://u:p@h:5432/lakehouse_catalog_drill",
    );
  });
});

describe("backup core: SigV4", () => {
  const cfg = {
    bucket: "lakehouse",
    prefix: "main",
    endpoint: "http://minio:9000",
    region: "us-east-1",
    pathStyle: true,
    useSsl: false,
    keyId: "AKID",
    secret: "SECRET",
  };

  it("canonicalises path-style keys and sorts query + signed headers", () => {
    const s = signS3({
      method: "GET",
      cfg,
      key: "main/t1/data (1).parquet",
      query: { prefix: "main/", "list-type": "2" },
      payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      amzDate: "20260904T120000Z",
    });
    expect(s.canonicalUri).toBe("/lakehouse/main/t1/data%20%281%29.parquet");
    expect(s.canonicalQuery).toBe("list-type=2&prefix=main%2F");
    expect(s.authorization).toContain("Credential=AKID/20260904/us-east-1/s3/aws4_request");
    expect(s.authorization).toContain("SignedHeaders=host;x-amz-content-sha256;x-amz-date");
    expect(s.authorization).toMatch(/Signature=[0-9a-f]{64}$/);
  });

  it("is deterministic and changes with the secret", () => {
    const req = {
      method: "GET",
      cfg,
      key: "",
      query: {},
      payloadHash: "abc",
      amzDate: "20260904T120000Z",
    };
    expect(signS3(req).authorization).toBe(signS3(req).authorization);
    expect(signS3({ ...req, cfg: { ...cfg, secret: "OTHER" } }).authorization).not.toBe(
      signS3(req).authorization,
    );
  });
});

describe("backup & restore: scripts and docs agree", () => {
  const pkg = JSON.parse(rd("package.json"));
  const deployment = rd("docs/DEPLOYMENT.md");
  const inApp = docsFamily("self-hosting");
  const backup = rd("scripts/backup.mjs");
  const restore = rd("scripts/restore.mjs");

  it("npm run backup / restore exist and point at the scripts", () => {
    expect(pkg.scripts.backup).toBe("node scripts/backup.mjs");
    expect(pkg.scripts.restore).toBe("node scripts/restore.mjs");
  });

  it("neither doc set still claims a single stateful component", () => {
    expect(deployment).not.toContain("single stateful component");
    expect(inApp).not.toContain("Supabase holds all durable state");
  });

  it("both doc sets name all four stateful things and the drill", () => {
    for (const doc of [deployment, inApp]) {
      expect(doc).toContain("npm run backup");
      expect(doc).toContain("lakehouse catalog");
      expect(doc).toContain("Parquet");
      expect(doc).toContain("PROVIDER_CREDS_SECRET");
      expect(doc).toContain("PROVENANCE_SIGNING_SECRET");
      expect(doc).toContain("--drill");
    }
  });

  it("restore refuses to run without --yes and never deletes outside its own drill prefix", () => {
    expect(restore).toContain("if (!drill && !yes)");
    expect(restore).toContain("process.exit(2)");
    // s3Delete is only reached inside the drill cleanup.
    const deletes = restore.split("s3Delete(").length - 1;
    expect(deletes).toBe(1);
    expect(restore).toContain("if (drill) {\n        for (const u of uploaded) await s3Delete(");
  });

  it("backup runs every catalog dump through checkCatalogDump", () => {
    expect(backup).toContain("checkCatalogDump(");
  });

  it("backup never prompts: without a database credential it skips and says how", () => {
    expect(backup).toContain("this script never prompts and never hangs");
    expect(backup).toContain("no database credential");
    expect(backup).toContain("SECRETS-REQUIRED.txt");
    expect(backup).not.toMatch(/readline|prompt\(/);
  });
});

describe("backup: the incremental mirror and the dump/listing cross-check", () => {
  const backup = rd("scripts/backup.mjs");
  const restore = rd("scripts/restore.mjs");

  it("copies only what the mirror lacks, by key and size", () => {
    // DuckLake never rewrites a data file, so key + size is a sound identity
    // and a standing mirror turns a daily full copy into a daily delta.
    expect(backup).toContain('opt("--lake-mirror")');
    expect(backup).toContain("statSync(target).size === o.size");
    expect(backup).toContain("reused += 1");
  });

  it("records where the bytes went, so restore reads from the mirror", () => {
    expect(backup).toContain("{ mirror: lakeMirror }");
    expect(restore).toContain('opt("--lake-mirror") ?? mirror ?? path.join(dir, "lake")');
  });

  it("fails the backup when the catalog references a file the bucket does not have", () => {
    // A catalog that points at files nobody can restore is not a backup;
    // saying so at backup time is the whole point of the check.
    expect(backup).toContain("SELECT path FROM ducklake_data_file WHERE end_snapshot IS NULL");
    expect(backup).toContain("ducklake_delete_file");
    expect(backup).toContain("missingFromBucket");
    expect(backup).toMatch(/if \(missing\.length\) \{\s*failed = true;/);
  });
});

describe("backup core: file storage", () => {
  const cfg = { url: "http://storage.test", key: "service-key-for-tests" };
  type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
  const fake = (answer: (c: Call) => { status?: number; json?: unknown; text?: string }) => {
    const calls: Call[] = [];
    const fetchImpl = async (url: string, init: RequestInit = {}) => {
      const c: Call = {
        url,
        method: init.method ?? "GET",
        headers: (init.headers ?? {}) as Record<string, string>,
        body:
          init.headers &&
          (init.headers as Record<string, string>)["Content-Type"] === "application/json"
            ? JSON.parse(init.body as string)
            : init.body,
      };
      calls.push(c);
      const a = answer(c);
      const text = a.text ?? (a.json === undefined ? "" : JSON.stringify(a.json));
      return new Response(text, { status: a.status ?? 200 });
    };
    return { calls, fetchImpl };
  };

  it("is configured from the app's own Supabase settings, or skipped", () => {
    expect(storageConfig({})).toBeNull();
    expect(storageConfig({ SUPABASE_URL: "http://x:8000/" })).toBeNull();
    expect(
      storageConfig({ SUPABASE_URL: " http://x:8000/ ", SUPABASE_SERVICE_ROLE_KEY: "k" }),
    ).toEqual({ url: "http://x:8000", key: "k" });
  });

  it("never writes a file outside its bucket's folder", () => {
    expect(safeStoragePath("u1/11111111.docx")).toBe("u1/11111111.docx");
    for (const bad of ["", "/etc/passwd", "../x", "u1/../../x", "u1//x", "u1/./x", "u1\\x", "u1/"])
      expect(safeStoragePath(bad), bad).toBeNull();
    expect(safeBucketId("chat-docs")).toBe("chat-docs");
    for (const bad of ["..", ".", "a/b", "a b", ""]) expect(safeBucketId(bad), bad).toBeNull();
  });

  it("encodes each path segment in an object's address", () => {
    expect(storageObjectUrl(cfg, "chat-docs", "u1/a b#c.docx")).toBe(
      "http://storage.test/storage/v1/object/chat-docs/u1/a%20b%23c.docx",
    );
  });

  it("lists every bucket with its settings, and sends the service key", async () => {
    const { calls, fetchImpl } = fake(() => ({
      json: [
        { id: "avatars", public: true, file_size_limit: 1024, allowed_mime_types: ["image/png"] },
      ],
    }));
    expect(await storageBuckets(cfg, fetchImpl)).toEqual([
      { id: "avatars", public: true, file_size_limit: 1024, allowed_mime_types: ["image/png"] },
    ]);
    expect(calls[0]!.url).toBe("http://storage.test/storage/v1/bucket");
    expect(calls[0]!.headers.Authorization).toBe("Bearer service-key-for-tests");
    expect(calls[0]!.headers.apikey).toBe("service-key-for-tests");
  });

  it("walks folders and pages through a large folder", async () => {
    const { calls, fetchImpl } = fake((c) => {
      const b = c.body as { prefix: string; offset: number };
      if (b.prefix === "")
        return {
          json: [
            { name: "u1", id: null },
            { name: "top.txt", id: "t", metadata: { size: 3, mimetype: "text/plain" } },
          ],
        };
      const n = b.offset === 0 ? STORAGE_LIST_PAGE : 2;
      return {
        json: Array.from({ length: n }, (_, i) => ({
          name: `f${b.offset + i}.bin`,
          id: `i${b.offset + i}`,
          metadata: { size: 10 },
        })),
      };
    });
    const objects = await storageListObjects(cfg, "datasets", fetchImpl);
    expect(objects).toHaveLength(STORAGE_LIST_PAGE + 3);
    expect(objects[0]).toEqual({ path: "u1/f0.bin", size: 10, contentType: null });
    expect(objects.at(-1)).toEqual({ path: "top.txt", size: 3, contentType: "text/plain" });
    expect(calls.map((c) => (c.body as { offset: number }).offset)).toEqual([
      0,
      0,
      STORAGE_LIST_PAGE,
    ]);
    expect(calls.every((c) => c.url.endsWith("/storage/v1/object/list/datasets"))).toBe(true);
  });

  it("creates a missing bucket as it was, and leaves an existing one alone", async () => {
    const made = fake(() => ({ json: { name: "datasets" } }));
    expect(
      await storageCreateBucket(
        cfg,
        { id: "datasets", public: false, file_size_limit: null },
        made.fetchImpl,
      ),
    ).toBe("created");
    expect(made.calls[0]!.body).toEqual({ id: "datasets", name: "datasets", public: false });
    const there = fake(() => ({ status: 409, text: '{"error":"Duplicate"}' }));
    expect(await storageCreateBucket(cfg, { id: "datasets" }, there.fetchImpl)).toBe("exists");
    const refused = fake(() => ({ status: 403, text: "forbidden" }));
    await expect(storageCreateBucket(cfg, { id: "x" }, refused.fetchImpl)).rejects.toThrow("403");
  });

  it("puts a file back with its content type, replacing what is there", async () => {
    const { calls, fetchImpl } = fake(() => ({ json: { Key: "k" } }));
    await storageUpload(cfg, "chat-docs", "u1/d.docx", "bytes", "application/x-test", fetchImpl);
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.headers["x-upsert"]).toBe("true");
    expect(calls[0]!.headers["Content-Type"]).toBe("application/x-test");
    const failing = fake(() => ({ status: 413, text: "too large" }));
    await expect(
      storageUpload(cfg, "chat-docs", "u1/d.docx", "b", null, failing.fetchImpl),
    ).rejects.toThrow("413");
  });

  it("tries a dropped connection again, but not a refusal, and says why it gave up", async () => {
    const waits: number[] = [];
    const wait = async (ms: number) => void waits.push(ms);
    const dropped = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }),
    });
    let n = 0;
    expect(
      await withStorageRetry(
        async () => {
          if (++n < 3) throw dropped;
          return "ok";
        },
        { wait },
      ),
    ).toBe("ok");
    expect(waits).toEqual([500, 1000]);

    n = 0;
    await expect(
      withStorageRetry(
        async () => {
          n++;
          throw dropped;
        },
        { wait },
      ),
    ).rejects.toThrow("fetch failed <- ECONNRESET: socket hang up (after 3 tries)");
    expect(n).toBe(3);

    n = 0;
    const refused = Object.assign(new Error("GET a/b: 403 forbidden"), { status: 403 });
    await expect(
      withStorageRetry(
        async () => {
          n++;
          throw refused;
        },
        { wait },
      ),
    ).rejects.toThrow("403 forbidden");
    expect(n).toBe(1);
    expect(isTransientStorageError({ status: 503 })).toBe(true);
    expect(isTransientStorageError({ status: 429 })).toBe(true);
    expect(isTransientStorageError({ status: 404 })).toBe(false);
  });

  it("the drill names each file that is missing or a different size", () => {
    const listing = {
      objects: [
        { bucket: "a", path: "x", size: 3 },
        { bucket: "a", path: "y", size: 5 },
        { bucket: "b", path: "z", size: 1 },
      ],
    };
    const sizes: Record<string, number> = { "a/x": 3, "a/y": 4 };
    expect(
      storageCopyProblems(listing, (b: string, p: string) => sizes[`${b}/${p}`] ?? null),
    ).toEqual(["a/y: 4 bytes, 5 recorded", "b/z: missing"]);
  });

  it("backup copies it file by file, streamed, and restore and the drill read it back", () => {
    const backup = rd("scripts/backup.mjs");
    const restore = rd("scripts/restore.mjs");
    expect(backup).toContain('storage: { skipped: "not attempted" }');
    expect(backup).toContain('flag("--skip-storage")');
    expect(backup).toContain(
      "await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));",
    );
    expect(backup).toContain('"storage-objects.json"');
    expect(backup).toMatch(/if \(safeStoragePath\(o\.path\)\) listed\.push/);
    expect(restore).toContain('flag("--storage")');
    expect(restore).toContain("storageCopyProblems(listing, sizeOf)");
    expect(restore).toContain("await openAsBlob(fileOf(o.bucket, o.path))");
    expect(backup).toMatch(
      /await withStorageRetry\(async \(\) => \{\s*const res = await storageDownload/,
    );
    expect(restore).toMatch(/await withStorageRetry\(async \(\) =>\s*storageUpload\(/);
    // A restore never uploads from a copy the drill would fail.
    expect(restore).toContain('if (flag("--storage") && !drill && !problems.length)');
  });
});
