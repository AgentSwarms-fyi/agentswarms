// R684: a knowledge base's chunk settings are saved with it and cut every
// document added to it. Found reading the Chunking tab field by field for the
// knowledge indexing guide: its values lived in the page's state (back to their
// defaults on every reload), reached only documents pasted or uploaded in that
// visit, offered a chunk size the splitter clamped at 2048, and listed five
// strategies of which three ran the paragraph splitter.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { CHUNK_TOKENS_MAX, chunkText } from "@/lib/kbChunking";
import {
  CHUNK_STRATEGY_CHOICES,
  chunkSettingsJson,
  chunkSettingsProblem,
  DEFAULT_CHUNK_SETTINGS,
  resolveChunkSettings,
} from "@/lib/kbRag";
import { readDocSettings } from "@/utils/tools/embedding.server";

const read = (p: string) => readFileSync(p, "utf8");

describe("resolveChunkSettings", () => {
  it("is the default when nothing was saved", () => {
    expect(resolveChunkSettings(undefined)).toEqual(DEFAULT_CHUNK_SETTINGS);
    expect(resolveChunkSettings(null)).toEqual(DEFAULT_CHUNK_SETTINGS);
    expect(resolveChunkSettings({})).toEqual(DEFAULT_CHUNK_SETTINGS);
  });

  it("matches what the splitter does with no settings at all", () => {
    const text = "word ".repeat(2000);
    expect(chunkText(text)).toEqual(
      chunkText(text, {
        strategy: DEFAULT_CHUNK_SETTINGS.strategy,
        chunkSize: DEFAULT_CHUNK_SETTINGS.chunkSize,
        chunkOverlap: DEFAULT_CHUNK_SETTINGS.chunkOverlap,
      }),
    );
  });

  it("reads back what chunkSettingsJson saved", () => {
    const s = {
      mode: "parent_child" as const,
      strategy: "sentence" as const,
      chunkSize: 200,
      chunkOverlap: 20,
      parentSize: 1600,
    };
    expect(resolveChunkSettings(chunkSettingsJson(s))).toEqual(s);
  });

  it("reads the old recursive and semantic strategies as paragraph, which is what ran", () => {
    expect(resolveChunkSettings({ strategy: "recursive" }).strategy).toBe("paragraph");
    expect(resolveChunkSettings({ strategy: "semantic" }).strategy).toBe("paragraph");
    const text = "First paragraph here.\n\nSecond one.\n\n".repeat(400);
    for (const old of ["recursive", "semantic"] as const) {
      expect(chunkText(text, { strategy: old, chunkSize: 128 })).toEqual(
        chunkText(text, { strategy: "paragraph", chunkSize: 128 }),
      );
    }
  });

  it("keeps sizes inside what the splitter honours", () => {
    const s = resolveChunkSettings({ chunk_size: 8192, chunk_overlap: 5000, parent_size: 99999 });
    expect(s.chunkSize).toBe(CHUNK_TOKENS_MAX);
    expect(s.chunkOverlap).toBe(CHUNK_TOKENS_MAX / 2);
    expect(s.parentSize).toBe(4096);
  });
});

describe("chunkSettingsProblem", () => {
  const ok = { ...DEFAULT_CHUNK_SETTINGS };

  it("passes the default", () => {
    expect(chunkSettingsProblem(ok)).toBeNull();
  });

  it("says each refusal in words", () => {
    expect(chunkSettingsProblem({ ...ok, chunkSize: 8192 })).toBe(
      "Chunk size: a whole number of tokens from 64 to 2048.",
    );
    expect(chunkSettingsProblem({ ...ok, chunkSize: 256, chunkOverlap: 200 })).toBe(
      "Chunk overlap: a whole number of tokens from 0 to half the chunk size (128).",
    );
    expect(
      chunkSettingsProblem({ ...ok, mode: "parent_child", parentSize: 1024, chunkSize: 600 }),
    ).toBe("Chunk size: in parent-child it is the child, at most half the parent (512).");
    expect(chunkSettingsProblem({ ...ok, mode: "parent_child", parentSize: 64 })).toBe(
      "Parent size: a whole number of tokens from 128 to 4096.",
    );
  });

  it("ignores the parent size outside parent-child", () => {
    expect(chunkSettingsProblem({ ...ok, mode: "flat", parentSize: 1 })).toBeNull();
  });
});

