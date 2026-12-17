import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  FieldList,
  Steps,
  H2,
  H3,
  NextPrev,
  Note,
  P,
  Prereqs,
  Shot,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/skills")({
  head: () => ({
    meta: [
      { title: "Skills & Prompt Library — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "AgentSwarms skills (Anthropic-style skill.md playbooks), the Prompt Library, and the Prompt Compare harness for racing models on the same prompt.",
      },
      { property: "og:title", content: "Skills & Prompt Library — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Skills (skill.md playbooks), the Prompt Library, and the Prompt Compare harness.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/skills" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Skills & Prompt Library — AgentSwarms Documentation" },
      {
        name: "twitter:description",
        content: "Skills (skill.md playbooks), the Prompt Library, and the Prompt Compare harness.",
      },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/skills" }],
  }),
  component: SkillsDoc,
});

function SkillsDoc() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Skills & Prompt Library"
        description="Two small libraries of reusable text: skills are focused playbooks composed into an agent's system prompt at run time; prompts are complete starter system prompts. Both exist so good instructions get written once and reused everywhere."
      />

      <H2 id="skills">Skill Library</H2>
      <Shot
        src="/docs-shots/skills/library.png"
        alt="The Skill Library on its Sample skills tab: a note that built-in skills cannot be edited but can be duplicated, and a table of six sample skills — Code Reviewer, SQL Analyst, Research Synthesizer, Customer Support Tone, JSON-Only Output and Step-by-Step Debugger — with their tags and Show skill.md and Duplicate on each row"
        width={732}
        height={684}
        caption="Library → Skill Library. Sample skills cannot be edited; duplicate one to make it your own."
      />
      <P>
        Skills at <DocLink to="/skills">/skills</DocLink> follow the Anthropic-style{" "}
        <code>skill.md</code> pattern: a skill is a focused, reusable playbook — "how to write a
        structured code review", "how to cite sources from a knowledge base" — that you attach to
        any agent or swarm node. At run time every selected skill is composed into the agent's
        effective system prompt, so the same agent can be specialized for different jobs just by
        swapping skills.
      </P>
      <UL>
        <li>
          <strong>My skills</strong> — skills you write yourself in the editor, or generate with AI
          from a plain-English description and then edit.
        </li>
        <li>
          <strong>Sample skills</strong> — a curated set you can copy into your own library with one
          click and adapt.
        </li>
        <li>
          <strong>Attaching</strong> — open an agent in the{" "}
          <DocLink to="/docs/agents">Agent Builder</DocLink> (or a swarm node inspector) and select
          skills from the picker. Deleting a skill is safe: agents that referenced it simply drop
          it.
        </li>
      </UL>

      <H2 id="loading">How skills reach the model</H2>
      <P>
        Attached skills are composed into the agent's system prompt on every turn — but{" "}
        <em>how much</em> of each skill goes in depends on how much you have attached, because a
        prompt full of playbooks for situations that are not happening this turn costs tokens and
        crowds the model's reasoning.
      </P>
      <Table
        headers={["Combined skill size", "What the prompt carries", "What the model does"]}
        rows={[
          [
            <>
              Up to <C key="a">SKILLS_INLINE_MAX_CHARS</C> (default 8,000 characters)
            </>,
            "Every skill's full body, inline.",
            "Reads them directly — one round trip, exactly as skills have always worked.",
          ],
          [
            "Above the limit",
            "A compact index: each skill's name and a one-line summary.",
            <>
              Calls the <C key="b">use_skill</C> tool with a skill's exact name to load its full
              instructions before applying it. Only the skills relevant to the current request are
              loaded.
            </>,
          ],
        ]}
      />
      <Callout kind="why" title="Why the default keeps everything inline">
        All six sample skills together are about 7,000 characters, so the default limit means every
        configuration built from them behaves exactly as before — one prompt, no extra round trip.
        The index mode exists for heavy setups: ten skills, or two very long ones. There, inlining
        means resending every playbook on every turn while the model needs at most one or two of
        them — the index keeps the prompt small and the model pulls exactly what the request calls
        for.
      </Callout>
      <Callout kind="info" title="Swarm nodes are unaffected in practice">
        A swarm node attaches its own skills, and well-built nodes are narrow — one or two skills
        each — so they stay comfortably under the limit and keep the classic inline behaviour. The
        same gate protects a node that is ever overloaded, but if you find yourself attaching ten
        skills to one node, the better fix is usually{" "}
        <DocLink to="/docs/swarms/patterns" hash="patterns">
          more nodes with narrower jobs
        </DocLink>
        .
      </Callout>

      <H3 id="where-skills-apply">Where attached skills apply</H3>
      <P>
        A skill goes wherever its agent or node runs, not only where you tried it. What changes is
        who reads it and in which form.
      </P>
      <Table
        headers={["Where it runs", "Skills it gets", "Form"]}
        rows={[
          [
            "Agent Chat, and a swarm run from the canvas",
            "Yours and the samples",
            "Inline, or the index above the limit",
          ],
          [
            <>
              A deployed swarm: an API key, a schedule, a{" "}
              <DocLink key="w" to="/docs/workflows" hash="steps">
                workflow step
              </DocLink>
            </>,
            "The swarm owner's and the samples, read without anyone signed in",
            "Inline, or the index above the limit",
          ],
          [
            <>
              An{" "}
              <DocLink key="e" to="/docs/embedding" hash="what-visitors-get">
                embedded agent or swarm
              </DocLink>
            </>,
            "The owner's and the samples",
            "Always inline: an embed runs no tools, so there is no use_skill to load one later",
          ],
        ]}
      />
      <P>
        A skill id that names somebody else&apos;s skill, or one deleted since, is left out
        everywhere. To check what an Agent Chat or swarm turn was given, open it under{" "}
        <DocLink to="/docs/debugging">Traces</DocLink>: the request payload&apos;s{" "}
        <C>effectiveSystemPrompt</C> starts with the <em>Skills available to you</em> block. An
        embed&apos;s trace records the visitor&apos;s message, not the prompt.
      </P>

      <H2 id="skill-tool-prompt">Skill, tool, or just the system prompt?</H2>
      <P>
        These three are easy to confuse because all of them change what an agent does. They are not
        alternatives to each other, and the distinction is sharp once you see it: a skill and a
        prompt are <strong>text</strong> that changes how the model behaves; a tool is{" "}
        <strong>code the model can call</strong> to learn something it has no way of knowing, or to
        make something happen outside the conversation.
      </P>
      <Table
        headers={["Use", "When", "Example"]}
        rows={[
          [
            <strong key="a">The system prompt</strong>,
            "The instruction is this agent's standing identity — its job, its refusals, its tone. One agent, one prompt, and nobody else needs it.",
            '"You are the support assistant for Northwind Tools. Answer only from the knowledge base."',
          ],
          [
            <strong key="b">A skill</strong>,
            "The same playbook should apply to several agents, or you want to swap it in and out without rewriting a prompt.",
            '"How to write a structured code review" attached to three different reviewer agents.',
          ],
          [
            <strong key="c">A tool</strong>,
            "The model needs a fact it cannot have, or must cause an effect. No amount of instruction substitutes for either.",
            <>
              <C key="t">web_search</C> for today's news, <C key="s">sql_query</C> for a number in
              your database.
            </>,
          ],
        ]}
      />
      <Callout kind="warn" title="The common mistake is writing a skill that needed a tool">
        A skill saying "look up the customer's current plan before answering" instructs the model to
        do something it has no means of doing. It will comply in the only way available to it — by
        producing a plausible plan — and the failure looks like a hallucination rather than a
        missing capability. If the instruction requires information from outside the conversation,
        it needs a tool; the skill can then say <em>when</em> to reach for that tool.
      </Callout>
      <Callout kind="why" title="Why a skill rather than a longer prompt">
        Two reasons, both practical. Reuse: a playbook written once and attached to five agents is
        edited in one place, where the same text pasted into five prompts drifts into five slightly
        different versions within a month. And composition: skills carry their own{" "}
        <em>When to use</em> section, so several can be attached and the model applies the ones that
        match the current request — which a single monolithic prompt cannot do, because every
        instruction in it applies to every turn whether relevant or not.
      </Callout>
      <P>
        The three combine rather than compete. A well-built agent usually has a short prompt fixing
        its identity and refusals, two or three skills for the jobs it does repeatedly, and the
        narrow set of tools those jobs require — see{" "}
        <DocLink to="/docs/agents">Agent Builder</DocLink> for how they are attached.
      </P>

      <H2 id="prompt-library">Prompt Library</H2>
      <P>
        The Prompt Library at <DocLink to="/prompts">/prompts</DocLink> is a searchable collection
        of complete system prompts, filtered by category — support, sales, engineering, research,
        data, writing, creative, operations, productivity, and education. Each entry has a preview
        so you can read the full prompt before using it, and you can save your own prompts to the
        library for reuse across agents.
      </P>
      <Shot
        src="/docs-shots/skills/prompts.png"
        alt="The Prompt Library: Built-in and My prompts tabs, a search box and a category filter, and a table of prompts with each one's title and description, category and Built-in, with Preview and Copy on each row: Tier-1 Customer Support Agent, Senior Code Reviewer, Research Analyst and more"
        width={726}
        height={692}
        caption="Library → Prompt Library. Preview reads the whole prompt; in the Agent Builder, Use prompt from library puts one in the system prompt."
      />

      <H2 id="prompt-compare">Prompt Compare</H2>
      <P>
        <DocLink to="/prompt-compare">/prompt-compare</DocLink> answers the most practical question
        in prompt engineering: given this exact prompt, how do different models behave? It runs the
        same prompt against two or three models side by side, streaming the outputs next to each
        other with per-panel latency, token counts, and real cost. Preset experiments are included —
        constraint-following, JSON-only output, and similar discriminating tasks — each with a note
        on what to watch for. The tokens and cost are the ones the server records for each call, so
        they match the rows on Monitoring&apos;s Traces tab. Latency is measured in the browser and
        includes the network, so it reads a little higher there. A model that did not answer is left
        out of the ranking.
      </P>

      <Note>
        Rule of thumb: if the reusable thing is a complete identity ("you are a support agent
        for…"), it belongs in the Prompt Library. If it is a technique an agent should apply on top
        of its identity ("when reviewing code, always…"), it is a skill.
      </Note>

      <H2 id="skills-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A procedure worth writing down: something an agent should do the same way every time
            (see <a href="#skill-tool-prompt">Skill, tool, or just the system prompt?</a>).
          </>,
          <>
            To draft one with <strong>Generate with AI</strong>, a model you can use (see{" "}
            <DocLink to="/docs/models">Models</DocLink>). Writing one by hand needs nothing.
          </>,
          <>An agent or a swarm node to attach it to; until then it only sits in the library.</>,
        ]}
      />

      <H2 id="skill-fields">Creating a skill</H2>
      <Steps
        items={[
          {
            title: "Open the editor",
            body: (
              <>
                In <strong>Library → Skill Library</strong>, select <strong>New skill</strong>. The
                editor has two tabs: <strong>Generate with AI</strong> and{" "}
                <strong>Write manually</strong>.
              </>
            ),
          },
          {
            title: "Draft it, or write it",
            body: (
              <>
                To draft one, describe on <strong>Generate with AI</strong> when the skill applies,
                the steps and what to avoid, pick a <strong>Model</strong> (or leave the default
                integration), and select <strong>Generate skill</strong>. The draft opens on{" "}
                <strong>Write manually</strong> for you to review. Or write it there yourself.
              </>
            ),
          },
          {
            title: "Name it and save it",
            body: "Fill in the fields below and select Save skill. A sample skill cannot be edited: Duplicate to my skills copies it into yours.",
          },
          {
            title: "Attach it",
            body: (
              <>
                On an agent&apos;s General tab, under <strong>Skills</strong>, or in a swarm
                node&apos;s inspector, select it. See{" "}
                <DocLink to="/docs/agents/general-and-model" hash="general">
                  Creating an agent
                </DocLink>
                .
              </>
            ),
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "Name",
            required: true,
            example: "Bug Triager",
            body: "How you find it in the picker. The editor will not save without it.",
          },
          {
            name: "Tags",
            required: false,
            example: "support, engineering",
            body: "Comma-separated, for filtering a long library.",
          },
          {
            name: "One-line description",
            required: false,
            body: "What it is for, shown in the library and the picker.",
          },
          {
            name: "Skill body (markdown)",
            required: true,
            body: (
              <>
                The instructions themselves, in the <C>skill.md</C> shape: a short front matter,
                then <em>When to use</em>, <em>Instructions</em>, <em>Examples</em> and{" "}
                <em>Constraints</em>. This is what is added to the agent&apos;s prompt.
              </>
            ),
          },
        ]}
      />
      <P>
        Attached skills are resolved at run time and prepended as a{" "}
        <strong>"Skills available to you"</strong> block ahead of the agent's own system prompt.
        Both saved agents and individual <DocLink to="/docs/swarms">swarm nodes</DocLink> can attach
        them.
      </P>
      <Callout kind="why">
        A skill is instructions, not code — which is exactly why it is cheap to add. If a capability
        only needs the model to know a procedure ("how we format a change request"), it is a skill.
        If it needs to reach something outside the model, it is a tool, and tools need a handler and
        a permission gate.
      </Callout>

      <H2 id="writing">Writing one that works</H2>
      <Code lang="Skill body — change request format">{`When asked to write a change request, always produce exactly these sections:

TITLE      one line, imperative
RISK       low | medium | high, with one sentence of justification
ROLLBACK   the exact steps to undo this, or "none — irreversible"
BLAST      what breaks if this goes wrong

Never omit ROLLBACK. If a change genuinely cannot be undone, say so
explicitly rather than leaving the section out.`}</Code>
      <UL>
        <li>
          <strong>Be procedural.</strong> A skill is at its best describing a repeatable format or
          sequence, not general advice.
        </li>
        <li>
          <strong>Keep it short.</strong> Every attached skill is prompt tokens on every turn.
        </li>
        <li>
          <strong>One skill, one job.</strong> Two loosely-related skills beat one that covers both,
          because you can attach them independently.
        </li>
      </UL>

      <NextPrev current="/docs/skills" />
    </>
  );
}
