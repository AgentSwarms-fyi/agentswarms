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
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/playground")({
  head: () => ({
    meta: [
      { title: "Agent Chat — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "The AgentSwarms playground: chat with your agents, attach images and documents, watch citations and memory recall, and inspect the trace behind every message.",
      },
      { property: "og:title", content: "Agent Chat — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Chat with your agents, attach files, and inspect the trace behind every message.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/playground" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Agent Chat — AgentSwarms Documentation" },
      {
        name: "twitter:description",
        content: "Chat with your agents, attach files, and inspect the trace behind every message.",
      },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/playground" }],
  }),
  component: PlaygroundDoc,
});

function PlaygroundDoc() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Agent Chat"
        description="The playground at /playground is where you talk to agents directly. It looks like a chat app; the difference is that every message produces a trace you can inspect, and the agent runs with its full saved configuration — same tools, same guardrails, same memory as anywhere else on the platform."
      />

      <H2 id="playground-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            An agent to talk to. Your first visit seeds a few sample agents (see{" "}
            <a href="#skill-samples">Skill-sample agents</a>), so there is always one; your own are
            made in <DocLink to="/docs/agents">Agent Builder</DocLink>.
          </>,
          <>
            A model the agent may use: its provider connected under{" "}
            <DocLink to="/docs/models">Models</DocLink>, or the platform&apos;s default model. When
            the agent&apos;s model cannot run for you (its provider is not connected for you, or
            your model rules do not allow it), the turn runs on the default model and its trace is
            marked <em>fallback</em>, naming the model and the reason.
          </>,
          <>
            For answers with sources, a knowledge base attached to the agent; for document
            generation, the document service running (the <strong>Deep</strong> option greys out
            when it is not).
          </>,
        ]}
      />

      <H2 id="chatting">Chatting with an agent</H2>
      <P>
        Pick an agent from the selector and the conversation runs against its saved configuration:
        provider, model, temperature and reply length, system prompt, knowledge bases, skills,
        tools, guardrails, and memory. Conversations are persisted, so you can leave and pick a
        thread back up later. If your agents cannot be read, the page says so and offers{" "}
        <em>Try again</em>, rather than asking you to pick from an empty selector. The same goes for
        a conversation that cannot be started: the message box needs one, so the empty chat gives
        the reason and a <em>Try again</em> instead of inviting a message it cannot take.
      </P>
      <UL>
        <li>
          <strong>Attachments</strong> — add images or documents to a message. A document&apos;s
          text is added to the conversation; an image goes to a model that reads images, or to an
          image model to edit it. What each may be is under <em>Attach</em> below.
        </li>
        <li>
          <strong>Citations</strong> — when the agent answers from a knowledge base, the message
          carries the source chunks it used, so grounded answers are visibly grounded.
        </li>
        <li>
          <strong>Memory chip</strong> — when long-term memory is enabled and the agent recalled
          something for the turn, the reply shows how many memory items it recalled, with{" "}
          <em>+ summary</em> when the conversation&apos;s rolling summary was used too; select the
          chip to see each item. You see exactly what the agent &quot;remembered&quot; rather than
          guessing. It is shown on the latest reply only and is not kept with the message, so it is
          gone after a reload.
        </li>
        <li>
          <strong>Guardrail notes</strong> — when the agent&apos;s{" "}
          <DocLink to="/docs/agents/guardrails">guardrails</DocLink> redact something from an
          answer, or its citation or hallucination check has a doubt, a line starting{" "}
          <em>Guardrail:</em> says so under the answer, and is kept with the conversation. With a
          check on that can change the answer, the answer appears in one piece once it has been
          checked, rather than word by word.
        </li>
        <li>
          <strong>Fallback override</strong> — if the provider rate-limits the model or runs out of
          credits, the playground offers a fallback model picker; your choice sticks for the rest of
          the session and is shown explicitly. A refusal from the platform itself (your monthly
          budget, your administrator&apos;s model rules, a conversation too large to send, the
          agent&apos;s own guardrails) is shown in its own words instead: another model would be
          refused the same way.
        </li>
      </UL>
      <P>
        Every message and every conversation&apos;s title is stored encrypted under your own key,
        with nothing to set up: erasing that key, or a customer key over it being destroyed or
        revoked, leaves them unreadable. A message stored under a key that is gone does not stop the
        conversation loading; its bubble says <em>This message cannot be read</em> and why. So is
        what the trace behind a message keeps of what was said (below). See{" "}
        <DocLink to="/docs/keys">Keys &amp; encryption</DocLink>.
      </P>

      <H2 id="traces">The trace behind every message</H2>
      <P>
        Every answer from the agent carries a trace ID, and the inspector panel opens the full
        execution record for it: the resolved prompt, tool calls with their arguments and results,
        tokens, cost, and latency. (An answer from <a href="#visual-bi">Visual BI</a> is not the
        agent&apos;s and has no trace ID; its steps are recorded separately.) This is the
        playground's real purpose — the fastest loop from "I changed something in my agent" to "I
        can see exactly what that change did". The same traces are queryable later from{" "}
        <DocLink to="/docs/debugging">Logs &amp; traces</DocLink>. The Trace tab says{" "}
        <em>Trace not recorded</em> only when it read the table and found no row; when the read
        itself fails it says <em>Trace not read</em>, names the error and offers <em>Try again</em>.
      </P>

      <H2 id="skill-samples">Skill-sample agents</H2>
      <P>
        The first time you open the playground, a small set of sample agents built around{" "}
        <DocLink to="/docs/skills">skills</DocLink> is seeded into your workspace, with a short tour
        overlay that demonstrates how attached skills change an agent's behaviour. They are ordinary
        agents in your library afterwards — edit or delete them freely.
      </P>

      <Note>
        Treat the playground as your default debugging surface: reproduce the problem in a chat,
        open the trace for the bad message, and read what the model actually saw and decided. Most
        "the agent is broken" reports dissolve at that step.
      </Note>

      <H2 id="composer">Composer controls — every button</H2>
      <Shot
        src="/docs-shots/playground/composer.png"
        alt="Agent Chat with the Predictive Analyst agent chosen: three starter questions, then the composer with Attach, Tools, Visual BI, Sample or Full data, Browser fast or Deep slow, PPT, Word and Excel"
        width={543}
        height={706}
        caption="Build → Agent Chat. The agent picker at the top, starters for a new chat, and every composer control under the box."
      />
      <Table
        headers={["Control", "What it does"]}
        rows={[
          [
            "Attach",
            "Attach images (PNG, JPEG, WebP, GIF) or documents (PDF, Word .docx, text, Markdown, JSON, CSV) to the turn; an old Word .doc is refused, so save it as .docx first. A document's text is included in the prompt up to its first 12,000 characters: a longer one says so on its chip, and the model is told the rest was not sent. An image is made smaller before it is attached (its longer edge to 1,568 pixels, as a JPEG) unless it is small already, and its chip says so; one still over about 730 KB is refused, naming the file. Every image attached so far is sent again with each turn, so a chat carries up to 20 images and 4.3 MB of them; past that, start a new chat. An image is sent to the chat's model when that model reads images; an image model gets it to edit. See Images and the model below. A summary is saved with the message so the history stays readable.",
          ],
          [
            "Tools",
            "Switch on tools for this chat only: web search, read a web page, calculator, date and time, weather, and diagrams drawn in the chat. To give the agent a tool for good, use its Tools tab in the Agent Builder.",
          ],
          [
            "Visual BI",
            <>
              Answer a data question with a chart and a sentence written from your datasets. With it
              on, a question your datasets can answer is answered by the BI analyst{" "}
              <em key="i">instead of</em> the agent; anything else (a question about a document, an
              attachment, small talk) still goes to the agent. Seeded from the agent&apos;s{" "}
              <strong key="vb">Visual BI answers</strong> setting and toggleable per chat. See{" "}
              <a key="w" href="#visual-bi">
                Who answers with Visual BI on
              </a>
              . Ask for more than one — &ldquo;show me 3 charts of sales&rdquo;, &ldquo;a couple of
              visuals&rdquo;, &ldquo;charts for revenue, cost and headcount&rdquo; — and the
              question is split into one analytical question per visual (up to 4). A plain request
              still produces one chart and costs exactly what it did before. Each chart is chosen
              from{" "}
              <DocLink key="v" to="/docs/bi/building#generate-every-visual">
                every visual the BI builder offers
              </DocLink>{" "}
              — a pareto, a calendar, a map of US states, a pivot with several measures — and you
              can ask for one by name (&ldquo;daily rides as a calendar&rdquo;). Asking for several
              by name in one message (&ldquo;sales by region as a nightingale rose, sales by
              industry as a treemap&rdquo;) gives each question the visual named for it.
            </>,
          ],
          [
            "PPT / Word / Excel",
            <>
              Generate a real, editable Office file from a prompt. See{" "}
              <a key="d" href="#docgen">
                Generating documents
              </a>
              .
            </>,
          ],
          [
            "Sample / Full data",
            <>
              How many rows reach an Excel workbook and a Visual BI chart.{" "}
              <strong key="s">Sample</strong>: up to 100 rows in each data sheet of a workbook, and
              a chart&apos;s rows up to the dashboards&apos; snapshot cap (500 unless{" "}
              <C key="c">PUBLIC_BI_SNAPSHOT_ROWS_CAP</C> says otherwise).{" "}
              <strong key="f">Full data</strong>: up to 100,000 rows a sheet, and 50,000 for a
              chart, or the snapshot cap when that is higher. PowerPoint and Word decks are planned
              from the same table samples either way.
            </>,
          ],
          [
            "Browser · fast / Deep · slow",
            <>
              Where a generated file is built: in your browser at once, or by the document renderer
              with a review pass. Deep is greyed out, with the reason on hover, when the renderer
              cannot be reached. See{" "}
              <a key="m" href="#docgen-modes">
                Browser vs Deep
              </a>
              .
            </>,
          ],
          [
            "Using a different model",
            "When a model fails, the chat offers others to retry the turn with. The one you pick is used for the rest of the session and shows as a chip, Using and the model's name, in the chat's header; pressing the chip goes back to the agent's own model.",
          ],
          ["Stop generating", "Cancels the in-flight turn."],
          ["Regenerate", "Re-runs the last turn."],
          [
            "Edit & resend",
            "Rewrite your message, or leave it as it is, and rerun from that point. Files attached to it are sent again.",
          ],
          [
            "A turn that failed",
            "The reason stays in the chat under your message, whether a guardrail refused it or the provider failed, with Edit message and Send again.",
          ],
          [
            "Inspector",
            "Live thinking, tool calls, and the full request/response for the last turn. A tool call shows its arguments and a result preview; the ML tools show their result as a person reads it — a prediction table (key columns first, model and version, keys not found, where the features came from) or the model list — and an error as the error.",
          ],
        ]}
      />

      <H3 id="composer-images">Images and the model</H3>
      <P>
        An attached image is sent to the chat&apos;s model only when that model reads images, named
        (<C>[Attached image: harbour.jpg]</C>) so its answer can say which picture it means. Which
        models do: for OpenRouter, its own model list says; for the other providers, the
        model&apos;s name does (GPT-4o and later, Claude 3 and later, Gemini 1.5 and later, Grok 4,
        Llama 4, Qwen VL, and Ollama&apos;s LLaVA, Gemma 3 and other vision models).
      </P>
      <P>
        A model that does not read images, or one this app cannot tell about, is not sent them: a
        model sent an image it cannot read fails the whole turn. It is told instead that an image
        was there and why it was not sent, so it can say so, and the chat shows{" "}
        <em>The images were not sent to the model</em> with the reason. To ask about an image, chat
        with an agent whose model reads images, or change the agent&apos;s model in{" "}
        <DocLink to="/docs/agents">Agent Builder</DocLink>.
      </P>
      <Table
        headers={["Provider", "Sent images"]}
        rows={[
          [
            "OpenAI, OpenRouter, Anthropic, Gemini, Grok, Groq, Ollama, NVIDIA, Qwen",
            "Yes, for a model that reads them",
          ],
          [
            "AWS Bedrock, Google Vertex AI, Azure OpenAI, OCI Generative AI, Claude Platform on AWS, vLLM",
            "No: their requests are built from text, and the model is told an image was there",
          ],
        ]}
      />

      <H3 id="composer-tools">Tools for this chat</H3>
      <P>
        <strong>Tools</strong> opens a list of six tools you can switch on for the conversation you
        are in, without changing the agent. Each one works with nothing to set up. The button shows
        how many you have added; to give the agent a tool in every chat, switch it on in the
        agent&apos;s <DocLink to="/docs/agents/tools">Tools tab</DocLink> instead.
      </P>
      <FieldList
        items={[
          {
            name: "Web search",
            body: "Searches the live web and cites what it found. It uses the web search connected under Integrations → Web search, and with none, a free search that returns short instant answers rather than full results.",
          },
          {
            name: "Read a web page",
            body: (
              <>
                Reads one page the model names, as clean text. With no page reader connected, a
                built-in reader is used: it does not run JavaScript, so a page that builds its text
                in the browser comes back nearly empty, and the result says so rather than passing
                it off as the page.
              </>
            ),
            limits: "The first 12,000 characters of the page; 20 seconds for the built-in reader.",
          },
          { name: "Calculator", body: "Exact arithmetic, rather than a number the model guesses." },
          {
            name: "Date & time",
            body: "The date and time now, in the time zone you ask about (UTC when none is named), and conversions between time zones.",
          },
          { name: "Weather", body: "Current conditions and a 3-day forecast for any place." },
          {
            name: "Diagrams",
            body: (
              <>
                Ask for a flowchart, sequence, architecture, state or timeline diagram and it is
                drawn in the answer, with buttons to copy its source and download it as SVG or PNG
                (on a solid background, so it pastes cleanly). A diagram that cannot be drawn shows
                its source and the reason instead. Unlike the others, it is not a tool the model
                calls: switching it on asks the model to answer diagram questions with one.
              </>
            ),
          },
        ]}
      />
      <UL>
        <li>
          <strong>On for this agent</strong> next to a tool means the agent already has it in every
          chat; its switch stays on and cannot be turned off here. It is not counted on the button.
        </li>
        <li>
          Your picks belong to the conversation: switch to another and back and they are still on.
          They live only in this page, so reloading it, or opening the chat in another tab, starts
          with none.
        </li>
        <li>
          Only these six can be added for a chat. Tools that read your data (knowledge bases, SQL,
          metrics, memory) or reach other systems (MCP servers, workflows) need settings on the
          agent, such as which tables it may read, so they are switched on there.
        </li>
      </UL>

      <H2 id="sources">Sources under an answer</H2>
      <P>
        Every answer lists what it actually drew on, grouped by kind — web links, knowledge base
        documents, the tables a query read, an MCP tool, or any other tool. Several kinds appear
        together when the answer genuinely used several.
      </P>
      <Callout kind="why">
        Knowledge base documents are retrieved <em>before</em> the model runs, so their presence
        proves nothing about whether the answer used them. They are listed only when the answer
        cites them by number, or when nothing else grounded it — which is why a web-search answer
        shows links rather than a tail of unrelated documents. Reading this panel is the fastest
        honesty check available: ask a data question and if the sources show a document rather than
        a table, the agent answered from prose it half-remembered instead of counting.
      </Callout>

      <H2 id="clarifying-questions">Clarifying questions</H2>
      <P>
        An agent in Agent Chat may stop and ask you one question before it does the work: when your
        request could reasonably mean different things and the answer would change what it produces,
        or before work that is costly or hard to undo. It does not ask what the conversation, its
        memory, its knowledge base or its tools can tell it. When a question is not worth asking, it
        does the work on the most reasonable reading and says in a sentence what it assumed.
      </P>
      <P>The question comes on a card in the agent&apos;s reply, and you answer it there:</P>
      <Shot
        src="/docs-shots/playground/clarifying-question.png"
        alt="Asked to prepare next year's budget, the agent asks which department's budget it should prepare, with the answers Marketing, Sales, Operations and HR, a box to answer in your own words, the assumption it would otherwise make (the Marketing department) and a Go with this assumption button"
        width={544}
        height={326}
        caption="A question on its card: pick an answer, write your own, or let the agent go ahead."
      />
      <FieldList
        items={[
          {
            name: "Suggested answers",
            body: "Two to four short answers the agent offers. Selecting one sends it as your next message, word for word.",
          },
          {
            name: "Or answer in your own words",
            body: "Type an answer and press Enter or Answer. It is sent as your next message, as typed. Whatever you were writing in the composer stays there.",
          },
          {
            name: "Go with this assumption",
            body: "Sends “Go ahead with your assumption:” followed by the assumption the card shows under Otherwise it will assume, so the agent works on the reading it proposed.",
          },
        ]}
      />
      <P>
        You can also leave the card and type something else in the composer: the agent reads
        whatever you send next. On the turn after a question it never asks another; it acts on your
        reply and says what it assumed for anything still open. Once the conversation has moved on,
        the card stays as a record: its buttons are put away, the answer you picked is marked, and a
        go-ahead reads <em>You told it to go ahead and assume</em>.
      </P>
      <P>
        A conversation waiting on your answer is marked <strong>Waiting on you</strong> in the chat
        list until you reply, after a reload too. The card is saved with the message, so it comes
        back with the conversation; deleting the question clears the mark.
      </P>
      <Callout kind="info" title="Where agents ask, and where they never do">
        Only Agent Chat offers the question: it is the one place a person reads the reply and can
        answer it. Scheduled runs, swarm steps, the API, Slack, Teams and embeds of the agent never
        ask, whatever the agent&apos;s setting; there the agent works on its own reading. To stop
        one agent asking in Agent Chat too, turn off{" "}
        <DocLink to="/docs/agents/general-and-model" hash="model">
          Clarifying questions
        </DocLink>{" "}
        on its Model tab; it then answers as it always has.
      </Callout>
      <UL>
        <li>
          The question is a tool call, <C>ask_user</C>, so it needs a provider and model that can
          call tools. With one that cannot, the agent answers without asking. An agent with no other
          tools still streams its answer as it is written.
        </li>
        <li>
          The Inspector&apos;s Tools tab and the message&apos;s trace show the call, with the
          question, its suggested answers and the assumption. A question the agent got wrong (one
          suggested answer, say) is refused and goes back to it, and the agent asks properly or
          answers instead.
        </li>
        <li>
          Some models, small ones especially, write the question into their reply instead of asking
          it on the card. A short reply that reads as a question is read once more by the same model
          for its question, answers and assumption, and the card is shown in its place; that reading
          is one small extra call, listed in Usage as <em>Chat: question card</em>. A reply that
          does any of the work is left as written.
        </li>
        <li>
          An output guardrail that changes or flags the reply wins: the reply is shown as its
          guarded text, without the card.
        </li>
        <li>
          On a self-hosted install the chat list&apos;s mark needs the database migration that adds
          it (<C>20261230000000_conversation_waiting_on_user</C>). Until it is applied, questions
          work and no chat is marked.
        </li>
      </UL>

      <H2 id="visual-bi">Who answers with Visual BI on</H2>
      <P>
        In Agent Chat, Visual BI does not add a chart to the agent&apos;s answer: it answers in the
        agent&apos;s place. The BI analyst, the same plan, SQL and chart steps as the{" "}
        <DocLink to="/docs/bi/analyst">AI analyst</DocLink>, is shown your datasets (your uploads,
        the samples, and datasets shared with you), writes one query, runs it in your browser and
        writes a sentence from the rows that came back. When that gives nothing (no dataset fits,
        the query reads no table, no rows come back), the agent answers after all, and is told that
        a chart could not be drawn.
      </P>
      <Table
        headers={["For a Visual BI answer", "What holds"]}
        rows={[
          [
            "The agent's prompt, tools and knowledge",
            "Not used. The analyst has its own instructions. A question about a document or an attachment goes to the agent.",
          ],
          [
            "The agent's Allowed tables",
            "The analyst is shown only the datasets the agent's SQL pick allows: every one when nothing is picked, none when only a connection is. Visual BI reads datasets, never a warehouse connection.",
          ],
          [
            "The agent's guardrails",
            "Applied, as to an agent answer. A question the agent refuses (a restricted topic, personal data its setting blocks) goes to the agent, which refuses it in its own words. Personal data the agent removes before the model is removed before the analyst's model sees it. The sentence, and the labels on the chart, are masked or withheld as the agent's answer would be, with a Guardrail: line saying so.",
          ],
          ["Model", "The chat's model: the agent's, or the one you switched to."],
          [
            "Sources",
            "The table it read and the SELECT it ran, as for the agent's own SQL query. No knowledge-base documents.",
          ],
          [
            "Trace",
            "No agent turn, so the inspector's Trace tab says Answered by Visual BI. The analyst's model calls are on Monitoring's Traces tab, one row per step, named for the step: BI Agent: Plan, SQL, Chart and Narrative, with BI Agent: Question first for a follow-up.",
          ],
        ]}
      />
      <P>
        A follow-up such as <em>now as a pie chart</em> has no subject of its own, so it is first
        rewritten from the last few turns into a question that stands alone, keeping the chart you
        asked for.
      </P>

      <H2 id="chart-answer">Tutorial: ask for a chart, and see who answered</H2>
      <P>
        The same question can be answered two ways in Agent Chat: by the agent, using its tools, or
        with <strong>Visual BI</strong> on, by the BI analyst in its place. In this tutorial you ask
        it both ways, read the inspector to tell which one answered, count what each cost, and then
        watch the agent&apos;s guardrail and table pick hold for the chart too.
      </P>
      <Prereqs
        items={[
          <>
            The <C>saas_sales</C> sample, which every workspace has (the Data Catalog lists it with
            a <em>sample</em> badge). Its sales by region come to EMEA 1,043,887.01, AMER 837,850.60
            and APJ 415,464.24, so you can check every answer below against them.
          </>,
          <>
            A chat model. The run quoted here used <C>openai/gpt-4o-mini</C> through OpenRouter; the
            whole tutorial cost under a cent.
          </>,
        ]}
      />
      <Steps
        items={[
          {
            title: "Make an agent that can read one table",
            body: (
              <>
                In <strong>Agent Builder</strong>, select <strong>New agent</strong>. Name it{" "}
                <C>Sales helper</C>, and give it this system prompt:
                <Code lang="System prompt">{`Answer questions about sales by querying the saas_sales table with sql_query. State each figure.`}</Code>
                <p className="mt-3">
                  On the <strong>Tools</strong> tab, turn on <strong>SQL query</strong> and, under{" "}
                  <strong>Allowed tables</strong>, tick <C>saas_sales</C>. The line under the lists
                  reads <em>The agent will only see 1 table, and no connection.</em> On the{" "}
                  <strong>Model</strong> tab, leave <strong>Visual BI answers</strong> off: it is
                  only where the chat&apos;s <strong>Visual BI</strong> button starts, and you will
                  press that button yourself. Press <strong>Create agent</strong>; the toast says{" "}
                  <em>Agent created</em>.
                </p>
              </>
            ),
          },
          {
            title: "Ask the agent",
            body: (
              <>
                Select <strong>Chat</strong> on the new agent and ask:
                <Code lang="Message">{`Total sales by region in saas_sales`}</Code>
                <p className="mt-3">
                  In the run quoted here the agent listed EMEA $1,043,887.01, AMER $837,850.60 and
                  APJ $415,464.24, every figure to the cent as its prompt asked, with one source:{" "}
                  <em>saas_sales · 3 rows</em> and the query it ran:
                </p>
                <Code lang="SQL">{`SELECT Region, SUM(Sales) AS Total_Sales FROM saas_sales GROUP BY Region`}</Code>
                <p className="mt-3">
                  Open <strong>Inspector</strong>. The <strong>Request</strong> tab shows{" "}
                  <em>POST /api/chat</em> with status 200 and the agent&apos;s system prompt in the
                  body; <strong>Tools</strong> shows one <C>sql_query</C> call; and{" "}
                  <strong>Trace</strong> shows the turn: 1,238 tokens in, 87 out, $0.00024,{" "}
                  <em>
                    The whole turn: the answer and the 2 calls to the model it made while using
                    tools.
                  </em>
                </p>
              </>
            ),
          },
          {
            title: "Ask again with Visual BI on",
            body: (
              <>
                Select <strong>New chat</strong>, press <strong>Visual BI</strong> under the message
                box (it fills in when on), and ask for a chart:
                <Code lang="Message">{`Total sales by region in saas_sales as a bar chart`}</Code>
                <p className="mt-3">
                  The answer is a bar chart over a sentence:{" "}
                  <em>
                    Total sales across all regions reached approximately $2.3M, with an average of
                    about $766k per region. EMEA led with the highest sales at around $1.0M, while
                    APJ had the lowest at approximately $415k.
                  </em>{" "}
                  The figures are right, but rounded, though the agent&apos;s prompt says to state
                  each figure: the agent did not write this. The inspector says so. The{" "}
                  <strong>Request</strong> tab is headed <em>Visual BI · no /api/chat call</em> and
                  shows what Visual BI was asked:
                </p>
                <Code lang="Request tab">{`{
  "answeredBy": "Visual BI",
  "question": "Total sales by region in saas_sales as a bar chart",
  "model": "openrouter::openai/gpt-4o-mini",
  "rows": "sample",
  "datasets": ["saas_sales"],
  "connections": []
}`}</Code>
                <p className="mt-3">
                  <C>datasets</C> and <C>connections</C> are the agent&apos;s pick: the analyst was
                  shown <C>saas_sales</C> and no warehouse connection. <C>rows</C> is the{" "}
                  <strong>Sample</strong> / <strong>Full data</strong> switch beside the button. The{" "}
                  <strong>Trace</strong> tab reads <em>Answered by Visual BI</em>: there was no
                  agent turn to trace.
                </p>
              </>
            ),
          },
          {
            title: "Count the steps in Traces",
            body: (
              <>
                Open <strong>Observability</strong>, then <strong>Monitoring</strong>, then the{" "}
                <strong>Traces</strong> tab. The chart answer is four rows, one per model call, and
                the <strong>Source</strong> column names the step each one was:
                <Shot
                  src="/docs-shots/playground/traces-bi-steps.png"
                  width={800}
                  height={447}
                  alt="Traces & Logs listing four rows, newest first: BI Agent: Narrative (282/57 tokens), BI Agent: Chart (1957/23), BI Agent: SQL (1326/32) and BI Agent: Plan (701/59), all openai/gpt-4o-mini, all ok."
                  caption="One question, four model calls. Chart and Narrative share a timestamp: they are written side by side."
                />
                <Table
                  headers={["Source", "What the step decides", "Tokens in / out"]}
                  rows={[
                    ["BI Agent: Plan", "Which dataset, which columns", "701 / 59"],
                    ["BI Agent: SQL", "The query, run afterwards in your browser", "1,326 / 32"],
                    ["BI Agent: Chart", "The chart type and what goes on each axis", "1,957 / 23"],
                    ["BI Agent: Narrative", "The sentence over the chart", "282 / 57"],
                  ]}
                />
                <p className="mt-3">
                  To see only one step across all your questions, pick it under{" "}
                  <strong>All sources</strong>; every SQL step, say, shows how large the prompt that
                  writes the query is. Rows written before the steps were named (in an earlier
                  release) stay <em>BI Agent: Generic</em>.
                </p>
                <p className="mt-3">
                  About 4,300 tokens in all, three times the agent&apos;s turn. The plan step
                  describes to the model every dataset the analyst may read, so the pick is also
                  what keeps this small: before Visual BI kept to an agent&apos;s pick, the same
                  kind of question was described every dataset in the workspace, and three of these
                  rows came to about 39,600 tokens.
                </p>
              </>
            ),
          },
          {
            title: "Ask a follow-up",
            body: (
              <>
                In the same chat, ask:
                <Code lang="Message">{`Now show it as a pie chart`}</Code>
                <Shot
                  src="/docs-shots/playground/visual-bi-pie.png"
                  width={543}
                  height={696}
                  alt="Agent Chat with the Sales helper agent: the follow-up 'Now show it as a pie chart', the answer's sentence, one source (saas_sales, 3 rows, with its SELECT) and a pie chart titled 'Total sales by region in saas_sales as a pie chart'."
                  caption="The follow-up has no subject of its own; the chart's title shows the question Visual BI actually answered."
                />
                <p className="mt-3">
                  The pie is titled <em>Total sales by region in saas_sales as a pie chart</em>.
                  Visual BI first rewrote the follow-up into that question from the turns before it:
                  a fifth row in Traces, <em>BI Agent: Question</em>, 223 tokens in, ahead of the
                  same four steps.
                </p>
              </>
            ),
          },
          {
            title: "Give the agent a guardrail, and ask with an address in the question",
            body: (
              <>
                In <strong>Agent Builder</strong>, select <strong>Edit</strong> on Sales helper. On
                the <strong>Guardrails</strong> tab, set <strong>Personal data (PII)</strong> to{" "}
                <strong>Block the turn</strong> (<strong>Applies to</strong> stays{" "}
                <em>Prompts and answers</em>) and press <strong>Update agent</strong>. The card now
                says <em>Guarded</em>.
                <p className="mt-3">
                  Back in Agent Chat, select <strong>New chat</strong> and press{" "}
                  <strong>Visual BI</strong> again: the button starts from the agent&apos;s setting
                  each time you open the chat or pick the agent. Ask:
                </p>
                <Code lang="Message">{`Total sales by region in saas_sales as a bar chart, for jane.doe@example.com`}</Code>
                <p className="mt-3">
                  In 2.4 seconds the chat says, under the message,{" "}
                  <em>
                    Your message looks like it contains personal or sensitive data (email). This
                    agent is configured not to send that to the model — remove it and try again.
                  </em>{" "}
                  The Request tab shows <em>POST /api/chat</em>, <em>ERROR</em>, code{" "}
                  <C>GUARDRAIL_INPUT_BLOCKED</C>, and Traces one row: Sales helper, error, 0 tokens.
                  There is no <em>BI Agent</em> row. Visual BI checks the question against the
                  agent&apos;s guardrails before its first model call and, when they refuse it,
                  hands the turn to the agent, which refuses it in its own words. With{" "}
                  <strong>Redact</strong> instead of Block, the analyst would be asked the question
                  with the address masked, and the chart&apos;s labels masked too.
                </p>
              </>
            ),
          },
          {
            title: "See what a pick leaves out",
            body: (
              <>
                Pick the <strong>Orders analyst</strong> from the{" "}
                <DocLink to="/docs/debugging" hash="follow-an-answer">
                  Logs &amp; traces tutorial
                </DocLink>
                : its SQL pick is the <C>Lakehouse</C> connection and no uploaded table. Turn on
                Visual BI and ask for the <C>saas_sales</C> bar chart again. The question names a
                dataset the pick leaves out, so Visual BI stands aside rather than chart some other
                table, and the Request tab shows <em>POST /api/chat</em>: the agent answers with its
                own tools, told that no chart was drawn. In the run quoted here it ended{" "}
                <em>A chart could not be generated for this one.</em>
                <p className="mt-3">
                  In the run quoted here the lakehouse also held a table of revenue by region, and
                  the agent totalled that instead (APAC 123,376.12 and three more rows) while its
                  sentence said the figures came <em>from the saas_sales dataset</em>. Its source
                  said <em>Warehouse query</em>. The sentence is the model&apos;s; the Sources are
                  what was read.
                </p>
              </>
            ),
          },
          {
            title: "Chart a table from the agent's connection",
            body: (
              <>
                Still with the Orders analyst, start a new chat, turn on Visual BI and ask about a
                table its connection holds:
                <Code lang="Message">{`Show revenue by region from analytics.revenue_facts as a bar chart`}</Code>
                <p className="mt-3">
                  With no uploaded table in the pick, Visual BI answers from the connection: the
                  Request tab reads <em>Visual BI · no /api/chat call</em>, with{" "}
                  <C>&quot;datasets&quot;: []</C> and{" "}
                  <C>&quot;connections&quot;: [&quot;Lakehouse&quot;]</C>. In the run quoted here
                  the source was <em>analytics.revenue_facts · 4 rows</em>, under a bar chart of
                  APAC, AMER, EMEA and (unknown), with this query:
                </p>
                <Code lang="SQL">{`SELECT region, SUM(net_usd) AS net_revenue FROM analytics.revenue_facts WHERE status = 'paid' GROUP BY region ORDER BY net_revenue DESC`}</Code>
                <p className="mt-3">
                  The question named its table, so before planning Visual BI read up to 1,000 of its
                  rows to learn the values of its text columns, the way an upload&apos;s columns
                  list theirs: <C>status</C> held only <C>paid</C>. Without that, the first run of
                  this fix filtered on <C>status = &apos;completed&apos;</C>, a value the model
                  guessed, got no rows, and stood aside. Only the built-in lakehouse and database
                  servers you run yourself are read this way; a warehouse billed by what a query
                  scans never is.
                </p>
              </>
            ),
          },
        ]}
      />
      <Note>
        Done with <strong>Sales helper</strong>? On its card in Agent Builder, open{" "}
        <strong>More actions</strong> and choose <strong>Delete</strong>. It moves to the trash,
        from where it can be restored.
      </Note>

      <H2 id="docgen">Generating documents</H2>
      <Table
        headers={["Phase", "What is happening"]}
        rows={[
          [
            "gathering",
            "Collecting knowledge excerpts, table schemas and samples, the recent conversation, and — if the prompt points at the internet — live web research.",
          ],
          ["planning", "An LLM produces a typed plan for the document."],
          ["building", "The plan is filled with real numbers and rendered into a file."],
        ]}
      />
      <H3 id="docgen-modes">Browser vs Deep</H3>
      <Table
        headers={["", "Browser · fast", "Deep · slow"]}
        rows={[
          ["Renders", "In your browser", "Server-side, native Office toolchains"],
          ["Deck size", "16–22 slides", "24–30 slides"],
          ["Diagram variety", "≥8 kinds", "All 14 kinds, none more than twice"],
          ["Extras", "—", "Contents page; a deck's slides reviewed by a vision model"],
          [
            "Needs",
            "Nothing",
            <>
              The docgen service running — see{" "}
              <DocLink key="s" to="/docs/self-hosting">
                Install &amp; deploy
              </DocLink>
            </>,
          ],
        ]}
      />
      <Callout kind="warn" title="Deep greys out when it cannot run">
        If the renderer is unreachable, Deep would silently fall back to the browser build and
        produce a file identical to Fast. The composer probes for the service and disables Deep with
        the reason instead, so "Deep did nothing" is visible up front rather than after a
        generation.
      </Callout>
      <P>
        In Deep mode a deck is rendered, and a vision model looks at the slides for text that
        overflows or is cut off, unreadable contrast, or an empty visual. It may only shorten a
        title, trim bullets or drop a visual. On a slide where the visual is all there is, it can
        drop it only if the slide&apos;s notes can take its place. The deck is then rendered again
        with those fixes. The review runs as you, on the chat&apos;s model or else the instance
        default, within your model rules and budget. It appears in{" "}
        <strong>Monitoring → Traces</strong> as <C>Deck review</C>, and a notice says what it did.
        If it cannot run, the notice gives the reason and the deck is delivered as first rendered.
      </P>
      <P>
        The slides the review looks at are drawn by the renderer itself. Text is measured and
        wrapped the way PowerPoint wraps it, so text that runs past its box is drawn past it, where
        the model sees it. A box set to shrink its text is shown at the size PowerPoint opens it at,
        and that size is written into the file too, so the deck does not open with text spilling out
        until someone clicks into it. Charts, tables and pictures are drawn from the deck&apos;s own
        data. The first slide is also the deck&apos;s thumbnail; a report&apos;s thumbnail is drawn
        from the plan, and a workbook&apos;s from its first sheet, each formula worked out and each
        number shown as Excel&apos;s General format shows it.
      </P>
      <P>
        A Deep workbook stores each formula&apos;s result beside it, worked out by the same
        spreadsheet engine as <strong>Sheets</strong>, so a preview in mail or a file browser shows
        numbers rather than blank cells; Excel still recalculates every formula when it opens the
        file. A formula that engine cannot work out is left for the spreadsheet program to fill in.
        A Fast workbook leaves all results to the spreadsheet program, as before.
      </P>

      <H3 id="docgen-theme">Theme</H3>
      <P>
        Documents follow the AgentSwarms look unless you choose another: a deep-ink cover and
        section dividers, light slides, and the app&apos;s teal. The <strong>Theme</strong> button
        beside the document buttons changes it for every document you make in this browser, in Fast
        and Deep mode alike, until you change it again. The swatch on the button is the accent in
        use.
      </P>
      <Table
        headers={["Choice", "Options", "What it changes"]}
        rows={[
          [
            "Look",
            "AgentSwarms, Light, Dark",
            "A deck's cover, dividers and slides. AgentSwarms: deep-ink cover and dividers, light slides. Light: light throughout. Dark: dark throughout, with cards, tables, charts and shadows drawn for a dark slide.",
          ],
          [
            "Accent",
            "Teal, Blue, Purple, Rose, Amber, Green, or your colour",
            "The colour of a deck's spine, rules, key-insight bar and first chart series; a report's title, top-level headings and table headers; a workbook's header row. Your colour is six hex digits, like #1D4ED8.",
          ],
        ]}
      />
      <P>
        Reports and workbooks take the accent but keep white pages and grids whatever the look, so a
        report prints and a workbook reads as a spreadsheet. Accent text is darkened where it has to
        be to read at 4.5:1 on its background.
      </P>
      <P>
        Chart colours are not the accents in a row: the six side by side are too close to tell apart
        (teal and blue for anyone, green and rose for someone with colour blindness). Each accent
        has its own set of eight chart colours, led by the accent, checked for colour-blind and
        normal-vision separation on a white slide and on the Dark look&apos;s slide. A colour you
        type in takes the place of the nearest colour in the standard set.
      </P>

      <H3 id="docgen-insights">Words written from the figures</H3>
      <P>
        A deck is planned before any data is read: the plan says what each chart will show, not what
        it will find. Once the charts and scorecards hold your real figures, each data slide&apos;s
        title, bullets and key insight are written again from what the slide now shows: a title that
        states the finding (&ldquo;Enterprise drove 59% of revenue&rdquo;, not &ldquo;Revenue by
        segment&rdquo;), bullets that cite its figures, and what to conclude. The deck then opens
        with an executive summary of the findings, each with its number. This runs on the
        chat&apos;s model, as the rest of the deck does.
      </P>
      <P>
        Every number in the new words is checked against the slide&apos;s figures. It must be one of
        them, rounded as people round, or a total, a share, an average, a change from one point to
        the next or from first to last, or a comparison of two series. A round threshold beside a
        word like &ldquo;above&rdquo; or &ldquo;nearly&rdquo; passes when it is within the
        figures&apos; range. A bullet with a number that cannot be traced is left out, and the card
        says how many were. A title or key insight with one keeps the planner&apos;s wording. If
        this step cannot run, the planner&apos;s words stay and the card says why.
      </P>

      <H3 id="docgen-missing">When a figure cannot be read</H3>
      <P>
        A slide whose chart or scorecard could not be filled from your data keeps its text and says
        so where the figure would have been: <strong>FIGURE NOT AVAILABLE</strong>, then why (no
        rows, a question your datasets could not answer, or the model provider refusing the
        requests, for example for lack of credits). It never shows other data in its place, and a
        scorecard that could not be filled is left out rather than shown as dashes. A scorecard
        shows only figures read from your data, with no change (&ldquo;+12% vs prior year&rdquo;)
        beside them unless the data holds one.
      </P>
      <P>
        What could not be done stays on the document&apos;s card, under its Download button, as well
        as in a notice: which slides are missing their figures and why, statements left out, and the
        review&apos;s outcome. The card keeps it after a reload.
      </P>
      <P>
        A workbook is checked the same way before it is written. A summary sheet that points at
        another sheet&apos;s last row gets the row filled in, its totals row when it has one. A
        sheet whose query names a table that is not in your data is answered from your datasets by
        the BI analyst instead. A formula that still cannot be completed is left out, never shipped
        in a form Excel would offer to repair, and so is a computed column whose formula names a
        column the sheet does not have, which used to point at the first column instead. The card
        lists each change.
      </P>
      <P>
        A document reads what its agent may read, as the agent&apos;s charts do. A sheet or slide
        whose query names an uploaded dataset the agent&apos;s SQL pick leaves out is not run, and
        no other table stands in for it: the sheet says which dataset, and so does the card. An
        agent whose pick is a warehouse connection, like the Orders analyst on the Lakehouse, gets
        its sheets and charts from that connection, through the analyst Visual BI uses; the tables
        your prompt names narrow what it plans against.
      </P>
      <P>
        The finished file appears as a preview card with a thumbnail and a Download button, and is
        stored in a private bucket so Download still works after a reload — until the agent's chat
        retention window purges it. The app stores it encrypted under your own key (a customer key
        an admin assigned you covers it too) and opens it for you alone when you download it; if
        that key was erased, Download says so.
      </P>
      <H3 id="docgen-preview">Preview before you download</H3>
      <P>
        Click the card&apos;s picture or its name and the file opens over the chat, read in your
        browser from the same file Download saves. A deck scrolls slide after slide, with its text,
        shapes, pictures, charts and tables in the deck&apos;s own colours. A workbook shows one
        sheet at a time with its tabs along the bottom, each formula worked out and each value in
        its cell&apos;s number format. A Word report reads as a page, and a PDF scrolls page after
        page. A sheet shows its first 500 rows and 52 columns; Download has the rest. The preview
        has its own Download button.
      </P>

      <H2 id="slack">Answering in Slack</H2>
      <P>
        An agent can answer where the question is already being asked. Both ways in are configured
        under <strong>Integrations → Slack</strong>, and both run the agent as the workspace&apos;s
        owner — its prompt, tools, knowledge and guardrails, the owner&apos;s model rules and
        budgets, and a trace and an audit row per turn, exactly as in the app.
      </P>
      <UL>
        <li>
          <strong>Slash commands, routed per command.</strong> Point <C>/ask</C> at an AI Analyst
          and <C>/support</C> at an agent; the request URL is <C>/api/slack/command</C>. A command
          with no route falls back to the workspace&apos;s analyst, which is what every installation
          had before routing existed.
        </li>
        <li>
          <strong>@mentions and direct messages, answered in thread.</strong> Subscribe Event
          Subscriptions to <C>app_mention</C> and <C>message.im</C> at <C>/api/slack/events</C>, add
          the <C>chat:write</C> scope, and paste the Bot User OAuth Token into the workspace. An
          event carries no reply URL, so the answer goes back over Slack&apos;s Web API — which is
          the only reason a token is needed at all.
        </li>
      </UL>
      <Callout kind="why" title="Why the answer is not instant, and why that is fine">
        Slack errors if nothing replies within three seconds; a turn takes 30–95. Both endpoints
        acknowledge immediately and post the real answer afterwards. A retry that arrives while the
        first attempt is still thinking is acknowledged and dropped — answering it too would post
        the same answer three times.
      </Callout>

      <H2 id="image-playground">Image Playground</H2>
      <P>
        <strong>Experiment → Image Playground</strong> is the same idea for images: generate, edit
        or blend them with whatever image models your connected providers expose. Pick a provider,
        pick a model, write a prompt. Add up to <strong>four input images</strong> to edit one or
        blend several; each is made smaller before it is sent, as in Agent Chat (its longer edge to
        1,568 pixels, as a JPEG, unless it is small already), and one still over about 730 KB is
        refused, naming the file. <strong>Edit this</strong> on a result adds it as an input the
        same way. Results download straight from the result card.
      </P>
      <Callout kind="why" title="Every run is independent">
        There is no conversation history here, and that is the difference from Agent Chat rather
        than a missing feature. Each run sends your prompt and nothing else, so a result depends
        only on what you typed — which is what makes it useful for comparing prompts or models
        against each other. If you want the image to follow from a conversation, use{" "}
        <DocLink to="/docs/playground" hash="chatting">
          the agent chat above
        </DocLink>{" "}
        instead.
      </Callout>
      <P>
        The models offered come from your own provider connections, so the list reflects what you
        have set up in <DocLink to="/docs/integrations">Integrations</DocLink> — an empty picker
        means no connected provider exposes an image model, not that the feature is unavailable.
        Runs bill to that provider and appear in <DocLink to="/docs/analytics">Analytics</DocLink>{" "}
        like any other model call.
      </P>

      <NextPrev current="/docs/playground" />
    </>
  );
}
