// R644: a published notebook keeps to the runtime's session limits.
//
// FOUND reading the publishing guide against POST /api/notebook/run.
// startSession says its caller "must have checked enablement, permission, and
// concurrency caps". The Developer workspace checks all three; the published
// notebook endpoint checked the first two. Each call through an nbk_ key
// started another batch sandbox with no count at all: a leaked key, or a
// caller's retry loop, could launch as many as it was called, past the
// owner's "Max sessions / user" and the instance's "Max sessions (total)".
//
// Separately, the run was tied to its key by an update nobody waited for, and
// /api/notebook/run/status finds a run only by that key, so a caller polling
// straight after its 202 could be told "Run not found".
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sessionCapRefusal } from "@/utils/notebookRuntime/sessionCaps";

const read = (p: string) => readFileSync(p, "utf8");
const flat = (s: string) =>
  s
    .replace(/\{" "\}/g, " ")
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ");

const limits = { maxSessionsPerUser: 3, maxSessionsTotal: 50 };

describe("sessionCapRefusal", () => {
  it("lets a run start under both limits", () => {
    expect(sessionCapRefusal({ live: 2, liveTotal: 49, ...limits }, "workspace")).toBeNull();
  });

  it("refuses at the per-user limit, naming it", () => {
    const r = sessionCapRefusal({ live: 3, liveTotal: 10, ...limits }, "workspace");
    expect(r?.error).toBe("user_limit");
    expect(r?.message).toMatch(/You already have 3 live runtime sessions/);
  });

  it("tells an API caller about the notebook's owner, not 'you'", () => {
    const r = sessionCapRefusal({ live: 3, liveTotal: 10, ...limits }, "api");
    expect(r?.error).toBe("user_limit");
    expect(r?.message).toMatch(/This notebook's owner already has 3 live runtime sessions/);
    expect(r?.message).not.toMatch(/Running kernels/);
  });

  it("refuses at the instance limit", () => {
    const r = sessionCapRefusal({ live: 0, liveTotal: 50, ...limits }, "api");
    expect(r?.error).toBe("at_capacity");
  });

  it("the per-user limit is checked first", () => {
    expect(sessionCapRefusal({ live: 5, liveTotal: 60, ...limits }, "api")?.error).toBe(
      "user_limit",
    );
  });
});

describe("the endpoints", () => {
  const run = read("src/routes/api/notebook.run.ts");
  const runtime = read("src/routes/api/notebook.runtime.ts");
  const service = read("src/utils/notebookRuntime/service.server.ts");

  it("the published endpoint checks the caps before starting a session", () => {
    const capAt = run.indexOf("sessionCapRefusal(");
    const startAt = run.indexOf("startSession(");
    expect(capAt).toBeGreaterThan(-1);
    expect(capAt).toBeLessThan(startAt);
    expect(run).toContain("reconcileUserSessions(key.user_id)");
    expect(run).toMatch(/sessionCapRefusal\([\s\S]*?"api",?\s*\)/);
    expect(run).toMatch(/json\(capped, 429\)/);
  });

  it("the workspace uses the same check", () => {
    expect(runtime).toMatch(/sessionCapRefusal\([\s\S]*?"workspace",?\s*\)/);
  });

  it("a published run is tied to its key when it is created", () => {
    expect(service).toContain("api_key_id: opts.apiKeyId ?? null,");
    expect(run).toContain("apiKeyId: key.id,");
    expect(run).not.toMatch(/\.update\(\{ api_key_id: key\.id \}\)/);
  });
});

describe("the publishing guide", () => {
  const d = flat(read("src/routes/docs.notebooks_.publishing.tsx"));

  it("lists every answer the run endpoint gives", () => {
    for (const code of ["200", "202", "401", "403", "429", "502", "503"]) {
      expect(d).toContain(`"${code}"`);
    }
  });

  it("names the limits a published run counts against", () => {
    expect(d).toContain("Max sessions / user");
    expect(d).toContain("Max sessions (total)");
  });

  it("lists the status endpoint's answers", () => {
    expect(d).toContain("runId is required");
    expect(d).toContain("Run not found");
  });
});

// R648. A workflow's Notebook step started a batch sandbox after asking only
// whether the owner may use the runtime, so it ran past the session limits as
// published runs did before R644.
describe("a workflow's notebook step", () => {
  const adapters = read("src/utils/workflows/adapters.server.ts");
  const step = adapters.slice(adapters.indexOf('case "notebook": {'));
  const body = step.slice(0, step.indexOf('case "sub_workflow"'));

  it("checks the session limits before it starts a sandbox", () => {
    const reconcile = body.indexOf("await reconcileUserSessions(userId);");
    const check = body.search(/sessionCapRefusal\([\s\S]*?"workspace",?\s*\)/);
    const refuse = body.indexOf(
      "if (capped) return { ok: false, error: `The notebook step cannot run: ${capped.message}` };",
    );
    const start = body.indexOf("await startSession({");
    expect(reconcile).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(reconcile);
    expect(refuse).toBeGreaterThan(check);
    expect(start).toBeGreaterThan(refuse);
    expect(body).toContain("live: await countLiveSessions(userId),");
  });
});
