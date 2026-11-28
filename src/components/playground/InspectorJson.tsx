import { memo, useMemo, useState, type ReactNode } from "react";
import { ArrowDownLeft, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  deltaPreview,
  foldEvents,
  jsonTokens,
  looksLikeStream,
  parseStream,
  prettyJson,
  streamAnswer,
  type JsonTokenKind,
  type StreamEvent,
} from "@/lib/inspectorStream";

/**
 * The Agent Chat Inspector's code view: JSON on a dark background, keys,
 * strings, numbers and true/false/null each in their own colour, and the
 * streamed response readable as its events, as the answer, or as it came.
 *
 * Dark in the light theme too, the way an editor shows code: the colours
 * are picked for one background, so they read the same everywhere.
 *
 * Tokens become React text, never HTML. The response is the model's and the
 * provider's text, and nothing in it is ever parsed as markup.
 */

const TOKEN_CLASS: Record<Exclude<JsonTokenKind, "plain">, string> = {
  key: "text-[#79c0ff]",
  string: "text-[#7ee787]",
  number: "text-[#ffa657]",
  literal: "text-[#d2a8ff]",
};

/** Past this many tokens a block shows as plain text: colouring it costs
 *  more than it helps, and a request with a pasted file can be megabytes. */
export const MAX_COLOURED_TOKENS = 20_000;

const DARK = "rounded-md border border-white/10 bg-[#0d1117] text-[#e6edf3] [color-scheme:dark]";
const CODE =
  "font-mono text-[11px] leading-relaxed whitespace-pre-wrap wrap-anywhere selection:bg-sky-500/30";
const MUTED = "text-[#8b949e]";

function colour(text: string): ReactNode[] | null {
  const tokens = jsonTokens(text);
  if (tokens.length > MAX_COLOURED_TOKENS) return null;
  return tokens.map((t, i) =>
    t.kind === "plain" ? (
      t.text
    ) : (
      <span key={i} className={TOKEN_CLASS[t.kind]}>
        {t.text}
      </span>
    ),
  );
}

/** Coloured JSON text, without a box. Memoised: the chat page re-renders on
 *  every key typed, and the same text must not be split again each time. */
const JsonText = memo(function JsonText({ text, json }: { text: string; json: boolean }) {
  const parts = useMemo(() => (json ? colour(text) : null), [text, json]);
  return <code>{parts ?? text}</code>;
});

/** A dark code box. `json` false shows the text as it is, uncoloured. */
export const JsonBlock = memo(function JsonBlock({
  text,
  json = true,
  className,
}: {
  text: string;
  json?: boolean;
  className?: string;
}) {
  return (
    <pre className={cn(DARK, CODE, "p-2.5 overflow-auto", className)}>
      <JsonText text={text} json={json} />
    </pre>
  );
});

/** A value shown as indented, coloured JSON. */
export const JsonValue = memo(function JsonValue({
  value,
  className,
}: {
  value: unknown;
  className?: string;
}) {
  const text = useMemo(() => JSON.stringify(value, null, 2) ?? "", [value]);
  return <JsonBlock text={text} className={className} />;
});

type ResponseShape =
  | { kind: "empty" }
  | { kind: "json"; pretty: string }
  | { kind: "text" }
  | { kind: "stream"; events: StreamEvent[]; answer: { text: string; reasoning: string } };

function readResponse(text: string): ResponseShape {
  if (!text) return { kind: "empty" };
  const pretty = prettyJson(text);
  if (pretty !== null) return { kind: "json", pretty };
  if (looksLikeStream(text)) {
    const events = parseStream(text);
    if (events.length > 0) return { kind: "stream", events, answer: streamAnswer(events) };
  }
  return { kind: "text" };
}

type View = "events" | "answer" | "raw";

const VIEWS: { id: View; label: string }[] = [
  { id: "events", label: "Events" },
  { id: "answer", label: "Answer" },
  { id: "raw", label: "Raw" },
];

