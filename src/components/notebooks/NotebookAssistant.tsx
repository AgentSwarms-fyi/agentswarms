// A notebook's assistant: a panel beside the cells that knows the data the
// person may use, the notebook and the kernel's frames, and proposes cells
// (src/lib/notebookAssistant.ts).
//
// It runs through /api/chat like any agent call, so the instance's default
// model, the person's model rules, their budget and Traces all apply. It may
// look at the data with the read-only warehouse tools. What it proposes is
// inserted, run or used to replace a failed cell only when the person clicks.
import { useEffect, useRef, useState } from "react";
import { Loader2, Play, Plus, Replace, Send, Sparkles, X } from "lucide-react";
import { toast } from "sonner";

import { MarkdownMessage } from "@/components/playground/MarkdownMessage";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { readChatStream } from "@/lib/chatStream";
import { settledToolCalls, withToolEvent, type ChatToolCall } from "@/lib/chatToolCalls";
import {
  assistantSystemPrompt,
  parseProposedCells,
  type CellForPrompt,
  type EstateForPrompt,
  type FrameInfo,
  type ProposedCell,
} from "@/lib/notebookAssistant";
import { describeSqlSource } from "@/lib/notebookSqlCell";
import { getNotebookEstate } from "@/utils/notebookAssistant.functions";

type Message = {
  role: "user" | "assistant";
  content: string;
  toolCalls?: ChatToolCall[];
  /**
   * The cells the reply proposes, read once when it landed: read again on
   * every render, a SQL cell's fallback name moved on (df1, then df2) as the
   * notebook changed under it (found on 8080).
   */
  proposed?: ProposedCell[];
};

/** A conversation started from a failed cell: the ask, and the cell a fix replaces. */
export type AssistantSeed = { prompt: string; targetId: string | null; nonce: number };

