// Gathers one person's own data for "Download my data", opened with their own
// key, and hands each file to a sink (the route streams them into a ZIP).
//
// Every read is the caller's own rows: each query names `user_id`, and the
// documents are read from the caller's own folder. A part that cannot be read
// is noted in the README and the rest still goes in; an item whose key is gone
// is listed in unreadable.json with the reason, never dropped without a word.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  CONNECTION_LISTS,
  EXPORT_RUNS_MAX,
  EXPORT_TRACES_MAX,
  chatMarkdown,
  documentEntry,
  entryName,
  type ExportGap,
  type ExportMessage,
  type ExportSummary,
} from "@/lib/accountExport";
import { openMessage, openTitle } from "@/utils/chat/sealedChat.server";
import {
  openAnalystTitle,
  openAnalystTurns,
  openJson,
  threadWhere,
  unreadableReason,
} from "@/utils/chat/sealedThreads.server";
import { openMemoryContent, openScratchpad, openSummary } from "@/utils/memory/sealed.server";
import { openApprovalRows, openNotificationRow } from "@/utils/sealedInbox.server";
import { openRunRow } from "@/utils/observability/sealedRuns.server";
import { openTraceRow } from "@/utils/observability/sealedTraces.server";
import { openText } from "@/utils/providers/crypto.server";
import { getStoredFile } from "@/utils/storage/storedFiles.server";

/** The download was cancelled (the tab closed): stop reading, write nothing more. */
export class ExportCancelled extends Error {
  constructor() {
    super("The download was cancelled");
    this.name = "ExportCancelled";
  }
}

export type ExportSink = {
  /** One file. `stored`: already compressed (a document), so not compressed again. */
  add(path: string, data: string | Uint8Array, opts?: { stored?: boolean }): void | Promise<void>;
};

const PAGE = 1000;

type Page = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
type Query = {
  eq(column: string, value: string): Query;
  in(column: string, values: string[]): Query;
  order(column: string, opts: { ascending: boolean }): Query;
  range(from: number, to: number): Page;
};
const table = (name: string) =>
  (supabaseAdmin as unknown as { from(t: string): { select(c: string): Query } }).from(name);

/**
 * The caller's rows of one table, `user_id` first among the filters, paged.
 * With `max`, the newest `max` only, and whether there were more.
 */
async function ownRows<T>(
  userId: string,
  name: string,
  columns: string,
  opts: {
    where?: Array<[string, string]>;
    order?: string;
    ascending?: boolean;
    /** A unique column to order ties by, so pages do not overlap. */
    tiebreak?: string | null;
    max?: number;
  } = {},
): Promise<{ rows: T[]; capped: boolean }> {
  const out: T[] = [];
  const want = opts.max ?? Infinity;
  for (let from = 0; ; from += PAGE) {
    let q = table(name).select(columns).eq("user_id", userId);
    for (const [c, v] of opts.where ?? []) q = q.eq(c, v);
    if (opts.order) q = q.order(opts.order, { ascending: opts.ascending ?? true });
    if (opts.tiebreak !== null) q = q.order(opts.tiebreak ?? "id", { ascending: true });
    const { data, error } = await q.range(from, from + PAGE - 1);
    if (error) throw new Error(`${name}: ${error.message}`);
    const page = (data ?? []) as T[];
    out.push(...page);
    if (out.length > want) return { rows: out.slice(0, want), capped: true };
    if (page.length < PAGE) return { rows: out, capped: false };
  }
}

const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";

type Conversation = {
  id: string;
  title: string;
  agent_id: string | null;
  created_at: string;
  updated_at: string;
};
type MessageRow = {
  id: string;
  role: string;
  content: string;
  metadata: unknown;
  created_at: string;
};

