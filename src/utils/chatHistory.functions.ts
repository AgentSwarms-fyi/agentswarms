// Agent Chat's conversations and messages, read and written through the
// server (R446). Messages and titles are sealed under their owner's user key,
// which the browser does not hold, so the chat page no longer reads or writes
// these rows itself. Each function acts for the signed-in caller on the
// caller's own rows only, as the tables' row-level security did for the
// browser. Deleting stays in the browser, under that same security: it reads
// nothing.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { callerFailure } from "@/utils/callerLookup.server";
import type { Json } from "@/integrations/supabase/types";
import {
  DEFAULT_TITLE,
  openMessage,
  openTitle,
  sealMessage,
  sealTitle,
} from "@/utils/chat/sealedChat.server";
import { askOf } from "@/lib/askUser";
import { userErrorMessage } from "@/lib/userError";

type Fail = { ok: false; error: string };

/**
 * What the server log keeps of a failure: the database's code and message
 * (a SQLSTATE such as 42501, or PostgREST's PGRST…), or a thrown error's name
 * and message. Never the whole error. FOUND IN REVIEW (PR 214): a database
 * error's `details` and `hint` can carry the row's own values (a failed
 * foreign key names the agent id it refused), and the log needs only which
 * operation failed and how.
 */
export function failureForLog(error: unknown): { code?: string; message: string } {
  if (error instanceof Error) return { code: error.name, message: error.message };
  if (error && typeof error === "object") {
    const e = error as { code?: unknown; message?: unknown };
    return {
      ...(typeof e.code === "string" && e.code ? { code: e.code } : {}),
      message: typeof e.message === "string" ? e.message : "(no message)",
    };
  }
  return { message: String(error) };
}

/**
 * A failed read, write or seal, for the chat page. The database's or the
 * sealing code's own text was what the page showed; it goes to the server
 * log (failureForLog), and the page gets words. The app's own sentences are
 * kept.
 */
function failed(where: string, error: unknown): Fail {
  console.error(`chatHistory: ${where} failed:`, failureForLog(error));
  return { ok: false, error: userErrorMessage(error, "Try again in a moment.") };
}

async function callerId(accessToken: string): Promise<string | Fail> {
  const { data, error } = await supabaseAdmin.auth.getUser(accessToken);
  if (error || !data?.user) return { ok: false, error: callerFailure(error, "Unauthorized") };
  return data.user.id;
}

const token = z.string().min(1);
const id = z.string().uuid();

export type ConversationView = {
  id: string;
  user_id: string;
  agent_id: string;
  title: string;
  /** Set when the title cannot be opened; `title` then says so. */
  unreadable: string | null;
  created_at: string;
  updated_at: string;
  /** Its agent's latest reply asked a question the person has not answered. */
  waiting_on_user: boolean;
};

export type MessageView = {
  id: string;
  conversation_id: string;
  user_id: string;
  role: string;
  content: string;
  metadata: Json | null;
  /** Set when the message cannot be opened; `content` is then empty. */
  unreadable: string | null;
  created_at: string;
};

type ListedRow = {
  id: string;
  user_id: string;
  agent_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  /** Absent where migration 20261230000000 is not applied. */
  waiting_on_user?: boolean | null;
};

async function openConversation(row: ListedRow): Promise<ConversationView> {
  const t = await openTitle(row);
  return {
    ...row,
    title: t.title,
    unreadable: t.unreadable,
    waiting_on_user: row.waiting_on_user === true,
  };
}

const LISTED = "id, user_id, agent_id, title, created_at, updated_at";

/**
 * The column a database without migration 20261230000000 lacks. Read without
 * it there: the list loses only its "Waiting on you" marks.
 */
function lacksWaiting(error: { code?: string; message?: string } | null): boolean {
  return (
    !!error &&
    (error.code === "42703" ||
      error.code === "PGRST204" ||
      /waiting_on_user/.test(error.message ?? ""))
  );
}

/** The caller's conversations with one agent, last used first, titles opened. */
export const listConversations = createServerFn({ method: "POST" })
  .validator((v: unknown) => z.object({ access_token: token, agent_id: id }).parse(v))
  .handler(async ({ data }): Promise<{ ok: true; conversations: ConversationView[] } | Fail> => {
    const user = await callerId(data.access_token);
    if (typeof user !== "string") return user;
    const read = async (columns: string) => {
      const r = await supabaseAdmin
        .from("conversations")
        .select(columns)
        .eq("user_id", user)
        .eq("agent_id", data.agent_id)
        .order("updated_at", { ascending: false });
      return { rows: r.data as unknown as ListedRow[] | null, error: r.error };
    };
    let { rows, error } = await read(`${LISTED}, waiting_on_user`);
    if (lacksWaiting(error)) ({ rows, error } = await read(LISTED));
    if (error) return failed("listing conversations", error);
    return { ok: true, conversations: await Promise.all((rows ?? []).map(openConversation)) };
  });

/** A new conversation with an agent, titled as every one starts. */
export const startConversation = createServerFn({ method: "POST" })
  .validator((v: unknown) => z.object({ access_token: token, agent_id: id }).parse(v))
  .handler(async ({ data }): Promise<{ ok: true; conversation: ConversationView } | Fail> => {
    const user = await callerId(data.access_token);
    if (typeof user !== "string") return user;
    const { data: row, error } = await supabaseAdmin
      .from("conversations")
      .insert({ user_id: user, agent_id: data.agent_id, title: DEFAULT_TITLE })
      .select(LISTED)
      .single();
    if (error) return failed("starting a conversation", error);
    if (!row) return { ok: false, error: "No conversation came back. Try again in a moment." };
    return { ok: true, conversation: await openConversation(row) };
  });

