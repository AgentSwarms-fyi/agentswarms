// The Knowledge page (/knowledge) says what failed in words. The database's,
// the embedding provider's, Firecrawl's, GitHub's and a connector's own text
// goes to the console or the server log, never to the page.
//
// FOUND FROM THE UI. "Could not load your knowledge bases: permission denied
// for table knowledge_bases"; a re-index toast of "embeddings 401: {"error":
// {"message":"Incorrect API key provided: sk-…"}}"; "Test embedding" quoting
// the provider's JSON back; a source card reading "Firecrawl 402: {…}" or
// "updating notes.md: permission denied for table knowledge_documents" on every
// visit; "Sync failed (500)"; and a create that toasted "duplicate key value
// violates unique constraint".
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A server function is its handler, called with its validated input and the
// signed-in caller's context.
const ctx: { supabase: unknown; userId: string; claims: Record<string, unknown> } = {
  supabase: null,
  userId: "u1",
  claims: {},
};
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (i: unknown) => unknown = (i) => i;
    const b = {
      middleware: () => b,
      validator: (v: (i: unknown) => unknown) => ((validate = v), b),
      handler:
        (fn: (a: { data: unknown; context: typeof ctx }) => unknown) => (opts: { data: unknown }) =>
          fn({ data: validate(opts.data), context: ctx }),
    };
    return b;
  },
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/utils/audit.server", () => ({ auditEvent: vi.fn() }));
vi.mock("@/utils/iam.server", () => ({ requireSuperadmin: vi.fn() }));
vi.mock("@/utils/vector/sync.server", () => ({
  indexReport: vi.fn(),
  repairKnowledgeBase: vi.fn(),
}));
vi.mock("@/utils/vector/store.server", () => ({
  externalIndex: () => null,
  externalStoreConfigured: () => false,
  selectedStoreKind: () => "pgvector",
  storeFor: vi.fn(),
  storeKindByKnowledgeBase: vi.fn(),
  storeKindForChoice: () => "pgvector",
  vectorStore: vi.fn(),
  vectorStoreIsExternal: () => false,
}));

// The provider the embed test reaches, and what it answers.
const KEY = "sk-secret-0123456789";
const embed = { fail: null as unknown };
vi.mock("@/utils/tools/embedTarget.server", () => ({
  resolveEmbedTarget: async () => ({
    provider: "openai",
    model: "text-embedding-3-small",
    apiKey: KEY,
    endpoint: undefined,
    allowCustomModel: false,
  }),
}));
vi.mock("@/utils/tools/embedding.server", () => ({
  embedTexts: async () => {
    if (embed.fail) throw embed.fail;
    return [[0.1, 0.2]];
  },
  embedAndStoreDocuments: vi.fn(async () => ({ documentsProcessed: 1, chunksInserted: 1 })),
}));

// The sync a source's "Sync now" runs, and the client the route signs in with.
const sync = { outcome: null as unknown };
vi.mock("@/utils/kb/sync.server", () => ({
  syncKbSource: async () => sync.outcome,
  nextSyncAt: () => null,
}));
vi.mock("@supabase/supabase-js", async (orig) => ({
  ...(await orig<typeof import("@supabase/supabase-js")>()),
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
    from: () => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) c[m] = () => c;
      c.maybeSingle = async () => ({ data: { id: SOURCE, user_id: "u1", kind: "notion" } });
      return c;
    },
  }),
}));

// The scanned pages and the vision reader behind "read scanned pages".
const vision = { fail: null as unknown };
vi.mock("@/utils/documents/vision.server", () => ({
  readPagesWithVision: async () => {
    if (vision.fail) throw vision.fail;
    return { texts: ["x"], model: "m", cost_usd: null };
  },
}));

