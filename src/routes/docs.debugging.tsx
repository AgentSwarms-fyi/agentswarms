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

export const Route = createFileRoute("/docs/debugging")({
  head: () => ({
    meta: [
      { title: "Logs & traces — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Debugging on AgentSwarms: the traces table, per-run detail with prompt, tool calls, raw request/response payloads, tokens, cost, and latency.",
      },
      { property: "og:title", content: "Logs & traces — AgentSwarms Documentation" },
      {
        property: "og:description",
        content:
          "The traces table and per-run detail: prompt, tool calls, raw payloads, tokens, cost, latency.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/debugging" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Logs & traces — AgentSwarms Documentation" },
      {
        name: "twitter:description",
        content:
          "The traces table and per-run detail: prompt, tool calls, raw payloads, tokens, cost, latency.",
      },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/debugging" }],
  }),
  component: DebuggingDoc,
});

function DebuggingDoc() {
  return (
    <>
      <DocsHeader
        eyebrow="Govern & operate"
        title="Logs & traces"
        description="Every run on the platform — playground chats, swarm nodes, notebook calls — is recorded as a trace. Reading traces is the core debugging skill in agentic systems, and the one course environments almost never let you practice."
      />

      <Shot
        src="/docs-shots/debugging/traces.png"
        alt="Traces & Logs: a note that only the most recent 1,000 of 1,147 traces are loaded, the search, source, model and date filters, and the trace list with timestamp, source, model, latency, tokens in and out, status and cost"
        width={784}
        height={696}
        caption="Observability → Monitoring → Traces. Click a row for its full detail; narrow the date range when the note says not every trace is loaded."
      />

      <H2 id="debugging-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A signed-in account. The <strong>Traces</strong> tab of Monitoring shows your own calls;
            nothing needs turning on, because every model call is recorded as it happens.
          </>,
          <>
            At least one call to read: send a message in{" "}
            <DocLink to="/docs/playground">Agent Chat</DocLink>, or run a swarm. Swarm runs are
            listed under <strong>Monitoring → Swarm traces</strong> (see{" "}
            <a href="#swarm-traces">Swarm traces</a> below).
          </>,
        ]}
      />

      <H2 id="follow-an-answer">Tutorial: follow an answer to the rows it read</H2>
      <P>
        An answer that quotes a number is only as good as the read behind it. In this tutorial an
        agent totals the orders in <C>tutorial.orders</C>, and you follow its answer from the trace
        to the query it ran, the lakehouse snapshot it ran against, and back again after the table
        has changed. On the way you will meet the two questions anyone checking an old answer asks,
        and see why they get different replies.
      </P>
      <Prereqs
        items={[
          <>
            The table <C>tutorial.orders</C> from the{" "}
            <DocLink to="/docs/lakehouse" hash="first-table">
              Lakehouse tutorial
            </DocLink>
            : four orders, Acme twice (120.50 and 40), Globex once (75) and Initech once (310). That
            tutorial ends with Globex at 95; if yours still is, run{" "}
            <C>UPDATE tutorial.orders SET amount = 75 WHERE id = 2</C> on the Lakehouse page&apos;s{" "}
            <strong>Query</strong> tab first.
          </>,
          <>
            A connection to the lakehouse, which is how an agent reaches it. In{" "}
            <strong>Integrations → Data sources</strong>, find{" "}
            <strong>AgentSwarms Lakehouse (built-in)</strong> and press <strong>Connect</strong>.
            Change the <strong>Connection name</strong> from <C>My AgentSwarms</C> to{" "}
            <C>Lakehouse</C> (agents name the connection in their tool calls, so keep it short) and
            press <strong>Save &amp; test</strong>. It needs no credentials: its queries run under
            your own schema grants. It then sits under <strong>Your connections</strong> with status{" "}
            <C>OK</C>.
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
            title: "Make an agent that can read only the lakehouse",
            body: (
              <>
                In <strong>Agent Builder</strong>, select <strong>New agent</strong>. Name it{" "}
                <C>Orders analyst</C>, and give it this system prompt:
                <Code lang="System prompt">{`Answer questions about orders by querying the Lakehouse connection with warehouse_query. State each figure and the SQL that produced it.`}</Code>
                <p className="mt-3">
                  The <strong>Model</strong> tab can stay as it opens (OpenRouter,{" "}
                  <C>openai/gpt-4o-mini</C> in the run). On the <strong>Tools</strong> tab, turn on{" "}
                  <strong>SQL query</strong>. Two lists open under it,{" "}
                  <strong>Allowed tables</strong> (your uploaded tables) and{" "}
                  <strong>Allowed connections</strong> (your warehouses and the lakehouse), and a
                  line under them says what the agent will be able to read. With nothing ticked it
                  reads{" "}
                  <em>
                    No selection: the agent can query every table and every connection you can read.
                  </em>{" "}
                  Tick <strong>Lakehouse</strong> and it reads{" "}
                  <em>The agent will only see 1 connection, and no uploaded table.</em> One pick
                  covers both lists: ticking only a connection leaves the agent none of your
                  uploaded tables. Press <strong>Create agent</strong>; the toast says{" "}
                  <em>Agent created</em>.
                </p>
              </>
            ),
          },
          {
            title: "Ask it for the totals",
            body: (
              <>
                Select <strong>Chat</strong> on the new agent and ask:
                <Code lang="Message">{`What is the total order amount per customer in tutorial.orders?`}</Code>
                <p className="mt-3">
                  In the run quoted here the agent answered Acme 160.50, Initech 310.00 and Globex
                  75.00, quoted its SQL, and listed one source, <em>Warehouse query</em>. Open{" "}
                  <strong>Inspector</strong> and its <strong>Tools</strong> tab to see how it got
                  there: two <C>warehouse_query</C> calls on <C>Lakehouse</C>. The first guessed the
                  columns:
                </p>
                <Code lang="First call, and its result">{`SELECT customer_id, SUM(order_amount) AS total_order_amount
FROM tutorial.orders GROUP BY customer_id;

{"error": "Binder Error: Referenced column \\"customer_id\\" not found in FROM clause!
Candidate bindings: \\"customer\\", \\"ordered_on\\", \\"amount\\" ..."}`}</Code>
                <p className="mt-3">
                  The engine named the real columns, and the second call used them:
                </p>
                <Code lang="Second call">{`SELECT customer AS customer_id, SUM(amount) AS total_order_amount
FROM tutorial.orders GROUP BY customer;`}</Code>
                <p className="mt-3">
                  The first call is badged <em>error</em> and the second <em>ok</em>: the badge
                  follows what the result says, so a query the engine refused reads as failed though
                  the tool itself ran, and lists no source under the answer. The model was given the
                  error all the same, which is how it knew to try again. Your model may get the
                  columns right first time, or take a different route to the same three totals.
                </p>
              </>
            ),
          },
          {
            title: "Find the answer in Traces",
            body: (
              <>
                Open <strong>Observability</strong>, then <strong>Monitoring</strong>, then the{" "}
                <strong>Traces</strong> tab. The newest rows are the turn and the three model calls
                it made:
                <Table
                  headers={["Source", "Latency", "Tokens", "Cost"]}
                  rows={[
                    ["Orders analyst", "33.7s", "1484/189", "$0.00034"],
                    ["↳ Chat: tool-round", "2.5s", "387/39", "$0.000081"],
                    ["↳ Chat: tool-round", "1.5s", "491/39", "$0.000097"],
                    ["↳ Chat: tool-round", "1.7s", "606/111", "$0.00016"],
                  ]}
                />
                <p className="mt-3">
                  The turn row holds the whole turn: its tokens and cost are the sums of the rounds
                  under it (387 + 491 + 606 = 1,484 in). The rounds are the model choosing the first
                  call, choosing the second after the error, and writing the answer. Their latencies
                  add up to under 6 seconds of the turn&apos;s 33.7; the rest is the time the two
                  queries took, which only the turn row shows.
                </p>
              </>
            ),
          },
          {
            title: "Read where it came from",
            body: (
              <>
                Click the <strong>Orders analyst</strong> row. Under <strong>Provenance</strong> the
                run showed:
                <Code lang="Provenance">{`decision 6596a21f   chat turn   reproducible · snapshot 1013
1 model turn · 1 data read
warehouse.query    Lakehouse        via agent_tool
agent.chat (not a data read)        Orders analyst`}</Code>
                <p className="mt-3">
                  The <strong>decision</strong> is this answer&apos;s id; everything it read is
                  recorded against it. <strong>Snapshot 1013</strong> is the version of the
                  lakehouse that was current when the answer was given (yours will have another
                  number). <strong>Reproducible</strong> means every read went to a store that keeps
                  its history, so each can be run again exactly as it was. Two tool calls, but{" "}
                  <strong>1 data read</strong>: the failed query read nothing, so nothing was
                  recorded. Under <strong>Tool calls (2)</strong> are both calls with their results,
                  and the request payload holds the same with the turn&apos;s totals.
                </p>
              </>
            ),
          },
          {
            title: "Replay the reads",
            body: (
              <>
                Press <strong>Replay reads</strong>. It runs the recorded query twice: once as of
                snapshot 1013 and once against today&apos;s data. The run showed:
                <Code lang="Replay">{`warehouse.query                                    matches the record
unchanged since the answer was given`}</Code>
                <p className="mt-3">
                  and the toast <em>Replayed — the data still matches</em>. These are two questions.{" "}
                  <em>Matches the record</em> answers whether the record can be trusted: a snapshot
                  never changes, so the same query on it must return what the agent was given.{" "}
                  <em>Unchanged since</em> answers whether the answer still holds today.
                </p>
              </>
            ),
          },
          {
            title: "Change the table, then replay again",
            body: (
              <>
                Open <strong>Data engineering</strong>, then <strong>Lakehouse</strong>, and on the{" "}
                <strong>Query</strong> tab run:
                <Code lang="SQL">{`UPDATE tutorial.orders SET amount = 80 WHERE id = 2`}</Code>
                <p className="mt-3">
                  The result is <C>Count 1</C>: Globex&apos;s order is now 80. Back in Traces &amp;
                  Logs, open the same row and press <strong>Replay reads</strong> again:
                </p>
                <Code lang="Replay">{`warehouse.query                                    matches the record
returns different data today than when the answer was given`}</Code>
                <p className="mt-3">
                  The toast says <em>1 read(s) return different data today</em>. The record is still
                  faithful (as of snapshot 1013 Globex was 75, and still is), but the answer no
                  longer holds: asked today, the agent would say 80. That is the world moving on,
                  not a fault. The red <em>does NOT match the record</em> is kept for the other
                  case: the snapshot itself disagrees with the record, which an update can never
                  cause.
                </p>
              </>
            ),
          },
          {
            title: "Put it back, and compare an answer from a knowledge base",
            body: (
              <>
                Run <C>UPDATE tutorial.orders SET amount = 75 WHERE id = 2</C> (<C>Count 1</C>) and
                replay once more: <em>unchanged since the answer was given</em> again. The table is
                two snapshots on, but replay compares rows, not snapshot numbers, and the rows are
                the same.
                <p className="mt-3">
                  Now open an answer from the{" "}
                  <DocLink to="/docs/knowledge" hash="first-kb">
                    knowledge-base tutorial
                  </DocLink>{" "}
                  (the run used the <strong>Billing helper</strong>). Its provenance reads{" "}
                  <em>recorded, not reproducible</em>, with one data read, <C>kb.search</C> on{" "}
                  <strong>Billing policies</strong>. <strong>Replay reads</strong> marks it{" "}
                  <em>not replayable</em>, because a knowledge base keeps no history of its
                  passages, and points you to the passages the answer was given, in its trace. The
                  toast says <em>Nothing on this decision could be replayed</em>. Both answers are
                  recorded; only the one that read the lakehouse can be checked against what it
                  read.
                </p>
              </>
            ),
          },
        ]}
      />

      <H2 id="traces-table">The traces table</H2>
      <P>
        <DocLink to="/traces">Traces</DocLink> lists your calls newest first, 25 to a page. It loads
        the most recent 1,000 in the chosen date range; when there are more, a line under the title
        says so, and the filters and counts cover only the loaded ones. Scan for the rows that look
        wrong (an error status, a latency outlier, a call that cost ten times its neighbours) and
        click one to open it.
      </P>
      <Table
        headers={["Column", "What it shows"]}
        rows={[
          ["Timestamp", "When the call was made, to the second."],
          [
            "Source",
            "The agent, swarm or feature that made the call. The model calls inside one chat turn (its tool rounds) sit under the turn, indented and marked ↳.",
          ],
          [
            "Model",
            "The model that answered. A fallback badge means the chosen model could not run and the platform's default answered instead (see Model fallback below).",
          ],
          ["Latency", "How long the call took."],
          [
            "Tokens",
            "Tokens in / tokens out. On a chat turn, the whole turn including its tool rounds; hover for the number of rounds.",
          ],
          ["Status", "ok, stopped (cancelled by the person) or error."],
          [
            "Cost",
            "The estimated dollar cost. unpriced means no price is known for the model: the amount is missing, not zero. A +? after an amount means part of the turn is unpriced.",
          ],
        ]}
      />
      <FieldList
        items={[
          {
            name: "Search",
            body: "Matches the prompt, the source and the model of the loaded traces.",
            example: "gpt-4o",
          },
          {
            name: "Source",
            default: "All sources",
            body: "One agent, swarm or feature.",
          },
          {
            name: "Model",
            default: "All models",
            body: "One model.",
          },
          {
            name: "Status",
            default: "All statuses",
            limits: "Failed, Stopped or Succeeded",
            body: "What the call ended as. A chat turn is listed when it, or any call it made using tools, ended so, with that call under it. The address carries it with the date range: /traces?status=error&range=1d lists the last day's failed calls, which is where Observability → Monitoring → Overview opens its failed AI calls, and a reload keeps what you picked.",
          },
          {
            name: "Date range",
            default: "Last 90 days",
            limits: "Last 24h, 7 days, 30 days or 90 days",
            body: "Which calls are loaded. Narrow it when the line under the title says not every trace is loaded.",
          },
          {
            name: "Notebooks",
            body: "A toggle that shows only the calls made from notebooks; its badge counts them.",
          },
        ]}
      />

      <H2 id="trace-detail">What a trace contains</H2>
      <P>Selecting a run opens the full record, in this order:</P>
      <FieldList
        items={[
          {
            name: "Latency, tokens and cost",
            body: "How long the call took, the tokens in and out, and the cost, attributed to the user, agent and credential that caused it. On a chat turn that used tools, the figures are the whole turn: the answer and every call the model made while using tools, with a line under them saying how many calls. Each of those calls is also its own row under the turn in the table, marked ↳.",
          },
          {
            name: "Prompt",
            body: "The message the turn answered, as it was kept: personal data the agent's guardrails take out of prompts is already replaced with placeholders here.",
          },
          {
            name: "Provenance",
            body: "What the answer read: each knowledge-base search, table query or other data read, with where it read from and how (for example kb.search on a collection, via auto_rag). See the next section.",
          },
          {
            name: "Tool calls",
            body: "Each tool the model called, with the arguments it chose, followed by the result it got back (marked result, or failed). The number in the heading counts the calls, not the results. If a tool you expected is never called, check the request payload to confirm it was offered at all.",
          },
          {
            name: "Request payload",
            body: "What the turn ran with. For an Agent Chat turn: the provider and model, the agent, the temperature and reply cap the turn used, the message array, the system prompt as configured and as resolved, citations, and the memory settings. The resolved system prompt is what the model was actually told, after retrieval, memory and routing guidance were folded in: a knowledge-base answer's passages are in it, under === SOURCES ===, numbered as the answer cites them. It is usually the most surprising part of the record, and the first thing to read.",
          },
          {
            name: "Response payload",
            body: "A preview of the answer: its first 2,000 characters. Personal data the agent's guardrails redact from answers is redacted here too. Left out when prompt bodies are turned off (see Retention below).",
          },
          {
            name: "Error",
            body: "For failed runs, the error message the runtime captured.",
          },
          {
            name: "Model fallback",
            body: "When the model an agent, node, picker or setting chose could not run for the person — its provider isn't connected for them, their model rules don't allow it, or the provider does not know it — the call ran on the platform's default model instead. The row is marked fallback, and the detail names the model that could not run and why.",
          },
        ]}
      />

      <H2 id="provenance">Where did this answer come from?</H2>
      <P>
        Every trace carries a <strong>decision id</strong>: its own id for a standalone chat turn,
        the run id for a node inside a swarm run. The same id is stamped on every data read a tool
        made on that answer&rsquo;s behalf, so the trace sheet&rsquo;s <strong>Provenance</strong>{" "}
        section can list them: which warehouse, which tables, and whether an agent tool did the
        reading.
      </P>
      <Callout kind="info" title="Reproducible, or only recorded">
        The decision also records which <strong>lakehouse snapshot</strong> was current when it
        began. The lakehouse is the one store here that keeps its history, so only a lakehouse read
        can be run again as of that snapshot; a knowledge-base search, an uploaded dataset or an
        external Postgres has no &ldquo;as it was&rdquo; to go back to. The badge beside the
        decision says which reads that leaves:
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            <em>reproducible · snapshot 1003</em>: every data read went to the lakehouse and can be
            asked again against the data exactly as it was.
          </li>
          <li>
            <em>partly reproducible · 1 of 2 reads · snapshot 1003</em>: some reads can, the others
            went to stores that keep no history.
          </li>
          <li>
            <em>recorded, not reproducible</em>: no read went to the lakehouse, none was recorded,
            or the snapshot could not be read. The chain is still complete; the numbers cannot be
            regenerated as of that moment. Hover the badge for which of these it is.
          </li>
        </ul>
        An answer grounded in a knowledge base is therefore <em>recorded, not reproducible</em>{" "}
        however recent it is: the passages it was given are kept with its trace, but the search
        cannot be run again against the collection as it was. The distinction is shown rather than
        hidden, because it is exactly what an auditor would test.
      </Callout>
      <P>
        <strong>Passport</strong> downloads the whole chain as a portable JSON document — the
        decision and its snapshot, every model turn, every data read with the tables it touched, and
        notes stating what it does and does not establish. Set <C>PROVENANCE_SIGNING_SECRET</C> and
        it is signed with HMAC-SHA256 over canonical bytes (sorted keys, stable output) so a
        recipient can verify it without this instance. Leave it unset and the signature is{" "}
        <C>null</C> and the document says so — an unsigned document that looked signed would be
        worse than none.
      </P>
      <P>
        <strong>Replay reads</strong> re-runs the decision's recorded queries and answers two
        separate questions. Against the snapshot that was in force at the time, the result{" "}
        <em>must</em> match the fingerprint recorded when the answer was given — a mismatch means
        the record and the data disagree. Against today's data, a mismatch simply means the world
        moved on, which is what someone acting on an old answer needs to know. Reads that cannot be
        checked — no query text recorded, or a store with no snapshot history — say so rather than
        passing quietly. A read whose store keeps no snapshot history — an external Postgres, say —
        is re-run against today only and labelled as such: that shows whether the answer still
        holds, without claiming to have verified the record. A read whose fingerprint is missing, or
        recorded in a format this build cannot reproduce, is reported as unknown rather than as
        verified or as tampering — an alarm nobody can substantiate is worse than no alarm.
      </P>
      <P>
        A mismatch is measured, not assumed. If the as-of run differs from the record, the same
        query runs again against the same unchanged snapshot: two runs that disagree with{" "}
        <em>each other</em> prove the query is non-deterministic — <C>random()</C>, <C>now()</C>, an
        unordered <C>LIMIT</C> — and the read is reported as unable to be checked rather than as a
        disagreement. Only a query that answers consistently and still differs from the record is
        called a disagreement.
      </P>
      <P>
        The fingerprint covers the column names and the rows as a set: what came back, not the order
        it came back in. A <C>GROUP BY</C> with no <C>ORDER BY</C> returns the same rows in any
        order, one run to the next, and that is not a change. A different value, or a row added,
        dropped or repeated, is. A read recorded before this rule came in, on 5 December 2026, has a
        fingerprint that counted the order. Up to 8 rows, replay tries every order of them, so the
        same rows still match. Above that, a query with an <C>ORDER BY</C> is compared in order, and
        one without is shown as <em>older record, order not fixed — cannot be checked</em>, because
        a difference could be only the order. Ask the question again to record a read that can be
        checked.
      </P>
      <P>
        Replays run under your own grants and row policies from a read-only attachment: one can
        never read more than you can, and never writes.
      </P>
      <P>
        <strong>Retention.</strong> A trace or audit row carrying a decision id is evidence, not
        telemetry, and expires on its own clock: it is kept for at least{" "}
        <C>provenance_retention_days</C> (183 by default — the EU AI Act Article 26(6) six-month
        deployer floor) even when the ordinary retention window is shorter. Shortening{" "}
        <C>trace_retention_days</C> therefore trims noise without emptying the provenance behind an
        answer. The floor never shortens retention: where the ordinary window is longer, it wins.
      </P>
      <P>
        This is evidence, not compliance — no tool grants that — and it exists only from the day
        recording began. See <DocLink to="/docs/analytics">Analytics</DocLink> for spend, and{" "}
        <C>docs/PROVENANCE.md</C> in the repository for the schema and a verification command.
      </P>

      <H2 id="playground-inspector">The playground inspector</H2>
      <P>
        While chatting in <DocLink to="/docs/playground">Agent Chat</DocLink>, press{" "}
        <strong>Inspector</strong> at the top right; its number counts the latest answer&apos;s tool
        calls. The panel shows the same information live, in three tabs. <strong>Request</strong> is
        what the page sent and what came back, event by event. <strong>Tools</strong> lists each
        call with its arguments and result as it happens. <strong>Trace</strong> is the latest
        turn&apos;s record: latency, the whole turn&apos;s tokens and cost, the model, and the
        calls. The{" "}
        <DocLink to="/docs/concepts" hash="see-the-loop">
          watch the loop run
        </DocLink>{" "}
        tutorial walks through all three. For swarm runs, the{" "}
        <DocLink to="/docs/analytics">observability view</DocLink> adds the per-node timeline.
      </P>
      <Callout kind="info" title="Why the answer's own row can say $0">
        A turn that uses tools is several calls to the model: one for each round of tool calls, and
        the answer. When the answer is the last round&apos;s text sent on, its own row records $0
        and no tokens, so the spend is counted once, on the rounds; budgets and spend reports add
        the rounds. The table, the detail and the chat&apos;s Trace tab all show the whole turn.
      </Callout>

      <Callout kind="why">
        An agent's explanation of its own reasoning is generated text — it is a plausible story
        about what happened, not a record of it. The trace is the record. When the two disagree, the
        trace is right. Debug in that order and you will stop chasing phantom problems.
      </Callout>

      <H2 id="method">Three habits</H2>
      <UL>
        <li>
          <strong>Reproduce, then read.</strong> Re-run the failing input, open the trace, and read
          the request payload before forming a theory. Most "the model is broken" reports turn out
          to be "the model was sent something other than what I assumed".
        </li>
        <li>
          <strong>Change one thing.</strong> Adjust a single line of prompt, one parameter, or the
          model — then run the same input and compare the two traces. Keeping the old trace open in
          a second tab is the closest thing prompt engineering has to a scientific method.
        </li>
        <li>
          <strong>Watch cost as a signal.</strong> A run whose cost jumps an order of magnitude
          usually means a loop, a context blow-up, or a tool feeding the model far more text than
          intended — the trace shows which.
        </li>
      </UL>

      <Note>
        The <DocLink to="/notebooks">Failure Modes Lab notebook</DocLink> is guided practice for
        exactly this skill: it produces a broken trace and asks you to find the cause.
      </Note>

      <H2 id="symptoms">Symptom to cause</H2>
      <P>
        The same handful of failures account for most of them, and each has a signature in the trace
        that identifies it in seconds. Read the row that matches what you saw:
      </P>
      <Table
        headers={["What you saw", "What the trace shows", "Cause"]}
        rows={[
          [
            "A confident answer that is simply untrue",
            "The resolved system prompt contains no retrieved context, or a retrieval block with zero passages",
            "Retrieval matched nothing and the model answered from training. Fix the collection or the prompt's refusal rule — not the model.",
          ],
          [
            "It ignored a tool you know it has",
            "The request payload's tool list does not contain it",
            "Not enabled on this agent, or not allow-listed. If it IS in the list, the description is too vague to match the question.",
          ],
          [
            "A number that is wrong but plausible",
            <>
              No <C key="a">sql_query</C> call — the answer came from a document
            </>,
            "It read a figure out of prose instead of counting. Attach the table and enable the tool.",
          ],
          [
            "The answer stops mid-sentence",
            "Tokens out sits exactly at the configured maximum",
            "max_tokens truncation. Common cause of JSON that will not parse.",
          ],
          [
            "One run cost 20× its neighbours",
            "Tokens in is enormous while the question is short",
            "Retrieval or conversation history is dominating the prompt — and being paid for every turn.",
          ],
          [
            "It says it did something it did not do",
            "No tool call for the action it described",
            "The model narrated an intention. Only a tool call in the trace is evidence that anything happened.",
          ],
          [
            "It worked yesterday, fails today",
            "A tool call returning an error the answer never mentioned",
            "An upstream change. Models rarely announce a failed tool; they answer around it.",
          ],
        ]}
      />
      <Callout kind="warn" title="An empty result and a failed call look identical in the answer">
        Both produce a fluent reply with no sign anything went wrong, which is why the tool-call
        result — not the answer — is the thing to read. This is the single highest-yield habit on
        the page.
      </Callout>

      <H2 id="reading">A debugging order that works</H2>
      <Steps
        items={[
          {
            title: "Read the resolved system prompt first",
            body: "Half of all surprises are here — a retrieval block that came back empty, memory that recalled something stale, or routing guidance that pushed the model at the wrong tool.",
          },
          {
            title: "Then the tool calls, in order",
            body: "Look for a call that returned an error or an empty result. Models rarely announce that a tool failed; they answer anyway.",
          },
          {
            title: "Then the token counts",
            body: "A large input with a small question means retrieval or conversation history is dominating — and paying for it every turn.",
          },
          {
            title: "Only then change the prompt",
            body: "Most prompt edits made before reading the trace fix the wrong thing.",
          },
        ]}
      />

      <H2 id="encrypted-traces">Traces under your key</H2>
      <P>
        What a model call keeps of what was said (the prompt, the messages, the tool calls and the
        reply) is stored encrypted under your own key, with nothing to set up, and a trace shows{" "}
        <strong>Encrypted under your key</strong>. You read and search them as before. The model,
        tokens, cost, latency, status and error message stay readable, because budgets and Analytics
        run on them.
      </P>
      <UL>
        <li>
          <strong>This trace&apos;s text cannot be read</strong>: its key was erased, destroyed or
          refused. The trace keeps its figures, and says why.
        </li>
        <li>
          <strong>Recorded without its text</strong>: your key could not be had when the call was
          made. The call itself was not affected and its cost is counted; the text was dropped
          rather than stored unprotected.
        </li>
      </UL>
      <P>
        See <DocLink to="/docs/keys">Keys &amp; encryption</DocLink>.
      </P>

      <H2 id="swarm-traces">Swarm traces</H2>
      <P>
        What a run keeps of what was said (its input and output, each step&apos;s text and tool
        calls, what passed between steps, and a parked run&apos;s state) is stored encrypted under
        your own key too, and a run shows <strong>Encrypted under your key</strong>. A run whose key
        is gone keeps its timeline and figures, and says why its text cannot be read. The
        swarm&apos;s graph stays readable, as the swarm itself does.
      </P>
      <P>
        A swarm run records per-node steps, so you can see which branch a router chose, which nodes
        were skipped, where an approval waited, and what each node wrote to flow state. Runs
        triggered through the API are traced identically and attributed to the key that started
        them.
      </P>

      <H3 id="swarm-inspector">Reading a run: three views, then one step</H3>
      <P>
        Open a run from <strong>Observability → Monitoring → Swarm traces</strong>. The run itself
        has three views, and they answer different questions — reaching for the wrong one is why a
        trace can feel unreadable.
      </P>
      <P>
        The list holds your runs from the last 30 days, newest first, up to 200; its headline says
        when there are more. That window is the list&apos;s, not the data&apos;s: an older run is
        still kept, and links to it from an evaluation result or a workflow step still open it. Runs
        are removed only by retention: 7 days by default, set in{" "}
        <strong>Admin → IAM → Settings → Data retention</strong> (see{" "}
        <DocLink to="/docs/analytics#retention">Retention</DocLink>). A link to a run that has been
        removed, or that another account started, opens a page saying so, with a link back to all
        runs.
      </P>
      <Table
        headers={["View", "Answers"]}
        rows={[
          [
            "Canvas",
            "Which path did the run actually take? The graph you built, with the nodes that ran marked on it — the fastest way to see a branch not taken or a node skipped.",
          ],
          [
            "Timeline",
            "What happened, in order, and what did each step cost? One row per step. Click a row to open it.",
          ],
          [
            "Data flow",
            "Which edges fired, and what moved along them. The count in the tab label is the number of edges that carried anything; zero means nothing flowed, which is itself the answer when a downstream node saw no input.",
          ],
        ]}
      />
      <P>
        Clicking a step opens it with its status, latency, tokens in/out and cost at the top, then
        seven tabs holding exactly what that step saw and produced:
      </P>
      <Table
        headers={["Tab", "Contents"]}
        rows={[
          [
            "Input",
            "The step's input, as JSON — what it was actually given, not what you intended.",
          ],
          ["Output", "What it returned."],
          ["Thinking", "Reasoning text, where the model emitted any."],
          ["Tools", "Tool calls with their arguments and results."],
          ["Memory", "The memory read into this step."],
          [
            "RAG",
            "The retrieved chunks — the ones in the prompt, so an answer citing nothing shows an empty list here. Recorded the same way whether the canvas, a workflow, a schedule or an API key started the run.",
          ],
          ["Error", "The failure message, when the step failed."],
        ]}
      />
      <Callout kind="why" title="Start at Input, not Output">
        A step that produced something wrong is usually a step that was given something wrong, and
        the Input tab settles that in one look. Working backwards from Output invites you to fix the
        prompt of a node whose real problem is upstream — the node before it wrote the wrong thing
        to flow state, and every node after inherits it.
      </Callout>

      <H2 id="prompt-bodies">Retention, and what a regulated tenant can turn off</H2>
      <P>
        Everything on this page rests on storing what people typed and what models replied. That is
        what makes debugging good and what makes the trace store sensitive. Two controls, and they
        do different jobs:
      </P>
      <Table
        headers={["Control", "Where", "Effect"]}
        rows={[
          [
            <C key="a">PERSIST_PROMPT_BODIES</C>,
            "Environment (default ON)",
            <>
              Set it to <C key="b">false</C> and free text is never written: prompts, model
              responses, node inputs and outputs, chain-of-thought, and the text of the passages a
              step retrieved.
            </>,
          ],
          [
            <>
              Traces and runs (<C key="c">trace_retention_days</C>)
            </>,
            "Admin → IAM → Settings → Data retention",
            "Deletes traces older than the window: 7 days by default, up to a year.",
          ],
        ]}
      />
      <Callout kind="info" title="Turning bodies off keeps the skeleton">
        You do not lose observability — model, provider, tokens, cost, latency, status, the node
        graph, the <em>shape</em> of each tool call and the document each retrieved passage came
        from are all still recorded. What you lose is the text inside them. That is usually enough
        to spot a loop, a cost blow-up or a failing tool, and not enough to see what the user
        actually asked.
      </Callout>
      <Callout kind="warn" title="It is not retroactive">
        The setting drops bodies at <strong>write</strong> time. Turning it off today does nothing
        about what was captured yesterday — that is what the retention window is for. If you are
        switching it off for a compliance reason, set a retention window in the same change, or the
        existing rows sit there indefinitely.
      </Callout>

      <H2 id="use-cases">Use cases</H2>
      <H3 id="use-case-auditor">An auditor asks where a number came from</H3>
      <Steps
        items={[
          {
            title: "Open the trace under Traces",
            body: "Its Provenance section lists the decision id, every data read made for the answer — warehouse, tables, whether an agent tool did the reading — and the lakehouse snapshot that was current.",
          },
          {
            title: "Click Passport",
            body: (
              <>
                One JSON document: the decision, its snapshot, every model turn, every read with its
                result fingerprint, and notes stating what it does and does not establish. The
                auditor verifies the HMAC-SHA256 signature without this instance, using{" "}
                <C>PROVENANCE_SIGNING_SECRET</C>. An instance with no secret produces a passport
                whose signature is <C>null</C> and says so.
              </>
            ),
          },
        ]}
      />
      <H3 id="use-case-old-answer">Someone is about to act on an old answer</H3>
      <Steps
        items={[
          {
            title: "Use the Replay control on the trace",
            body: "Each recorded read runs as of the recorded snapshot, where it must reproduce the recorded fingerprint, and against today, where a difference means the data moved on.",
          },
          {
            title: "A mismatch is measured, not assumed",
            body: (
              <>
                The query runs once more against the same snapshot; two runs that disagree with each
                other prove the query is non-deterministic (<C>random()</C>, <C>now()</C>, an
                unordered <C>LIMIT</C>) and the read is reported as unable to be checked. Reads with
                no query text, no snapshot history, or an unrecognised fingerprint format say so
                rather than passing quietly.
              </>
            ),
          },
        ]}
      />
      <H3 id="use-case-ai-act">Evidence for the EU AI Act</H3>
      <P>
        Set <C>trace_retention_days</C> as low as the noise budget wants and leave{" "}
        <C>provenance_retention_days</C> at 183 or higher: every trace and audit row carrying a
        decision id is kept for at least that long, whatever the ordinary window says, and the floor
        never shortens a longer window. Article 26(6) asks deployers of high-risk systems for six
        months; the default meets it.
      </P>

      <NextPrev current="/docs/debugging" />
    </>
  );
}
