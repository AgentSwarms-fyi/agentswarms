// "Download my data" (Settings → Account): the person's own data, opened with
// their key, in one ZIP. What these pin: every read is the caller's own rows;
// connections are listed by name and never with a secret column; an item that
// cannot be opened is listed with its reason, not dropped; a document's name
// cannot climb out of documents/; the route takes the user from the token.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  CONNECTION_LISTS,
  EXPORT_RUNS_MAX,
  SECRET_COLUMN,
  chatMarkdown,
  documentEntry,
  entryName,
  exportFileName,
  exportReadme,
  fileSlug,
} from "../../src/lib/accountExport";

// ── A fake database that records every query ────────────────────────────────

type Recorded = { table: string; columns: string; filters: Array<[string, string]> };
const queries: Recorded[] = [];
const listed: string[] = [];
let fixtures: Record<string, unknown[]> = {};

vi.mock("@/integrations/supabase/client.server", () => {
  const from = (table: string) => ({
    select(columns: string) {
      const rec: Recorded = { table, columns, filters: [] };
      queries.push(rec);
      const q = {
        eq(c: string, v: string) {
          rec.filters.push([c, v]);
          return q;
        },
        in: () => q,
        order: () => q,
        range: (a: number) =>
          Promise.resolve({ data: a === 0 ? (fixtures[table] ?? []) : [], error: null }),
      };
      return q;
    },
  });
  const storage = {
    from: () => ({
      list: (prefix: string) => {
        listed.push(prefix);
        return Promise.resolve({
          data: [
            { id: "f1", name: "11111111-1111-1111-1111-111111111111.docx" },
            { id: null, name: "a-folder" },
          ],
          error: null,
        });
      },
    }),
  };
  return { supabaseAdmin: { from, storage } };
});

vi.mock("@/utils/chat/sealedChat.server", () => ({
  openTitle: async (r: { title: string }) => ({ title: r.title, unreadable: null }),
  openMessage: async (r: { content: string }) =>
    r.content === "GONE"
      ? { content: "", metadata: {}, unreadable: "Its key was erased." }
      : { content: r.content, metadata: {}, unreadable: null },
}));
vi.mock("@/utils/chat/sealedThreads.server", () => ({
  threadWhere: { swarmTitle: (id: string) => id, swarmMessages: (id: string) => id },
  openJson: async (v: unknown) => v,
  openAnalystTitle: async (r: { title: string }) => r.title,
  openAnalystTurns: async (r: { turns: unknown }) => r.turns,
  unreadableReason: (e: Error) => e.message,
}));
vi.mock("@/utils/memory/sealed.server", () => ({
  openMemoryContent: async (r: { content: string }) => {
    if (r.content === "GONE") throw new Error("Its key was erased.");
    return r.content;
  },
  openSummary: async (_c: string, s: string | null) => s,
  openScratchpad: async (_c: string, s: unknown) => s ?? {},
}));
vi.mock("@/utils/sealedInbox.server", () => ({
  openNotificationRow: async (r: object) => ({ ...r, body_unreadable: null }),
  openApprovalRows: async (rows: object[]) => rows.map((r) => ({ ...r, body_unreadable: null })),
}));
vi.mock("@/utils/observability/sealedRuns.server", () => ({
  openRunRow: async (r: object) => ({ ...r, body_sealed: false, body_unreadable: null }),
}));
vi.mock("@/utils/observability/sealedTraces.server", () => ({
  openTraceRow: async (r: object) => ({
    ...r,
    body_sealed: false,
    body_dropped: false,
    body_unreadable: null,
  }),
}));
vi.mock("@/utils/providers/crypto.server", () => ({ openText: async (v: string) => v }));
vi.mock("@/utils/storage/storedFiles.server", () => ({
  getStoredFile: async () => ({ bytes: new Uint8Array([80, 75, 3, 4]), kid: null }),
}));

const read = (p: string) => readFileSync(p, "utf8");

