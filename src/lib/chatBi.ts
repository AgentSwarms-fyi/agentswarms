// Generate BI widgets from a chat question, reusing the Data & SQL AI analyst
// (plan → SQL → execute → chart) over the user's own datasets. Used by the chat
// playground to show visuals alongside an agent's natural-language answer.
import {
  runBiTurn,
  loadSemantics,
  loadSavedMetrics,
  llmJson,
  type SemanticEntry,
} from "@/lib/biAgent";
import { listDatasets } from "@/lib/sqlEngine";
import { requestedChartTypes } from "@/lib/biChartCatalog";
import { reconcileChartFields } from "@/lib/biChartFields";
import {
  widgetFromBiTurn,
  widgetRowCap,
  type BiWidget,
  type BiWidgetSource,
} from "@/lib/biDashboards";
import { namesTable, type ChatBiWarehouse } from "@/lib/chatBiWarehouse";
import type { DocScope } from "@/lib/docGen/types";
import { buildSources, sqlTableSources, type RawSource, type Source } from "@/utils/tools/sources";
import {
  MAX_CHAT_VISUALS,
  needsConversationContext,
  normalizeSubQuestions,
  requestedVisualCount,
  wantsMultipleVisuals,
} from "@/lib/chatBiSplit";

// The chat widget's row snapshot. `full` lets the visual cover the whole result
// (up to a safety cap); `sample` keeps it light for a quick answer-side visual.
// Resolved per call, not at module load, so the configured cap applies.
//
// Full is never fewer rows than Sample: Sample is the dashboards' snapshot cap
// (PUBLIC_BI_SNAPSHOT_ROWS_CAP, up to 100,000), and with that set above 50,000
// a fixed 50,000 for Full gave the person who asked for all of it less.
export const FULL_SCOPE_ROWS = 50_000;
export const scopeRowCap = (scope: DocScope): number =>
  scope === "full" ? Math.max(FULL_SCOPE_ROWS, widgetRowCap()) : widgetRowCap();

/**
 * The outcome of a Visual BI attempt for a chat turn:
 * - `narrative`: a data-grounded natural-language answer written by the analyst
 *   from the REAL query result. When present the chat should use it as the
 *   answer, so the text agrees with the data (and doesn't say "upload a CSV"
 *   when the data is already attached).
 * - `widgets`: charts to render inline, only for results that are actually
 *   chartable (a table-only result adds little next to the text). Usually one;
 *   several when the question asked for several.
 * Empty on both ⇒ the question wasn't answerable from data (keep the agent's reply).
 */
export type ChatBiResult = {
  narrative: string | null;
  widgets: BiWidget[];
  /**
   * The table(s) read and the SELECT that produced the answer.
   *
   * A BI answer used to arrive with no provenance: a chart and a confident
   * sentence, and nothing saying which dataset it came from or what was run.
   * The agent's own sql_query tool had cited both all along, so the same
   * question answered two ways showed the user two different things.
   */
  sources: Source[];
};

const EMPTY_BI: ChatBiResult = { narrative: null, widgets: [], sources: [] };

/**
 * Say why Visual BI gave up.
 *
 * Every exit from {@link generateChatWidget} used to be silent: a bare catch,
 * a `continue`, and two bare `return EMPTY_BI`s. The only symptom of any of
 * them was an agent answer appearing where a chart should have been, which is
 * also what a genuinely non-data question looks like. Debugging it meant
 * guessing, so a real failure and correct behaviour were the same event.
 *
 * console.warn rather than a thrown error or a toast: falling through IS the
 * designed behaviour and must stay silent for the user, while still leaving a
 * trail for whoever is asked why the chart did not appear.
 */
function biTrace(reason: string, detail?: unknown): void {
  if (detail === undefined) console.warn(`[VisualBI] ${reason}`);
  else console.warn(`[VisualBI] ${reason}`, detail);
}

