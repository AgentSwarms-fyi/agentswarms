import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  FieldList,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Steps,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/agents_/general-and-model")({
  head: () => ({
    meta: [
      { title: "Creating an agent — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Create an agent in Agent Builder: what to have in place first, the steps, every field on the General and Model tabs with its default and limits, and what happens once it is saved.",
      },
      { property: "og:title", content: "Creating an agent — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "The steps, and every field on the General and Model tabs.",
      },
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
        title="Creating an agent"
        description="Create an agent in Agent Builder: what to have in place first, the steps, every field on the General and Model tabs, and what happens once it is saved."
      />
      <P>
        Part of the <DocLink to="/docs/agents">Agent Builder</DocLink> guide. The form has six tabs;
        only the first two have a field you must fill in, a name and a model. This page covers those
        two. Knowledge, memory, guardrails and tools each have a page of their own.
      </P>

      <H2 id="agent-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A model to run on. A new instance can run on the server&apos;s default key, which the
            Model tab names when it is the only one; to bill calls to your own account, connect a
            provider in <DocLink to="/docs/integrations">Integrations</DocLink> first.
          </>,
          <>
            Permission to use that model. An administrator can limit which providers and models each
            person may run (<DocLink to="/docs/iam">Access control</DocLink>); a model you are not
            allowed to run is not offered.
          </>,
          <>
            For an agent that answers from documents, a knowledge base to attach. See{" "}
            <DocLink to="/docs/knowledge">Knowledge Base</DocLink>.
          </>,
          <>
            Optional: a prompt saved in the <DocLink to="/docs/skills">Prompt Library</DocLink>, to
            start the system prompt from.
          </>,
        ]}
      />

      <H2 id="create-agent">Create the agent</H2>
      <Steps
        items={[
          {
            title: "Open the form",
            body: (
              <>
                Go to <strong>Build → Agent Builder</strong> and select <strong>New agent</strong>.
                The <strong>Create agent</strong> form opens on its General tab.
              </>
            ),
          },
          {
            title: "Name it, and say what it is for",
            body: (
              <>
                On <strong>General</strong>, enter a <strong>Name</strong>, and a{" "}
                <strong>System prompt</strong> that says what the agent does and what it must not
                do. The fields are described{" "}
                <DocLink to="/docs/agents/general-and-model" hash="general">
                  below
                </DocLink>
                .
              </>
            ),
          },
          {
            title: "Choose its model",
            body: (
              <>
                Select <strong>Model</strong>, then a provider and a model. A new agent starts on
                the instance&apos;s default model, so this step can be left as it is. Set{" "}
                <strong>Temperature</strong> to 0 for an agent that extracts, classifies or must
                return JSON.
              </>
            ),
          },
          {
            title: "Add what it needs (optional)",
            body: (
              <>
                Attach knowledge bases on <strong>Knowledge</strong>, set memory on{" "}
                <strong>Memory</strong>, checks on <strong>Guardrails</strong> and tools on{" "}
                <strong>Tools</strong>. Each has a working default and can be changed later.
              </>
            ),
          },
          {
            title: "Create it",
            body: (
              <>
                Select <strong>Create agent</strong>. The form checks the name and the length of
                each text field first and names any that is wrong; otherwise it closes, says{" "}
                <em>Agent created</em>, and the agent is in the list, marked Active.
              </>
            ),
          },
          {
            title: "Try it",
            body: (
              <>
                Select <strong>Chat</strong> on the agent&apos;s card to open it in{" "}
                <DocLink to="/docs/playground">Agent Chat</DocLink>. Ask it something its sources
                cannot answer: a confident reply means the system prompt needs a refusal rule.
              </>
            ),
          },
        ]}
      />
      <Callout kind="info" title="An unfinished form is kept">
        Until you select <strong>Create agent</strong>, the form is kept in this browser tab. Close
        it and open <strong>New agent</strong> again, and it reopens where you left it, with a note
        saying so; <strong>Clear draft</strong> starts over. Editing an existing agent keeps no
        draft: closing the form discards the change.
      </Callout>

      {/* ── GENERAL ── */}
      <H2 id="general">General</H2>
      <Shot
        src="/docs-shots/quickstart/create-agent.png"
        alt="The Create agent form on its General tab: name, description and system prompt, with Use prompt from library beside the prompt"
        width={672}
        height={652}
        caption="Build → Agent Builder → New agent. The six tabs run along the top."
      />
      <FieldList
        items={[
          {
            name: "Name",
            required: true,
            limits: "120 characters, and not only spaces.",
            example: <C>Northwind Support</C>,
            body: "Shown in the agent list, in Agent Chat's picker, on its node in a swarm, and in traces. Two agents may share a name, so make it say what the agent is for.",
          },
          {
            name: "Description",
            required: false,
            default: "empty",
            limits: "120 characters, with a counter under the field.",
            body: "For the people browsing the agent list: it is shown on the agent's card and is not sent to the model.",
          },
          {
            name: "System prompt",
            required: false,
            default: "empty",
            limits: "2,000 characters, with a counter under the field.",
            body: (
              <>
                The standing instructions sent before every conversation. The field with the most
                effect on how the agent behaves; see{" "}
                <DocLink to="/docs/agents/general-and-model" hash="system-prompt">
                  Writing the system prompt
                </DocLink>
                . <strong>Use prompt from library</strong> fills it from a saved prompt, and warns
                when that prompt is longer than 2,000 characters; the agent cannot be saved until it
                is shortened.
              </>
            ),
          },
          {
            name: "Skills",
            required: false,
            default: "none",
            body: (
              <>
                Reusable playbooks added to the system prompt when the agent runs, picked from the
                built-in samples and your own skills. Select a skill to add it;{" "}
                <strong>Manage skill library</strong> opens{" "}
                <DocLink to="/docs/skills">Skills</DocLink>.
              </>
            ),
          },
        ]}
      />

      <H3 id="system-prompt">Writing the system prompt</H3>
      <P>
        &ldquo;You are a helpful assistant&rdquo; changes nothing: the model already behaves that
        way. A prompt that holds states the role, the source of truth, the refusal rule and the
        shape of the answer:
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
        The refusal rule matters more than the role. A model&apos;s default is to produce{" "}
        <em>something</em> for every question, so an agent without an explicit &ldquo;say you
        don&apos;t know&rdquo; instruction invents a plausible policy rather than declining. Test
        yours by asking a question your data cannot answer: a confident reply means the prompt is at
        fault, not the model.
      </Callout>
      <P>
        The prompt is not a security boundary. Anything that must hold against a hostile user
        belongs in <DocLink to="/docs/agents/guardrails">Guardrails</DocLink>, which run on the
        server, outside the model.
      </P>

      {/* ── MODEL ── */}
      <H2 id="model">Model</H2>
      <Shot
        src="/docs-shots/quickstart/agent-model.png"
        alt="The Model tab: LLM provider, routing through the LLM gateway, Visual BI answers, Clarifying questions switched on, and the model field with a row of models to pick from"
        width={672}
        height={596}
      />
      <FieldList
        items={[
          {
            name: "LLM provider",
            required: true,
            default: "the instance's default provider",
            body: (
              <>
                Whose account the calls go to. A provider marked <em>not connected</em> has no
                credentials yet: the tab says so in red, and the agent cannot run until they are
                added in <DocLink to="/docs/integrations">Integrations</DocLink>. With your own
                credentials, the tab says <em>Using your own credentials</em>; they are encrypted at
                rest and never included in an export.
              </>
            ),
          },
          {
            name: "Route through LLM gateway",
            required: false,
            default: "off",
            body: (
              <>
                Sends this agent&apos;s calls through the gateway configured in{" "}
                <strong>Integrations → LLM gateway</strong> instead of to the provider directly, and
                names the gateway&apos;s address. The switch is disabled until a gateway is
                configured.
              </>
            ),
          },
          {
            name: "Visual BI answers",
            required: false,
            default: "off",
            body: "Answers data questions with a chart drawn from your datasets. In Agent Chat a question the datasets can answer is answered by the BI analyst in the agent's place (it is the composer's Visual BI switch, on by default for this agent); in an embed of this agent the chart comes beside the agent's answer. Either way it keeps to the agent's Allowed tables and its guardrails. Each chart is further calls to the model, and counts against your budget.",
          },
          {
            name: "Clarifying questions",
            required: false,
            default: "on",
            body: (
              <>
                In Agent Chat, lets the agent stop and ask you one question when a request could
                reasonably mean different things and the answer would change the result, or before
                work that is costly or hard to undo. The question comes with two to four suggested
                answers and the assumption the agent would otherwise make; see{" "}
                <DocLink to="/docs/playground" hash="clarifying-questions">
                  Clarifying questions
                </DocLink>
                . It never asks twice in a row. Off, the agent answers as it always has. Only Agent
                Chat asks: scheduled runs, swarm steps, the API, Slack, Teams and embeds never do,
                whatever this says. Agents saved before the setting existed have it on.
              </>
            ),
          },
          {
            name: "Model",
            required: true,
            default: "the instance's default model",
            body: (
              <>
                Search the provider&apos;s live catalogue, type a model id, or select one of the
                suggestions under the field, where <em>Free</em> marks a model with no charge and{" "}
                <em>Image</em> one that answers with pictures. <strong>Browse registry</strong>{" "}
                opens the <DocLink to="/docs/models">AI Model Catalog</DocLink>. Models your access
                rules do not allow are not offered. An administrator sets the default in{" "}
                <strong>Admin → Developer runtime → AI services</strong>. If the model can no longer
                be used, because its provider withdrew it or its key is gone, the default answers
                instead and Agent Chat says so: which model replied, which was asked for, and why.
              </>
            ),
          },
          {
            name: "Temperature",
            required: false,
            default: "0.7",
            limits: "0 to 2, in steps of 0.05.",
            body: "How varied the wording is. 0 to 0.2 for extraction, classification, choosing a tool and anything parsed afterwards; 0.6 to 0.9 for drafting. Above about 1.2, tool choice becomes erratic.",
          },
          {
            name: "Max tokens",
            required: false,
            default: "4,096",
            limits: "1 to 128,000.",
            body: "The longest reply the model may write, in tokens (about three quarters of a word each). It does not limit the question or the documents sent with it. Too low cuts a reply mid-sentence, the usual cause of JSON that does not parse.",
          },
        ]}
      />
      <Callout kind="info" title="The two sampling settings an agent has">
        <strong>Temperature</strong> and <strong>Max tokens</strong> are what each turn sends the
        model, and the tab says so under them. Top-p, frequency and presence penalties and stop
        sequences are left at the provider&apos;s defaults. The tab used to show inputs for those
        four that were never saved or sent, so a value typed into them vanished on Save; they were
        removed rather than left to be tuned for nothing.
      </Callout>
      <Shot
        src="/docs-shots/agents/sampling.png"
        alt="The foot of the Model tab: Temperature at 0.7 on a slider, lower more deterministic and higher more creative; Max tokens 4096, the longest reply the model may write; and the note that Temperature and Max tokens are the sampling settings sent with every turn while top-p, the penalties and stop sequences stay at the provider's defaults"
        width={672}
        height={217}
        caption="The two sampling settings, and the line under them saying what is sent."
      />
      <P>
        An agent runs in more than one place, and its temperature and reply length go with it,
        except where a swarm sets its own:
      </P>
      <Table
        headers={["Where the agent runs", "Temperature and Max tokens"]}
        rows={[
          ["Agent Chat", "The agent's own."],
          [
            <DocLink key="e" to="/docs/embedding">
              An embed on your site
            </DocLink>,
            "The agent's own.",
          ],
          [
            <DocLink key="s" to="/docs/swarms/nodes" hash="n-agent">
              An agent node in a swarm
            </DocLink>,
            "The node's: its Temperature setting on the canvas (0.4 when left unset), and a reply of up to 8,192 tokens.",
          ],
        ]}
      />

      <H2 id="after-create">After you create it</H2>
      <P>
        The agent is saved to your account and listed in Agent Builder. Its name opens it; its row
        has <strong>Chat</strong>, a star for your favourites, and a menu with <strong>Edit</strong>
        , <strong>Export code</strong>, <strong>Share</strong>, <strong>Version history</strong> and{" "}
        <strong>Delete</strong>, which moves it to the{" "}
        <DocLink to="/docs/dashboard/trash">Trash</DocLink>. Each save that changes something
        records a version, so an edit can be undone; see{" "}
        <DocLink to="/docs/agents" hash="versions">
          Versions
        </DocLink>
        . To use it with other agents, add it to a swarm on the{" "}
        <DocLink to="/docs/swarms">Swarm Canvas</DocLink>; to put it on your own site, see{" "}
        <DocLink to="/docs/embedding">Web embedding</DocLink>.
      </P>

      <NextPrev current="/docs/agents/general-and-model" />
    </>
  );
}
