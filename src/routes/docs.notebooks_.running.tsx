import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  Note,
  P,
  Prereqs,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/notebooks_/running")({
  head: () => ({
    meta: [
      { title: "Developer workspace · Running code — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "How a notebook's cells run, the agentswarms helper that reaches your data and agents from code, the one sandboxed runtime and its libraries, and the kernel's network isolation.",
      },
      {
        property: "og:title",
        content: "Developer workspace · Running code — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "Cells, the helper, the runtime, libraries and network isolation.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/notebooks/running" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/notebooks/running" }],
  }),
  component: NotebooksRunningPage,
});

function NotebooksRunningPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Developer workspace · Running code"
        description="How a notebook's cells run, the agentswarms helper that reaches your data and agents from code, the one sandboxed runtime and its libraries, and the kernel's network isolation."
      />
      <P>
        Part of the <DocLink to="/docs/notebooks">Developer workspace</DocLink> guide. Everything
        that happens when you press Run on a cell, and what the code in it can reach.
      </P>

      <H2 id="running-code-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            The notebook runtime turned on by an administrator under{" "}
            <strong>Admin → Developer runtime</strong>. Until it is, a notebook shows a{" "}
            <em>runtime required</em> panel instead of an editor (see{" "}
            <a href="#runtimes">There is one runtime</a>).
          </>,
          <>
            A notebook: one of your own from <strong>New notebook</strong>, or a fork of a sample
            (see <DocLink to="/docs/notebooks">Developer workspace</DocLink>).
          </>,
          <>
            For a library that is not pre-installed: nothing, when it comes from PyPI, which is
            always allowed. Anything fetched from elsewhere (a Git URL, a private index, a model
            download) needs its host on the egress allow-list (see{" "}
            <a href="#libraries">Installing libraries</a>).
          </>,
        ]}
      />

      <H2 id="how-cells-run">How cells run</H2>
      <UL>
        <li>
          Each code cell is a real editor (CodeMirror) — run it with the play button or{" "}
          <strong>Shift+Enter</strong>. stdout, the last expression's value, errors, and run
          duration appear under the cell. Shift+Enter only runs: it adds no line to the cell. A cell
          runs once at a time, so a second Shift+Enter while it runs waits for that run instead of
          starting another, and a run while the kernel is starting waits for the start.
        </li>
        <li>
          Cells execute on a <strong>sandboxed container kernel</strong> — non-root, read-only root
          filesystem, capabilities dropped, network egress restricted to an allowlist. The kernel
          starts on your first run and is reaped when idle.
        </li>
        <li>
          All cells share one interpreter, Jupyter-style: variables defined in one cell are visible
          in the next, and top-level <code>await</code> is supported.
        </li>
        <li>
          LangChain, LangGraph, LlamaIndex, pandas and numpy are pre-installed; anything else is a{" "}
          <code>!pip install</code> away (writes land in a per-session writable layer).
        </li>
      </UL>

      <H2 id="helper">The agentswarms helper</H2>
      <P>
        An <code>agentswarms</code> module is injected into every notebook. It routes calls through
        your account — your provider keys, your IAM model rules, your budgets, logged in{" "}
        <DocLink to="/traces">Traces</DocLink>:
      </P>
      <UL>
        <li>
          <code>
            reply = await agentswarms.chat("…", provider="openrouter", model="openai/gpt-4o-mini")
          </code>{" "}
          — a chat completion through any OpenAI-compatible provider you've connected under{" "}
          <DocLink to="/integrations">Integrations</DocLink> (openrouter, openai, gemini, groq,
          grok, qwen, ollama, vllm, nvidia).
        </li>
        <li>
          <code>hits = await agentswarms.kb_search("refund policy", top_k=5)</code> — hybrid (vector
          + keyword) retrieval over your <DocLink to="/knowledge">Knowledge Base</DocLink>. Access
          is enforced by the same rules as everywhere else: you only search KBs you own, were
          granted, or that are public samples.
        </li>
        <li>
          <code>kbs = await agentswarms.list_knowledge_bases()</code> — the knowledge bases your
          account can read.
        </li>
        <li>
          <code>agentswarms.format_context(hits)</code> — turn retrieval results into a numbered
          context block for a prompt.
        </li>
        <li>
          <code>llm = agentswarms.chat_model(model="openai/gpt-4o-mini")</code> — a real LangChain{" "}
          <code>BaseChatModel</code>. Use it anywhere a LangChain model is accepted:{" "}
          <code>chain = prompt | llm | StrOutputParser()</code>, LangGraph nodes, and so on. It
          supports tool-calling via <code>llm.bind_tools([...])</code>, so LangGraph's{" "}
          <code>create_react_agent</code> and <code>ToolNode</code> work too.
        </li>
        <li>
          <code>agentswarms.llama_llm(...)</code> and <code>agentswarms.kb_retriever(top_k=4)</code>{" "}
          — a LlamaIndex LLM and a retriever over your Knowledge Base (managed hybrid search, no
          embedding model to configure).
        </li>
        <li>
          <code>agentswarms.start_run("churn-v2", params={"{...}"})</code> — record what this
          attempt tried and what it scored, so the runs behind a kept model do not vanish with the
          output cells. Use it as a context manager and it closes the run whichever way the cell
          ends; <code>run.log_metric("loss", v, step=epoch)</code> keeps the curve and the score.
          They appear under <DocLink to="/docs/ml">Data science → Experiments</DocLink>, and a run
          that recorded an artifact can be registered as a model version from there.
        </li>
      </UL>

      <Note>
        Each session gets its own container: non-root, read-only root filesystem, all Linux
        capabilities dropped, no-new-privileges, CPU/memory/PID limits, and outbound network
        restricted to an operator-managed allowlist. Kernels are ephemeral — files written during a
        session are discarded on teardown; notebooks themselves live in the database. Operators
        enable and tune all of this under <strong>Admin → Developer runtime</strong>. That page also
        holds the sizing tabs — <strong>Sandboxes</strong> for CPU, memory and scratch space, and{" "}
        <strong>Data platform</strong> for ETL concurrency and the lakehouse engine's limits. None
        of them is capped by the app: the page reports what the host actually has and lets you spend
        it, warning rather than blocking when a value goes past what it detected.
      </Note>

      <H2 id="runtimes">There is one runtime, and it is off by default</H2>
      <P>
        Notebook cells execute on real container kernels — full CPython, working <C>pip install</C>,
        and the actual agentic frameworks. There is <strong>no in-browser fallback</strong>: until
        an administrator enables the server runtime, opening a notebook shows a "runtime required"
        panel with the command to run rather than a half-working editor.
      </P>
      <Code lang="bash">{`docker compose up -d --build`}</Code>
      <P>
        Then turn it on under <strong>Admin → Developer runtime</strong>. Enabling it mints the
        signing secret automatically.
      </P>

      <H3 id="libraries">Installing libraries</H3>
      <P>
        The kernel image ships <C>build-essential</C> and sets <C>PIP_USER=1</C> against a writable
        per-session <C>~/.local</C>, so packages with C extensions compile and install fine:
      </P>
      <Code lang="python">{`!pip install polars duckdb scikit-learn`}</Code>
      <Callout kind="warn" title="Installs only reach hosts on the egress allow-list">
        Kernels have no direct internet — their only route out is a default-deny proxy. PyPI is
        always permitted, so ordinary installs work. Anything that fetches from somewhere else —{" "}
        <C>pip install git+https://github.com/…</C>, a model download from Hugging Face, a private
        index — fails until an administrator adds that host under{" "}
        <strong>Admin → Developer runtime → Egress allow-list</strong>. Saving there now writes the
        list and restarts the proxy, and the UI tells you if either step didn't happen.
      </Callout>

      <Table
        headers={["Env var", "Values", "Purpose"]}
        rows={[
          [<C key="a">NOTEBOOK_RUNTIME_ENABLED</C>, "on / off", "Master switch"],
          [
            <C key="b">NOTEBOOK_RUNTIME_BACKEND</C>,
            "docker | k8s | ecs | e2b",
            "Where kernels are launched",
          ],
          [<C key="c">NOTEBOOK_RUNTIME_IMAGE</C>, "image ref", "Kernel image"],
          [<C key="d">NOTEBOOK_GATEWAY_URL</C>, "url", "Websocket gateway the browser connects to"],
          [
            <C key="e">NOTEBOOK_RUNTIME_SECRET</C>,
            "secret",
            "Session-token signing key; generated if omitted",
          ],
          [
            <C key="f">NOTEBOOK_CRON_TOKEN</C>,
            "token",
            "Presented by the external cron that reaps idle sessions",
          ],
        ]}
      />
      <Callout kind="warn" title="The docker backend is single-host">
        It launches kernel containers on the machine the app runs on. To spread kernels across
        nodes, use the k8s backend.
      </Callout>
      <P>
        The app starts those containers through a Docker socket proxy. Whoever can reach the proxy
        can start any container, so in Compose it shares an internal network with the app alone and
        publishes no port. If you run the app on the host with <C>npm run dev</C>, start a proxy on
        the host&apos;s loopback yourself, on a development machine only. The command is in
        DEPLOYMENT.md, under the Developer-workspace Python runtime.
      </P>

      <H3 id="image-updates">Keeping the kernel image patched</H3>
      <P>
        The image&apos;s frameworks are unpinned, so a fresh build takes current releases. A rebuild
        on the same machine does not, though: Docker reuses the cached install step until{" "}
        <C>docker/notebook-runtime/requirements.txt</C> changes. That file therefore ends with a
        list of minimum versions, each the first release that fixes a known advisory, and a release
        that raises one changes the file, so the next build installs the fix. Rebuild with:
      </P>
      <Code lang="bash">{`docker compose build notebook-runtime-image`}</Code>
      <P>
        On the docker backend, new notebook sessions, pipeline runs and training jobs start from the
        new image. A warm model endpoint keeps the image it started from until you stop it and
        deploy it again. On Kubernetes, push the image under a new tag and point{" "}
        <C>NOTEBOOK_RUNTIME_IMAGE</C> at it.
      </P>

      <H2 id="egress">Kernel network isolation</H2>
      <P>
        Kernels sit on an internal network with <strong>no direct internet access</strong>. Their
        only route out is a default-deny egress proxy with an allow-list, so a notebook cannot
        exfiltrate data to an arbitrary host — and a pip install only works for hosts you permit.
      </P>

      <H3 id="run-agent">Calling your deployed agents and swarms</H3>
      <P>
        The helper also reaches the things you have already built, so a notebook can orchestrate
        them rather than re-implement them:
      </P>
      <Table
        headers={["Call", "Returns"]}
        rows={[
          [<C key="a">await agentswarms.chat(prompt, model=…)</C>, "A raw model completion"],
          [<C key="b">await agentswarms.kb_search(query)</C>, "Knowledge base hits"],
          [<C key="c">await agentswarms.list_knowledge_bases()</C>, "Collections you can read"],
          [
            <C key="e">await agentswarms.run_swarm(swarm_id, input)</C>,
            "A saved swarm's final output",
          ],
          [<C key="f">await agentswarms.list_agents()</C>, "Your agents and swarms, with ids"],
          [
            <C key="d">await agentswarms.run_agent(agent_id, prompt)</C>,
            <>
              <strong key="x">Not available</strong> — returns 501. See below.
            </>,
          ],
        ]}
      />
      <Code lang="python">{`import agentswarms

catalog = await agentswarms.list_agents()
swarm_id = catalog["swarms"][0]["id"]

result = await agentswarms.run_swarm(swarm_id, "Summarise ticket 48213")
print(result)`}</Code>
      <Callout kind="why">
        <C>run_swarm</C> is not <C>chat</C> with extra steps. It runs what you built exactly as
        configured, so a notebook gets the same behaviour as the canvas instead of a Python
        re-implementation that drifts from it. Provider keys never enter the sandbox — the call is
        brokered by the platform and stays governed by IAM model rules, budgets and traces.
      </Callout>
      <Callout kind="warn" title="run_agent returns 501, and always has">
        The kernel authenticates with a runtime session token; the chat route accepts only a user
        JWT or the internal-run secret, so this call has never succeeded from a notebook. It is
        listed here because the function exists in the helper and you will find it — not because it
        works.
        <br />
        <br />
        <strong>
          To run one saved agent from a notebook, wrap it in a single-node swarm.
        </strong>{" "}
        Importing an agent onto a swarm node copies its prompt, model, tools and knowledge base onto
        that node, so the run is faithful to the agent. The one difference worth knowing: the copy
        is a <em>snapshot</em>, so later edits to the agent do not reach a swarm built from it —
        re-import the node to pick them up.
      </Callout>
      <Callout kind="warn" title="Approval nodes are rejected, not awaited">
        A notebook cell is unattended, so a swarm that reaches a human approval gate fails fast
        rather than hanging until the run timeout.
      </Callout>
      <Callout kind="info">
        Sample notebooks ship read-only. Fork one to get an editable copy — that way the originals
        stay a working reference no matter what you do to your copy.
      </Callout>

      <NextPrev current="/docs/notebooks/running" />
    </>
  );
}