describe("what goes in, and how it is named", () => {
  it("names the download by its day", () => {
    expect(exportFileName(new Date("2026-12-18T10:00:00Z"))).toBe(
      "agentswarms-export-2026-12-18.zip",
    );
  });

  it("makes a title safe for a file name, and keeps two of the same title apart", () => {
    expect(fileSlug("Q4 numbers: Café / EMEA?")).toBe("q4-numbers-cafe-emea");
    expect(fileSlug("")).toBe("untitled");
    expect(fileSlug("x".repeat(90))).toHaveLength(60);
    const a = entryName(
      "agent-chats",
      { id: "aaaaaaaa-1", title: "Hi", created_at: "2026-12-01T00:00:00Z" },
      "md",
    );
    const b = entryName(
      "agent-chats",
      { id: "bbbbbbbb-1", title: "Hi", created_at: "2026-12-01T00:00:00Z" },
      "md",
    );
    expect(a).toBe("agent-chats/2026-12-01-hi-aaaaaaaa.md");
    expect(a).not.toBe(b);
  });

  it("never lets a document's name climb out of documents/", () => {
    expect(documentEntry("u1/11111111-1111-1111-1111-111111111111.docx")).toBe(
      "documents/11111111-1111-1111-1111-111111111111.docx",
    );
    for (const evil of ["u1/..", "u1/../../etc/passwd", "u1\\..\\x", "u1/.hidden", "u1/"]) {
      const name = documentEntry(evil);
      expect(name.startsWith("documents/")).toBe(true);
      expect(name.slice("documents/".length)).not.toMatch(/^\.|[\\/]/);
    }
  });

  it("writes a conversation as Markdown, and says where a message could not be read", () => {
    const md = chatMarkdown({
      title: "Quarter close",
      agent: "Finance helper",
      created_at: "2026-12-01T09:00:00Z",
      messages: [
        { role: "user", created_at: "t1", content: "How did we do?", unreadable: null },
        { role: "assistant", created_at: "t2", content: "", unreadable: "Its key was erased." },
      ],
    });
    expect(md).toContain("# Quarter close");
    expect(md).toContain("with Finance helper");
    expect(md).toContain("## You · t1");
    expect(md).toContain("How did we do?");
    expect(md).toContain("_This message could not be read: Its key was erased._");
  });

  it("says in the README what is in it, what is not, and what could not be read", () => {
    const text = exportReadme(new Date("2026-12-18T00:00:00Z"), {
      counts: [{ part: "Agent conversations", count: 3 }],
      unreadable: [{ what: "Memory", id: "m1", reason: "Its key was erased." }],
      problems: ["Teams bots: permission denied"],
      capped: ["swarm runs"],
    });
    expect(text).toContain("Agent conversations: 3");
    expect(text).toContain(
      `only the newest ${EXPORT_RUNS_MAX.toLocaleString("en-US")}: swarm runs`,
    );
    expect(text).toContain("Secret values");
    expect(text).toContain("listed with the reason in unreadable.json");
    expect(text).toContain("Teams bots: permission denied");
  });
});

describe("connections are listed by name, never with a secret", () => {
  const types = read("src/integrations/supabase/types.ts");
  const columnsOf = (table: string) => {
    const m = new RegExp(
      `\\n      ${table}: \\{\\n        Row: \\{([\\s\\S]*?)\\n        \\}`,
    ).exec(types);
    return m ? [...m[1]!.matchAll(/\n {10}(\w+)\??:/g)].map((x) => x[1]!) : null;
  };

  it("selects no column that could hold a secret", () => {
    for (const l of CONNECTION_LISTS) {
      for (const c of l.columns.split(",").map((x) => x.trim())) {
        expect(c, `${l.table}.${c}`).not.toMatch(SECRET_COLUMN);
      }
    }
  });

  it("names only columns that exist, and leaves out every secret column the table has", () => {
    for (const l of CONNECTION_LISTS) {
      const cols = columnsOf(l.table);
      expect(cols, l.table).not.toBeNull();
      const picked = l.columns.split(",").map((x) => x.trim());
      for (const c of picked) expect(cols, `${l.table}.${c}`).toContain(c);
      // The table does have secrets; none of them is picked.
      const secrets = cols!.filter((c) => SECRET_COLUMN.test(c));
      for (const s of secrets) expect(picked).not.toContain(s);
    }
    expect(columnsOf("data_warehouse_connections")).toContain("credentials");
    expect(columnsOf("user_secrets")).toContain("value");
  });
});