/** The reply's text with the cells it proposes taken out (they are drawn as cards). */
function proseOf(reply: string): string {
  return reply
    .replace(/```(python|py|sql|markdown|md)\b[^\n]*\n[\s\S]*?```/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Which proposed cell a card's buttons act on, for their accessible names:
 * a reply can propose several, each with the same Insert and Insert and run. */
function proposalName(cell: ProposedCell, i: number): string {
  if (cell.type === "sql") return `the SQL cell ${cell.name}`;
  return `proposed cell ${i + 1}, ${cell.type === "code" ? "Python" : "notes"}`;
}

export function NotebookAssistant({
  open,
  onClose,
  token,
  cells,
  takenNames,
  getFrames,
  onInsert,
  onReplace,
  seed,
}: {
  open: boolean;
  onClose: () => void;
  token: () => string | null;
  cells: () => CellForPrompt[];
  /** SQL result names in use, less the cell a fix would replace. */
  takenNames: (targetId: string | null) => string[];
  /** The kernel's frames now, or null when it is not running. */
  getFrames: () => Promise<FrameInfo[] | null>;
  onInsert: (cells: ProposedCell[], opts: { run: boolean; afterId: string | null }) => void;
  onReplace: (targetId: string, cell: ProposedCell, opts: { run: boolean }) => void;
  seed: AssistantSeed | null;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [estate, setEstate] = useState<EstateForPrompt | null>(null);
  const [estateError, setEstateError] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const handledSeed = useRef<number | null>(null);

  // What the data is, read once when the panel first opens.
  useEffect(() => {
    if (!open || estate || estateError) return;
    const t = token();
    if (!t) return;
    getNotebookEstate({ data: { access_token: t } })
      .then((e) => setEstate(e))
      .catch((e: Error) => setEstateError(e.message));
  }, [open, estate, estateError, token]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);

  const ask = async (text: string, targetId: string | null) => {
    const question = text.trim();
    if (!question || busy) return;
    setTarget(targetId);
    setInput("");
    const history: Message[] = [...messages, { role: "user", content: question }];
    setMessages([...history, { role: "assistant", content: "" }]);
    setBusy(true);
    try {
      const frames = await getFrames().catch(() => null);
      const systemPrompt = assistantSystemPrompt({ estate, cells: cells(), frames });
      const t = token();
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(t ? { Authorization: `Bearer ${t}` } : {}),
        },
        // No model named: the instance's default, under the person's rules.
        body: JSON.stringify({
          systemPrompt,
          temperature: 0.2,
          messages: history.map((m) => ({ role: m.role, content: m.content })),
          enabledTools: ["list_warehouse_tables", "warehouse_query"],
        }),
      });
      if (!resp.ok || !resp.body) {
        const why = await resp.text().catch(() => "");
        throw new Error(
          `The assistant could not answer (${resp.status}${why ? `: ${why.slice(0, 200)}` : ""})`,
        );
      }
      let reply = "";
      let calls: ChatToolCall[] = [];
      const show = (content: string, toolCalls: ChatToolCall[]) =>
        setMessages((prev) => {
          const copy = [...prev];
          copy[copy.length - 1] = { role: "assistant", content, toolCalls };
          return copy;
        });
      await readChatStream(resp.body, {
        delta: (d) => {
          reply += d;
          show(reply, calls);
        },
        tool: (e) => {
          calls = withToolEvent(calls, e);
          show(reply, calls);
        },
      });
      const final = reply || "(no answer)";
      const proposed = parseProposedCells(final, takenNames(targetId));
      setMessages((prev) => {
        const copy = [...prev];
        copy[copy.length - 1] = {
          role: "assistant",
          content: final,
          toolCalls: settledToolCalls(calls),
          proposed,
        };
        return copy;
      });
    } catch (e) {
      toast.error((e as Error).message);
      setMessages((prev) => prev.slice(0, -1));
    } finally {
      setBusy(false);
    }
  };

  // A failed cell's "Fix with AI" opens the panel with its ask, once.
  useEffect(() => {
    if (!open || !seed || handledSeed.current === seed.nonce || busy) return;
    handledSeed.current = seed.nonce;
    void ask(seed.prompt, seed.targetId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per seed
  }, [open, seed]);

  if (!open) return null;
  return (
    <aside
      aria-label="Notebook assistant"
      className="fixed bottom-4 right-4 top-20 z-30 flex w-[min(26rem,calc(100vw-2rem))] flex-col rounded-xl border border-border bg-background shadow-xl"
    >
      <div className="flex items-center gap-2 border-b border-border/70 px-4 py-2.5">
        <Sparkles className="h-4 w-4 text-primary" aria-hidden />
        <p className="text-sm font-semibold">Notebook assistant</p>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto h-7 w-7 p-0"
          aria-label="Close the assistant"
          onClick={onClose}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
      <p className="border-b border-border/60 px-4 py-2 text-[11px] text-muted-foreground">
        {estate
          ? `Knows your ${estate.tables.length}${estate.moreTables ? "+" : ""} lakehouse tables, ${estate.connections.length} connection${estate.connections.length === 1 ? "" : "s"}, this notebook's cells and the kernel's frames.`
          : estateError
            ? `Could not read your data (${estateError}); it knows this notebook.`
            : "Reading what data you have…"}{" "}
        Nothing it writes runs until you click.
      </p>

      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm">
        {messages.length === 0 ? (
          <div className="space-y-2 text-xs text-muted-foreground">
            <p>Ask for the cells you want, for example:</p>
            {[
              "Show monthly revenue from the lakehouse as a line chart",
              "Clean df1: drop empty rows and write it to a lakehouse table",
              "Build a Streamlit view to filter the orders by region",
            ].map((example) => (
              <button
                key={example}
                type="button"
                className="block w-full rounded-md border border-border/70 px-3 py-2 text-left hover:bg-muted/60"
                onClick={() => void ask(example, null)}
              >
                {example}
              </button>
            ))}
          </div>
        ) : null}
        {messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="ml-6 whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 text-xs">
              {m.content.length > 600 ? `${m.content.slice(0, 600)}…` : m.content}
            </div>
          ) : (
            <AssistantReply
              key={i}
              message={m}
              pending={busy && i === messages.length - 1}
              fixTarget={i === messages.length - 1 ? target : null}
              onInsert={(cellsToAdd, run) => onInsert(cellsToAdd, { run, afterId: target })}
              onReplace={(cell, run) => target && onReplace(target, cell, { run })}
            />
          ),
        )}
      </div>

      <form
        className="flex items-end gap-2 border-t border-border/70 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(input, null);
        }}
      >
        <Textarea
          aria-label="Ask the notebook assistant"
          placeholder="What should the next cells do?"
          value={input}
          rows={2}
          className="min-h-0 resize-none text-sm"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void ask(input, null);
            }
          }}
        />
        <Button type="submit" size="sm" className="h-9 gap-1" disabled={busy || !input.trim()}>
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Send className="h-3.5 w-3.5" />
          )}
          Ask
        </Button>
      </form>
    </aside>
  );
}