import { userErrorMessage, KIND_TEXT } from "@/lib/userError";
import {
  embedWarningText,
  fileReadText,
  kbErrorText,
  rejectedFileText,
  sourceErrorText,
} from "@/lib/kbErrorText";
import { indexNote } from "@/lib/kbIndexNote";
import {
  backfillKbEmbeddings,
  embedKbDocuments,
  kbEmbedProbe,
} from "@/utils/tools/kbEmbed.functions";
import { saveKbChunkSettings, saveKbRetrievalSettings } from "@/utils/vector/vector.functions";
import { documentVisionExtract } from "@/utils/documentVision.functions";
import { Route as SyncRoute } from "@/routes/api/kb/sources.sync";

const KB = "00000000-0000-4000-8000-000000000001";
const SOURCE = "00000000-0000-4000-8000-000000000002";
const DOC = "00000000-0000-4000-8000-0000000000aa";
const RAW =
  /permission denied|relation|violates|PGRST|SQLSTATE|TypeError|sk-|\{"|embeddings \d|Firecrawl \d|GitHub \w+ \w+ \d|Notion \d|\d{3}:/;
const read = (p: string) => readFileSync(p, "utf8");
const PROVIDER_401 = `embeddings 401: {"error":{"message":"Incorrect API key provided: ${KEY}","type":"invalid_request_error"}}`;

/** A database client whose every read or write answers `answer`. */
function db(answer: { data: unknown; error: unknown }) {
  const c: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "then") return (resolve: (v: unknown) => void) => resolve(answer);
        if (prop === "maybeSingle") return async () => ({ data: { id: KB }, error: null });
        return () => c;
      },
    },
  );
  return { from: () => c };
}

let error: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.restoreAllMocks();
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  embed.fail = null;
  vision.fail = null;
  sync.outcome = null;
});

describe("kbErrorText: a service's answer", () => {
  it("says what an embedding provider's refusal means, never its JSON or the key", () => {
    const said = kbErrorText(new Error(PROVIDER_401));
    expect(said).toBe(
      "The embedding provider did not accept the saved key or sign-in. Update it, then try again.",
    );
    expect(said).not.toMatch(RAW);
    expect(kbErrorText("embeddings 404: model not found")).toBe(
      "The embedding provider does not have this model. Pick another one in RAG settings.",
    );
    expect(kbErrorText("embeddings 429: slow down")).toBe(
      "The embedding provider is limiting requests right now. Try again in a few minutes.",
    );
    expect(kbErrorText("embeddings 503: <html>busy</html>")).toBe(
      "The embedding provider had a problem on its side. Try again later.",
    );
  });

  it("names each service the import and sync code quotes, by status", () => {
    expect(kbErrorText('Firecrawl 402: {"error":"Insufficient credits"}')).toBe(
      "Firecrawl says the account has no credit left.",
    );
    expect(kbErrorText('GitHub repo lookup 404: {"message":"Not Found"}')).toBe(
      "GitHub could not find it. Check the address or name.",
    );
    expect(kbErrorText('GitHub tree fetch 403: {"message":"API rate limit exceeded"}')).toBe(
      "GitHub refused access. Check that the account is allowed to open it.",
    );
    expect(kbErrorText('Notion 401: {"object":"error","code":"unauthorized"}')).toBe(
      "Notion did not accept the saved key or sign-in. Update it, then try again.",
    );
    expect(kbErrorText("Google Drive 400: bad request")).toBe(
      "Google Drive did not accept the request. Check the settings and try again.",
    );
    expect(kbErrorText("SharePoint 504: gateway")).toBe(
      "SharePoint took too long to answer. Try again in a moment.",
    );
    expect(kbErrorText("Confluence 413:")).toBe("Confluence said the request was too large.");
  });
});

