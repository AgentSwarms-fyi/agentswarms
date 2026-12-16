// The Agent Chat list folded to a rail of icons (desktop). Every chat has the
// same icon in the same black-and-white tile (chatRailTones.ts), and pointing
// at it names it. The open chat is the reverse, with a bar on the rail's edge.
// The date groups are kept, with a short line between them.
import { MessageSquare, Plus, Search, type LucideIcon } from "lucide-react";
import { useMemo } from "react";

import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { groupChatsByDate, type ListedChat } from "@/lib/chatList";
import { railTone } from "@/components/playground/chatRailTones";
import { cn } from "@/lib/utils";

const tileBase =
  "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-[background-color,border-color,box-shadow,transform] duration-150 ease-out hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none motion-reduce:hover:translate-y-0";

function RailAction({
  label,
  icon: Icon,
  onClick,
  primary,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          onClick={onClick}
          className={cn(
            tileBase,
            primary
              ? "border-foreground/40 bg-background text-foreground hover:bg-muted"
              : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Icon className="h-4 w-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

export function ChatRail<T extends ListedChat & { unreadable?: string | null }>({
  conversations,
  activeConvo,
  onSelect,
  onNew,
  onSearch,
}: {
  conversations: T[];
  activeConvo: string;
  onSelect: (id: string) => void;
  onNew: () => void;
  onSearch: () => void;
}) {
  const groups = useMemo(() => groupChatsByDate(conversations), [conversations]);
  return (
    <TooltipProvider delayDuration={150}>
      <nav aria-label="Chats" className="flex h-full w-full flex-col">
        <div className="flex flex-col items-center gap-2 border-b border-border py-3">
          <RailAction label="New chat" icon={Plus} onClick={onNew} primary />
          <RailAction label="Search chats" icon={Search} onClick={onSearch} />
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col items-center gap-2 py-3">
            {groups.map((g, gi) => (
              <div
                key={g.label}
                role="group"
                aria-label={g.label}
                className="flex flex-col items-center gap-2"
              >
                {gi > 0 && <span aria-hidden className="my-1 h-px w-6 bg-border" />}
                {g.chats.map((c) => {
                  const tone = railTone(c);
                  const active = c.id === activeConvo;
                  return (
                    <Tooltip key={c.id}>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label={c.title}
                          aria-current={active ? "true" : undefined}
                          onClick={() => onSelect(c.id)}
                          className={cn(tileBase, tone.tile, active && tone.on)}
                        >
                          {active && (
                            <span
                              aria-hidden
                              className={cn(
                                "absolute -left-3 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full",
                                tone.bar,
                              )}
                            />
                          )}
                          <MessageSquare className="h-4 w-4" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="right" className="max-w-64">
                        <p className="font-medium [overflow-wrap:anywhere]">{c.title}</p>
                        <p className="opacity-75">{g.label}</p>
                      </TooltipContent>
                    </Tooltip>
                  );
                })}
              </div>
            ))}
          </div>
        </ScrollArea>
      </nav>
    </TooltipProvider>
  );
}
