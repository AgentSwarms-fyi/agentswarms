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
  P,
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/quickstart")({
  head: () => ({
    meta: [
      { title: "Quickstart — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Build your first agent, give it data and tools, run it, and read the trace — a guided first thirty minutes on AgentSwarms.",
      },
      { property: "og:title", content: "Quickstart — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Your first agent, its data, its tools, and how to read what it did.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/quickstart" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/quickstart" }],
  }),
  component: QuickstartPage,
});

function QuickstartPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Getting started"
        title="Quickstart"
        description="Thirty minutes, five steps. At the end you'll have an agent that answers from your own documents and data, and you'll know how to check whether its answer was honest."
      />

      <P>
        Do this with the app open in a second tab. Every step points at a real screen, and the
        fastest way to learn the platform is to click through it once end to end rather than read
        about it.
      </P>

      <H2 id="step-0">Before you start: one model provider</H2>
      <P>
        Nothing below runs without a model to run it on, and a fresh instance ships with none
        configured. Pick whichever applies to you:
      </P>
      <Table
        headers={["If you are", "Do this", "Where"]}
        rows={[
          [
            "Self-hosting",
            <>
              Set <C key="a">OPENROUTER_API_KEY</C> in your environment file and restart. One key
              reaches most models, which is why it is the quickest start.
            </>,
            <DocLink key="b" to="/docs/self-hosting">
              Install &amp; deploy
            </DocLink>,
          ],
          [
            "Using an instance someone else runs",
            "Connect your own provider credentials, or use the operator's shared key if they left one configured.",
            <>
              <strong key="c">Integrations</strong> —{" "}
              <DocLink key="d" to="/docs/models">
                Models &amp; providers
              </DocLink>
            </>,
          ],
        ]}
      />
      <Callout kind="info" title="How to tell it worked">
        Open <strong>Build → Agent Builder</strong>, press <strong>New agent</strong> and open the{" "}
        <strong>Model</strong> tab. If the provider is set and the model field offers models, you
        are ready; close the form without saving. If the list is empty, or every message in Agent
        Chat returns a provider error, the key is missing or wrong — fix that first, because every
        symptom below will otherwise look like something else.
      </Callout>
      <Shot
        src="/docs-shots/quickstart/agent-model.png"
        alt="The Model tab of the Create agent form: LLM provider OpenRouter, the gateway, Visual BI answers and Clarifying questions switches, the model openai/gpt-4o-mini, and a row of free models to pick from"
        width={672}
        height={596}
        caption="Build → Agent Builder → New agent → Model. A provider and a list of models means the key works."
      />

      <H2 id="step-1">1. Talk to something that already works</H2>
      <P>
        Before building anything, run a finished example so you know what "working" looks like. Open{" "}
        <strong>Overview → Templates</strong> and press <strong>Use template</strong> on the{" "}
        <strong>Support Copilot</strong> template. It opens on the swarm canvas, and nothing is
        saved until you save it. It is the clearest one to learn from because it contains, already
        wired, most of what the rest of these docs describe:
      </P>
      <UL>
        <li>
          a <strong>router</strong> that classifies each request and sends it down one of three
          paths,
        </li>
        <li>
          <strong>knowledge-base retrieval</strong> with reranking and a citation check,
        </li>
        <li>
          an <strong>LLM judge</strong> that scores the draft answer for faithfulness,
        </li>
        <li>
          and a <strong>human approval</strong> gate that anything low-confidence or sensitive stops
          at.
        </li>
      </UL>
      <Shot
        src="/docs-shots/quickstart/templates.png"
        alt="The Templates page: a search box, filters by kind (Swarms, Agents, MCP servers, Skills, Pipelines and more), and cards for Approval durability check, Support Copilot and Revenue Ops Analyst, each with a Use template button"
        width={784}
        height={596}
        caption="Overview → Templates. Support Copilot is a swarm: router, knowledge-base retrieval, grounded answer, LLM judge, human approval."
      />
      <P>
        It needs no setup: its retrieval node points at <em>Sample · Notebook RAG Lab</em>, a
        read-only knowledge base bundled with the platform and readable by every user. So the
        template answers real questions on a brand-new instance. To use your own documents, choose
        your knowledge base in three steps: KB retrieval, Grounded answerer and Draft for approval.
      </P>
      <P>Run it with the question it ships with, which that sample base genuinely covers:</P>
      <Shot
        src="/docs-shots/swarms/canvas.png"
        alt="The swarm canvas with the Support Copilot template open in an 800-pixel window: the toolbar with Gallery, the swarm's name, Save, Chat, Deploy and Run; the whole graph from Customer request through Intake router, KB retrieval, Grounded answerer, Answer judge, Confident enough?, Account assistant and Human approval to Reply sent; and the Run swarm panel below with the template's sample question"
        width={800}
        height={752}
        caption="Support Copilot on the canvas. Its sample question is already in the Run panel; press Run."
      />
      <Code lang="text">{`How does retrieval-augmented generation reduce hallucinations,
and when should I use it instead of fine-tuning?`}</Code>
      <P>
        The router calls it a <em>product</em> question, so it takes the top path: KB retrieval
        pulls the five best passages from the sample base, the answerer writes from them and names
        the documents it drew on, and the judge scores the draft for faithfulness, relevance and
        completeness. A score of 0.7 or more goes straight to <strong>Reply sent</strong>.
      </P>
      <P>
        Before asking anything else, click <strong>Intake router</strong> and read its{" "}
        <strong>Router prompt</strong>. It sends each question one of three ways: <em>product</em>{" "}
        to the knowledge base, <em>account</em> (billing, login) to an account assistant, and{" "}
        <em>sensitive</em> (refunds, legal, security) straight to a person. So{" "}
        <em>"what is our refund window?"</em> is not answered at all. The run stops at{" "}
        <strong>Human approval</strong> and files a request to approve{" "}
        <em>Send reply to customer</em>, holding only the customer's message, under{" "}
        <strong>Pending approvals</strong> (the inbox icon at the top, left of the bell). Nothing
        reaches Reply sent until someone approves it, and the run waits in this tab as long as that
        takes. When you have seen it, press <strong>Reject</strong> there: the run ends with{" "}
        <em>Approval rejected</em>.
      </P>
      <P>
        A product question the sample base does not cover goes the top way, and the answerer is told
        to say plainly that its sources do not cover it rather than invent an answer. If the judge
        scores that below 0.7, it waits at Human approval too instead of going out. That is the
        whole subject of this platform in one graph: answers that carry their sources, and the
        questions a model should not settle alone handed to a person. Every run here makes real
        model calls on your provider.
      </P>

      <H2 id="step-2">2. Give the platform something to work with</H2>
      <P>
        An agent with no data is a chatbot. Two places give it substance, and they are not
        interchangeable:
      </P>
      <UL>
        <li>
          <strong>
            <DocLink to="/docs/knowledge">Knowledge Base</DocLink>
          </strong>{" "}
          — prose. Contracts, policies, manuals, scraped pages. Retrieved by meaning, quoted back
          with citations. Use it for questions like <em>"what is our refund window?"</em>
        </li>
        <li>
          <strong>
            <DocLink to="/docs/data">Data Catalog</DocLink>
          </strong>{" "}
          — rows and columns. CSVs, spreadsheets, warehouse tables. Queried with SQL and counted
          exactly. Use it for <em>"how many refunds did we issue in March?"</em>
        </li>
      </UL>
      <Callout kind="why">
        A language model cannot count reliably. Ask it to total a column from a document and it will
        produce a confident, wrong number. Anything that must be <em>arithmetically</em> correct
        belongs in a table where SQL does the counting; anything that must be{" "}
        <em>faithfully quoted</em> belongs in the knowledge base. Choosing the wrong one is the most
        common cause of a plausible-but-false answer.
      </Callout>
      <P>Upload one small file to each. A ten-row CSV and a two-page PDF are enough to learn on.</P>
      <P>
        If you have nothing to hand, save this as <C>refunds.csv</C>. It is deliberately small
        enough to check the agent's arithmetic by eye:
      </P>
      <Code lang="csv">{`order_id,customer,region,refund_usd,refunded_on
1001,Acme,EMEA,120.00,2026-03-02
1002,Globex,AMER,45.50,2026-03-05
1003,Initech,EMEA,310.25,2026-03-11
1004,Umbrella,APAC,80.00,2026-03-14
1005,Acme,EMEA,15.75,2026-03-19
1006,Hooli,AMER,220.00,2026-04-02
1007,Globex,AMER,60.00,2026-04-08`}</Code>
      <Steps
        items={[
          {
            title: "Open the upload",
            body: (
              <>
                Open <strong>Data engineering → Data Catalog</strong>, switch to{" "}
                <strong>Workbench</strong> at the top, and press <strong>Upload data</strong> at the
                foot of the table list.
              </>
            ),
          },
          {
            title: "Drop the file",
            body: (
              <>
                Drop <C>refunds.csv</C> on <strong>Upload a dataset</strong>, or click it to browse.
                CSV, TSV, JSON, NDJSON and Excel <C>.xlsx</C> are read; an old <C>.xls</C> is
                refused with a note to re-save it as <C>.xlsx</C>.
              </>
            ),
          },
          {
            title: "Name the table",
            body: (
              <>
                <strong>Table name</strong> starts as the file name, so <C>refunds</C>; the line
                under it shows the name it will be saved as. Uploading again under the same name
                replaces the table and keeps the old contents as a version you can restore.
              </>
            ),
          },
          {
            title: "Create the dataset",
            body: (
              <>
                Press <strong>Create dataset</strong>. <strong>Dataset created</strong> gives the
                rows and columns it read (7 and 5 here) and the type it found for each column. Check
                that <C>refund_usd</C> is a number before you ask anything that adds it up.
              </>
            ),
          },
        ]}
      />
      <P>
        Then add the prose: in <strong>Build → Knowledge Base</strong>, create a collection and add
        a short document to it, such as a page of your refund policy. See{" "}
        <DocLink to="/docs/knowledge/sources">Adding sources</DocLink>.
      </P>
      <Callout kind="info" title="The check that teaches the most">
        March refunds total <strong>571.50</strong> across five rows. Ask the agent for that number
        once the table is attached. A correct answer with the table in its sources means the wiring
        works; a confident number with a <em>document</em> in its sources means it guessed, and you
        have just seen the failure mode this page is about.
      </Callout>

      <H2 id="step-3">3. Build the agent</H2>
      <P>
        Open <strong>Build → Agent Builder</strong> and press <strong>New agent</strong>. Only the
        name and the model are required; every other tab has a working default. Fill in these fields
        and skip the rest for now:
      </P>
      <Shot
        src="/docs-shots/quickstart/create-agent.png"
        alt="The Create agent form on its General tab, with tabs for Model, Knowledge, Memory, Guardrails and Tools, and fields for name, description and system prompt"
        width={672}
        height={652}
        caption="The Create agent form. General holds the name and the system prompt; the tabs along the top hold the rest."
      />
      <Steps
        items={[
          {
            title: "Name and system prompt",
            body: (
              <>
                Say who the agent is and what it must refuse. Be blunt:{" "}
                <em>
                  "You answer questions about our returns policy using only the provided sources. If
                  the sources don't cover it, say so."
                </em>{" "}
                A vague prompt is the second most common cause of a bad agent.
              </>
            ),
          },
          {
            title: "Model",
            body: (
              <>
                On the <strong>Model</strong> tab, pick any model your workspace allows. Start with
                a small, fast one — you are testing whether your <em>wiring</em> is right, not
                whether the model is clever. See{" "}
                <DocLink to="/docs/models">Models &amp; providers</DocLink>.
              </>
            ),
          },
          {
            title: "Knowledge base",
            body: (
              <>
                On the <strong>Knowledge</strong> tab, attach the collection you just created. The
                agent can now retrieve from it: <strong>Knowledge base search</strong> on the Tools
                tab is marked <em>Auto</em> and switches itself on once a base is attached.
              </>
            ),
          },
          {
            title: "Tools",
            body: (
              <>
                On the <strong>Tools</strong> tab, switch on <strong>SQL query</strong> (
                <C>sql_query</C>) and, under <strong>Allowed tables</strong>, tick <C>refunds</C>.
                With nothing ticked, the line under the list says so: the agent may query every
                table and every connection you can read. Add <strong>Web search</strong> (
                <C>web_search</C>) only if it should look things up online. Enable only what this
                agent genuinely needs — see the note below.
              </>
            ),
          },
        ]}
      />
      <Callout kind="warn" title="Don't switch on every tool">
        Each enabled tool is another option the model has to choose between on every turn. Give an
        agent eight tools and it will sometimes reach for the wrong one — running SQL against a
        table that can't answer the question instead of searching the web. Enable the two or three
        that match the agent's job.
      </Callout>
      <P>
        A system prompt worth starting from. It is blunt about the two things that matter most —
        which source answers which kind of question, and what to do when neither does:
      </P>
      <Code lang="text">{`You answer questions about our returns and refunds using only the
sources available to you.

- For anything about policy or wording, search the knowledge base and
  quote it. Do not paraphrase a policy from memory.
- For anything involving a count, a total or a date range, query the
  refunds table with SQL. Never estimate a number from prose.
- If the sources do not cover the question, say so plainly and stop.
  Do not fill the gap with general knowledge.

Always state which source you used.`}</Code>
      <Callout kind="why">
        The last two rules are doing the real work. A model's default behaviour when retrieval comes
        back empty is to answer anyway from what it absorbed in training — fluently, and with no
        signal that anything is different about this answer. Telling it explicitly to stop is what
        turns silence into a visible refusal you can act on.
      </Callout>

      <H2 id="step-4">4. Run it and read the sources</H2>
      <P>
        Open <strong>Build → Agent Chat</strong>, select your agent, and ask it something real.
      </P>
      <P>
        Ask <em>"What did we refund in March?"</em> Under the answer, <strong>Sources (n)</strong>{" "}
        lists what the agent read to write it:
      </P>
      <UL>
        <li>
          a query cites each table it read by name (<C>refunds</C>), how many rows came back, and
          the SQL it ran, so you can check the <C>WHERE</C> clause yourself;
        </li>
        <li>a knowledge base passage cites its document and the collection it came from;</li>
        <li>a web result is a link you can open.</li>
      </UL>
      <P>
        When one answer drew on more than one kind, they are grouped under <em>Web</em>,{" "}
        <em>Knowledge base</em>, <em>Data</em>, <em>MCP</em> and <em>Tool</em>. This is the fastest
        honesty check available: if you asked a data question and the sources show a document rather
        than a table, the agent answered from prose it half-remembered instead of counting. No{" "}
        <strong>Sources</strong> box means nothing it read was cited: the model answered on its own,
        or a tool call failed. The trace in step 5 tells you which.
      </P>
      <H3 id="generate-a-document">Generate a document</H3>
      <P>
        The <strong>PPT</strong>, <strong>Word</strong> and <strong>Excel</strong> buttons under the
        composer turn a prompt plus your connected data into a real, editable Office file — a
        workbook with live formulas, a deck with native charts. Try{" "}
        <em>"build a one-page summary of the table as a deck"</em>. Details in{" "}
        <DocLink to="/docs/playground">Agent Chat</DocLink>.
      </P>

      <H2 id="step-5">5. Read the trace</H2>
      <P>
        The sources under an answer are what the agent says it read. The trace is what it actually
        did: the message it answered, each tool it called with the arguments it chose and what came
        back, the prompt the model was really given, and the tokens, time and cost. Check the
        refunds answer against it:
      </P>
      <Steps
        items={[
          {
            title: "Find the turn",
            body: (
              <>
                Open <strong>Observability → Monitoring → Traces</strong> and pick your agent under{" "}
                <strong>Source</strong>: Agent Chat records each turn under the agent that answered.
                The newest row is your question.
              </>
            ),
          },
          {
            title: "See how many calls it took",
            body: (
              <>
                A turn that used a tool has rows under it, indented and marked ↳: one for each call
                the model made while it was using tools. The turn's own row counts the whole turn,
                so its tokens and cost already include them.
              </>
            ),
          },
          {
            title: "Open it and read the tool calls",
            body: (
              <>
                Click the turn's row. Under <strong>Tool calls</strong>, <C>sql_query</C> shows the
                SQL the model wrote, then the first 400 characters of the rows it got back (marked{" "}
                <em>result</em>) or the error (marked <em>failed</em>). It should be the same SQL
                the answer's sources showed. <strong>Provenance</strong> lists the same read, with
                the table it went to.
              </>
            ),
          },
          {
            title: "Read what the model was told",
            body: (
              <>
                <strong>Request payload</strong> holds the system prompt as you wrote it and as it
                was resolved, with knowledge base passages and memory folded in. If you attached a
                collection, its passages are there under <C>=== SOURCES ===</C>, numbered as the
                answer cites them.
              </>
            ),
          },
        ]}
      />
      <P>
        If step 4 showed no <strong>Sources</strong> box, this is where you find out why. No{" "}
        <C>sql_query</C> call at all means the model never used it: check that the tool is switched
        on for this agent and that <C>refunds</C> is ticked under <strong>Allowed tables</strong>. A
        call marked <em>failed</em> shows the error the database returned, often a column the model
        guessed and the table doesn't have.
      </P>
      <Shot
        src="/docs-shots/quickstart/traces.png"
        alt="The Traces & Logs page: filters for source, model and time, and a table of AI calls with timestamp, source, model, latency, tokens in and out, status and cost"
        width={784}
        height={680}
        caption="Observability → Monitoring → Traces. One row per AI call; click a row for the resolved prompt, each tool call and its result."
      />
      <P>
        When an agent misbehaves, the answer is almost always visible here — a tool that returned an
        error the model then papered over, a retrieval that came back empty, a prompt that didn't
        contain what you assumed it did. Reading traces is the single most useful habit this
        platform teaches. See <DocLink to="/docs/debugging">Logs &amp; traces</DocLink>.
      </P>

      <H2 id="first-run-problems">If the first run doesn't work</H2>
      <P>Four failures account for most of them, and each looks like something else:</P>
      <Table
        headers={["What you see", "Usually", "Fix"]}
        rows={[
          [
            "Every message fails, or the model picker is empty",
            "No provider configured, or a key that was rejected",
            <>
              Step 0 above — check <C key="a">OPENROUTER_API_KEY</C> or your own credentials under{" "}
              <strong key="b">Integrations</strong>
            </>,
          ],
          [
            "It answers, but with no sources",
            "Nothing is attached, or nothing matched",
            "Confirm the collection is attached to THIS agent, and that its documents finished processing",
          ],
          [
            "It answers a data question from a document",
            <>
              <C key="c">sql_query</C> is off, or the table is not attached
            </>,
            "Enable the tool and attach the table; the sources under the answer tell you which happened",
          ],
          [
            "A model you expected is missing",
            "A model rule limits this user or one of their groups, or the workspace denies every model no rule allows",
            <>
              <strong key="d">Admin → IAM → Access → Model access</strong> lists the rules; whether
              the default is allow or deny is under <strong key="e">Settings</strong>. See{" "}
              <DocLink key="f" to="/docs/iam">
                Access control
              </DocLink>
            </>,
          ],
        ]}
      />
      <Callout kind="info" title="Read the trace before changing anything">
        It is tempting to start rewriting the prompt. Open the run in{" "}
        <strong>Monitoring → Traces</strong> first: it shows whether retrieval returned nothing,
        whether a tool errored, and what the prompt actually contained. Most "the prompt is wrong"
        theories die there in about ten seconds.
      </Callout>

      <H2 id="where-next">Where to go next</H2>
      <UL>
        <li>
          Understand the vocabulary properly — <DocLink to="/docs/concepts">Core concepts</DocLink>.
        </li>
        <li>
          Chain several agents together — <DocLink to="/docs/swarms">Swarm Canvas</DocLink>.
        </li>
        <li>
          Put the agent on your own website — <DocLink to="/docs/embedding">Web embedding</DocLink>.
        </li>
        <li>
          Stop it leaking things it shouldn't —{" "}
          <DocLink to="/docs/guardrails">Guardrails &amp; PII</DocLink>.
        </li>
      </UL>

      <NextPrev current="/docs/quickstart" />
    </>
  );
}