/**
 * Break a multi-visual request into one analytical question per visual.
 *
 * Only called when {@link wantsMultipleVisuals} matched, so the ordinary
 * single-chart path never pays for it. Falls back to the original question on
 * any failure — a broken split must degrade to today's behaviour, not to
 * nothing.
 */
async function splitQuestion(question: string, model?: string): Promise<string[]> {
  const asked = requestedVisualCount(question);
  const limit = asked ?? MAX_CHAT_VISUALS;
  try {
    const out = await llmJson<{ questions?: unknown }>({
      stage: "question",
      systemPrompt:
        `You split a request for several data visuals into one self-contained analytical question per visual.\n` +
        `SCHEMA: { "questions": string[] }\n` +
        `- Produce ${asked ? `EXACTLY ${asked}` : `at most ${limit}`} question(s).\n` +
        `- Each must stand alone (repeat the subject; never write "and the same by month").\n` +
        `- Each must yield ONE small grouped result: a category or time dimension plus one or more measures.\n` +
        `- Cover genuinely different angles — a different dimension, measure or time frame each time. Never restate one question twice.\n` +
        `- Keep the user's own wording and subject matter. Do not invent tables or columns.\n` +
        `- KEEP the visual the user asked for with the question it belongs to ("sales by industry as a treemap" stays "... as a treemap").`,
      userPrompt: question,
      model,
      temperature: 0.2,
      maxTokens: 500,
    });
    const qs = normalizeSubQuestions(out.questions, limit);
    return qs.length > 0 ? qs : [question];
  } catch {
    return [question];
  }
}

/** A prior turn, oldest first, as the chat already stores it. */
export type ChatBiHistoryTurn = { role: "user" | "assistant"; content: string };

/**
 * Appended to the agent's system prompt when Visual BI ran for this turn and
 * came back empty, so the fall-through answer knows what just happened.
 *
 * Without it the agent has no idea Visual BI exists, let alone that it just
 * failed, and answers the only way it can: by explaining how to build the
 * chart by hand somewhere else. The user is looking at a lit "Visual BI"
 * toggle while being told to go and draw it themselves on another page.
 *
 * Appended LAST, after the agent's own prompt, so everything before it keeps a
 * stable token prefix for provider-side prompt caching — the same ordering
 * rule TOOL_SAFETY_RULE follows in loop.server.ts.
 */
export const BI_FELL_THROUGH_NOTE =
  "[system] Visual BI is enabled for this conversation and has ALREADY run against the user's " +
  "connected datasets for this question. It could not produce a chart. Charts are rendered by the " +
  "application, not written by you, and the user does not build them by hand.\n" +
  "- Do NOT tell them to open another page, click a chart icon, or use a different tool.\n" +
  "- Do NOT draw a chart yourself out of text: no bars made of block characters, hashes, asterisks " +
  "or equals signs, and no ASCII art. A picture made of characters is not a chart, and calling it " +
  "one is worse than saying no chart was produced.\n" +
  "- DO answer the question with the real figures, as prose and a markdown table when that helps.\n" +
  "- DO say, in one short sentence, that a chart could not be generated for this one.";

/** How much of the conversation the condenser is allowed to read. */
const CONDENSE_TURNS = 6;
const CONDENSE_CHARS = 1500;

/**
 * Rewrite a follow-up into a question that stands on its own.
 *
 * The analyst never sees the conversation, so "show me this as a bar chart"
 * reaches it with no subject and produces nothing — and a Visual BI turn that
 * produces nothing is indistinguishable, to the code below, from a question
 * that was never about data. The user gets the plain agent instead, which
 * cheerfully explains how to build the chart by hand.
 *
 * Gated on {@link needsConversationContext} so self-contained questions never
 * pay for it, and falls back to the original question on ANY failure — a
 * broken condense must degrade to today's behaviour, not to nothing.
 */
