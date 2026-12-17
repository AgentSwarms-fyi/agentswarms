// Agent Builder's list, in the shared list pattern (src/components/list): one
// row per agent with what helps choose one (its model, whether it is guarded,
// what it can reach, whose it is, when it changed) and the rest one click
// away. Replaced a grid of cards that showed everything at once (2026-12-17).
import { Link } from "@tanstack/react-router";
import {
  Bot,
  Database,
  Download,
  History,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Share2,
  Shield,
  Trash2,
  Wrench,
} from "lucide-react";
import type { ReactNode } from "react";

import type { Agent } from "@/components/agents/AgentForm";
import { Chip, ListTable, NameCell, type ListColumn } from "@/components/list/ListPage";
import { ago } from "@/lib/listFormat";
import { StarButton } from "@/components/StarButton";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { agentIsGuarded } from "@/lib/agentGuarded";
import { providerLabel, toolCount } from "@/lib/agentListFacts";

/** An agent as the page reads it: `select("*")` brings its owner and dates too. */
export type AgentRow = Agent & { user_id?: string; updated_at?: string; created_at?: string };

/** One thing the agent does, said in a word beside its icon. */
function Signal({ title, children }: { title: string; children: ReactNode }) {
  return (
    <span
      title={title}
      className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-1.5 py-0.5 text-[11px] text-muted-foreground [&_svg]:h-3 [&_svg]:w-3"
    >
      {children}
    </span>
  );
}

export function AgentListTable({
  agents,
  userId,
  loading,
  empty,
  noMatch,
  footer,
  onOpen,
  onExport,
  onShare,
  onVersions,
  onDelete,
}: {
  agents: AgentRow[];
  userId: string | undefined;
  loading: boolean;
  empty: ReactNode;
  noMatch: ReactNode;
  footer: ReactNode;
  onOpen: (a: AgentRow) => void;
  onExport: (a: AgentRow) => void;
  onShare: (a: AgentRow) => void;
  onVersions: (a: AgentRow) => void;
  onDelete: (a: AgentRow) => void;
}) {
  const columns: ListColumn<AgentRow>[] = [
    {
      id: "name",
      header: "Name",
      width: "33%",
      sort: (a, b) => a.name.localeCompare(b.name),
      cell: (a) => (
        <NameCell
          icon={<Bot />}
          name={a.name}
          description={a.description}
          badge={a.is_active ? null : <Chip>Inactive</Chip>}
          link={(children) => (
            <button
              type="button"
              className="min-w-0 truncate text-left"
              aria-label={`Open ${a.name}`}
              onClick={() => onOpen(a)}
            >
              {children}
            </button>
          )}
        />
      ),
    },
    {
      id: "model",
      header: "Model",
      width: "20%",
      hideBelow: "sm",
      sort: (a, b) => a.llm_model.localeCompare(b.llm_model),
      cell: (a) => (
        <div className="min-w-0">
          <Chip mono>{a.llm_model}</Chip>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {providerLabel(a.llm_provider)}
          </p>
        </div>
      ),
    },
    {
      id: "signals",
      header: "Signals",
      width: "20%",
      hideBelow: "md",
      cell: (a) => {
        const tools = toolCount(a.tools);
        return (
          <div className="flex flex-wrap items-center gap-1">
            {/* "Guarded" when the enforcer would act on its guardrails (agentGuarded.ts). */}
            {agentIsGuarded(a.tools) ? (
              <Signal title="Guardrails on">
                <Shield /> Guarded
              </Signal>
            ) : null}
            {a.knowledge_base_id ? (
              <Signal title="Answers from a knowledge base">
                <Database /> Knowledge
              </Signal>
            ) : null}
            {tools > 0 ? (
              <Signal title={`${tools} tool${tools === 1 ? "" : "s"}`}>
                <Wrench />
                <span className="tabular-nums">
                  {tools} tool{tools === 1 ? "" : "s"}
                </span>
              </Signal>
            ) : null}
            {!agentIsGuarded(a.tools) && !a.knowledge_base_id && tools === 0 ? (
              <span className="text-muted-foreground">—</span>
            ) : null}
          </div>
        );
      },
    },
    {
      id: "owner",
      header: "Owner",
      width: "10%",
      hideBelow: "lg",
      cell: (a) => (
        <span className="text-muted-foreground">
          {!a.user_id || a.user_id === userId ? "You" : "Shared"}
        </span>
      ),
    },
    {
      id: "updated",
      header: "Updated",
      width: "7.5rem",
      hideBelow: "md",
      sort: (a, b) => (a.updated_at ?? "").localeCompare(b.updated_at ?? ""),
      cell: (a) => (
        <span className="text-muted-foreground">{ago(a.updated_at ?? a.created_at)}</span>
      ),
    },
  ];

  return (
    <ListTable
      label="Agents"
      rows={agents}
      columns={columns}
      rowKey={(a) => a.id}
      loading={loading}
      empty={empty}
      noMatch={noMatch}
      footer={footer}
      actions={(a) => (
        <>
          <Button variant="ghost" size="icon" className="h-7 w-7" asChild>
            <Link aria-label={`Chat with ${a.name}`} to="/playground" search={{ agentId: a.id }}>
              <MessageSquare className="h-3.5 w-3.5" />
            </Link>
          </Button>
          <StarButton kind="agent" id={a.id} name={a.name} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label={`More actions for ${a.name}`}
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onSelect={() => onOpen(a)}>
                <Pencil className="mr-2 h-3.5 w-3.5" /> Edit
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onExport(a)}>
                <Download className="mr-2 h-3.5 w-3.5" /> Export code
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onShare(a)}>
                <Share2 className="mr-2 h-3.5 w-3.5" /> Share
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onVersions(a)}>
                <History className="mr-2 h-3.5 w-3.5" /> Version history
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onSelect={() => onDelete(a)}
              >
                <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    />
  );
}