function AssistantReply({
  message,
  pending,
  fixTarget,
  onInsert,
  onReplace,
}: {
  message: Message;
  pending: boolean;
  fixTarget: string | null;
  onInsert: (cells: ProposedCell[], run: boolean) => void;
  onReplace: (cell: ProposedCell, run: boolean) => void;
}) {
  const proposed = pending ? [] : (message.proposed ?? []);
  const prose = proseOf(message.content);
  const looked = (message.toolCalls ?? []).length;
  return (
    <div className="space-y-2">
      {prose ? (
        <div className="prose prose-sm dark:prose-invert max-w-none text-sm">
          <MarkdownMessage content={prose} />
        </div>
      ) : pending ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Thinking…
        </p>
      ) : null}
      {looked ? (
        <p className="text-[11px] text-muted-foreground">
          Looked at your data {looked} time{looked === 1 ? "" : "s"}.
        </p>
      ) : null}
      {proposed.map((cell, i) => (
        <div key={i} className="overflow-hidden rounded-lg border border-border/70">
          <div className="flex items-center gap-2 border-b border-border/60 bg-muted/40 px-3 py-1.5 text-[11px]">
            <span className="font-medium uppercase tracking-wide">
              {cell.type === "sql" ? "SQL" : cell.type === "code" ? "Python" : "Markdown"}
            </span>
            {cell.type === "sql" ? (
              <span className="text-muted-foreground">
                → <code className="font-mono">{cell.name}</code> on{" "}
                {describeSqlSource(cell.dataSource)}
              </span>
            ) : null}
          </div>
          <pre className="max-h-56 overflow-auto px-3 py-2 font-mono text-[11px] leading-relaxed">
            {cell.source}
          </pre>
          <div className="flex flex-wrap gap-1.5 border-t border-border/60 px-2 py-1.5">
            {fixTarget && proposed.length === 1 && cell.type !== "markdown" ? (
              <>
                <Button
                  size="sm"
                  variant="default"
                  className="h-7 gap-1 text-xs"
                  onClick={() => onReplace(cell, true)}
                  aria-label={`Replace and run with ${proposalName(cell, i)}`}
                >
                  <Replace className="h-3 w-3" /> Replace and run
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 text-xs"
                  onClick={() => onReplace(cell, false)}
                  aria-label={`Replace cell with ${proposalName(cell, i)}`}
                >
                  Replace cell
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 text-xs"
                  onClick={() => onInsert([cell], false)}
                  aria-label={`Insert ${proposalName(cell, i)}`}
                >
                  <Plus className="h-3 w-3" /> Insert
                </Button>
                {cell.type !== "markdown" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-xs"
                    onClick={() => onInsert([cell], true)}
                    aria-label={`Insert and run ${proposalName(cell, i)}`}
                  >
                    <Play className="h-3 w-3" /> Insert and run
                  </Button>
                ) : null}
              </>
            )}
          </div>
        </div>
      ))}
      {proposed.length > 1 ? (
        <Button
          size="sm"
          variant="secondary"
          className="h-7 gap-1 text-xs"
          onClick={() => onInsert(proposed, false)}
        >
          <Plus className="h-3 w-3" /> Insert all {proposed.length} cells
        </Button>
      ) : null}
    </div>
  );
}