describe("how a document is cut", () => {
  const kb = {
    mode: "parent_child" as const,
    strategy: "sentence" as const,
    chunkSize: 200,
    chunkOverlap: 20,
    parentSize: 1600,
  };

  it("follows its knowledge base when it carries no settings (a URL, GitHub, a sync)", () => {
    const s = readDocSettings({ source: "url" }, kb);
    expect(s.mode).toBe("parent_child");
    expect(s.parentSize).toBe(1600);
    expect(s.chunk).toEqual({ strategy: "sentence", chunkSize: 200, chunkOverlap: 20 });
  });

  it("keeps the settings a re-index wrote onto it", () => {
    const s = readDocSettings(
      { chunk_mode: "flat", chunk_strategy: "fixed", chunk_size: 512, chunk_overlap: 0 },
      kb,
    );
    expect(s.mode).toBe("flat");
    expect(s.chunk).toEqual({ strategy: "fixed", chunkSize: 512, chunkOverlap: 0 });
  });

  it("is the default with no knowledge base settings either", () => {
    const s = readDocSettings(null);
    expect(s.mode).toBe(DEFAULT_CHUNK_SETTINGS.mode);
    expect(s.chunk.chunkSize).toBe(DEFAULT_CHUNK_SETTINGS.chunkSize);
  });

  it("is read from the knowledge base inside the indexing path", () => {
    const src = read("src/utils/tools/embedding.server.ts");
    const fn = src.slice(src.indexOf("export async function embedAndStoreDocuments("));
    expect(fn).toContain("const kbChunking = await chunkSettingsFor(sb,");
    expect(fn).toContain("kbChunking.get(d.knowledge_base_id) ?? DEFAULT_CHUNK_SETTINGS");
  });
});

describe("saving", () => {
  const src = read("src/utils/vector/vector.functions.ts");

  it("keeps the chunking when retrieval settings are saved, and the other way round", () => {
    const retrieval = src.slice(
      src.indexOf("export const saveKbRetrievalSettings"),
      src.indexOf("export const saveKbChunkSettings"),
    );
    expect(retrieval).toContain("...savedSettings(kb.retrieval_settings),");
    const chunking = src.slice(src.indexOf("export const saveKbChunkSettings"));
    expect(chunking).toContain("...savedSettings(kb.retrieval_settings),");
    expect(chunking).toContain("chunking: chunkSettingsJson(settings),");
    expect(chunking).toContain("const problem = chunkSettingsProblem(settings);");
  });

  it("refuses a knowledge base the caller cannot change instead of reporting it saved", () => {
    const chunking = src.slice(src.indexOf("export const saveKbChunkSettings"));
    expect(chunking).toContain('.select("id");');
    expect(chunking).toContain("if (!updated?.length)");
  });
});

describe("the Chunking tab", () => {
  const page = read("src/routes/_authenticated/knowledge.tsx");

  it("offers only the strategies that behave differently", () => {
    expect(CHUNK_STRATEGY_CHOICES.map((c) => c.label)).toEqual([
      "Paragraph-based",
      "Sentence-based",
      "Fixed size",
    ]);
    expect(page).not.toContain("Recursive character");
    expect(page).not.toContain("Semantic chunking");
    expect(page).toContain("CHUNK_STRATEGY_CHOICES.map((s) => (");
  });

  it("opens on what the knowledge base saved, and saves it there", () => {
    expect(page).toContain("setSavedChunking(c);");
    expect(page).toContain("Save chunking settings");
    expect(page).toContain("saveChunkingFn({");
  });

  it("does not stamp a pasted or uploaded document with the form's values", () => {
    const add = page.slice(page.indexOf("async function addDoc()"));
    const meta = add.slice(0, add.indexOf("};"));
    expect(meta).not.toContain("chunk_size");
    expect(meta).not.toContain("chunk_mode");
  });

  it("limits the fields to what the splitter honours", () => {
    expect(page).toContain("max={CHUNK_TOKENS_MAX}");
    expect(page).toContain("max={Math.floor(chunkSize / 2)}");
    expect(page).not.toContain("max={8192}");
  });
});
