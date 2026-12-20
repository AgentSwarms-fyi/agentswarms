// The Agent Builder (/agents) says what failed in words. The database's,
// the server's and the parser's own text goes to the console or the server
// log, never to the page.
//
// FOUND FROM THE UI. The page, the agent form, its memory panel, the versions
// dialog, the import dialog and the model picker each printed what they were
// handed: "Could not load your agents" over "permission denied for table
// agents", a save toast of "duplicate key value violates unique constraint",
// "Could not parse file: Expected property name or '}' in JSON at position 1",
// "Failed to load registry: relation \"model_registry\" does not exist", and a
// template that failed to make said "HTTP 500".
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A server function is its handler, called with its validated input.
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (i: unknown) => unknown = (i) => i;
    const b = {
      validator: (v: (i: unknown) => unknown) => ((validate = v), b),
      handler: (fn: (a: { data: unknown }) => unknown) => (opts: { data: unknown }) =>
        fn({ data: validate(opts.data) }),
    };
    return b;
  },
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));

// What the next database read answers, per table.
const answers = new Map<string, { data: unknown; error: unknown; count?: number | null }>();
function chain(table: string) {
  const answer = () => answers.get(table) ?? { data: [], error: null, count: 0 };
  const c: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "then") return (resolve: (v: unknown) => void) => resolve(answer());
        return () => c;
      },
    },
  );
  return c;
}
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
    from: (table: string) => chain(table),
  },
}));
vi.mock("@supabase/supabase-js", async (orig) => ({
  ...(await orig<typeof import("@supabase/supabase-js")>()),
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "u1" } }, error: null }),
      getClaims: async () => ({ data: { claims: { sub: "u1" } }, error: null }),
    },
  }),
}));
vi.mock("@/utils/iam.server", () => ({ requireSuperadmin: vi.fn() }));
vi.mock("@/utils/modelRegistry.server", () => ({ syncModelRegistryFromAimlapi: vi.fn() }));
vi.mock("@/utils/tools/embedding.server", () => ({ embedAndStoreDocuments: vi.fn() }));
vi.mock("@/utils/tools/embedTarget.server", () => ({ resolveEmbedArgs: vi.fn(async () => null) }));

// A memory item opens, or fails to, as the test says.
const open = { fail: null as unknown };
vi.mock("@/utils/memory/sealed.server", () => ({
  isMemoryKeyError: (e: unknown) => (e as { name?: string })?.name === "DataKeyUnavailableError",
  openMemoryContent: async (row: { content: string }) => {
    if (open.fail) throw open.fail;
    return row.content;
  },
}));

import { userErrorMessage } from "@/lib/userError";
import { IMPORT_NOT_READABLE, importErrorText, parseImportedAgent } from "@/lib/agentExport";
import { listAgentMemoryItems } from "@/utils/memory.functions";
import { getModelRegistry } from "@/utils/modelRegistry.functions";
import { provisionAgentTemplate } from "@/utils/templates/provision.server";
import { Route as ProvisionRoute } from "@/routes/api/templates.provision";

const AGENT = "00000000-0000-4000-8000-000000000001";
const RAW = /permission denied|relation|violates|PGRST|SQLSTATE|at position|TypeError|HTTP \d/i;
const read = (p: string) => readFileSync(p, "utf8");

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.restoreAllMocks();
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  answers.clear();
  open.fail = null;
});

describe("a bare HTTP status", () => {
  it("is not a reason a person can read, so it gets the caller's words", () => {
    expect(userErrorMessage(new Error("HTTP 500"), "Try again in a moment.")).toBe(
      "Try again in a moment.",
    );
    expect(userErrorMessage("HTTP 404", "Try again.")).toBe("Try again.");
  });

  it("is only the whole message: a sentence that mentions one is kept", () => {
    const said = "The provider answered HTTP 429 three times; wait a minute before trying again.";
    expect(userErrorMessage(said, "Try again.")).toBe(said);
  });
});

describe("reading an agent file to import", () => {
  const fails = (content: string, filename: string) => {
    try {
      parseImportedAgent(content, filename);
    } catch (e) {
      return importErrorText(e);
    }
    throw new Error("expected the file to fail");
  };

  it("says a broken JSON file is not one it can read, not where JSON.parse stopped", () => {
    expect(fails("{bad json", "agent.json")).toBe(IMPORT_NOT_READABLE);
    expect(fails("", "agent.json")).toBe(IMPORT_NOT_READABLE);
  });

  it("names the line a broken YAML file stopped at, without the parser's snippet", () => {
    const said = fails("name: x\n  bad: : y\n- z", "agent.yaml");
    expect(said).toBe("Line 2 is not valid YAML.");
    expect(said).not.toContain("\n");
  });

  it("keeps the app's own sentences about the file", () => {
    expect(fails("just text", "agent.yaml")).toBe(
      "This file does not contain an agent definition.",
    );
    expect(fails("agents:\n  x: 5", "agent.yaml")).toBe("No agent definition found in this file.");
  });

  it("gives anything else words, one line only", () => {
    expect(
      importErrorText(new TypeError("Cannot read properties of undefined (reading 'x')")),
    ).toBe(IMPORT_NOT_READABLE);
    expect(importErrorText(new Error("First line.\nSecond line."))).toBe("First line.");
  });
});

