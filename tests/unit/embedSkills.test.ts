// An embedded agent or swarm node keeps its skills (R638).
//
// /api/chat puts an agent's skills in front of its prompt, in Agent Chat, on
// the canvas and, since R634, in a deployed swarm. The public embed chat
// builds its own prompt and read no skills at all: an agent that followed
// "Customer Support Tone" in Agent Chat answered a website's visitors without
// it, and an embedded swarm node did the same. The embed reads with the
// service role, so the owner-only rule on agent_skills is said in the query.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { fakePostgrest, type FakeDb } from "../fixtures/fakePostgrest";

const OWNER = "00000000-0000-4000-8000-00000000a11c";
const OTHER = "00000000-0000-4000-8000-000000000b0b";

const h = vi.hoisted(() => ({ db: null as null | { from: (t: string) => unknown } }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: (t: string) => h.db!.from(t) },
}));

import { embedSkillsBlock, ownerSkills } from "@/utils/ownerSkills.server";

const skill = (id: string, user_id: string, name: string, body: string) => ({
  id,
  user_id,
  name,
  description: null,
  body,
  tags: [],
});

let fake: FakeDb;
beforeEach(() => {
  fake = fakePostgrest({
    agent_skills: [
      skill("11111111-0000-4000-8000-000000000001", OWNER, "Refund rules", "Quote the rule first."),
      skill("22222222-0000-4000-8000-000000000002", OTHER, "Someone else's", "Not yours."),
    ],
  });
  h.db = fake.client as never;
});

describe("ownerSkills", () => {
  it("returns the owner's own skills and the samples, in the order asked", async () => {
    const r = await ownerSkills(OWNER, [
      "sample:support-tone",
      "11111111-0000-4000-8000-000000000001",
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.skills.map((s) => s.name)).toEqual(["Customer Support Tone", "Refund rules"]);
  });

  it("drops a skill that belongs to someone else, as RLS would", async () => {
    const r = await ownerSkills(OWNER, ["22222222-0000-4000-8000-000000000002"]);
    expect(r).toEqual({ ok: true, skills: [] });
  });

  it("needs no read for samples alone", async () => {
    h.db = {
      from: () => {
        throw new Error("no read expected");
      },
    };
    const r = await ownerSkills(OWNER, ["sample:support-tone"]);
    expect(r.ok && r.skills).toHaveLength(1);
  });

  it("says when the read failed, rather than answering with no skills", async () => {
    h.db = {
      from: () => ({
        select: () => ({
          in: () => ({ eq: async () => ({ data: null, error: { message: "timeout" } }) }),
        }),
      }),
    };
    expect(await ownerSkills(OWNER, ["11111111-0000-4000-8000-000000000001"])).toEqual({
      ok: false,
      error: "timeout",
    });
  });
});

describe("embedSkillsBlock", () => {
  it("puts every skill in whole, with no use_skill index: the embed has no tool loop", async () => {
    const long = "x".repeat(20_000);
    fake = fakePostgrest({
      agent_skills: [skill("33333333-0000-4000-8000-000000000003", OWNER, "Long one", long)],
    });
    h.db = fake.client as never;
    const r = await embedSkillsBlock(OWNER, [
      "sample:support-tone",
      "33333333-0000-4000-8000-000000000003",
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.block).toContain("## Skills available to you");
    expect(r.block).toContain("### Skill: Customer Support Tone");
    expect(r.block).toContain(long);
    expect(r.block).not.toContain("use_skill");
  });

  it("is empty when nothing the ids name can be used", async () => {
    expect(await embedSkillsBlock(OWNER, ["22222222-0000-4000-8000-000000000002"])).toEqual({
      ok: true,
      block: "",
    });
  });
});

describe("the embed chat applies them (R638)", () => {
  const chat = readFileSync("src/routes/api/embed.chat.ts", "utf8");

  it("an embedded agent runs with its saved skills", () => {
    expect(chat).toContain("skillIds: idList(tools.skillIds),");
  });

  it("an embedded node runs with its own skills, else its linked agent's", () => {
    expect(chat).toContain("agentSkillIds = idList(t.skillIds);");
    expect(chat).toContain(
      "skillIds: idList(d.skillIds).length > 0 ? idList(d.skillIds) : agentSkillIds,",
    );
  });

  it("puts them in front of the prompt, and grounds on both", () => {
    expect(chat).toContain("const skills = await embedSkillsBlock(keyRow.user_id, cfg.skillIds);");
    expect(chat).toContain("basePrompt = basePrompt ? `${skills.block}\\n\\n${basePrompt}`");
    expect(chat).toMatch(/buildGroundingPrompt\(citations, basePrompt, \{/);
  });

  it("answers 503 when they cannot be read, like the rest of the config", () => {
    expect(chat).toContain("if (!skills.ok) return json({ error: EMBED_CONFIG_UNREADABLE }, 503);");
  });
});
