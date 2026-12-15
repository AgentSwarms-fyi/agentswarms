// The card an agent's clarifying question is shown on in Agent Chat
// (src/lib/askUser.ts). The person answers with one of the suggested answers,
// in their own words, or by telling the agent to go ahead on its assumption;
// whichever they pick is sent as their next message. Once the conversation
// has moved on, the card stays as a record and says which answer was picked.
import { useState } from "react";
import { HelpCircle, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChipButton } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { goAheadText, type AskUser } from "@/lib/askUser";

export function AskCard({
  ask,
  open,
  answer,
  onAnswer,
}: {
  ask: AskUser;
  /** The question is the conversation's latest word and nothing is running. */
  open: boolean;
  /** What the person sent next, once they have. */
  answer: string | null;
  onAnswer: (text: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const wentAhead = answer === goAheadText(ask);
  const send = () => {
    const text = draft.trim();
    if (!text || !open) return;
    setDraft("");
    onAnswer(text);
  };
  return (
    <div
      className="mt-1 space-y-3 rounded-lg border border-sky-500/40 bg-sky-500/5 p-3"
      data-ask-card
    >
      <p className="flex items-start gap-2 text-sm font-medium leading-relaxed text-foreground">
        <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
        <span className="min-w-0 break-words">{ask.question}</span>
      </p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Suggested answers">
        {ask.options.map((o) => {
          const picked = answer === o;
          return (
            <ChipButton
              key={o}
              variant={picked ? "default" : "outline"}
              aria-pressed={picked}
              disabled={!open}
              onClick={() => onAnswer(o)}
              className="px-2.5 py-1 text-xs font-normal disabled:cursor-default disabled:opacity-70"
            >
              {o}
            </ChipButton>
          );
        })}
      </div>
      {open ? (
        // The button goes under the box rather than squeezing it: at 800 px,
        // with the chat list open, the reply column is about 250 px wide.
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Or answer in your own words…"
            aria-label="Your own answer"
            maxLength={2000}
            className="h-8 min-w-[11rem] flex-1 text-xs"
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-8 shrink-0"
            disabled={!draft.trim()}
            onClick={send}
          >
            <Send className="mr-1 h-3 w-3" />
            Answer
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-sky-500/20 pt-2">
        <p className="min-w-0 text-xs leading-relaxed text-muted-foreground">
          {wentAhead ? "You told it to go ahead and assume: " : "Otherwise it will assume: "}
          <span className="text-foreground">{ask.assumption}</span>
        </p>
        {open ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 shrink-0 text-xs"
            onClick={() => onAnswer(goAheadText(ask))}
          >
            Go with this assumption
          </Button>
        ) : null}
      </div>
    </div>
  );
}