describe("listAgentMemoryItems", () => {
  it("logs a failed read and answers in words", async () => {
    const raw = { message: 'relation "agent_memory_items" does not exist', code: "42P01" };
    answers.set("agent_memory_items", { data: null, error: raw });
    const r = await listAgentMemoryItems({ data: { access_token: "t", agent_id: AGENT } });
    expect(r.ok).toBe(false);
    const said = (r as { error: string }).error;
    expect(said.startsWith("Could not read this agent's memory. ")).toBe(true);
    expect(said).not.toMatch(RAW);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("listAgentMemoryItems"), raw);
  });

  it("says an item that did not open in words, and keeps a key problem's own words", async () => {
    const row = { id: "m1", kind: "fact", content: "x", score: 1, usage_count: 0 };
    answers.set("agent_memory_items", { data: [row], error: null });

    open.fail = new TypeError("Cannot read properties of undefined (reading 'iv')");
    let r = await listAgentMemoryItems({ data: { access_token: "t", agent_id: AGENT } });
    const unreadable = (r as { items: { unreadable: string }[] }).items[0].unreadable;
    expect(unreadable).toBe("It did not open. Its content could not be read.");
    expect(error).toHaveBeenCalledWith(expect.stringContaining("did not open"), open.fail);

    const keyWords = "The key that sealed this memory is not available on this server.";
    open.fail = Object.assign(new Error(keyWords), { name: "DataKeyUnavailableError" });
    r = await listAgentMemoryItems({ data: { access_token: "t", agent_id: AGENT } });
    expect((r as { items: { unreadable: string }[] }).items[0].unreadable).toBe(keyWords);
  });
});

describe("getModelRegistry", () => {
  it("logs a failed read and throws words for the picker", async () => {
    process.env.SUPABASE_URL = "http://db.test";
    process.env.SUPABASE_PUBLISHABLE_KEY = "anon";
    const raw = { message: 'relation "model_registry" does not exist', code: "42P01" };
    answers.set("model_registry", { data: null, error: raw, count: 3 });
    const thrown = await getModelRegistry({ data: { access_token: "t" } }).catch((e) => e);
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).not.toMatch(RAW);
    expect((thrown as Error).message).toBe(userErrorMessage(raw, "Try again in a moment."));
    expect(error).toHaveBeenCalledWith(expect.stringContaining("getModelRegistry"), raw);

    // A crash with no words of its own gets the picker's "try again".
    answers.set("model_registry", {
      data: null,
      error: { message: "internal error: could not read block 7", code: "XX000" },
      count: 3,
    });
    const crash = await getModelRegistry({ data: { access_token: "t" } }).catch((e) => e);
    expect((crash as Error).message).toBe("Try again in a moment.");
  });
});