/** Writes the caller's data to `sink` and answers what went in. README and unreadable.json come last. */
export async function writeMyData(userId: string, sink: ExportSink): Promise<ExportSummary> {
  const summary: ExportSummary = { counts: [], unreadable: [], problems: [], capped: [] };
  const gap = (g: ExportGap) => summary.unreadable.push(g);
  const part = async (label: string, run: () => Promise<number>) => {
    try {
      summary.counts.push({ part: label, count: await run() });
    } catch (e) {
      if (e instanceof ExportCancelled) throw e;
      summary.problems.push(`${label}: ${(e as Error).message}`);
    }
  };

  await part("Agent conversations", async () => {
    const { rows: convs } = await ownRows<Conversation>(
      userId,
      "conversations",
      "id, title, agent_id, created_at, updated_at",
      { order: "created_at" },
    );
    const agentIds = [...new Set(convs.map((c) => c.agent_id).filter((a): a is string => !!a))];
    const agentName = new Map<string, string>();
    for (let i = 0; i < agentIds.length; i += 200) {
      const { data } = await table("agents")
        .select("id, name")
        .in("id", agentIds.slice(i, i + 200))
        .range(0, 199);
      for (const a of (data ?? []) as Array<{ id: string; name: string }>)
        agentName.set(a.id, a.name);
    }
    const index: unknown[] = [];
    for (const c of convs) {
      const title = await openTitle(c);
      if (title.unreadable)
        gap({ what: "Agent conversation title", id: c.id, reason: title.unreadable });
      const { rows } = await ownRows<MessageRow>(
        userId,
        "messages",
        "id, role, content, metadata, created_at",
        { where: [["conversation_id", c.id]], order: "created_at" },
      );
      const messages: ExportMessage[] = [];
      for (const m of rows) {
        const opened = await openMessage(m);
        if (opened.unreadable)
          gap({ what: "Agent conversation message", id: m.id, reason: opened.unreadable });
        messages.push({
          role: m.role,
          created_at: m.created_at,
          content: opened.content,
          unreadable: opened.unreadable,
        });
      }
      const agent = c.agent_id ? (agentName.get(c.agent_id) ?? null) : null;
      const item = { id: c.id, title: title.title, created_at: c.created_at };
      await sink.add(
        entryName("agent-chats", item, "md"),
        chatMarkdown({ title: title.title, agent, created_at: c.created_at, messages }),
      );
      index.push({ ...item, updated_at: c.updated_at, agent, messages });
    }
    await sink.add("agent-chats/agent-chats.json", json(index));
    return convs.length;
  });

  await part("Documents", async () => {
    let n = 0;
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await supabaseAdmin.storage
        .from("chat-docs")
        .list(userId, { limit: PAGE, offset, sortBy: { column: "name", order: "asc" } });
      if (error) throw new Error(error.message);
      for (const o of data ?? []) {
        if (o.id === null) continue; // a folder; documents sit directly in the owner's
        const path = `${userId}/${o.name}`;
        try {
          const file = await getStoredFile("chat-docs", path);
          if (!file) continue;
          await sink.add(documentEntry(path), file.bytes, { stored: true });
          n++;
        } catch (e) {
          gap({ what: "Document", id: o.name, reason: unreadableReason(e) });
        }
      }
      if ((data ?? []).length < PAGE) return n;
    }
  });

  await part("Swarm conversations", async () => {
    const { rows } = await ownRows<{
      id: string;
      swarm_id: string | null;
      title: string;
      messages: unknown;
      created_at: string;
      updated_at: string;
    }>(userId, "swarm_chats", "id, swarm_id, title, messages, created_at, updated_at", {
      order: "created_at",
    });
    for (const r of rows) {
      let title = "Cannot be read";
      let messages: unknown = null;
      try {
        title = await openText(r.title, threadWhere.swarmTitle(r.id));
        messages = await openJson<unknown>(r.messages, threadWhere.swarmMessages(r.id));
      } catch (e) {
        gap({ what: "Swarm conversation", id: r.id, reason: unreadableReason(e) });
      }
      await sink.add(
        entryName("swarm-chats", { id: r.id, title, created_at: r.created_at }, "json"),
        json({ id: r.id, swarm_id: r.swarm_id, title, created_at: r.created_at, messages }),
      );
    }
    return rows.length;
  });

  await part("AI Analyst threads", async () => {
    const { rows } = await ownRows<{
      id: string;
      analyst_id: string | null;
      title: string;
      turns: unknown;
      created_at: string;
      updated_at: string;
    }>(userId, "ai_analyst_threads", "id, analyst_id, title, turns, created_at, updated_at", {
      order: "created_at",
    });
    for (const r of rows) {
      let title = "Cannot be read";
      let turns: unknown = null;
      try {
        title = await openAnalystTitle(r);
        turns = await openAnalystTurns<unknown>(r);
      } catch (e) {
        gap({ what: "AI Analyst thread", id: r.id, reason: unreadableReason(e) });
      }
      await sink.add(
        entryName("analyst-threads", { id: r.id, title, created_at: r.created_at }, "json"),
        json({ id: r.id, analyst_id: r.analyst_id, title, created_at: r.created_at, turns }),
      );
    }
    return rows.length;
  });

  await part("Memories", async () => {
    const { rows } = await ownRows<{ id: string; content: string } & Record<string, unknown>>(
      userId,
      "agent_memory_items",
      "id, agent_id, conversation_id, kind, content, keywords, created_at, expires_at",
      { order: "created_at" },
    );
    const items = [];
    for (const r of rows) {
      try {
        items.push({ ...r, content: await openMemoryContent(r) });
      } catch (e) {
        const reason = unreadableReason(e);
        gap({ what: "Memory", id: r.id, reason });
        items.push({ ...r, content: null, unreadable: reason });
      }
    }
    await sink.add("memory/memories.json", json(items));
    return rows.length;
  });

  await part("Conversation summaries", async () => {
    const { rows } = await ownRows<{
      conversation_id: string;
      summary: string | null;
      scratchpad: unknown;
      updated_at: string;
    }>(userId, "conversation_memory", "conversation_id, summary, scratchpad, updated_at", {
      order: "updated_at",
      tiebreak: "conversation_id",
    });
    const out = [];
    for (const r of rows) {
      try {
        out.push({
          conversation_id: r.conversation_id,
          updated_at: r.updated_at,
          summary: await openSummary(r.conversation_id, r.summary),
          scratchpad: await openScratchpad(r.conversation_id, r.scratchpad),
        });
      } catch (e) {
        const reason = unreadableReason(e);
        gap({ what: "Conversation summary", id: r.conversation_id, reason });
        out.push({
          conversation_id: r.conversation_id,
          updated_at: r.updated_at,
          unreadable: reason,
        });
      }
    }
    await sink.add("memory/conversation-summaries.json", json(out));
    return rows.length;
  });

  await part("Notifications", async () => {
    const { rows } = await ownRows<{ id: string; title: string; body: string }>(
      userId,
      "notifications",
      "id, kind, title, body, link, created_at, read_at",
      { order: "created_at" },
    );
    const out = [];
    for (const r of rows) {
      const opened = await openNotificationRow(r);
      if (opened.body_unreadable)
        gap({ what: "Notification", id: r.id, reason: opened.body_unreadable });
      out.push(opened);
    }
    await sink.add("inbox/notifications.json", json(out));
    return rows.length;
  });

  await part("Approval requests", async () => {
    const { rows } = await ownRows<{ id: string; description: string | null; payload: unknown }>(
      userId,
      "approvals",
      "id, action_type, action_title, agent_name, description, payload, status, risk_level, swarm_run_id, created_at, decided_at",
      { order: "created_at" },
    );
    const opened = await openApprovalRows(rows);
    for (const r of opened)
      if (r.body_unreadable) gap({ what: "Approval request", id: r.id, reason: r.body_unreadable });
    await sink.add("inbox/approvals.json", json(opened));
    return rows.length;
  });

  await part("Swarm runs", async () => {
    const { rows, capped } = await ownRows<{
      id: string;
      input_prompt: string | null;
      final_output: string | null;
    }>(
      userId,
      "swarm_runs",
      "id, swarm_id, swarm_name, status, input_prompt, final_output, error_message, step_count, total_tokens_in, total_tokens_out, total_cost_usd, started_at, finished_at",
      { order: "started_at", ascending: false, max: EXPORT_RUNS_MAX },
    );
    if (capped) summary.capped.push("swarm runs");
    const out = [];
    for (const r of rows) {
      const opened = await openRunRow(r);
      if (opened.body_unreadable)
        gap({ what: "Swarm run", id: r.id, reason: opened.body_unreadable });
      out.push(opened);
    }
    await sink.add("activity/swarm-runs.json", json(out));
    return rows.length;
  });

  await part("Model calls", async () => {
    const { rows, capped } = await ownRows<{
      id: string;
      prompt: string | null;
      request_payload: unknown;
      response_payload: unknown;
      tool_calls: unknown;
    }>(
      userId,
      "execution_traces",
      "id, agent_name, llm_provider, llm_model, status, prompt, request_payload, response_payload, tool_calls, tokens_in, tokens_out, cost_usd, latency_ms, error_message, created_at",
      { order: "created_at", ascending: false, max: EXPORT_TRACES_MAX },
    );
    if (capped) summary.capped.push("model calls");
    const out = [];
    for (const r of rows) {
      const opened = await openTraceRow(r);
      if (opened.body_unreadable)
        gap({ what: "Model call", id: r.id, reason: opened.body_unreadable });
      out.push(opened);
    }
    await sink.add("activity/model-calls.json", json(out));
    return rows.length;
  });

  await part("Connections (names only)", async () => {
    const lists: Record<string, unknown[]> = {};
    let n = 0;
    for (const l of CONNECTION_LISTS) {
      try {
        const { rows } = await ownRows<unknown>(userId, l.table, l.columns, { tiebreak: null });
        lists[l.label] = rows;
        n += rows.length;
      } catch (e) {
        if (e instanceof ExportCancelled) throw e;
        summary.problems.push(`${l.label}: ${(e as Error).message}`);
      }
    }
    await sink.add("connections.json", json(lists));
    return n;
  });

  return summary;
}
