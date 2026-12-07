// An agent node's Skills, Knowledge base and Re-ranker, deployed (R634).
//
// The canvas sent all three to /api/chat; the headless executor (API keys,
// schedules) sent none, and /api/chat only resolved them for a caller with a
// user token, which an internal run never has. So a node grounded in a
// knowledge base on the canvas answered from memory once deployed, and its
// skills were gone, with nothing on screen to say so.
//
// Found beside it: the grounding step rebuilt the system prompt from the
// request's own prompt, dropping the skills block put in front of it a few
// lines earlier. Every agent with both skills and a knowledge base lost its
// skills on every turn, in Agent Chat as much as in a swarm.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const server = readFileSync("src/utils/swarmExecute.server.ts", "utf8");
const chat = readFileSync("src/routes/api/chat.ts", "utf8");

/** The body the headless executor posts to /api/chat for an agent node. */
function headlessChatBody(): string {
  const start = server.indexOf("fetch(`${args.origin}/api/chat`");
  expect(start, "headless /api/chat call not found").toBeGreaterThan(-1);
  return server.slice(start, server.indexOf("if (!res.ok || !res.body)", start));
}

/** The skills block through the end of auto-RAG. */
function promptAssembly(): string {
  const start = chat.indexOf("// ===== Skills injection =====");
  const end = chat.indexOf("// ===== Memory (STM + LTM) =====");
  expect(start, "skills block not found").toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return chat.slice(start, end);
}

describe("a deployed agent node sends what the canvas sends (R634)", () => {
  const body = headlessChatBody();

  it("sends the node's knowledge base", () => {
    expect(body).toMatch(/knowledgeBaseIds:\s*d\.knowledgeBaseId\s*\?\s*\[d\.knowledgeBaseId\]/);
  });

  it("sends the node's re-ranker", () => {
    expect(body).toMatch(/reranker:\s*d\.reranker\s*\|\|\s*undefined/);
  });

  it("sends the node's skills", () => {
    expect(body).toMatch(/skillIds:\s*\n?\s*Array\.isArray\(d\.skillIds\)/);
  });
});

describe("a deployed Evaluate node is told what the canvas's is (R634)", () => {
  it("puts the node's custom instructions in the judge's prompt", () => {
    const start = server.indexOf('if (kind === "evaluate") {');
    expect(start).toBeGreaterThan(-1);
    const evaluate = server.slice(start, server.indexOf('if (kind === "extract") {', start));
    expect(evaluate).toMatch(/d\.evalCustomInstructions\?\.trim\(\)/);
    expect(evaluate).toMatch(/## Additional Instructions/);
    expect(evaluate).toMatch(/\$\{rubric\}\$\{custom\}/);
  });
});

describe("/api/chat resolves them for an internal run (R634)", () => {
  const block = promptAssembly();

  it("reads the owner's own skills, and only theirs, without a user token", () => {
    // agent_skills is owner-only under RLS; the service-role read has to say
    // the same thing itself.
    expect(block).toMatch(
      /isInternalRun[\s\S]{0,400}supabaseAdmin[\s\S]{0,200}\.from\("agent_skills"\)[\s\S]{0,200}\.eq\("user_id", userId\)/,
    );
  });

  it("searches the node's knowledge base on an internal run, scoped to the owner", () => {
    expect(block).toMatch(/authToken \|\| \(isInternalRun && userId\)/);
    // The tenant guard: with RLS off, retrieveCitationsReport keeps only the
    // owner's own, sample and IAM-shared collections.
    expect(block).toMatch(/scopeUserId:\s*isInternalRun && userId \? userId : undefined/);
  });

  it("never reads a caller's claims on the service-role client", () => {
    expect(block).toMatch(/if \(authToken\)[\s\S]{0,300}getClaims\(authToken\)/);
  });
});

describe("grounding keeps the skills block (R634)", () => {
  const block = promptAssembly();

  it("builds on the prompt so far, not the request's own prompt", () => {
    expect(block).not.toMatch(/buildGroundingPrompt\([^)]*body\.systemPrompt/);
    expect(block).toMatch(/buildGroundingPrompt\(citations, effectiveSystemPrompt,/);
    expect(block).toMatch(/buildGroundingPrompt\(\[\], effectiveSystemPrompt,/);
  });
});
