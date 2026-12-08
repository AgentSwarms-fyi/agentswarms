// Admin → Developer runtime says when the server's environment decides (R647).
//
// FOUND IN R647, reading the page field by field against config.server.ts.
//
//   Enable server runtime  .env.example ships NOTEBOOK_RUNTIME_ENABLED="" and
//                          every installer copies it. Compose's env_file passes
//                          an empty value through set (measured: `X=""` arrives
//                          as X set to ""), and envBool read "" as "off". The
//                          switch could never turn the runtime on on a fresh
//                          install, the path the docs and the page describe.
//   Backend, Kernel image  The server's variable wins over the saved value.
//                          .env.example pinned the backend to docker, and
//                          Compose always sets NOTEBOOK_RUNTIME_IMAGE, so on a
//                          Compose install both fields were saved and ignored.
//   Allow runtime pip      Saved, read, and used by nothing: PyPI is always
//   install                allowed by the egress proxy (EGRESS_BASELINE).
//   Egress allowlist hint  "Keep the egress proxy's allowlist file in sync",
//                          from before saving applied the list.
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  settings: {
    data: { server_runtime_enabled: true, backend: "k8s", default_image: "saved/image:1" },
    error: null,
  } as { data: unknown; error: unknown },
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const chain = () => {
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = () => b;
    b.maybeSingle = () => Promise.resolve(db.settings);
    return b;
  };
  return { supabaseAdmin: { from: () => chain(), rpc: async () => ({ data: false }) } };
});

vi.mock("@/utils/notebookRuntime/token.server", () => ({
  runtimeSecretConfigured: async () => true,
}));

const read = (p: string) => readFileSync(p, "utf8");

beforeEach(() => {
  vi.unstubAllEnvs();
  for (const v of [
    "NOTEBOOK_RUNTIME_ENABLED",
    "NOTEBOOK_RUNTIME_BACKEND",
    "NOTEBOOK_RUNTIME_IMAGE",
  ])
    vi.stubEnv(v, undefined as unknown as string);
});
afterEach(() => vi.unstubAllEnvs());

describe("what the environment pins", () => {
  it("reads an empty or blank variable as no setting", async () => {
    const { runtimeEnvOverrides } = await import("@/utils/notebookRuntime/config.server");
    expect(runtimeEnvOverrides({})).toEqual({ enabled: null, backend: null, image: null });
    expect(
      runtimeEnvOverrides({
        NOTEBOOK_RUNTIME_ENABLED: "",
        NOTEBOOK_RUNTIME_BACKEND: " ",
        NOTEBOOK_RUNTIME_IMAGE: "",
      }),
    ).toEqual({ enabled: null, backend: null, image: null });
  });

  it("reads a set variable as the value that wins", async () => {
    const { runtimeEnvOverrides } = await import("@/utils/notebookRuntime/config.server");
    expect(
      runtimeEnvOverrides({
        NOTEBOOK_RUNTIME_ENABLED: "true",
        NOTEBOOK_RUNTIME_BACKEND: "docker",
        NOTEBOOK_RUNTIME_IMAGE: "ghcr.io/agentswarms-fyi/notebook-runtime:local",
      }),
    ).toEqual({
      enabled: true,
      backend: "docker",
      image: "ghcr.io/agentswarms-fyi/notebook-runtime:local",
    });
    expect(runtimeEnvOverrides({ NOTEBOOK_RUNTIME_ENABLED: "0" }).enabled).toBe(false);
    expect(runtimeEnvOverrides({ NOTEBOOK_RUNTIME_ENABLED: "false" }).enabled).toBe(false);
  });
});

describe("the settings in force", () => {
  it("lets the Admin switch turn the runtime on when .env holds the template's empty line", async () => {
    vi.stubEnv("NOTEBOOK_RUNTIME_ENABLED", "");
    const { getRuntimeSettings } = await import("@/utils/notebookRuntime/config.server");
    const s = await getRuntimeSettings();
    // Before R647 this was false: "" read as off and beat the saved switch.
    expect(s.enabled).toBe(true);
    expect(s.backend).toBe("k8s");
    expect(s.image).toBe("saved/image:1");
  });

  it("still lets a set variable win, as it always has", async () => {
    vi.stubEnv("NOTEBOOK_RUNTIME_ENABLED", "false");
    vi.stubEnv("NOTEBOOK_RUNTIME_BACKEND", "docker");
    vi.stubEnv("NOTEBOOK_RUNTIME_IMAGE", "ghcr.io/agentswarms-fyi/notebook-runtime:local");
    const { getRuntimeSettings } = await import("@/utils/notebookRuntime/config.server");
    const s = await getRuntimeSettings();
    expect(s.enabled).toBe(false);
    expect(s.backend).toBe("docker");
    expect(s.image).toBe("ghcr.io/agentswarms-fyi/notebook-runtime:local");
  });
});

describe("the page and the template", () => {
  const tab = read("src/components/admin/RuntimeTab.tsx");

  it("says under each Runtime field when the server's variable decides", () => {
    expect(read("src/utils/notebookRuntimeAdmin.functions.ts")).toContain(
      "runtimeEnv: runtimeEnvOverrides(),",
    );
    for (const name of [
      "NOTEBOOK_RUNTIME_ENABLED",
      "NOTEBOOK_RUNTIME_BACKEND",
      "NOTEBOOK_RUNTIME_IMAGE",
    ]) {
      expect(tab).toContain(`(${name})`);
    }
    expect(tab).toContain("state?.runtimeEnv.enabled != null");
    expect(tab).toContain("state?.runtimeEnv.backend &&");
    expect(tab).toContain("state?.runtimeEnv.image &&");
  });

  it("runs the preflight against the backend in force, not the field's choice", () => {
    const admin = read("src/utils/notebookRuntimeAdmin.functions.ts");
    const pre = admin.slice(admin.indexOf("export const nbRuntimePreflight"));
    expect(pre).toContain("const backend = pinned.backend ?? data.backend ?? row?.backend");
    expect(pre).toContain("pinned.image || row?.default_image");
  });

  it("offers no pip switch that nothing enforces, and says what is always allowed", () => {
    expect(tab).not.toContain("Allow runtime <code>pip install</code>");
    expect(tab).not.toContain('set("pip_allowed"');
    expect(tab).not.toContain("allowlist file in sync");
    expect(tab).toContain("Saving applies the");
    const egress = read("src/utils/notebookRuntime/egress.ts");
    for (const host of ["pypi.org", "files.pythonhosted.org", "duckdb.org"]) {
      expect(egress).toContain(`"${host}"`);
      expect(tab).toContain(host);
    }
  });

  it("ships an env template that leaves the switch and the backend to the page", () => {
    const env = read(".env.example");
    expect(env).toMatch(/^NOTEBOOK_RUNTIME_ENABLED=""$/m);
    expect(env).toMatch(/^NOTEBOOK_RUNTIME_BACKEND=""$/m);
    expect(env).not.toContain("Force-enable without using the admin UI");
  });
});