async function condenseQuestion(
  question: string,
  history: ChatBiHistoryTurn[],
  model?: string,
): Promise<string> {
  if (history.length === 0) return question;
  try {
    // Oldest-first, most recent turns only, and truncated: the condenser needs
    // the subject of the last data question, not the whole session.
    const transcript = history
      .slice(-CONDENSE_TURNS)
      .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`)
      .join("\n")
      .slice(-CONDENSE_CHARS);
    const out = await llmJson<{ question?: unknown }>({
      stage: "question",
      systemPrompt:
        `You rewrite a follow-up question into ONE self-contained analytical question, using the conversation for context.\n` +
        `SCHEMA: { "question": string }\n` +
        `- Resolve every reference ("this", "that result", "the query above") into the actual subject, measures and dimensions.\n` +
        `- KEEP any chart type the user asked for ("as a bar chart" stays in the rewritten question).\n` +
        `- Keep the user's wording and subject matter. Never invent tables, columns or filters that the conversation does not mention.\n` +
        `- If the follow-up is already self-contained, return it unchanged.`,
      userPrompt: `CONVERSATION:\n${transcript}\n\nFOLLOW-UP: ${question}`,
      model,
      temperature: 0.1,
      maxTokens: 300,
    });
    const rewritten = typeof out.question === "string" ? out.question.trim() : "";
    // An empty or absurd rewrite is worse than the original — the original at
    // least still contains the user's own words.
    return rewritten.length > 0 && rewritten.length <= 500 ? rewritten : question;
  } catch {
    return question;
  }
}

/**
 * Whether a finished turn can actually be drawn.
 *
 * Asked for two visuals in one turn, the analyst answers with two SQL
 * statements, an ARRAY of chart specs and nested row arrays. The narrative is
 * still right — it summarises both — but the widget builder expects one spec
 * and flat rows, so it produced a single empty frame. The split path is meant
 * to prevent this; this check makes the failure mode "narrative only" rather
 * than "an empty chart" whenever a phrasing still gets through.
 */
function isRenderableTurn(turn: { chart?: unknown; result?: { rows?: unknown } }): boolean {
  const chart = turn.chart;
  if (!chart || Array.isArray(chart) || typeof chart !== "object") return false;
  if ((chart as { type?: string }).type === "table") return false;
  const rows = turn.result?.rows;
  if (!Array.isArray(rows) || rows.length === 0) return false;
  // Nested arrays mean multiple result sets came back from one turn.
  return !Array.isArray(rows[0]);
}

/**
 * Run the user's question through the BI analyst over their own datasets and
 * return a data-grounded narrative + charts. Never throws — a failed BI attempt
 * must not break the chat turn. `scope` controls the widget row snapshot.
 */
/**
 * Does this SQL actually read a table?
 *
 * A ROW COUNT IS NOT EVIDENCE OF DATA. The skip above used to test only
 * `row_count === 0`, and a query that touches nothing still returns a row:
 * asked "who owns the Q3 migration project, and what is its codename?" with
 * Visual BI on, the analyst wrote
 *
 *     SELECT NULL AS owner, NULL AS codename
 *
 * got one row of NULLs, narrated it as "currently has no designated owner and
 * does not have a codename assigned", and cited that invented SELECT as its
 * source — contradicting the answer the user had given it one turn earlier,
 * which the same agent recalls correctly with Visual BI off.
 *
 * That is the worst shape a wrong answer can take: confident, specific, and
 * wearing the costume of evidence. Falling through to the agent — which the
 * surrounding comment always intended for questions data cannot answer — needs
 * this to be the test, because "the analyst produced prose" never was one.
 *
 * Deliberately shallow: a FROM or JOIN naming something. Getting this wrong in
 * the permissive direction restores the bug; getting it wrong the other way
 * costs a fall-through to the agent, which is the correct answer anyway for
 * anything that reads no data.
 */
