# Agent Chat & document generation

> Part of the [AgentSwarms docs](../README.md#documentation).

**Agent Chat** (**Build → Agent Chat**, `/playground`) is where you talk to a
saved agent in the browser. Beyond plain chat it can render a **BI chart** next
to an answer and generate fully-editable **PowerPoint / Word / Excel** files
grounded in your own data.

## Chatting with an agent

1. Pick an agent from the selector (create one first in **Agent Builder**).
   If your agents cannot be read, the page says so, with the error and
   **Try again**, instead of asking for a pick from an empty selector.
   An agent you have not chatted with gets a first conversation made for it.
   If that, or **New chat**, cannot be saved, a toast and the empty chat say
   so, with the reason and **Try again**: without a conversation there is
   nowhere to write, and the message box stays off.
2. Type a message. The agent runs with its configured system prompt, tools,
   knowledge base and model.
3. The right-hand **inspector** shows the live thinking, tool calls, and the
   full request/response for the last turn; everything is also recorded in
   **Traces**. Its Trace tab says "Trace not recorded" only after reading the
   table and finding no row; a read that fails says "Trace not read", with the
   error and **Try again**.
4. When a turn fails, the playground names who refused it. A provider's rate
   limit or exhausted credits opens the fallback model picker. The platform's
   own refusals — `budget_exceeded` (402), `model_not_allowed` (403),
   `conversation_too_large` — are shown in the route's own words, with no
   provider name in front and no picker, since every model is refused alike
   (`src/lib/chatFailure.ts`). A tool call shows its arguments and a preview of its result —
   except the ML tools, whose results are shown as a person reads them: a
   prediction table with the key columns first, the model and version above
   it, which keys were not found and where the features came from beside it
   (`ml_predict`), or the list of models with task, version, headline metric
   and key columns (`ml_list_models`). An error shows as the error.

You can override the model per session, edit/regenerate messages, and attach
files. Conversations are saved per agent.

## Sources

Under each answer, AgentSwarms lists **what the answer actually drew on**, grouped
by kind:

| Kind               | Shown as                                                    |
| ------------------ | ----------------------------------------------------------- |
| **Web**            | The page title as a clickable link, with its hostname       |
| **Knowledge base** | Document name and the collection it belongs to              |
| **Data**           | The table(s) the query read, and how many rows came back    |
| **MCP**            | The remote tool that was called, and the server it lives on |
| **Tool**           | The tool's name, for anything else (n8n, a custom skill)    |

Sources come from what the tools **returned**, so a web answer lists links, a
SQL answer lists tables, and an answer that genuinely used several shows several
groups at once.

Knowledge base documents are a special case: they are retrieved _before_ the
model runs, so their presence proves nothing about whether the answer used them.
They are listed when the answer cites them by number (`[1]`), or when nothing
else grounded the answer — never as a tail of unrelated documents under a web
result.

## Clarifying questions

An agent in Agent Chat may end its turn on one clarifying question instead of guessing. The
question is a tool call, `ask_user`, with three arguments: the question, two to four suggested
answers, and the assumption the agent would otherwise make. `src/lib/askUser.ts` holds the rules
both sides read: what a call must contain to be shown (`readAsk`), the words the turn is saved
with (`askText`), the go-ahead message (`goAheadText`) and the standing rule the agent is given.

**Who is offered it.** Agent Chat sends `askUser` on `/api/chat`: `true` normally, `false` when
the conversation's latest reply was itself a question. The route offers the tool only when the
caller is signed in, is not the internal channel, sent `askUser: true`, and the agent's
`tools.clarifyingQuestions` is not `false` (Agent Builder → Model → Clarifying questions; absent
means on). `ask_user` is not in `TOOLABLE_IDS` or `HEADLESS_AGENT_TOOL_ALLOW`, so no request can
name it, and scheduled runs, swarm steps, the OpenAI-compatible API, Slack, Teams and embeds never
see it. With `askUser: false` the route instead tells the model not to ask again and to say what
it assumed. The tool needs the OpenAI-compatible tool path; a provider without it answers
without asking.

**How the turn ends.** In tool rounds (`src/utils/tools/loop.server.ts`), a question that passes
`readAsk` ends the turn at once: the stream carries an `event: ask` frame with the question, then
the question as text, then `[DONE]`. A question that fails the checks goes back to the model as
the tool's error, like any tool failure. An agent whose only tool is the question does not go
through the rounds, which are not streamed: one streamed call passes the answer through as it is
written, collects any tool-call pieces, and sends the question at the end. If that model refuses
tool definitions, the call is made again without them; if it produced only a question that
cannot be shown, it is asked again without the tool and told to go ahead.

Some models write the question into their reply instead of calling the tool (gpt-4o-mini did
for about half its questions on 8080, once ending with the tool's name as a word). On a turn
that offered the tool, a short reply that reads as a question (`looksLikeAQuestion`: at most
700 characters, no code, a question mark in its first 400) is read once more by the same model
with `ASK_FROM_REPLY_PROMPT`, which returns the question, answers and assumption, or nothing for
a reply that does any of the work. A question it finds is sent as the card: after the words in
the streamed path, in place of them (as `askText`) in tool rounds. The reading is recorded as a
tool round, surface `Chat: question card`.

**What is saved.** The page saves the reply with `metadata.ask`, and its text carries the
question, the suggested answers and the assumption, because the model reads a conversation back
as text only. The message bubble shows the card in place of the text. When an output guardrail
changed or flagged the reply, the card is dropped and the guarded text stands. Saving a message
sets `conversations.waiting_on_user` (migration `20261230000000`): true for a reply that asked,
false otherwise; deleting a message sets it from the new latest message. The chat list shows
**Waiting on you** from it. Before the migration is applied, the list reads without the column
and messages save as before.

**Where it shows.** The call and its result appear in the Inspector's Tools tab and in the
trace's tool calls, as for any tool.

Tests: `tests/unit/askUser.test.ts` (the checks, the words, never twice in a row) and
`tests/unit/askUserLoop.test.ts` (the loop and the streamed path against a stand-in gateway, and
who is offered the tool).

## Visual BI answers

Turn on **Visual BI** to get a chart generated from your connected tables
alongside the text answer — similar to asking a question and getting both a
narrative and a visualization back.

- **Enable it per agent.** In **Agent Builder**, flip the **Visual BI answers**
  switch. The setting is saved on the agent (`tools.biVisuals`), so it also
  applies wherever the agent runs — including website **embeds**.
- **Toggle it for the session.** The **Visual BI** button in the composer bar
  is seeded from the agent's setting and can be flipped on/off for the current
  chat.

When it's on, after each answer the BI analyst (plan → SQL → execute → chart)
runs over your datasets and, if the result charts well, a widget is stored on
the message and rendered inline. It survives reload and appears in embeds. It's
best-effort: if there's no usable data or the result is table-only, no widget
is shown and the text answer is never affected.

### Which datasets it can read — read this before embedding

The widget runs **as the agent's owner**, because an anonymous embed visitor
has no data access of their own. So on a public embed, a stranger's question
decides what SQL runs over your data.

What bounds it:

- **The agent's SQL table allow-list applies.** Set it in **Agent Builder** →
  the `sql_query` tool → tables. The same list that limits the chat tool limits
  the widget: the model is only told those tables exist, and a query naming any
  other is refused. (This was not true before — the widget path ignored the
  list on both counts. See `tests/unit/embedBiAllowList.test.ts`.)
- **Read-only, single statement.** The same guard the workbench and the agent
  tool use (`lib/sqlSafety`), so no writes and no stacked statements.
- **Owner-scoped.** Own datasets, public samples, and IAM-granted tables only;
  a shared dataset keeps its row filter and column mask.
- **An agent whose pick is a connection.** When the agent's pick names
  warehouse connections and no uploaded table, Visual BI in Agent Chat answers
  from one of those connections: the one whose tables the question names, or
  else the first that has tables, through the same read-only warehouse query
  the workbench uses, as you. It never reads a connection the pick leaves out,
  and a question that names an uploaded dataset the pick leaves out is left to
  the agent rather than answered from some other table. An embed's widget still reads uploaded tables only, so a stranger's question
  on a public page never runs SQL on a warehouse.
  When the question names its tables (up to three) on the built-in lakehouse or
  on a Postgres, MySQL, MariaDB, ClickHouse, StarRocks or Doris server, Visual
  BI first reads up to 1,000 of their rows to learn the values of each text
  column, the way an upload's columns list theirs, so the analyst filters on
  `status = 'paid'` rather than a value it guessed. Warehouses billed by what a
  query scans are never read for this.

**With no allow-list set, the widget can read every dataset the owner has.**
That is deliberate — the list is opt-in, exactly as it is for the chat tool, so
turning it on cannot silently change what an existing agent can answer. But an
opt-in default is a wide default on a page anyone can load, so **set the
allow-list on any agent you embed publicly with Visual BI enabled.**

## Generating documents (PowerPoint / Word / Excel)

The **PPT**, **Word** and **Excel** buttons under the composer generate a real,
fully-editable Office file from a prompt:

1. Click a format and describe what you want (the prompt box is pre-filled with
   whatever you'd typed).
2. AgentSwarms **gathers context** — relevant knowledge-base excerpts, your
   data-table schemas + samples, and the **recent conversation**. If the prompt
   points at the internet (e.g. _"using prices from the web"_, "latest",
   "market rates"), it also runs **live web research** — a search plus the full
   text of the top results when Firecrawl is connected — and the planner grounds
   the document in those findings instead of forcing everything through your
   tables.
3. An LLM **plans** the document, then it's **built** into a native file and
   shown as a **preview card** in the chat (first-page thumbnail + a **Download**
   button) instead of auto-downloading:
   - **PowerPoint** — titled slides with bullets, tables, native (editable)
     charts and SmartArt-style diagrams.
   - **Word** — a cover page, headings, prose, bullet lists and tables, with
     level-1 sections starting new pages.
   - **Excel** — a real workbook with header rows, typed cells and **live
     formulas** (editable in Excel, not baked-in text).

Nothing is a screenshot or a flat dump — every file opens for editing in its
native app.

**Preview before you download.** Click the card's picture or its name: the
file opens over the chat, read from the same file **Download** saves, in your
browser, with nothing uploaded anywhere.

- **PowerPoint** — every slide in order, scrolled through: text, shapes,
  pictures, charts and tables in the deck's own colours and fonts.
- **Excel** — one sheet at a time, with its tabs along the bottom to switch;
  each formula worked out, each value in its cell's number format.
- **Word** — the report as a page: headings, paragraphs, lists, tables and
  pictures.
- **PDF** — every page, drawn as you scroll to it.

A preview shows what the file holds. Fonts a slide names that your browser
does not have fall back to a near match, and a sheet shows its first 500 rows
and 52 columns; **Download** has the rest.

### Which data a document reads

The same as the agent's charts: what its SQL pick allows (**Agent Builder** →
the `sql_query` tool).

- A sheet, chart or figure whose query names an uploaded dataset the pick
  leaves out is not run, and no other table stands in for it. A workbook sheet
  says which dataset, and that the agent may not read it; a deck slide keeps
  its words and says its figure is missing.
- When the pick names connections and no uploaded table, each sheet and chart
  is answered from one of those connections, by the analyst that answers Visual
  BI questions, through the same read-only warehouse query.
- With nothing picked, a document reads every dataset you can, as before.

### Where generated files live (retention)

The app keeps the generated file in a private **`chat-docs`** storage bucket,
encrypted under your own user key (and so under your customer key, if an admin
assigned you one; see
[Stored files](./KEY_MANAGEMENT.md#stored-files)), and the preview card
references it, so **Download still works after you reload**, until the
conversation is purged. Download fetches it through the app, which opens it
for you and nobody else. How long that is comes from the agent's
**Chat history retention** setting (agent builder → **Memory**), which defaults
to **7 days** and can only be **increased** (7-day floor). A scheduled purge
deletes messages past the window and removes their stored files with them.
Without storage configured, the download works for the current session only.

### Optional server-side renderer

By default all three formats are built **in the browser**, which works on every
deploy. You can also run
the optional **[doc-gen service](../docgen-service/README.md)** (`--docgen`),
which renders server-side with the native Office toolchains — **python-pptx**
(editable charts, with the slides reviewed; see below), **python-docx** (cover +
updatable table of contents + fixed-width tables), and **openpyxl** (each
formula stored with the value the app's spreadsheet engine computed for it, so
a preview shows numbers, and Excel recalculates on open). The browser fills the
numbers first, then posts the plan to `/api/docgen/{pptx,docx,xlsx}`; if the
service is unreachable it **falls back** to the browser build.

Because that fallback produces a file _identical_ to Browser mode, the composer
probes the service (`GET /api/docgen/status`) and greys out **Deep** with the
reason when it can't be reached — so "Deep did nothing" is visible up front
rather than after a generation.

Deep is not only a different renderer — it commissions a **bigger deck**. Fast
plans 16–22 slides using at least 8 diagram kinds; Deep plans **24–30 slides**
using **all 14** diagram kinds, with a second KPI scorecard, more data slides,
and takeaways that are asked to be a non-obvious reading of the numbers rather
than a restatement of the chart. The server renderer also adds a **Contents**
page when the deck has three or more sections.

A Deep deck's slides are then **reviewed**. The renderer returns them as
images, and a vision model looks for text that overflows or is cut off,
unreadable contrast, or an empty visual. It may only shorten a title, trim
bullets or drop a visual. On a slide with nothing but the visual, it can drop it
only if the notes can take its place. The deck is rendered again with the
fixes. The review runs in the app as you (`src/utils/deckReview.server.ts`), on
the chat's model or else the instance default, within your IAM model rules and
budget, and is traced as `Deck review`. A notice says what it did, or why it did
not run. The renderer holds no model key: until R405 the review ran inside it,
on the operator's OpenRouter key with a model the request named, untraced.

There is **nothing to configure**: the app finds the renderer at
`http://docgen:8099` when it runs inside the compose network, or at
`http://localhost:8099` when you run `npm run dev` on the host (the container
publishes 8099 on loopback for that case). Set `DOCGEN_SERVICE_URL` only if the
renderer lives somewhere else; a value that doesn't answer falls back to the
probe, so a stale setting can't quietly turn Deep mode off.

### Sample vs. full data

The **Sample / Full data** selector in the composer bar controls how much data
is pulled in:

- **Sample** (default) — a fast, capped preview; good for a quick draft.
- **Full data** — the complete result set (up to a safety cap).

It applies to **Excel generation** and to the **Visual BI** widget's row
snapshot.

### Full-data Excel with live formulas

For Excel, the planner prefers **data-bound sheets**: instead of writing rows
itself, it emits a read-only `SELECT` over your tables plus optional
**computed columns** and a **totals** row expressed as Excel formula templates.
On build, the query runs in the browser SQL engine and fills the sheet with
**every row** (Sample scope caps it), while the formula templates are resolved
against the real cell ranges — so a computed line total or a `SUM`/`AVERAGE`
total stays a **live, editable formula** in the delivered workbook, correct for
whatever the row count turns out to be.

This is what lets a prompt like _"build a bill of materials from this pricing
sheet"_ produce a multi-sheet workbook with real unit-price calculations and
monthly/annual roll-ups. When no table applies (e.g. a knowledge-base summary)
the planner falls back to literal rows.

### Which model runs it

Document planning and Visual BI use the same **BYOK** model selection as the
rest of the app — the agent's model (or your per-session override), executed
against your connected provider's key, with the operator's shared
`OPENROUTER_API_KEY` only as a zero-config fallback, and filtered by your IAM
model rules.

## Answering in Slack

An agent can answer where the question is already being asked. Two ways in,
both configured under **Integrations → Slack**, both running the agent as the
workspace's owner — its prompt, its tools, its knowledge, its guardrails, the
owner's IAM model rules and budgets, and a trace and an audit row for every
turn, exactly as in the app.

**Slash commands, routed per command.** A workspace can point `/ask` at an AI
Analyst and `/support` at an agent; the request URL is
`https://<your host>/api/slack/command`. A command with no route falls back to
the workspace's analyst, which is what every installation had before routing
existed, so adding this changed nothing until a route is added. Slack shows an
error if nothing answers within three seconds and a turn takes 30–95, so the
endpoint acknowledges immediately and posts the real answer to the reply URL
afterwards.

**@mentions and direct messages, answered in thread.** Subscribe the app's
**Event Subscriptions** to `app_mention` and `message.im`, pointing at
`https://<your host>/api/slack/events`, give it the `chat:write` scope, and
paste the **Bot User OAuth Token** into the workspace. An event carries no
reply URL — the only way to answer one is Slack's Web API with that token,
which is why a workspace that only uses slash commands never needs it. The
answer lands in the thread the question was asked in, or starts one under it,
so a minute-long answer does not surface at the bottom of a channel that has
moved on.

What the endpoints refuse, and why:

| Situation                                      | What happens                                                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| An unsigned or wrongly signed request          | The same terse 401 as every other failure. The reason is logged on the server; an endpoint that explained itself would help a prober. |
| Slack retries an event (`X-Slack-Retry-Num`)   | Acknowledged and dropped. The first delivery is still being answered; answering the retry too would post the same answer three times. |
| Another bot's message, an edit, a channel post | Ignored. Two bots in one channel would otherwise answer each other for as long as the workspace can afford it.                        |
| The routed agent is paused or deleted          | One sentence in the channel naming what to fix, and the real reason on the integration page and in the audit log.                     |
| No bot token, but a mention arrives            | Recorded on the workspace row, since there is no way to reply without one.                                                            |

Every turn audits `slack.command` with the workspace, the command or
`@mention`, who asked as Slack names them, the question, and the trace id.

## Answering in Microsoft Teams

The same idea as Slack, through a Bot Framework registration. Configure it
under **Integrations → Teams**: paste the bot's **Microsoft App id** and a
client secret, choose the agent or analyst that answers, and put
`https://<your host>/api/teams/messages` in the bot's **Messaging endpoint** in
the Azure portal. The turn runs as the bot's owner, with the same model rules,
budgets, traces and audit rows as everywhere else.

**The secret is not optional here.** A Slack slash command arrives with a reply
URL that needs no credential; the Bot Framework never sends one, so every
answer is posted with a token minted from the app's client secret. A bot
without one receives questions and cannot answer them, and the integration page
says so rather than leaving you to wonder.

**A single-tenant bot should name its tenant.** Left empty, the registration is
treated as multi-tenant and answers any organisation Microsoft routes to it.
With a tenant id set, an activity from a different tenant is refused — the
token proves that Microsoft sent the request, not which company it came from.

### How an inbound request proves itself

Slack signs each request with a shared secret, so verifying one is an HMAC.
Microsoft signs with a rotating RSA key it publishes, so verification means
fetching the key set, choosing the key the token names, checking an RS256
signature, and then checking the claims. Four of those matter, and each is a
real vulnerability on its own:

- **The signature**, against Microsoft's published key — never a key the token
  brought with it, which would verify the attacker's own signature.
- **The issuer**, which must be `https://api.botframework.com`.
- **The audience**, which must be this bot's App id. A token minted for another
  bot is a valid Microsoft token and still not yours.
- **The service URL**, which the token carries and the activity must match.
  Skip it and an attacker can make the bot post its answer — and whatever it
  read — to a host they control.

The algorithm is pinned to RS256 rather than read from the token, and every
check fails closed: a missing header, an unknown key id, a key set that will
not load are all refused. Failures answer the same terse 401 and explain
themselves only in the server log.

What the endpoint refuses, and why:

| Situation                                                    | What happens                                                                                         |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| An unsigned, forged or expired token                         | 401, with the reason logged server-side only. An endpoint that explained itself would help a prober. |
| An activity from a tenant a single-tenant bot does not serve | 401. Microsoft sent it; that is not the same as the right organisation sending it.                   |
| The bot's own message coming back                            | Ignored. Teams delivers a bot its own posts, and a bot that answers itself never stops.              |
| `conversationUpdate`, reactions, typing                      | Acknowledged and ignored — none of them is a question.                                               |
| Nothing chosen to answer                                     | One sentence in Teams naming what to fix, and the reason on the integration page.                    |
| No client secret saved                                       | Recorded on the bot row: the question arrived and there is no way to reply to it.                    |

Every turn audits `teams.message` with the bot, who asked as Teams names them
(an Entra object id), the question and the trace id.

## Embedding an agent

Agents can be embedded on your own site (see **Integrations → Web Embedding**,
`/embeds`). The **Visual BI answers** setting is inherited by the embed. Because
anonymous embed visitors have **no data access**, the widget is generated
server-side with the agent **owner's** data (scoped to the owner as a tenant
guard) and streamed into the embedded answer.

Two ways to integrate, same key, same server-side enforcement:

- **iframe** — copy the snippet from `/embeds`; zero code, fixed frame.
- **React SDK** (`@agentswarms/react`, in [`sdk/react`](../sdk/react/README.md)) —
  headless hooks (`useAgentChat`, `useAgentAnalyst`) and a themeable drop-in
  `<AgentChat />` component that speak the same `/api/embed/*` streaming API
  directly, for apps that want their own UI, their own markdown/chart
  rendering, or programmatic control (send from anywhere, intercept every
  stream event, wire citations and Visual-BI widgets into custom surfaces).
  The domain allow-list, expiry, budget cap, guardrails and rate limits apply
  identically — disabling the key stops SDK apps as instantly as iframes.

## Use cases

### A chart with a paper trail

A sales lead asks an agent for revenue by region this quarter.

1. The agent picks the dataset among its sources, writes the SQL, and answers
   with a chart rather than a table when the shape of the result calls for
   one — see [Visual BI answers](#visual-bi-answers).
2. The turn is a decision: its trace under **Traces** lists the read, the
   tables and the lakehouse snapshot, and **Passport** exports the whole
   chain signed. When the number is questioned later, it is replayed rather
   than argued about — see [Decision provenance](./PROVENANCE.md).

### A board deck straight from the data

1. Ask for _a five-slide summary of the quarter as PowerPoint_. The document
   is generated from the answer's data, with native editable charts and tables
   when the server-side renderer is running (it is, on every install) and
   in-browser generation otherwise.
2. Choose **full data** when the deck must carry every row, and **sample**
   when the point is the shape. Excel exports can carry live formulas that
   recalculate in the spreadsheet — see
   [Generating documents](#generating-documents-powerpoint--word--excel).

### Publish an agent, keep the limits

An agent that answers product questions should be embeddable on the public
website.

1. Embed it from the agent's page — see [Embedding an agent](#embedding-an-agent).
2. Anonymous visitors run the owner's stored model, and every request is
   checked against the owner's model-access rules, so an embed can never
   spend on a model its owner is not allowed to call.
