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
  Note,
  P,
  Prereqs,
  Shot,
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
          starts on your first run and is stopped when it has been idle for a while (see{" "}
          <a href="#limits">Limits on a session</a>).
        </li>
        <li>
          All cells share one interpreter, Jupyter-style: variables defined in one cell are visible
          in the next, and top-level <code>await</code> is supported.
        </li>
        <li>
          Pre-installed: LangChain, LangGraph and LlamaIndex; pandas, numpy, polars, DuckDB and
          pyarrow; matplotlib, seaborn, altair and plotly; scikit-learn, scipy and statsmodels; and
          Streamlit. Anything else is a <code>!pip install</code> away (writes land in a per-session
          writable layer).
        </li>
        <li>
          While the kernel starts, the cell and the toolbar say how far it has got:{" "}
          <em>Starting a sandbox</em>, <em>Loading the kernel (12 s)</em>,{" "}
          <em>Connecting to the kernel (8 s)</em>. A first start usually takes under a minute, and
          up to two on a busy server, which the page waits for; later runs use the same kernel.
        </li>
      </UL>

      <H2 id="streamlit">Streamlit in a cell</H2>
      <P>
        With <strong>Streamlit</strong> picked in the Libraries cell, a Python cell that calls{" "}
        <C>st.*</C> runs as a Streamlit script, through Streamlit&apos;s own runner in the kernel,
        and draws in the notebook: no server, no port, no second tab.
      </P>
      <Code lang="python">{`n = st.slider("Top regions", 1, 10, 5)
top = sales.nlargest(n, "amount")
st.metric("Their total", f"{top.amount.sum():,.0f}")
st.bar_chart(top, x="region", y="amount")
st.dataframe(top)`}</Code>
      <FieldList
        items={[
          {
            name: "What draws",
            body: (
              <>
                Text (<C>title</C>, <C>header</C>, <C>markdown</C>, <C>caption</C>, <C>code</C>,{" "}
                <C>json</C>, <C>write</C>), <C>metric</C>, <C>dataframe</C> and <C>table</C>, the
                alerts (<C>success</C>, <C>info</C>, <C>warning</C>, <C>error</C>), the charts (
                <C>line_chart</C>, <C>bar_chart</C>, <C>area_chart</C>, <C>scatter_chart</C>,{" "}
                <C>altair_chart</C>, <C>vega_lite_chart</C>, <C>plotly_chart</C>, <C>pyplot</C>,{" "}
                <C>image</C>), and the layout (<C>columns</C>, <C>tabs</C>, <C>expander</C>,{" "}
                <C>sidebar</C>, drawn as a panel above).
              </>
            ),
          },
          {
            name: "Widgets",
            body: (
              <>
                <C>slider</C>, <C>select_slider</C>, <C>selectbox</C>, <C>radio</C>,{" "}
                <C>multiselect</C>, <C>checkbox</C>, <C>toggle</C>, <C>text_input</C>,{" "}
                <C>text_area</C>, <C>number_input</C>, <C>date_input</C>, <C>color_picker</C> and{" "}
                <C>button</C>. Change one and the cell&apos;s script runs again with the new value,
                as a Streamlit app does; the others keep theirs. A slider sends its value when you
                let go of it, a text box when you leave it.
              </>
            ),
          },
          {
            name: "Variables",
            body: (
              <>
                The script reads the notebook&apos;s variables (<C>sales</C> above), and what it
                sets (<C>n</C>, <C>top</C>) is there for the cells after it, with the widget&apos;s
                latest value.
              </>
            ),
          },
          {
            name: "In batch runs",
            body: (
              <>
                A workflow step or a published call runs the cell the same way, with each widget at
                its default.
              </>
            ),
          },
        ]}
      />
      <Callout kind="info" title="Not in a cell">
        Multipage apps, custom components, forms, chat input, file upload and callbacks across
        cells. An element the page does not draw says so in the cell, by name. The first Streamlit
        cell in a kernel takes several seconds while Streamlit loads; a widget change after that
        takes well under a second.
      </Callout>

      <H2 id="libraries-cell">Picking libraries</H2>
      <P>
        A notebook&apos;s first cell is its <strong>Libraries</strong> cell. Click a library to pick
        it; what you pick is imported when the kernel starts, before any other cell, so every cell
        can use <C>pd</C>, <C>alt</C> or <C>st</C> without importing it. A new notebook starts with
        pandas, NumPy and the AgentSwarms helper picked.
      </P>
      <FieldList
        items={[
          {
            name: "The libraries",
            body: (
              <>
                Data: pandas, NumPy, Polars, DuckDB, PyArrow. Charts: Matplotlib, seaborn, Altair,
                Plotly. Apps: Streamlit. Machine learning: scikit-learn, SciPy, statsmodels,
                LightGBM, XGBoost. AI: LangChain, LangGraph, LlamaIndex. Platform: the{" "}
                <C>agentswarms</C> helper. All are in the kernel image, so picking one downloads
                nothing. Hover a chip for the lines it adds.
              </>
            ),
          },
          {
            name: "While the kernel runs",
            body: (
              <>
                Turning a library on imports it there and then. Turning one off cannot unload it: it
                stays loaded until the kernel restarts, and the cell says so.
              </>
            ),
          },
          {
            name: "Packages",
            body: (
              <>
                Any other package from PyPI, by name with an optional version (<C>rich==13.9.4</C>,{" "}
                <C>pandas-gbq[tqdm]&gt;=0.20</C>), installed as the kernel starts; that adds a few
                seconds. A URL, a path or a pip option is refused.
              </>
            ),
          },
          {
            name: "The code it runs",
            body: (
              <>
                Open <strong>The code this runs</strong> to see the exact lines. A workflow step or
                a published API call runs them first too, and the cell keeps its chips through a
                commit to Git and through a <C>.ipynb</C>, where Jupyter runs it as an ordinary code
                cell.
              </>
            ),
          },
        ]}
      />
      <P>
        A notebook made before the Libraries cell existed shows <strong>Pick libraries</strong>{" "}
        above its cells; its own imports keep working either way.
      </P>
      <P>
        Each library picked is imported every time a kernel starts, before the cell you pressed
        runs, so pick the ones the notebook uses. Most import in a second or two; a few, such as
        seaborn, pandas and Streamlit, read many files and take far longer on a cold or slow disk.
        On a busy server a first start with many libraries can take a minute or two; later runs in
        the same kernel do not import them again.
      </P>

      <H2 id="outputs">What a cell shows</H2>
      <P>
        A cell shows what it printed, what it displayed and the value of its last line, in the order
        it produced them, and its error if it raised one. What a library displays is drawn, not
        printed as text:
      </P>
      <FieldList
        items={[
          {
            name: "Tables",
            body: (
              <>
                A pandas or polars frame or series is a table: its columns with their types, the
                first 1,000 rows and how many there were. Click a column to sort the rows shown (the
                frame in the kernel is not changed). A meaningful index, named or not 0..n-1, is
                shown as the first columns; empty values read <em>null</em>.
              </>
            ),
          },
          {
            name: "Figures",
            body: (
              <>
                matplotlib, and seaborn, which draws with it, appear as images under the cell, sharp
                on a high-density screen. No <C>plt.show()</C> needed.
              </>
            ),
          },
          {
            name: "Charts",
            body: (
              <>
                An altair chart is drawn from its Vega-Lite spec, with tooltips, in the page&apos;s
                light or dark theme. A plotly figure is drawn from its JSON, with zoom and hover.
              </>
            ),
          },
          {
            name: "HTML and Markdown",
            body: (
              <>
                <C>IPython.display.HTML</C> and HTML a library writes appear in a frame that runs no
                script and reaches nothing on the page. <C>Markdown(...)</C> is rendered.
              </>
            ),
          },
          {
            name: "Redraws",
            body: (
              <>
                A display handle&apos;s <C>update()</C> redraws its output in place, and{" "}
                <C>clear_output()</C> clears the cell&apos;s, as in Jupyter. A long cell shows its
                output as it comes, not only when it ends.
              </>
            ),
          },
        ]}
      />
      <Callout kind="info" title="What a cell cannot show">
        No script from a cell runs in the page: JavaScript output and interactive widgets (
        <C>ipywidgets</C>) are not drawn, and an HTML chart that needs its own scripts shows as
        text. One output larger than 4 MB, or a cell&apos;s outputs past 16 MB in all, are left out,
        and the cell says which.
      </Callout>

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
          grok, qwen, ollama, vllm, nvidia). It also takes <C>system=</C>, <C>temperature=</C> (0.7
          unless you say), <C>max_tokens=</C> (1024), and <C>messages=</C>, a list of role and
          content pairs, in place of the prompt.
        </li>
        <li>
          <code>hits = await agentswarms.kb_search("refund policy", top_k=5)</code> — hybrid (vector
          + keyword) retrieval over your <DocLink to="/knowledge">Knowledge Base</DocLink>. Access
          is enforced by the same rules as everywhere else: you only search KBs you own, were
          granted, or that are public samples. <C>kb_ids=[…]</C> searches only those.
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

      <H2 id="limits">Limits on a session</H2>
      <P>
        An administrator sets these under <strong>Admin → Developer runtime → Sandboxes</strong>, in
        the <strong>Limits</strong> box. They apply to every notebook on the instance; the
        app&apos;s own scheduler checks for idle and expired kernels every minute.
      </P>
      <Table
        headers={["Limit", "Default", "What happens at it"]}
        rows={[
          [
            <strong key="a">Cell timeout (s)</strong>,
            "120",
            <>
              The cell&apos;s kernel is interrupted and the cell reads{" "}
              <em>
                Cell timed out after 120s, the cell limit set under Admin → Developer runtime.
              </em>{" "}
              Variables from earlier cells are kept. A new value reaches notebooks opened after it
              is saved. When the server sets <C>NOTEBOOK_CELL_TIMEOUT_SECONDS</C>, that wins, and
              the field says so. The Libraries cell, run when the kernel starts, is setup rather
              than your code: it has 10 minutes to import (or the cell timeout, if that is longer),
              since many libraries on a cold disk can take more than two.
            </>,
          ],
          [
            <strong key="b">Idle TTL (min)</strong>,
            "30",
            "A kernel left unused this long is stopped. What it held in memory is gone; the notebook itself is saved, and the next run starts a fresh kernel.",
          ],
          [
            <strong key="c">Session max (min)</strong>,
            "480 (8 hours)",
            "A kernel is stopped this long after it started, used or not.",
          ],
          [
            <strong key="d">Max sessions / user</strong>,
            "3",
            <>
              One more kernel is refused:{" "}
              <em>
                You already have 3 live runtime sessions (the per-user limit). Stop one under
                &quot;Running kernels&quot; in the Developer workspace, then try again.
              </em>{" "}
              Runs of a published notebook count against its owner; MCP servers do not count.
            </>,
          ],
          [
            <strong key="e">Max sessions (total)</strong>,
            "50",
            <>
              Any new kernel is refused:{" "}
              <em>The runtime is at capacity right now — try again shortly.</em>
            </>,
          ],
        ]}
      />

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
        signing secret automatically. The page has six tabs: <strong>Runtime</strong>,{" "}
        <strong>Sandboxes</strong> and <strong>Access</strong> are about notebooks, and are below.{" "}
        <strong>Data platform</strong>, <strong>Machine learning</strong> and{" "}
        <strong>AI services</strong> are listed field by field, with each one&apos;s variable and
        default, in{" "}
        <DocLink to="/docs/self-hosting/configuration" hash="admin-settings">
          Configuration → Settings saved in the app
        </DocLink>
        . One <strong>Save settings</strong> button at the foot of the page saves every tab.
      </P>

      <H3 id="runtime-tab">The Runtime tab</H3>
      <P>
        Three of its settings can also be set in the server&apos;s environment, and there the
        variable wins over the field. A line under the field says so, with the value in force.
      </P>
      <Shot
        src="/docs-shots/notebooks/runtime-tab.png"
        alt="Admin → Developer runtime, Runtime tab: Enable server runtime switched on, Backend set to Docker, and under Kernel image an orange line saying the server sets ghcr.io/agentswarms-fyi/notebook-runtime:local through NOTEBOOK_RUNTIME_IMAGE; Backend readiness with a Run preflight button"
        width={784}
        height={540}
        caption="The Runtime tab on a Docker Compose install. The box still shows the saved image, and the orange line under it gives the one kernels start from, because NOTEBOOK_RUNTIME_IMAGE is set. Run preflight checks the chosen backend can start a kernel."
      />
      <FieldList
        items={[
          {
            name: "Enable server runtime",
            body: (
              <>
                Lets Developer-workspace notebooks start server kernels.{" "}
                <C>NOTEBOOK_RUNTIME_ENABLED</C> set to <C>true</C> or <C>false</C> decides instead;
                left empty, as <C>.env.example</C> ships it, the switch decides.
              </>
            ),
            default: "Off",
          },
          {
            name: "Backend",
            body: (
              <>
                Where kernels run: <strong>Docker</strong> (needs Docker on this host),{" "}
                <strong>Kubernetes</strong> (the app must run in the cluster),{" "}
                <strong>Amazon ECS (Fargate)</strong> (set up by <C>deploy/aws</C>) or{" "}
                <strong>E2B</strong> (not implemented yet). Choosing one installs nothing; it picks
                which API starts kernels. <C>NOTEBOOK_RUNTIME_BACKEND</C>, when set, wins.
              </>
            ),
            default: "Docker",
          },
          {
            name: "Kernel image",
            body: (
              <>
                The image kernels start from. On Docker Compose the server always sets{" "}
                <C>NOTEBOOK_RUNTIME_IMAGE</C> to this release&apos;s kernel image, so the field
                applies only where that variable is unset. The ECS backend runs its task
                definition&apos;s image whatever either says.
              </>
            ),
          },
          {
            name: "Run preflight",
            body: "Checks whether the backend in force can start a kernel right now: each check is marked pass, warn or fail, with what it found. It checks the server's backend when NOTEBOOK_RUNTIME_BACKEND is set, not the one chosen in the field.",
          },
        ]}
      />

      <H3 id="sandboxes-tab">The Sandboxes tab</H3>
      <P>
        The limits in <a href="#limits">Limits on a session</a> are here, and with them the size of
        each sandbox. The page shows what this host has and warns, without refusing, when a value
        goes past it. <em>Interactive</em> sizes are notebook kernels and MCP servers;{" "}
        <em>batch</em> sizes are published notebook runs, pipeline runs and workflow notebook steps.
        ML training, prediction and serving take their memory from the{" "}
        <strong>Machine learning</strong> tab instead.
      </P>
      <FieldList
        items={[
          { name: "Interactive CPU", body: "Cores one notebook kernel may use.", default: "1" },
          {
            name: "Interactive memory (MB)",
            body: "Memory one notebook kernel may use. A kernel that goes past it is killed, and what it held in memory is lost.",
            default: "2048",
          },
          { name: "Batch CPU", body: "Cores one batch sandbox may use.", default: "2" },
          { name: "Batch memory (MB)", body: "Memory one batch sandbox may use.", default: "4096" },
          {
            name: "Batch max (min)",
            body: "How long a batch sandbox may live before it is stopped, unless the run sets its own limit (ML jobs and continuous pipelines do).",
            default: "120",
          },
          {
            name: "Sandbox scratch (MB)",
            body: "The writable space each sandbox gets, for ~/.local (where pip installs go) and ~/work. Under 1 GB the page warns: a pipeline using both the SQL transform and a lakehouse node can run out while it installs.",
            default: "512",
          },
          {
            name: "Egress allowlist",
            body: (
              <>
                Hosts kernels may reach, one per line; a hostname also covers its subdomains, except
                a public suffix such as <C>github.io</C> or <C>s3.eu-west-1.amazonaws.com</C>, which
                covers only itself (list each site under it). An IP address is matched exactly and
                reached on ports 80, 443, 9000 and 19000. Lines that are neither are listed as
                ignored before you save. Saving applies the list to the egress proxy, and says so if
                it could not. PyPI (<C>pypi.org</C>, <C>files.pythonhosted.org</C>) and{" "}
                <C>duckdb.org</C> are always allowed, because pipelines install packages and DuckDB
                extensions as they run, and so is the lakehouse&apos;s object store.
              </>
            ),
            default: "pypi.org, files.pythonhosted.org, openrouter.ai, api.openai.com",
          },
        ]}
      />
      <Note>
        There is no switch for <C>pip install</C>. Until R647 the page had one, and nothing read it:
        PyPI is always reachable, so turning it off changed nothing.
      </Note>

      <H3 id="access-tab">The Access tab</H3>
      <FieldList
        items={[
          {
            name: "Require an access grant",
            body: "When on, only superadmins and the users and groups granted below may start a kernel. When off, every signed-in user may.",
            default: "Off",
          },
          {
            name: "Access grants",
            body: "Choose Group or User, pick one, and press Grant; the bin icon on a row removes it. Grants apply only while the switch above is on. The user list shows the first 200 accounts.",
          },
        ]}
      />

      <H3 id="libraries">Installing libraries</H3>
      <P>
        The kernel image ships <C>build-essential</C> and sets <C>PIP_USER=1</C> against a writable
        per-session <C>~/.local</C>, so packages with C extensions compile and install fine:
      </P>
      <Code lang="python">{`!pip install polars duckdb scikit-learn`}</Code>
      <P>
        What you install imports straight away, in the same cell or a later one, with no kernel
        restart. The one exception is a package that relies on a <C>.pth</C> file, such as an
        editable install: restart the kernel for Python to read it.
      </P>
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
          [
            <C key="a">NOTEBOOK_RUNTIME_ENABLED</C>,
            "true / false, or empty",
            "Wins over Enable server runtime when set; empty leaves it to the switch",
          ],
          [
            <C key="b">NOTEBOOK_RUNTIME_BACKEND</C>,
            "docker | k8s | ecs | e2b, or empty",
            "Where kernels are launched; wins over the Backend field when set",
          ],
          [
            <C key="c">NOTEBOOK_RUNTIME_IMAGE</C>,
            "image ref",
            "Kernel image; wins over the Kernel image field. Compose always sets it",
          ],
          [<C key="d">NOTEBOOK_GATEWAY_URL</C>, "url", "Websocket gateway the browser connects to"],
          [
            <C key="e">NOTEBOOK_RUNTIME_SECRET</C>,
            "secret",
            "Session-token signing key; generated if omitted",
          ],
          [
            <C key="f">NOTEBOOK_CRON_TOKEN</C>,
            "token",
            "Only for an outside scheduler calling /api/notebook/runtime/reap. The app's own scheduler already stops idle and expired kernels every minute.",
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
      <Table
        headers={["On the allow-list", "What a kernel may reach"]}
        rows={[
          [<C key="a">github.com</C>, "That host and every subdomain, on any port."],
          [
            <C key="b">s3.eu-west-1.amazonaws.com</C>,
            "That host only. It is a public suffix (anyone can have a site under it), so list each site, such as my-bucket.s3.eu-west-1.amazonaws.com. The lakehouse bucket's own host is added for you.",
          ],
          [
            <C key="c">192.168.1.10</C>,
            "That address on ports 80, 443, 9000 and 19000, and no other port.",
          ],
          [
            "Anything else",
            "Refused with HTTP 407, Request rejected by proxy, naming the host. Over plain HTTP some clients print it as 407 Proxy Authentication Required; no credentials are involved. An ETL run's error says which host to add.",
          ],
        ]}
      />
      <P>
        The proxy also refuses loopback, link-local and cloud metadata addresses whatever the list
        says. On ECS and EKS it refuses private addresses unless they are listed by IP, and lets
        only ports 80, 443, 9000 and 19000 out. The proxy is Smokescreen (MIT); it replaced squid
        (GPL-2.0), which held every host to those four ports and let an entry such as{" "}
        <C>.github.io</C> cover every site under it.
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
            <C key="e">await agentswarms.run_swarm(swarm_id, input, inputs={"{…}"})</C>,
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
      <P>
        <C>inputs</C> fills the swarm&apos;s start form by field name, as the Run panel does. The
        run appears on <DocLink to="/docs/debugging">Swarm traces</DocLink>, named after the swarm
        with <em>(notebook)</em>, and a failed run&apos;s error ends with its id, for example{" "}
        <em>(run 5f1c0f0e-…)</em>.
      </P>
      <Callout kind="warn" title="A long swarm needs a longer cell timeout">
        <C>run_swarm</C> waits as long as the platform lets a swarm run take: 10 minutes unless an
        administrator changes <C>SWARM_RUN_TIMEOUT_MS</C>, plus a minute. In the workspace the cell
        timeout still applies, 120 s by default, so the cell can stop first (see{" "}
        <a href="#limits">Limits on a session</a>). Either way the run carries on: find it on Swarm
        Traces before you run the cell again, because that starts a second run, billed again.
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