/** Name one of the caller's conversations; the title is sealed under their key. */
export const setConversationTitle = createServerFn({ method: "POST" })
  .validator((v: unknown) =>
    z.object({ access_token: token, id, title: z.string().trim().min(1).max(200) }).parse(v),
  )
  .handler(async ({ data }): Promise<{ ok: true } | Fail> => {
    const user = await callerId(data.access_token);
    if (typeof user !== "string") return user;
    let title: string;
    try {
      title = await sealTitle(user, data.id, data.title);
    } catch (e) {
      return failed("sealing a title", e);
    }
    const { data: moved, error } = await supabaseAdmin
      .from("conversations")
      .update({ title })
      .eq("id", data.id)
      .eq("user_id", user)
      .select("id");
    if (error) return failed("renaming a conversation", error);
    if (!moved?.length) return { ok: false, error: "There is no such conversation of yours" };
    return { ok: true };
  });

/**
 * Whether one of the caller's conversations waits on them. Saving a message
 * sets it; this puts it right when a message is deleted (the question itself,
 * or the reply after one), as the chat list's mark follows the latest message.
 */
export const setConversationWaiting = createServerFn({ method: "POST" })
  .validator((v: unknown) => z.object({ access_token: token, id, waiting: z.boolean() }).parse(v))
  .handler(async ({ data }): Promise<{ ok: true } | Fail> => {
    const user = await callerId(data.access_token);
    if (typeof user !== "string") return user;
    const { data: moved, error } = await supabaseAdmin
      .from("conversations")
      .update({ waiting_on_user: data.waiting })
      .eq("id", data.id)
      .eq("user_id", user)
      .select("id");
    // Before migration 20261230000000 there is no mark to put right.
    if (lacksWaiting(error)) return { ok: true };
    if (error) return failed("marking a conversation", error);
    if (!moved?.length) return { ok: false, error: "There is no such conversation of yours" };
    return { ok: true };
  });

/** One of the caller's conversations, its messages opened, oldest first. */
export const listMessages = createServerFn({ method: "POST" })
  .validator((v: unknown) => z.object({ access_token: token, conversation_id: id }).parse(v))
  .handler(async ({ data }): Promise<{ ok: true; messages: MessageView[] } | Fail> => {
    const user = await callerId(data.access_token);
    if (typeof user !== "string") return user;
    const { data: rows, error } = await supabaseAdmin
      .from("messages")
      .select("id, conversation_id, user_id, role, content, metadata, created_at")
      .eq("conversation_id", data.conversation_id)
      .eq("user_id", user)
      .order("created_at", { ascending: true });
    if (error) return failed("listing messages", error);
    const messages = await Promise.all(
      (rows ?? []).map(async (row): Promise<MessageView> => {
        const opened = await openMessage(row);
        return { ...row, ...opened, metadata: (opened.metadata ?? null) as Json | null };
      }),
    );
    return { ok: true, messages };
  });

// A reply can be long, and a document message carries a thumbnail.
const MAX_CONTENT = 1_000_000;
const MAX_METADATA = 4_000_000;

/** Save a message to one of the caller's conversations, sealed under their key. */
export const saveMessage = createServerFn({ method: "POST" })
  .validator((v: unknown) =>
    z
      .object({
        access_token: token,
        conversation_id: id,
        role: z.enum(["user", "assistant", "system"]),
        content: z.string().max(MAX_CONTENT),
        metadata: z.record(z.string(), z.unknown()).nullable().optional(),
      })
      .refine((m) => JSON.stringify(m.metadata ?? {}).length <= MAX_METADATA, {
        message: "The message's metadata is too large to keep",
      })
      .parse(v),
  )
  .handler(async ({ data }): Promise<{ ok: true; id: string } | Fail> => {
    const user = await callerId(data.access_token);
    if (typeof user !== "string") return user;
    // Only into a conversation of the caller's own.
    const { data: convo, error: convoErr } = await supabaseAdmin
      .from("conversations")
      .select("id")
      .eq("id", data.conversation_id)
      .eq("user_id", user)
      .maybeSingle();
    if (convoErr) return failed("finding the conversation", convoErr);
    if (!convo) return { ok: false, error: "There is no such conversation of yours" };
    const messageId = crypto.randomUUID();
    let sealed: Awaited<ReturnType<typeof sealMessage>>;
    try {
      sealed = await sealMessage(user, messageId, data.content, data.metadata ?? null);
    } catch (e) {
      return failed("sealing a message", e);
    }
    const { error } = await supabaseAdmin.from("messages").insert({
      id: messageId,
      conversation_id: data.conversation_id,
      user_id: user,
      role: data.role,
      content: sealed.content,
      metadata: (sealed.metadata ?? {}) as never,
    });
    if (error) return failed("saving a message", error);
    // The chat list is ordered and grouped by when a chat was last used
    // (src/lib/chatList.ts), so a new message marks its conversation used now.
    // It also says whether the conversation now waits on its person: a reply
    // that asked a question does, anything after it does not. If this fails,
    // only the chat's place and mark in the list are stale: the message
    // itself is saved, so it is not reported as a failure.
    const used = { updated_at: new Date().toISOString() };
    const waiting =
      data.role === "system" ? {} : { waiting_on_user: askOf(data.metadata) !== null };
    const { error: markError } = await supabaseAdmin
      .from("conversations")
      .update({ ...used, ...waiting })
      .eq("id", data.conversation_id)
      .eq("user_id", user);
    if (lacksWaiting(markError)) {
      await supabaseAdmin
        .from("conversations")
        .update(used)
        .eq("id", data.conversation_id)
        .eq("user_id", user);
    }
    return { ok: true, id: messageId };
  });