describe("kbErrorText: the database's text inside a step", () => {
  it("says a known kind in words, and anything else as the fallback", () => {
    expect(kbErrorText("updating notes.md: permission denied for table knowledge_documents")).toBe(
      KIND_TEXT.permission,
    );
    expect(kbErrorText('adding a.md: could not extend file "base/16384/2619"', "Not saved.")).toBe(
      "Not saved.",
    );
    expect(
      kbErrorText("reading existing documents: canceling statement due to statement timeout"),
    ).toBe(KIND_TEXT.timeout);
    expect(kbErrorText("embeddings mismatch for m: 3 vs 4", "Not indexed.")).toBe("Not indexed.");
    expect(kbErrorText("document write failed")).toBe(
      "The document was not saved. Try again in a moment.",
    );
  });

  it("keeps the sentence the app wrote around a reason, and words the reason", () => {
    expect(
      kbErrorText(
        'The document was not saved: new row violates row-level security policy for table "knowledge_documents"',
      ),
    ).toBe(`The document was not saved. ${KIND_TEXT.permission}`);
    expect(kbErrorText("A credential could not be read: TypeError: x is not a function")).toBe(
      "A credential could not be read. Try again in a moment.",
    );
  });

  it("keeps the app's own sentences, and says the same thing twice the same way", () => {
    for (const own of [
      "No embedding provider is connected",
      "No files in acme/docs@main matched *.md, *.txt",
      "You have reached your monthly AI budget ($0.10). (spent $0.15 of $0.10 this month.)",
      "The page returned almost no text with the built-in fetcher — it is most likely rendered by JavaScript. Connect Firecrawl to ingest pages like this.",
    ])
      expect(kbErrorText(own)).toBe(own);
    for (const raw of [PROVIDER_401, "updating a: permission denied for table x", "fetch failed"])
      expect(kbErrorText(kbErrorText(raw))).toBe(kbErrorText(raw));
  });
});

describe("sourceErrorText", () => {
  it("says a source the server could not reach is out of reach, not the reader's connection", () => {
    const out = "The source could not be reached. Check its address, then try again.";
    expect(sourceErrorText("fetch failed")).toBe(out);
    expect(sourceErrorText(new Error("getaddrinfo ENOTFOUND docs.example.com"))).toBe(out);
    expect(kbErrorText("fetch failed")).toBe(KIND_TEXT.offline);
    expect(sourceErrorText('Firecrawl 402: {"x":1}')).toBe(kbErrorText('Firecrawl 402: {"x":1}'));
  });
});

describe("embed warnings, files and the index note", () => {
  it("drops the document id and the model's text from an embed warning", () => {
    expect(embedWarningText(`${DOC}: Q&A generation produced no pairs`)).toBe(
      "A document was not fully indexed. Q&A generation produced no pairs",
    );
    const said = embedWarningText(`${DOC}: embeddings 429: {"error":"rate"}`);
    expect(said).toBe(
      "A document was not fully indexed. The embedding provider is limiting requests right now. Try again in a few minutes.",
    );
    expect(said).not.toContain(DOC);
    expect(embedWarningText("a.txt: empty")).toBe("a.txt: empty");
  });

  it("keeps the file reader's own sentences and words a crash inside it", () => {
    const own = "Legacy .doc files are not supported. Please save as .docx and re-upload.";
    expect(fileReadText(new Error(own))).toBe(own);
    expect(
      fileReadText(new TypeError("Cannot read properties of undefined (reading 'getPage')")),
    ).toBe("It may be damaged, or in a format this page cannot read.");
  });

  it("says a file turned away by the drop zone in words", () => {
    expect(
      rejectedFileText("big.pdf", [
        { code: "file-too-large", message: "File is larger than 52428800 bytes" },
      ]),
    ).toBe("big.pdf is larger than 50 MB.");
    expect(
      rejectedFileText("x.exe", [
        { code: "file-invalid-type", message: "Unsupported extension. Allowed: .txt, .md" },
      ]),
    ).toBe("x.exe was not added. Unsupported extension. Allowed: .txt, .md");
    expect(rejectedFileText("y", [{ code: "too-many-files", message: "Too many files" }])).toBe(
      "y was not added.",
    );
    expect(rejectedFileText("z", undefined)).toBe("z was not added.");
  });

  it("the index note says why in words", () => {
    const note = indexNote({ error: new Error(PROVIDER_401) });
    expect(note).toBe(
      "Not indexed yet: The embedding provider did not accept the saved key or sign-in. Update it, then try again. Re-index retries; until then it is found by keyword only.",
    );
    const warned = indexNote({ ok: { warnings: [`${DOC}: embeddings 500: oops`] } });
    expect(warned).toBe(
      "Indexed with 1 warning: A document was not fully indexed. The embedding provider had a problem on its side. Try again later.",
    );
  });
});

