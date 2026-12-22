// A small knowledge base is searched passage by passage, not through the vector
// index every knowledge base shares. Found on the page (2026-12-22): the first
// question to a sample of 3 passages took 6.8 s, beside a handbook of 3,441.
//
// Proved on Postgres 17 with pgvector 0.8.1 before it was written down here: 3
// and 900 passages beside 6,000 give every right answer, and a passage with no
// vector yet is not among them. These keep the parts that made it so.
import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const DIR = "supabase/migrations";
const replacing = readdirSync(DIR)
  .sort()
  .map((name) => ({ name, sql: readFileSync(`${DIR}/${name}`, "utf8") }))
  .filter(({ sql }) => /CREATE OR REPLACE FUNCTION public\.match_kb_chunk_ids\(/.test(sql));
const current = replacing.at(-1)!;
const body = /FUNCTION public\.match_kb_chunk_ids\([\s\S]*?\$\$([\s\S]*?)\$\$;/.exec(
  current.sql,
)![1];

describe("vector search in Postgres", () => {
  it("compares a small collection whole, where the index cannot be chosen", () => {
    const small = body.slice(body.indexOf("IF v_held <= v_small"), body.indexOf("END IF;", 900));
    expect(small).toContain("WITH held AS MATERIALIZED (");
    expect(small).toContain("c.embedding IS NOT NULL");
    expect(small).toContain("ORDER BY held.e <=> query_embedding");
  });

  it("counts no further than it has to, to know that one is small", () => {
    expect(body).toContain("LIMIT v_small + 1");
    expect(Number(/v_small constant int := (\d+)/.exec(body)![1])).toBeLessThanOrEqual(1000);
  });

  it("still orders a large one by the index", () => {
    expect(body).toMatch(/ORDER BY c\.embedding <=> query_embedding\s+LIMIT match_count;\s+END;/);
  });

  it("answers as the caller, so row-level security still applies", () => {
    const head = current.sql.slice(current.sql.indexOf("CREATE OR REPLACE FUNCTION"));
    expect(head.slice(0, head.indexOf("$$"))).toContain("SECURITY INVOKER");
  });

  it("keeps the index's settings, which replacing a function drops", () => {
    const after = current.sql.slice(current.sql.lastIndexOf("END;\n$$;\n\nCOMMENT"));
    expect(after).toContain("SET hnsw.ef_search = 100");
    expect(after).toContain("SET hnsw.iterative_scan = 'relaxed_order'");
  });
});
