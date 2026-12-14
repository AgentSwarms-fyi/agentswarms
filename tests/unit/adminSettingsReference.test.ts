// Configuration → "Settings saved in the app" lists every field on the Admin →
// Developer runtime tabs no other guide covers. Written in R653's docs pass,
// when 47 of those fields were named in no guide at all. This holds the list
// to the page (every field, by its label) and to the resolver (every built-in
// value, read with no environment set), so neither can drift from it.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  ENV_BACKED_SETTINGS,
  resolvePlatformResources,
  settingEnvName,
  settingKey,
} from "@/utils/notebookRuntime/config.server";

const rd = (p: string) => readFileSync(p, "utf8");
const doc = rd("src/routes/docs.self-hosting_.configuration.tsx");
const tab = rd("src/components/admin/RuntimeTab.tsx");

type Row = [string, string | null, string, string];

/** One of the page's const arrays, read as the JSON it is written as. */
function rowsOf(name: string): Row[] {
  const m = new RegExp(`const ${name}: AdminSetting\\[\\] = (\\[[\\s\\S]*?\\n\\]);`).exec(doc);
  if (!m) throw new Error(`${name} not found`);
  return JSON.parse(m[1].replace(/,(\s*\])/g, "$1")) as Row[];
}

/** The field labels inside one Admin tab. */
function labelsOn(tabId: string): string[] {
  const start = tab.indexOf(`<TabsContent value="${tabId}"`);
  const end = tab.indexOf("<TabsContent value=", start + 1);
  const body = tab.slice(start, end === -1 ? undefined : end);
  return [...body.matchAll(/\b(?:aria-)?label="([^"]+)"/g)].map((m) => m[1]);
}

const TABS = {
  data: rowsOf("DATA_PLATFORM"),
  ml: rowsOf("MACHINE_LEARNING"),
  ai: rowsOf("AI_SERVICES"),
};

/** Listed with what they limit on the AI Gateway guide instead. */
const GATEWAY = [
  "Gateway calls per minute",
  "Gateway fallback chain",
  "Metrics API rows per query",
  "Similarity to reuse an answer",
  "Answer lifetime (hours)",
  "Temperature ceiling",
];

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const c of ENV_BACKED_SETTINGS) {
    const v = settingEnvName(c);
    saved[v] = process.env[v];
    delete process.env[v];
  }
  saved.LAKEHOUSE_MEMORY_LIMIT = process.env.LAKEHOUSE_MEMORY_LIMIT;
  delete process.env.LAKEHOUSE_MEMORY_LIMIT;
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("every field on the three tabs is listed", () => {
  it.each(Object.entries(TABS))("the %s tab", (tabId, rows) => {
    const listed = new Set(rows.map((r) => r[0]));
    const onPage = labelsOn(tabId).filter((l) => !GATEWAY.includes(l));
    expect(onPage.length).toBeGreaterThan(4);
    for (const label of onPage) expect(listed, label).toContain(label);
    // And nothing listed that the page no longer has.
    for (const label of listed) expect(onPage, label).toContain(label);
  });

  it("the gateway's six are on the AI Gateway guide", () => {
    const gateway = rd("src/routes/docs.gateway.tsx");
    for (const label of GATEWAY) expect(gateway, label).toContain(label);
  });
});

describe("each built-in value is the resolver's", () => {
  const byVariable = new Map(ENV_BACKED_SETTINGS.map((c) => [settingEnvName(c), settingKey(c)]));
  const resolved = resolvePlatformResources(null) as Record<string, unknown>;

  it.each(Object.values(TABS).flat())("%s", (field, variable, builtIn) => {
    if (variable === null) {
      expect(builtIn).toBe("The default model");
      return;
    }
    const key = byVariable.get(variable);
    if (variable === "LAKEHOUSE_MEMORY_LIMIT") {
      expect(builtIn).toBe(resolved.lakehouseMemoryLimit);
    } else if (key) {
      expect(Number(builtIn.replace(/,/g, "")), `${field} (${variable})`).toBe(resolved[key]);
    } else if (variable === "REMOTE_FUNCTION_HOSTS") {
      // A list of hosts, none by default: remote functions are off (SQL round 6).
      expect(builtIn).toBe("None (off)");
      expect(resolved.remoteFunctionHosts).toEqual([]);
    } else {
      // Spark's provider, endpoint and image are text, resolved beside the engine.
      expect(["SPARK_PROVIDER", "SPARK_CONNECT_URL", "SPARK_IMAGE"]).toContain(variable);
    }
  });
});