describe("writeMyData reads only the caller's own rows", () => {
  beforeEach(() => {
    queries.length = 0;
    listed.length = 0;
    fixtures = {
      conversations: [
        {
          id: "c1aaaaaa-x",
          title: "Quarter close",
          agent_id: "a1",
          created_at: "2026-12-01T09:00:00Z",
          updated_at: "u",
        },
      ],
      messages: [
        { id: "m1", role: "user", content: "How did we do?", metadata: null, created_at: "t1" },
        { id: "m2", role: "assistant", content: "GONE", metadata: null, created_at: "t2" },
      ],
      agents: [{ id: "a1", name: "Finance helper" }],
      agent_memory_items: [
        { id: "k1", content: "Prefers EUR" },
        { id: "k2", content: "GONE" },
      ],
      user_secrets: [{ name: "WAREHOUSE_PASSWORD", description: null, created_at: "t" }],
      swarm_runs: Array.from({ length: 3 }, (_, i) => ({
        id: `r${i}`,
        input_prompt: "p",
        final_output: "o",
      })),
    };
  });

  it("names user_id on every query but the agent-name lookup, and lists only the caller's folder", async () => {
    const { writeMyData } = await import("../../src/utils/account/exportMyData.server");
    const files = new Map<string, { data: string | Uint8Array; stored?: boolean }>();
    const summary = await writeMyData("user-1", {
      add: (path, data, opts) => void files.set(path, { data, stored: opts?.stored }),
    });

    for (const q of queries.filter((q) => q.table !== "agents")) {
      expect(q.filters[0], `${q.table} is filtered by its owner first`).toEqual([
        "user_id",
        "user-1",
      ]);
    }
    expect(queries.filter((q) => q.table === "agents").map((q) => q.columns)).toEqual(["id, name"]);
    expect(listed).toEqual(["user-1"]);

    // Connections: the named columns, exactly.
    for (const l of CONNECTION_LISTS) {
      expect(queries.find((q) => q.table === l.table)?.columns).toBe(l.columns);
    }

    // What went in.
    const md = files.get("agent-chats/2026-12-01-quarter-close-c1aaaaaa.md")!.data as string;
    expect(md).toContain("with Finance helper");
    expect(md).toContain("How did we do?");
    expect(md).toContain("could not be read: Its key was erased.");
    const doc = files.get("documents/11111111-1111-1111-1111-111111111111.docx")!;
    expect(doc.stored).toBe(true);
    expect([...files.keys()].some((k) => k.includes("a-folder"))).toBe(false);
    expect(JSON.parse(files.get("connections.json")!.data as string)).toEqual({
      ...Object.fromEntries(CONNECTION_LISTS.map((l) => [l.label, []])),
      Secrets: [{ name: "WAREHOUSE_PASSWORD", description: null, created_at: "t" }],
    });

    // Nothing unreadable is dropped without a word.
    expect(summary.unreadable).toEqual([
      { what: "Agent conversation message", id: "m2", reason: "Its key was erased." },
      { what: "Memory", id: "k2", reason: "Its key was erased." },
    ]);
    const memories = JSON.parse(files.get("memory/memories.json")!.data as string);
    expect(memories[1]).toMatchObject({
      id: "k2",
      content: null,
      unreadable: "Its key was erased.",
    });
    expect(summary.counts).toContainEqual({ part: "Documents", count: 1 });
    expect(summary.counts).toContainEqual({ part: "Swarm runs", count: 3 });
    expect(summary.problems).toEqual([]);
  });

  it("stops at the first file once cancelled, instead of noting each part as a problem", async () => {
    const { ExportCancelled, writeMyData } =
      await import("../../src/utils/account/exportMyData.server");
    let written = 0;
    await expect(
      writeMyData("user-1", {
        add: () => {
          if (++written > 1) throw new ExportCancelled();
        },
      }),
    ).rejects.toBeInstanceOf(ExportCancelled);
    expect(written).toBe(2);
  });
});

describe("the route and the button", () => {
  const route = read("src/routes/api/account.export.ts");

  it("takes the user from the token, never from the request, and is limited and audited", () => {
    expect(route).toContain("supabaseAdmin.auth.getUser(bearer)");
    expect(route).not.toMatch(/searchParams|request\.json|user_id=/);
    expect(route).toContain("rateLimitedGlobal(`account-export:${userId}`, EXPORT_PER_MINUTE)");
    expect(route).toContain('action: "account.export"');
    expect(route).toContain('"Cache-Control": "private, no-store"');
  });

  it("stops gathering when the download is cancelled, and writes nothing more", () => {
    expect(route).toMatch(/cancel\(\) \{\s*cancelled = true;/);
    expect(route).toContain("if (cancelled) throw new ExportCancelled();");
    expect(route).toMatch(/new Zip\(\(err, chunk, final\) => \{\s*if \(cancelled\) return;/);
  });

  it("writes the README and the unreadable list after everything else", () => {
    const run = route.indexOf("await writeMyData(userId, { add })");
    expect(run).toBeGreaterThan(0);
    expect(route.indexOf('add("README.txt"')).toBeGreaterThan(run);
    expect(route.indexOf('add("unreadable.json"')).toBeGreaterThan(run);
  });

  it("is offered in Settings → Account, before signing out", () => {
    const panel = read("src/components/settings/AccountSettingsPanel.tsx");
    expect(panel).toContain('fetch("/api/account/export"');
    expect(panel.indexOf("<DownloadMyData />")).toBeGreaterThan(0);
    expect(panel.indexOf("<DownloadMyData />")).toBeLessThan(
      panel.indexOf("</h3>", panel.indexOf("/> Session")),
    );
  });
});
