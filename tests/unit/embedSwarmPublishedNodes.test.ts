// An embedded swarm's nodes run as published, not as last saved (R636).
//
// /api/embed serves the visitor's page the PUBLISHED graph, and the guide says
// an embedded swarm runs "the published snapshot — not your working canvas".
// But each node's call goes through /api/embed/chat, which loaded the node's
// prompt, model, knowledge base and guardrails from `swarms.nodes`, the
// draft. An unpublished edit on the canvas, a guardrail switched off to try
// something included, reached anonymous visitors at once; a node deleted on
// the canvas answered them "Swarm node not found".
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { resolveDeployedGraph } from "@/lib/swarmPublish";

const chat = readFileSync("src/routes/api/embed.chat.ts", "utf8");
const page = readFileSync("src/routes/api/embed.ts", "utf8");

/** The swarm branch of embed chat's config resolution. */
function swarmBranch(): string {
  const start = chat.indexOf("// swarm node");
  expect(start, "swarm branch not found").toBeGreaterThan(-1);
  return chat.slice(start, chat.indexOf("return {\n    ok: true,", start));
}

describe("embed chat reads a node from the graph the page was served (R636)", () => {
  const branch = swarmBranch();

  it("loads the published graph as well as the draft", () => {
    expect(branch).toMatch(
      /\.select\("id, user_id, name, nodes, edges, published_nodes, published_edges, published_at"\)/,
    );
  });

  it("finds the node in the deployed graph, the one /api/embed serves", () => {
    expect(branch).toMatch(/const deployed = resolveDeployedGraph\(swarm\);/);
    expect(branch).toMatch(/Array\.isArray\(deployed\.nodes\) \? deployed\.nodes : \[\]/);
    expect(page).toMatch(/const deployed = resolveDeployedGraph\(swarm\);/);
  });

  it("never looks a node up in the draft", () => {
    expect(branch).not.toMatch(/Array\.isArray\(swarm\.nodes\)/);
  });
});

describe("the rule both read", () => {
  const draft = [{ id: "n1", data: { systemPrompt: "draft prompt" } }];
  const published = [{ id: "n1", data: { systemPrompt: "published prompt" } }];

  it("a published swarm runs its snapshot, whatever the canvas holds now", () => {
    const g = resolveDeployedGraph({
      nodes: draft,
      edges: [],
      published_nodes: published,
      published_edges: [],
      published_at: "2026-12-07T00:00:00Z",
    });
    expect(g.nodes).toBe(published);
    expect(g.source).toBe("published");
  });

  it("a swarm never published keeps serving its draft", () => {
    const g = resolveDeployedGraph({ nodes: draft, edges: [], published_nodes: null });
    expect(g.nodes).toBe(draft);
  });
});
