import { createFileRoute } from "@tanstack/react-router";
import {
  Callout,
  CardGrid,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  Note,
  P,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/notebooks")({
  head: () => ({
    meta: [
      { title: "Developer workspace — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Python notebooks on sandboxed server kernels: build with real LangChain, LangGraph and LlamaIndex, call your governed models, and retrieve from your knowledge base.",
      },
      { property: "og:title", content: "Developer workspace — AgentSwarms Documentation" },
      {
        property: "og:description",
        content:
          "Real-framework sample notebooks plus your own, running on sandboxed server kernels with governed model and knowledge-base access.",
      },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Developer workspace — AgentSwarms Documentation" },
      {
        name: "twitter:description",
        content:
          "Real-framework sample notebooks plus your own, running on sandboxed server kernels with governed model and knowledge-base access.",
      },
    ],
  }),
  component: NotebooksDoc,
});

function NotebooksDoc() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Developer workspace"
        description="Python notebooks at /notebooks that execute on sandboxed server kernels — real CPython with pip and the agentic frameworks pre-installed. Start from read-only framework samples, or write your own and call models and knowledge bases through your account."
      />

      <H2 id="guide">In this guide</H2>
      <P>
        The guide is two pages: running code in the workspace, and putting a notebook to work behind
        an API and in your repository. The rest of this page is the samples it ships with, how a
        read-only sample becomes yours, and when a notebook is the right tool at all.
      </P>
      <CardGrid
        items={[
          {
            to: "/docs/notebooks/running",
            title: "Running code",
            body: "Cells, the helper, the runtime, libraries and network isolation.",
          },
          {
            to: "/docs/notebooks/publishing",
            title: "Publishing and version control",
            body: "A notebook as an API, and notebooks in Git.",
          },
        ]}
      />

      <H2 id="samples">Framework samples</H2>
      <P>
        The workspace ships with four read-only sample notebooks under{" "}
        <strong>Learn by example</strong>:
      </P>
      <UL>
        <li>
          <strong>LangChain fundamentals</strong> — models, prompt templates, output parsers, LCEL
          chains, tools/agents, memory, and RAG.
        </li>
        <li>
          <strong>LangGraph fundamentals</strong> — state, nodes, edges, conditional routing,
          cycles, human-in-the-loop, and multi-agent supervisors.
        </li>
        <li>
          <strong>LlamaIndex fundamentals</strong> — documents, nodes, indexes, retrievers, and
          query engines.
        </li>
        <li>
          <strong>Mix of all — the agentic stack</strong> — using your knowledge base, building
          tools, composing skills, applying guardrails, reaching MCP servers, and wiring a small
          multi-agent RAG service.
        </li>
      </UL>
      <Note>
        Every cell is real framework code — actual <code>langchain</code>, <code>langgraph</code>{" "}
        and <code>llama_index</code> imports executing on a container kernel. Model calls go through{" "}
        <code>agentswarms.chat_model()</code>, a genuine LangChain <code>BaseChatModel</code> that
        routes via the platform, so your IAM model rules, budgets and Traces apply and{" "}
        <strong>no provider key ever exists inside the sandbox</strong>. All four samples are
        executed end-to-end in CI-style verification before release.
      </Note>

      <H2 id="fork">Read-only &amp; fork</H2>
      <P>
        Samples can be <strong>run</strong> cell-by-cell but not edited. Click{" "}
        <strong>Fork to my notebooks</strong> to copy a sample into an editable notebook owned by
        your account — then change anything and it autosaves. Your own notebooks live under{" "}
        <strong>My notebooks</strong> and are private to you.
      </P>

      <H2 id="where-they-fit">Where the workspace fits</H2>
      <P>
        The Developer workspace is the free-form counterpart to the rest of the platform: sketch a
        pattern here in Python with real model calls and retrieval, then rebuild it as a durable,
        deployable system on the <DocLink to="/docs/swarms">Swarm Canvas</DocLink> and in{" "}
        <DocLink to="/docs/agents">Agent Builder</DocLink>.
      </P>

      <H3 id="which-surface">Notebook, agent, or swarm?</H3>
      <P>
        All three call the same models against the same knowledge bases under the same governance,
        so the choice is not about capability. It is about what you want to exist afterwards.
      </P>
      <Table
        headers={["Reach for", "When", "What you end up with"]}
        rows={[
          [
            <strong key="a">A notebook</strong>,
            "You are working something out — does this retrieval strategy help, does this prompt hold up on twenty real inputs, what does this API actually return.",
            "Code and its output, kept as a record. Nothing runs unless you press run.",
          ],
          [
            <strong key="b">An agent</strong>,
            "The thing works and someone other than you should be able to use it, by typing at it.",
            "A durable, governed surface with tools, retrieval, guardrails and traces.",
          ],
          [
            <strong key="c">A swarm</strong>,
            "The work has stages that need different tools, a checkpoint before something irreversible, or branches that can run at once.",
            "A graph that survives restarts, parks at approvals, and can be triggered by API or schedule.",
          ],
        ]}
      />
      <Callout kind="why" title="Sketch here, then rebuild — do not deploy the sketch">
        A notebook is deliberately the least durable of the three: it holds no conversation state,
        applies no guardrails of its own, and does exactly what its cells say in the order you ran
        them. That is what makes it good for figuring something out and wrong as the thing your
        colleagues depend on. The usual arc is to prove a pattern here against real data, then
        rebuild it as an agent or a swarm — and publishing a notebook as an API is for the case
        where the Python <em>is</em> the product, not a shortcut past that rebuild.
      </Callout>
      <P>
        The one thing a notebook can do that the others cannot is arbitrary Python — a library with
        no tool wrapper, a bespoke transformation, a chart nobody has built a widget for. When that
        is the actual requirement, the notebook is the answer rather than the sketch.
      </P>

      <NextPrev current="/docs/notebooks" />
    </>
  );
}
