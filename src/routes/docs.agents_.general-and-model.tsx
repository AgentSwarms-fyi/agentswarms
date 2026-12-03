import { createFileRoute } from "@tanstack/react-router";
import {
  Callout,
  Code,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  P,
  Shot,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/agents_/general-and-model")({
  head: () => ({
    meta: [
      { title: "Agent Builder · General and Model — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "The first two tabs of an agent: its name, description and system prompt, how to write a prompt that holds, and the provider, model and sampling settings it runs on.",
      },
      {
        property: "og:title",
        content: "Agent Builder · General and Model — AgentSwarms Documentation",
      },
      { property: "og:description", content: "Name, system prompt, provider, model and sampling." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/agents/general-and-model" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/agents/general-and-model" }],
  }),
  component: AgentsGeneralModelPage,
});

function AgentsGeneralModelPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Agent Builder · General and Model"
        description="The first two tabs of an agent: its name, description and system prompt, how to write a prompt that holds, and the provider, model and sampling settings it runs on."
      />
      <P>
        Part of the <DocLink to="/docs/agents">Agent Builder</DocLink> guide. These two tabs are the
        only ones with required fields: a name, and a model to run on.
      </P>

      {/* ── GENERAL ── */}
      <H2 id="general">Tab 1 — General</H2>
      <Shot
        src="/docs-shots/quickstart/create-agent.jpg"
        alt="The Create agent form on its General tab: name, description and system prompt, with Use prompt from library beside the prompt"
        width={524}
        height={509}
        caption="Build → Agent Builder → New agent. The six tabs run along the top."
      />
      <Table
        headers={["Field", "Required", "Default", "Notes"]}
        rows={[
          [
            "Name",
            "Yes",
            "—",
            "Shown in every picker, and on the node when this agent is used in a swarm. Keep it under ~40 characters.",
          ],
          [
            "Description",
            "No",
            "empty",
            "For humans browsing the agent list. Not sent to the model.",
          ],
          [
            "System prompt",
            "No",
            "empty",
            "Standing instructions prepended to every turn. The highest-leverage field on this page.",
          ],
        ]}
      />

      <H3 id="system-prompt">Writing the system prompt</H3>
      <P>
        "You are a helpful assistant" changes nothing — the model already behaves that way. A useful
        prompt states the role, the source of truth, the refusal rule and the output shape:
      </P>
      <Code lang="System prompt — support agent">{`You are the support assistant for Northwind Tools.

SOURCES
Answer only from the knowledge base and the tables attached to you.
If they do not contain the answer, say "I don't have that in my
documentation" and stop. Never guess a policy, price or date.

REFUSALS
Do not give legal, tax or medical advice.
Do not discuss unreleased products or other customers.

STYLE
At most three short paragraphs. Cite sources inline as [1], [2].
When asked "how do I", give numbered steps.

ESCALATION
If the customer is angry, or asks for a refund above $500, reply only:
"Let me get a human to help with this" and stop.`}</Code>
      <Callout kind="why">
        The refusal rule matters more than the role. A model's default is to produce{" "}
        <em>something</em> for every question, so an agent without an explicit "say you don't know"
        instruction invents a plausible policy rather than declining. Test yours by asking a
        question your data definitely cannot answer — a confident reply means the prompt is at
        fault, not the model.
      </Callout>
      <P>
        The prompt is not a security boundary. Anything that must hold against a hostile user
        belongs in <DocLink to="/docs/guardrails">Guardrails</DocLink>, which run outside the model.
      </P>

      {/* ── MODEL ── */}
      <H2 id="model">Tab 2 — Model</H2>
      <Shot
        src="/docs-shots/quickstart/agent-model.jpg"
        alt="The Model tab: LLM provider, routing through the LLM gateway, Visual BI answers, and the model field with a row of models to pick from"
        width={524}
        height={442}
      />
      <Table
        headers={["Field", "Default", "Range / values", "What it does"]}
        rows={[
          [
            "LLM provider",
            "workspace default",
            "Any connected provider",
            <>
              Which account the call bills to. Connect providers first — see{" "}
              <DocLink key="m" to="/docs/models">
                Models &amp; providers
              </DocLink>
              .
            </>,
          ],
          [
            "Model",
            "provider default",
            "Any allowed model",
            "Filtered by your IAM model rules — a model you cannot see is one you are not permitted to run.",
          ],
          [
            "Temperature",
            "0.7",
            "0 – 2, step 0.05",
            "Randomness. 0–0.2 for extraction, classification and anything you parse; 0.6–0.9 for drafting. Above ~1.2 tool choice becomes erratic.",
          ],
          [
            "Max tokens",
            "4096",
            "1 – 128,000",
            "Caps the REPLY only, not the prompt. Too low truncates mid-sentence — the usual cause of unparseable JSON.",
          ],
        ]}
      />
      <Callout kind="warn" title="Four fields on that panel do nothing yet">
        <strong>Top-P</strong>, <strong>Frequency penalty</strong>,{" "}
        <strong>Presence penalty</strong> and <strong>Stop sequences</strong> are rendered but not
        wired: nothing you type into them is saved with the agent or sent to the provider. Only{" "}
        <strong>Temperature</strong> and <strong>Max tokens</strong> reach the model. They are
        listed here so nobody spends an afternoon tuning a control that is inert.
      </Callout>
      <Callout kind="warn" title="Temperature is the setting people get wrong">
        If an agent must return JSON, extract a field, choose a category or pick the right tool, set
        temperature to <strong>0</strong>. The creativity you lose is not creativity you wanted.
        Leave 0.7 for agents whose job is to write.
      </Callout>

      <NextPrev current="/docs/agents/general-and-model" />
    </>
  );
}