/** The Response section of the Inspector: its header, Copy, and the body. */
export function InspectorResponse({
  text,
  thinking,
  onCopy,
}: {
  text: string;
  thinking: boolean;
  onCopy: (text: string) => void;
}) {
  // Events first: the Inspector is for seeing what came back, and the
  // events are what came back. Kept from one reply to the next.
  const [view, setView] = useState<View>("events");
  // "Show all" for this response only; the next response folds again.
  const [showAllFor, setShowAllFor] = useState<string | null>(null);
  const shape = useMemo(() => readResponse(text), [text]);

  const copyText =
    shape.kind === "json"
      ? shape.pretty
      : shape.kind === "stream" && view === "answer"
        ? shape.answer.text
        : text;

  return (
    <section>
      <div className="flex items-center justify-between mb-1.5">
        <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
          <ArrowDownLeft className="h-3 w-3 text-nexus-glow" /> Response
          {thinking && <span className="text-[9px] text-amber-400 animate-pulse">streaming…</span>}
        </p>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-[10px]"
          onClick={() => onCopy(copyText)}
          disabled={!copyText}
        >
          <Copy className="h-3 w-3 mr-1" /> Copy
        </Button>
      </div>

      {shape.kind === "empty" ? (
        <div className={cn(DARK, CODE, MUTED, "p-2.5")}>
          {thinking ? "Waiting for first byte…" : "(empty)"}
        </div>
      ) : shape.kind === "json" ? (
        <JsonBlock text={shape.pretty} className="max-h-[40vh]" />
      ) : shape.kind === "text" ? (
        <JsonBlock text={text} json={false} className="max-h-[40vh]" />
      ) : (
        <div className={cn(DARK, "overflow-hidden")}>
          <div
            role="group"
            aria-label="Response view"
            className="flex items-center gap-1 border-b border-white/10 px-1.5 py-1"
          >
            {VIEWS.map((v) => (
              <button
                key={v.id}
                type="button"
                aria-pressed={view === v.id}
                onClick={() => setView(v.id)}
                className={cn(
                  "rounded px-2 py-0.5 text-[10px] font-medium transition-colors",
                  view === v.id
                    ? "bg-white/10 text-[#e6edf3]"
                    : "text-[#8b949e] hover:text-[#e6edf3]",
                )}
              >
                {v.label}
                {v.id === "events" && (
                  <span className="ml-1 font-mono text-[#8b949e]">{shape.events.length}</span>
                )}
              </button>
            ))}
          </div>
          <div className="max-h-[40vh] overflow-auto">
            {view === "events" ? (
              <StreamEvents
                events={shape.events}
                showAll={showAllFor === text}
                onShowAll={() => setShowAllFor(text)}
              />
            ) : view === "answer" ? (
              <StreamAnswer answer={shape.answer} />
            ) : (
              <pre className={cn(CODE, "p-2.5")}>{text}</pre>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function StreamEvents({
  events,
  showAll,
  onShowAll,
}: {
  events: StreamEvent[];
  showAll: boolean;
  onShowAll: () => void;
}) {
  const { head, hidden, tail } = foldEvents(events, showAll);
  return (
    <ol className="divide-y divide-white/5">
      {head.map((e) => (
        <StreamEventRow key={e.n} e={e} />
      ))}
      {hidden > 0 && (
        <li className="px-2.5 py-1.5">
          <button
            type="button"
            onClick={onShowAll}
            className="w-full rounded border border-dashed border-white/15 py-1 text-[10px] text-[#8b949e] hover:text-[#e6edf3] hover:border-white/30"
          >
            Show {hidden} more event{hidden === 1 ? "" : "s"}
          </button>
        </li>
      )}
      {tail.map((e) => (
        <StreamEventRow key={e.n} e={e} />
      ))}
    </ol>
  );
}

const StreamEventRow = memo(function StreamEventRow({ e }: { e: StreamEvent }) {
  const done = e.pretty === null && e.data === "[DONE]";
  return (
    <li className="px-2.5 py-1.5">
      <p className="mb-0.5 flex items-center gap-2 font-mono text-[10px]">
        <span className={MUTED}>#{e.n}</span>
        {done ? (
          <span className={MUTED}>[DONE]</span>
        ) : (
          <>
            <span className={e.event ? "text-[#e3b341]" : MUTED}>{e.event ?? "chunk"}</span>
            {e.delta && <span className="truncate text-[#7ee787]/80">{deltaPreview(e.delta)}</span>}
          </>
        )}
      </p>
      {!done && (
        <pre className={CODE}>
          <JsonText text={e.pretty ?? e.data} json={e.pretty !== null} />
        </pre>
      )}
    </li>
  );
});

function StreamAnswer({ answer }: { answer: { text: string; reasoning: string } }) {
  return (
    <div className="space-y-2 p-2.5">
      {answer.reasoning && (
        <div>
          <p className="mb-0.5 text-[9px] uppercase tracking-wider text-[#8b949e]">Reasoning</p>
          <p className={cn(CODE, MUTED)}>{answer.reasoning}</p>
        </div>
      )}
      <div>
        {answer.reasoning && (
          <p className="mb-0.5 text-[9px] uppercase tracking-wider text-[#8b949e]">Answer</p>
        )}
        {answer.text ? (
          <p className={CODE}>{answer.text}</p>
        ) : (
          <p className={cn(CODE, MUTED)}>(no text in this response)</p>
        )}
      </div>
    </div>
  );
}