export function readsATable(sql: string | null | undefined): boolean {
  if (!sql) return false;
  // Strip string literals and comments so a FROM inside them cannot count.
  const bare = sql
    .replace(/'[^']*'/g, "''")
    .replace(/"[^"]*"/g, '""')
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ");
  return /\b(from|join)\s+[a-z_"[(]/i.test(bare);
}

export async function generateChatWidget(
  question: string,
  opts: {
    model?: string;
    scope?: DocScope;
    history?: ChatBiHistoryTurn[];
    /**
     * The datasets the agent's SQL pick lets it read (sqlToolScope): null for
     * every one, a list (even an empty one) for exactly those (R615). Visual
     * BI answers for the agent, so the analyst is shown what the agent may
     * read; the embed's chart has kept to the same pick since it was added.
     */
    tables?: string[] | null;
    /**
     * The warehouse connection to answer from when the pick leaves no
     * dataset: an agent whose data is a connection (2026-12-17). Called only
     * then, so an agent with datasets never pays for a schema load.
     */
    warehouse?: (question: string) => Promise<ChatBiWarehouse | null>;
  } = {},
): Promise<ChatBiResult> {
  try {
    // The list only; the queries the plan writes load what they name (R566).
    const listedAll = await listDatasets();
    const picked = opts.tables ? new Set(opts.tables) : null;
    let datasets = picked ? listedAll?.filter((d) => picked.has(d.name)) : listedAll;
    let warehouse: ChatBiWarehouse | null = null;
    if (!datasets || datasets.length === 0) {
      // A question about an uploaded dataset the pick leaves out is not one to
      // answer from a warehouse. FOUND 2026-12-17 on 8080: asked for "Total
      // sales by region in saas_sales as a bar chart", the Orders analyst
      // (Lakehouse only) charted analytics.bi_demo_sales under the title
      // "Total sales by region in saas_sales". The agent answers instead.
      const outside = (listedAll ?? []).filter(
        (d) => !picked?.has(d.name) && namesTable(question, d.name),
      );
      if (outside.length > 0) {
        biTrace(
          `the question names ${outside.map((d) => d.name).join(", ")}, which the agent's pick leaves out`,
        );
        return EMPTY_BI;
      }
      warehouse = opts.warehouse ? await opts.warehouse(question) : null;
      if (!warehouse) {
        if (picked) biTrace("the agent's pick leaves no dataset or connection to query");
        else biTrace("no datasets listed — nothing to query");
        return EMPTY_BI;
      }
      datasets = warehouse.datasets;
      biTrace(
        `no dataset in the agent's pick — answering from the connection ${JSON.stringify(warehouse.connection.name)} (${datasets.length} table(s))`,
      );
    }
    // A chart from a warehouse names it, so a dashboard it is pinned to
    // refreshes against the same connection.
    const widgetSource: BiWidgetSource = warehouse
      ? {
          kind: "warehouse",
          connection_id: warehouse.connection.id,
          connection_name: warehouse.connection.name,
          provider: warehouse.connection.provider,
        }
      : { kind: "local" };
    // Saved semantics describe uploaded datasets by their ids; a warehouse
    // table's id here is made up for the planner, so there is nothing to load.
    const [semantics, metrics] = await Promise.all([
      warehouse
        ? Promise.resolve(new Map<string, SemanticEntry>())
        : loadSemantics(datasets.map((d) => d.id)),
      loadSavedMetrics(),
    ]);

    // Resolve references BEFORE splitting. A follow-up asking for two charts
    // ("now show me both of those as bar charts") has to know what "those"
    // were before it can be broken into one question per visual — splitting
    // first would just produce two subject-less questions instead of one.
    const resolved = needsConversationContext(question)
      ? await condenseQuestion(question, opts.history ?? [], opts.model)
      : question;
    // The single most useful line when a chart does not appear: it separates
    // "the referent was never resolved" from "it resolved fine and the
    // planner still could not chart it". Those need different fixes.
    if (resolved !== question) biTrace(`condensed to ${JSON.stringify(resolved)}`);

    const questions = wantsMultipleVisuals(resolved)
      ? await splitQuestion(resolved, opts.model)
      : [resolved];
    // The visual each question asked for (R511). The split reworded them and
    // dropped "as a treemap": four named visuals came back as four bar charts.
    // Read in order from the request; a question that still names its own
    // visual keeps that one.
    const asked = requestedChartTypes(resolved);
    const preferFor = (q: string, i: number): string | undefined =>
      requestedChartTypes(q)[0] ??
      (asked.length === questions.length
        ? asked[i]
        : questions.length === 1
          ? asked[0]
          : undefined);

    const cap = scopeRowCap(opts.scope ?? "sample");
    const widgets: BiWidget[] = [];
    const narratives: string[] = [];
    const rawSources: RawSource[] = [];

    // Sequential: each run is a plan → SQL → execute round trip, and firing
    // four at once at one provider is the reliable way to get rate-limited.
    for (const [i, q] of questions.entries()) {
      const turn = await runBiTurn({
        question: q,
        datasets,
        semantics,
        metrics,
        model: opts.model,
        preferChart: preferFor(q, i),
        execute: warehouse?.execute,
        dialect: warehouse?.dialect,
        onUpdate: () => {},
      });
      // Skip this angle rather than the whole answer — one unanswerable
      // sub-question should not lose the visuals that did work.
      if (
        turn.status !== "done" ||
        !turn.result ||
        turn.result.row_count === 0 ||
        !readsATable(turn.sql)
      ) {
        biTrace(`turn produced no data answer for ${JSON.stringify(q)}`, {
          status: turn.status,
          error: turn.error,
          rowCount: turn.result?.row_count ?? null,
          sql: turn.sql ?? null,
          readsATable: readsATable(turn.sql),
        });
        continue;
      }
      const text = turn.narrative?.trim();
      if (text) narratives.push(text);
      // Same builder the sql_query tool uses, so the caption reads identically
      // however the answer was reached.
      rawSources.push(...sqlTableSources(turn.sql, turn.result.row_count ?? null, "Visual BI"));
      // The chart's columns, checked against the rows as the dashboard
      // generator checks them (R507). Without it a chart naming a column the
      // query did not return drew an empty frame in the conversation.
      const fields = reconcileChartFields({
        chart: turn.chart,
        columns: turn.result.columns,
        rows: turn.result.rows,
      });
      if (fields.verdict !== "ok") turn.chart = fields.chart;
      // A table-only "chart" adds little next to the text answer — skip the
      // visual but still keep the narrative so the answer is data-grounded.
      if (isRenderableTurn(turn)) {
        // widgetFromBiTurn can still decline (e.g. a spec it can't render).
        const w = widgetFromBiTurn(turn, widgetSource, cap);
        if (w) widgets.push(w);
        else biTrace("widgetFromBiTurn declined the spec", { chart: turn.chart });
      } else {
        biTrace("result is not renderable as a chart", {
          chart: turn.chart,
          chartIsArray: Array.isArray(turn.chart),
          rowCount: turn.result.row_count,
        });
      }
    }

    if (narratives.length === 0 && widgets.length === 0) {
      biTrace("every turn was skipped — falling through to the agent");
      return EMPTY_BI;
    }
    const narrative = narratives.join("\n\n") || null;
    return {
      narrative,
      widgets,
      // buildSources already dedupes and numbers — a multi-visual answer hits
      // the same table several times and must not cite it three times over.
      // No KB sources here: the analyst answers from the user's data only.
      sources: buildSources([], rawSources, narrative ?? ""),
    };
  } catch (e) {
    // This catch used to be bare. A Visual BI turn that produced nothing was
    // indistinguishable from one that threw, so the only symptom either way
    // was an agent answer where a chart should have been — with nothing
    // anywhere to say which had happened, or why.
    biTrace("threw", e);
    return EMPTY_BI;
  }
}