describe("the server functions the page calls", () => {
  it("Test embedding says what the provider's refusal means, and logs it without the key", async () => {
    embed.fail = new Error(PROVIDER_401);
    const r = await kbEmbedProbe({ data: { provider: "openai" } });
    expect(r.ok).toBe(false);
    expect(r.message).toBe(
      "The embedding provider did not accept the saved key or sign-in. Update it, then try again.",
    );
    const logged = warn.mock.calls.find((c) => String(c[0]).startsWith("kbEmbedProbe"));
    expect(logged, "the provider's answer is logged").toBeTruthy();
    expect(String(logged![1])).toContain("[redacted]");
    expect(String(logged![1])).not.toContain(KEY);
  });

  it("a crash in the embed test gets the test's own words", async () => {
    embed.fail = new TypeError("Cannot read properties of undefined (reading 'data')");
    const r = await kbEmbedProbe({ data: { provider: "openai" } });
    expect(r.message).toBe("The test embedding did not work. Try again in a moment.");
  });

  it("indexing and embedding log a failed read and throw words", async () => {
    const raw = { message: "permission denied for table knowledge_documents", code: "42501" };
    ctx.supabase = db({ data: null, error: raw });
    for (const call of [
      () => backfillKbEmbeddings({ data: { knowledgeBaseId: KB } }),
      () => embedKbDocuments({ data: { documentIds: [DOC] } }),
    ]) {
      const thrown = await call().catch((e) => e);
      expect((thrown as Error).message).toBe(KIND_TEXT.permission);
    }
    expect(error).toHaveBeenCalledWith(expect.stringContaining("kbEmbed: reading"), raw);
  });

  it("a failed check of the existing chunks is logged and said in words", async () => {
    const raw = { message: "canceling statement due to statement timeout", code: "57014" };
    let call = 0;
    ctx.supabase = {
      from: (table: string) => {
        call += 1;
        return db(
          table === "kb_chunks"
            ? { data: null, error: raw }
            : { data: [{ id: DOC, content: "x", metadata: {}, is_sample: false }], error: null },
        ).from();
      },
    };
    const thrown = await backfillKbEmbeddings({ data: { knowledgeBaseId: KB } }).catch((e) => e);
    expect(call).toBeGreaterThan(1);
    expect((thrown as Error).message).toBe(KIND_TEXT.timeout);
    expect(error).toHaveBeenCalledWith("kbEmbed: reading the existing chunks failed:", raw);
  });

  it("saving chunking or retrieval settings logs a failed update and answers in words", async () => {
    const raw = {
      message: 'new row violates row-level security policy for table "knowledge_bases"',
    };
    ctx.supabase = db({ data: null, error: raw });
    const chunking = await saveKbChunkSettings({
      data: {
        knowledgeBaseId: KB,
        mode: "flat",
        strategy: "paragraph",
        chunkSize: 800,
        chunkOverlap: 100,
        parentSize: 2000,
      },
    });
    expect(chunking).toEqual({ ok: false, error: KIND_TEXT.permission });
    const retrieval = await saveKbRetrievalSettings({
      data: { knowledgeBaseId: KB, mode: "hybrid", semanticWeight: 0.5, vectorStore: "default" },
    });
    expect(retrieval).toEqual({ ok: false, error: KIND_TEXT.permission });
    expect(error).toHaveBeenCalledWith("saveKbChunkSettings: the update failed:", raw);
    expect(error).toHaveBeenCalledWith("saveKbRetrievalSettings: the update failed:", raw);
  });

  it("reading scanned pages logs the vision model's failure and keeps the app's own refusal", async () => {
    vision.fail = new TypeError("Cannot read properties of undefined (reading 'choices')");
    const args = {
      access_token: "t",
      name: "scan.pdf",
      pages: ["data:image/png;base64,AAAA"],
      page_offset: 0,
      total_pages: 1,
    };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    (supabaseAdmin as { auth?: unknown }).auth = {
      getUser: async () => ({ data: { user: { id: "u1" } }, error: null }),
    };
    let r = await documentVisionExtract({ data: args });
    expect(r).toEqual({ ok: false, error: "Its pages could not be read. Try again in a moment." });
    expect(error).toHaveBeenCalledWith(
      "documentVisionExtract: reading the pages failed:",
      vision.fail,
    );

    vision.fail = new Error("This document has 900 pages; scanned documents can have at most 200.");
    r = await documentVisionExtract({ data: args });
    expect(r).toEqual({
      ok: false,
      error: "This document has 900 pages; scanned documents can have at most 200.",
    });
  });
});