describe("making an agent from a template", () => {
  /** A client whose agents insert fails with `raw`; every read finds nothing. */
  function failingInsert(raw: unknown) {
    const db = {
      from(table: string) {
        let inserting = false;
        const c: Record<string, unknown> = new Proxy(
          {},
          {
            get(_t, prop) {
              if (prop === "then") {
                const failed = table === "agents" && inserting;
                return (resolve: (v: unknown) => void) =>
                  resolve(failed ? { data: null, error: raw } : { data: null, error: null });
              }
              return () => {
                if (prop === "insert") inserting = true;
                return c;
              };
            },
          },
        );
        return c;
      },
    };
    return db as never;
  }

  it("logs a failed insert and answers in words", async () => {
    const raw = { message: 'new row violates row-level security policy for table "agents"' };
    const r = await provisionAgentTemplate(failingInsert(raw), "u1", "support-kb-agent");
    expect(r).toMatchObject({ ok: false, status: 500 });
    expect((r as { error: string }).error).not.toMatch(RAW);
    expect((r as { error: string }).error).toBe("You don't have permission for this.");
    expect(error).toHaveBeenCalledWith(expect.stringContaining("provisionAgentTemplate"), raw);

    const crash = { message: "internal error: could not read block 7", code: "XX000" };
    const r2 = await provisionAgentTemplate(failingInsert(crash), "u1", "support-kb-agent");
    expect((r2 as { error: string }).error).toBe("Try again in a moment.");
  });

  it("keeps the app's own refusal from the database", async () => {
    const raw = { message: "You have reached your plan's agent limit.", code: "P0001" };
    const r = await provisionAgentTemplate(failingInsert(raw), "u1", "support-kb-agent");
    expect((r as { error: string }).error).toBe("You have reached your plan's agent limit.");
  });

  it("the route answers a crash in words, after logging it", async () => {
    process.env.SUPABASE_URL = "http://db.test";
    process.env.SUPABASE_PUBLISHABLE_KEY = "anon";
    const POST = (
      ProvisionRoute as unknown as {
        options: { server: { handlers: { POST: (a: { request: Request }) => Promise<Response> } } };
      }
    ).options.server.handlers.POST;
    const request = new Request("http://app.test/api/templates/provision", {
      method: "POST",
      headers: { Authorization: "Bearer t", "Content-Type": "application/json" },
      body: "{}",
    });
    // A request whose body cannot be read is a crash the route did not plan for.
    Object.defineProperty(request, "json", {
      value: () => {
        throw new TypeError("Cannot read properties of undefined (reading 'catch')");
      },
    });
    const res = await POST({ request });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("The agent could not be made.");
    expect(error).toHaveBeenCalledWith("provision route error:", expect.any(TypeError));
  });
});

describe("the pages and dialogs", () => {
  const page = read("src/routes/_authenticated/agents.tsx");
  const form = read("src/components/agents/AgentForm.tsx");
  const versions = read("src/components/agents/AgentVersionsDialog.tsx");
  const importer = read("src/components/agents/ImportAgentDialog.tsx");
  const picker = read("src/components/agents/ModelRegistryPicker.tsx");
  const slice = (src: string, from: string, to: string) =>
    src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));

  it("the agents list logs a failed read and keeps it in words", () => {
    const load = slice(page, "async function loadAgents()", "async function deleteAgent");
    expect(load).toContain('if (error) console.warn("The agents could not be loaded", error);');
    expect(load).toContain('userErrorMessage(error, "Try again in a moment.")');
    expect(load).not.toContain("error.message");
  });

  it("the agent form's memory panel and save say what failed, then why in words", () => {
    expect(form).not.toMatch(/toast\.error\(\s*(error|e|err|res\.error)\s*[.)]/);
    expect(form).not.toContain("err instanceof Error ? err.message : String(err)");
    expect(form).not.toContain("(e as Error).message");
    for (const said of [
      "`Could not read this agent's memory. ${userErrorMessage(e, TRY_AGAIN)}`",
      "`It was not deleted. ${userErrorMessage(error, TRY_AGAIN)}`",
      "`The memory was not cleared. ${userErrorMessage(error, TRY_AGAIN)}`",
      "`The agent was not saved. ${userErrorMessage(err, TRY_AGAIN)}`",
    ])
      expect(form).toContain(said);
    expect(form).toContain('console.error("The agent was not saved", err);');
    expect(form).toContain('console.error("Could not read this agent\'s memory", e);');
    expect(form).toContain('console.warn("A memory item was not deleted", error);');
    expect(form).toContain('console.warn("The memory was not cleared", error);');
  });

  it("the versions dialog words a failed restore and delete", () => {
    expect(versions).not.toContain("e instanceof Error ? e.message");
    expect(versions).not.toContain("${error.message}");
    expect(versions).toContain('description: userErrorMessage(e, "Try again in a moment."),');
    expect(versions).toContain(
      'description: `${userErrorMessage(error, "Try again in a moment.")} It is still here.`',
    );
    expect(versions).toContain('console.error("The version was not restored", e);');
    expect(versions).toContain('console.warn("The version was not deleted", error);');
  });

  it("the import dialog words a file it cannot read and an insert that failed", () => {
    expect(importer).not.toContain("Could not parse file:");
    expect(importer).not.toContain("toast.error(error.message)");
    expect(importer).toContain("toast.error(`Could not read that file. ${importErrorText(err)}`);");
    expect(importer).toContain(
      '`The agent was not imported. ${userErrorMessage(error, "Try again in a moment.")}`',
    );
    expect(importer).toContain('console.warn("The agent was not imported", error);');
    expect(importer).toContain('console.warn("The agent file could not be read", err);');
  });

  it("the model picker words a registry that did not load", () => {
    expect(picker).not.toContain("`Failed to load registry: ${");
    expect(picker).toContain('console.error("The model registry could not be loaded", e);');
    expect(picker).toContain(
      '`The model list could not be loaded. ${userErrorMessage(e, "Try again in a moment.")}`',
    );
  });
});
