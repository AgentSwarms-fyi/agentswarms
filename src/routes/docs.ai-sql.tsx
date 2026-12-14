import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  H2,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";
import { AI_SQL_FUNCTIONS, AI_SQL_FUNCTION_DOCS } from "@/utils/aiSql/core";

export const Route = createFileRoute("/docs/ai-sql")({
  head: () => ({
    meta: [
      { title: "AI in SQL — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "ai_classify, ai_extract, ai_sentiment, ai_summarize, ai_translate, ai_filter and ai_complete as scalar functions in lakehouse SQL: every call through the model channel with IAM, budget, trace and cost, answers cached per user and model, a per-statement call cap.",
      },
      { property: "og:title", content: "AI in SQL — AgentSwarms Documentation" },
      {
        property: "og:description",
        content:
          "Classify, extract, judge and summarize inside a SELECT, governed like every other model call.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/ai-sql" },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="AI in SQL"
        description="Seven scalar functions answered by a model, callable wherever a lower() is: classify, extract fields, judge sentiment, summarize, translate, filter by a condition a formula cannot express, or ask anything. Every call is governed like every other model call."
      />

      <H2 id="what">What it is</H2>
      <P>
        A warehouse question often ends in a judgement no expression makes: which of three zones a
        free-text region belongs to, whether a name is a company, what a comment's mood is. The
        functions below answer those inside the statement, so the answer lands in a column, a GROUP
        BY or a WHERE like any other value. Find them under Data engineering → Lakehouse → Query,
        behind the <strong>AI functions</strong> button beside the editor; each entry there puts a
        runnable example in the editor.
      </P>

      <H2 id="ai-sql-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A <DocLink to="/docs/lakehouse">lakehouse</DocLink> table you can read.
          </>,
          <>
            A model the platform can call for you: a connected provider and the default model under{" "}
            <strong>Admin → Developer runtime → AI services → Default model</strong>, or a model you
            name in the call.
          </>,
          <>
            Room in your <DocLink to="/docs/budgets">budget</DocLink>, if one applies: each call is
            counted like a chat turn.
          </>,
        ]}
      />

      <H2 id="try-ai-sql">Try it</H2>
      <Steps
        items={[
          {
            title: "Open the editor",
            body: (
              <>
                <strong>Data engineering → Lakehouse → Query</strong>.
              </>
            ),
          },
          {
            title: "Take an example",
            body: (
              <>
                Select <strong>AI functions</strong> beside the editor and pick <C>ai_classify</C>.
                A runnable example replaces what is in the editor.
              </>
            ),
          },
          {
            title: "Run it",
            body: "The answers land in a column. The line under the result says how many AI calls the statement made and how many answers came from the cache.",
          },
          {
            title: "Run it again",
            body: "Every answer now comes from the cache, so the second run costs nothing.",
          },
        ]}
      />

      <Shot
        src="/docs-shots/ai-sql/functions.png"
        alt="The AI functions in SQL panel beside the Lakehouse editor: ai_complete, ai_classify, ai_extract and ai_sentiment, each with its signature, what it returns, one line on what it does and a runnable example"
        width={512}
        height={422}
        caption="AI functions, beside the Lakehouse editor. Each entry gives the signature, what comes back and an example; picking one puts the example in the editor."
      />

      <H2 id="functions">The functions</H2>
      <Table
        headers={["Function", "Returns", "What it does"]}
        rows={AI_SQL_FUNCTIONS.map((fn) => [
          <C key="s">{AI_SQL_FUNCTION_DOCS[fn].signature}</C>,
          AI_SQL_FUNCTION_DOCS[fn].returns,
          AI_SQL_FUNCTION_DOCS[fn].description,
        ])}
      />
      <P>
        The model is always the optional last argument, written <C>provider/model</C> (
        <C>openrouter/openai/gpt-4o-mini</C>, <C>openai/gpt-4o</C>); leave it out and the instance
        default applies. Arguments may be any type — a number, a date, a decimal reads as its
        natural text. A NULL in any argument gives NULL without a call, the way every scalar
        function behaves.
      </P>
      <Code>{`-- Group free-text regions into three zones
SELECT region, ai_classify(region, 'americas, emea, apac') AS zone, count(*)
FROM analytics.revenue_facts
GROUP BY 1, 2;

-- Keep only the rows a model judges to be companies
SELECT customer_name FROM analytics.revenue_facts
WHERE ai_filter(customer_name, 'looks like a company, not a person') LIMIT 10;

-- Enrich a table once, then query the enrichment forever
CREATE TABLE analytics.revenue_facts_zoned AS
SELECT *, ai_classify(region, 'americas, emea, apac') AS zone FROM analytics.revenue_facts;`}</Code>
      <Callout kind="info" title="Typed cells are the point">
        <C>ai_classify</C> returns a label verbatim or NULL, never a sentence; <C>ai_sentiment</C>{" "}
        is one of four words; <C>ai_extract</C> is a JSON object with exactly the fields you named;{" "}
        <C>ai_filter</C> is true or false. An answer that does not fit the contract becomes NULL —
        visible and countable, where a stray sentence would poison a GROUP BY.
      </Callout>

      <H2 id="passes">How a statement runs</H2>
      <P>
        A DuckDB scalar function is synchronous and a model call is not, so the engine runs the
        statement in passes. The first pass evaluates every <C>ai_*</C> call against the session's
        answers; a call it cannot answer returns NULL and is written down. The misses are then
        answered — the durable cache first, then the model, several calls in flight at once — and
        the statement runs again, now answered. Two passes cover any statement whose AI calls do not
        feed each other; a nested <C>ai_summarize(ai_translate(...))</C> takes one more.
      </P>
      <P>
        A statement that writes, such as <C>CREATE TABLE … AS</C> or <C>INSERT … SELECT</C>, runs
        each pass inside a transaction and keeps only the pass that had every answer, so the table
        is built once and every row holds its answer. <strong>Cancel</strong> on the Query tab, or
        the statement&apos;s time limit, also stops it while the model is being asked: no more calls
        are made and nothing is written. The time limit is the one for{" "}
        <DocLink to="/docs/lakehouse/querying" hash="long">
          a long statement
        </DocLink>
        , with 10 more minutes for the model calls.
      </P>
      <P>
        A write that consumes a{" "}
        <DocLink to="/docs/lakehouse/tables" hash="change-feeds">
          change feed
        </DocLink>{" "}
        cannot call these functions yet: the feed moves in the same transaction as the write, and a
        statement with AI calls runs more than once. Land the feed&apos;s changes in a table first (
        <C>INSERT INTO … SELECT * FROM changes(feed =&gt; &apos;…&apos;)</C>), then run the{" "}
        <C>ai_*</C> statement over that table. A read of a feed, and a write that reads{" "}
        <C>changes()</C> over snapshots you name, can call them: neither moves a feed.
      </P>
      <P>
        Answers are cached per user and per model for the cache's lifetime (30 days by default), so
        the same call costs once: re-running a query, or a dashboard built on it, is free, and a
        user never reads an answer they could not have asked for themselves. Distinct inputs are
        what cost — a column with five distinct values on a million rows is five calls. The result
        line under the editor shows what a statement cost (<C>12 AI calls · 40 cached</C>), with the
        models and the reported cost in the tooltip.
      </P>

      <H2 id="prep">In Data Prep</H2>
      <P>
        The same functions are a step in Analysis → BI Workspace → Data preparation: add an{" "}
        <strong>AI column</strong>, pick what the model does, the column it reads (or, for a free
        prompt, write the prompt with <C>{"{column}"}</C> placeholders), name the output and
        optionally the model. The step compiles to the matching <C>ai_*</C> call, so it runs
        wherever the flow runs on a DuckDB engine — the lakehouse, or the local engine for uploaded
        datasets — with the same cache, cap and governance. A warehouse flow cannot push an AI
        column down to the warehouse; the flow runs that step locally and the pushdown panel says
        so. Incremental refresh keeps working, since the step keeps one output row per input row.
        See <DocLink to="/docs/data-prep">Data preparation</DocLink>.
      </P>

      <H2 id="governance">Cost, limits and governance</H2>
      <UL>
        <li>
          <strong>Per-statement cap.</strong> A statement may make at most{" "}
          <em>AI calls per statement</em> model calls (200 by default, under Admin → Developer
          runtime → AI in SQL, or <C>AI_SQL_MAX_CALLS_PER_STATEMENT</C>). A statement that would
          exceed it fails before any call is made, and the message says how many it needed.
        </li>
        <li>
          <strong>Default model</strong> and <strong>answer cache (days)</strong> live beside it (
          <C>AI_SQL_CACHE_TTL_DAYS</C> for the cache). Left empty, the model is the platform&apos;s
          default model (AI services → Default model).
        </li>
        <li>
          <strong>A model you cannot use.</strong> A call naming a model whose provider is not
          connected, or that your role may not use under IAM, is never sent to it: the default model
          answers instead, and the trace records the change. The statement fails only when the
          default cannot run for you either, and the message names both.
        </li>
        <li>
          <strong>Budget.</strong> Every call is a chat turn on the internal channel, so a budget
          that would be exceeded refuses it and the statement fails with the budget's message.
        </li>
        <li>
          <strong>Audit and traces.</strong> Each model call leaves an execution trace under the
          agent name <em>AI SQL</em>, with tokens and cost; each statement that made or reused calls
          leaves one <C>lakehouse.ai_functions</C> audit event with the functions, models, calls,
          cached answers and cost. The lakehouse read itself is audited as every read is.
        </li>
        <li>
          <strong>The SQL drafter</strong> (Draft SQL, the AI Analyst) knows the functions and
          reaches for them only when a question needs a judgement a formula cannot make, adding a
          LIMIT unless you asked for every row.
        </li>
      </UL>

      <H2 id="troubleshooting">Troubleshooting</H2>
      <Table
        headers={["You see", "What it means"]}
        rows={[
          [
            '"This statement needs N AI calls; the limit is M"',
            "More distinct inputs than the cap. Add a WHERE or a LIMIT, or raise the limit under Admin → Developer runtime.",
          ],
          [
            '"Unknown model …"',
            "The last argument looked like a model but named no provider. Write provider/model, or drop it for the default.",
          ],
          [
            "\"… can't be used: … The default model, …, can't be used either\"",
            "Neither the model named nor the default can run for you. Connect the provider, ask an administrator to allow a model for your role, or change the default under Admin → Developer runtime → AI services → Default model.",
          ],
          [
            "A model you named is not the one that answered",
            "You cannot use it (its provider is not connected, or IAM does not allow it), so the default answered. The trace shows the model that ran.",
          ],
          [
            "ai_classify returns NULL for a row",
            "The model found no label that fits (it answered NONE) or answered outside the list. Widen the labels.",
          ],
          [
            "More AI calls than rows came back",
            "The engine evaluated the function for rows a later ORDER BY or LIMIT then discarded. Limit first, in a subquery, and call the function in the outer SELECT.",
          ],
          [
            '"did not answer within 90 s"',
            "One model call timed out. The statement fails; cached answers so far are kept.",
          ],
          [
            '"A statement that reads a change feed cannot call ai_* functions yet"',
            "The write consumes a change feed. Insert the feed's changes into a table first, then run the ai_* statement over that table.",
          ],
        ]}
      />
      <P>
        See also <DocLink to="/docs/lakehouse">Lakehouse</DocLink> and{" "}
        <DocLink to="/docs/gateway">AI Gateway</DocLink>.
      </P>
      <NextPrev current="/docs/ai-sql" />
    </>
  );
}