describe("the sync route", () => {
  it("answers a connector's refusal in words, and logs what the sync recorded", async () => {
    process.env.SUPABASE_URL = "http://db.test";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
    const recorded = 'Notion 401: {"object":"error","status":401,"code":"unauthorized"}';
    sync.outcome = { ok: false, status: "error", error: recorded, stats: {} };
    const POST = (
      SyncRoute as unknown as {
        options: { server: { handlers: { POST: (a: { request: Request }) => Promise<Response> } } };
      }
    ).options.server.handlers.POST;
    const res = await POST({
      request: new Request("http://app.test/api/kb/sources/sync", {
        method: "POST",
        headers: { Authorization: "Bearer t", "Content-Type": "application/json" },
        body: JSON.stringify({ source_id: SOURCE }),
      }),
    });
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(
      "Notion did not accept the saved key or sign-in. Update it, then try again.",
    );
    expect(warn).toHaveBeenCalledWith("[kb/sources/sync] the sync reported:", recorded);
  });
});

describe("the page, its dialogs and its routes", () => {
  const page = read("src/routes/_authenticated/knowledge.tsx");
  const add = read("src/components/knowledge/AddSourceDialog.tsx");
  const connect = read("src/components/knowledge/ConnectSourceDialog.tsx");
  const graph = read("src/components/knowledge/KnowledgeGraphTab.tsx");

  it("shows no error's own text anywhere on the page or in its dialogs", () => {
    for (const [name, src] of [
      ["page", page],
      ["add", add],
      ["connect", connect],
      ["graph", graph],
    ] as const) {
      expect(src, name).not.toMatch(
        /toast\.(error|warning)\(\s*(error|err|e|r|w)(\.message|\.error)?\s*[,)]/,
      );
      expect(src, name).not.toMatch(/\$\{(error|docsError|srcErr|docErr|err|e)\??\.message\}/);
      expect(src, name).not.toMatch(/json\.error \|\| `/);
      expect(src, name).not.toMatch(/(err|e) instanceof Error \? (err|e)\.message/);
      expect(src, name).not.toContain("(e as Error).message");
    }
  });

  it("says what failed, then why in words, and logs the raw error", () => {
    for (const said of [
      "`Chunking was not saved. ${kbErrorText(r.error)}`",
      "`Chunking was not saved. ${kbErrorText(err)}`",
      "`The re-index did not finish. ${kbErrorText(err)}`",
      "`Retrieval settings were not saved. ${kbErrorText(r.error)}`",
      "`The knowledge base was not created. ${kbErrorText(error)}`",
      "`The documents were not added. ${kbErrorText(error)}`",
      "`Indexing did not finish. ${kbErrorText(err)}`",
      "toast.warning(embedWarningText(w))",
      "setProbe({ ok: false, message: kbErrorText(e) })",
      'sourceErrorText(src.error, "The last sync did not finish.")',
      "description: kbErrorText(error)",
    ])
      expect(page).toContain(said);
    expect(
      page.match(/\$\{kbErrorText\((error|docsError)\)\} (Its|Their) embeddings/g)?.length,
    ).toBe(3);
    expect(
      page.match(/json\.error \? sourceErrorText\(json\.error\) : KB_TRY_AGAIN/g)?.length,
    ).toBe(2);
    for (const logged of [
      'console.warn("The knowledge bases could not be loaded", error);',
      'console.warn("The documents could not be loaded", error);',
      'console.warn("The sources could not be loaded", error);',
      'console.error("Chunking was not saved", err);',
      'console.error("Indexing did not finish", err);',
      'console.warn("The knowledge base was not created", error);',
      'console.error("The embedding test did not run", e);',
    ])
      expect(page).toContain(logged);
  });

  it("the add-source dialog words every failure it shows or stores", () => {
    for (const said of [
      "`The source was not recorded. ${srcErr ? kbErrorText(srcErr) : KB_TRY_AGAIN}`",
      'const why = docErr ? kbErrorText(docErr) : "No row came back.";',
      'why: srcErr ? kbErrorText(srcErr) : "The source was not recorded.",',
      'throw new Error(kbErrorText(r.error, "Its pages could not be read."))',
      "`${file.name} could not be read. ${fileReadText(err)}`",
      'rejectedFileText(r.file?.name || "A file", r.errors)',
      "`The document was not saved. ${why}`",
    ])
      expect(add).toContain(said);
    expect(add.match(/json\.error \? sourceErrorText\(json\.error\) : KB_TRY_AGAIN/g)?.length).toBe(
      2,
    );
    // The Paste tab's document insert, as well as each file's in the File tab.
    const manual = add.slice(add.indexOf('} else if (tab === "manual") {'), add.indexOf("// file"));
    expect(manual).toContain('const why = docErr ? kbErrorText(docErr) : "No row came back.";');
    expect(manual).toContain('toast.error("The document was not added", { description: why });');
    expect(manual).not.toContain("docErr?.message");
  });

  it("the connect dialog and the graph tab word theirs", () => {
    expect(connect).toContain("json.error ? kbErrorText(json.error) : KB_TRY_AGAIN");
    expect(connect).toContain("syncJson.error ? sourceErrorText(syncJson.error) : KB_TRY_AGAIN");
    expect(connect).toContain("`. ${sourceErrorText(syncJson.error)}`");
    expect(graph).toContain("json.error ? kbErrorText(json.error) : KB_TRY_AGAIN");
    expect(graph).toContain("`The graph was not built. ${kbErrorText(e)}`");
    expect(graph).toContain('kbErrorText(meta.kb_graph_error, "The build did not finish.")');
  });

  it("the routes log the database's text and send words", () => {
    const url = read("src/routes/api/kb/ingest-url.ts");
    const github = read("src/routes/api/kb/ingest-github.ts");
    const sources = read("src/routes/api/kb/sources.ts");
    const buildGraph = read("src/routes/api/kb/build-graph.ts");
    for (const [name, src] of [
      ["ingest-url", url],
      ["ingest-github", github],
    ] as const) {
      expect(src, name).toContain("{ error: recordFailure(srcErr) }");
      expect(src, name).toContain("{ error: recordFailure(claim.error), source_id: sourceId }");
      expect(src, name).toContain("{ error: sourceErrorText(msg), source_id: sourceId }");
      expect(src, name).not.toContain("srcErr?.message");
    }
    expect(url).not.toContain('{ error: "document write failed" }');
    expect(sources).not.toMatch(/(docErr|delErr|upErr|insErr)\??\.message/);
    expect(sources.match(/return writeFailure\(/g)?.length).toBe(4);
    expect(buildGraph).not.toContain("entErr?.message");
    expect(buildGraph).toContain(
      'console.error("[build-graph] inserting entities failed:", entErr);',
    );
  });
});

describe("words the helpers depend on", () => {
  it("a database refusal says the same in words here and anywhere else", () => {
    const raw = { message: "permission denied for table kb_sources", code: "42501" };
    expect(kbErrorText(raw)).toBe(userErrorMessage(raw, "x"));
  });
});
