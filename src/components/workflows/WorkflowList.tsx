// Workflows' landing page: every saved workflow in the shared list pattern
// (src/components/list). The builder opens from here, when one is picked or
// created, and "All workflows" brings you back (2026-12-17). Before, the page
// opened straight into the first workflow's graph, with the list squeezed
// into five rows above the step palette.
import { MoreHorizontal, Pencil, Plus, Trash2, Workflow } from "lucide-react";

import { FavouritesFilter } from "@/components/FavouritesFilter";
import {
  Chip,
  ListTable,
  ListToolbar,
  NameCell,
  StatusText,
  type ListColumn,
} from "@/components/list/ListPage";
import { PageHeader, TitleCount } from "@/components/PageHeader";
import { StarButton } from "@/components/StarButton";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import type { useFavouritesFilter } from "@/hooks/use-favourites-filter";
import { ago, until } from "@/lib/listFormat";
import type { WorkflowRowDto } from "@/utils/workflows.functions";

/** What starts a workflow, in a few words. */
function startsWith(w: WorkflowRowDto): string {
  if (w.feed_trigger) return "On a change feed";
  if (w.alert_trigger) return "On a model alert";
  if (w.schedule === "cron") return w.cron_expr ? `Cron ${w.cron_expr}` : "Cron";
  if (w.schedule === "manual" || !w.schedule) return "Manual";
  return w.schedule.charAt(0).toUpperCase() + w.schedule.slice(1);
}

export function WorkflowList({
  workflows,
  shown,
  query,
  onQuery,
  favourites,
  onNew,
  onOpen,
  onDelete,
}: {
  workflows: WorkflowRowDto[];
  shown: WorkflowRowDto[];
  query: string;
  onQuery: (q: string) => void;
  favourites: ReturnType<typeof useFavouritesFilter>;
  onNew: () => void;
  onOpen: (id: string) => void;
  onDelete: (w: WorkflowRowDto) => void;
}) {
  const columns: ListColumn<WorkflowRowDto>[] = [
    {
      id: "name",
      header: "Name",
      width: "34%",
      sort: (a, b) => a.name.localeCompare(b.name),
      cell: (w) => (
        <NameCell
          icon={<Workflow />}
          name={w.name}
          description={w.description}
          badge={w.is_active ? null : <Chip>Paused</Chip>}
          link={(children) => (
            <button
              type="button"
              className="min-w-0 truncate text-left"
              aria-label={`Open ${w.name}`}
              onClick={() => onOpen(w.id)}
            >
              {children}
            </button>
          )}
        />
      ),
    },
    {
      id: "starts",
      header: "Starts",
      width: "17%",
      hideBelow: "md",
      cell: (w) => <span className="text-muted-foreground">{startsWith(w)}</span>,
    },
    {
      id: "last",
      header: "Last run",
      width: "18%",
      sort: (a, b) => (a.last_run_at ?? "").localeCompare(b.last_run_at ?? ""),
      cell: (w) => (
        <div className="min-w-0">
          <StatusText state={w.last_run_status} />
          {w.last_run_at ? (
            <p className="truncate text-xs text-muted-foreground">
              {ago(w.last_run_at)}
              {/* FOUND IN R184: a status outlives the graph it vouched for. */}
              {w.changed_since_last_run ? (
                <span
                  className="text-amber-600 dark:text-amber-400"
                  title="The steps changed after this run: the next run executes something this status never checked."
                >
                  {" "}
                  · changed since
                </span>
              ) : null}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      id: "next",
      header: "Next run",
      width: "6.5rem",
      hideBelow: "lg",
      sort: (a, b) => (a.next_run_at ?? "~").localeCompare(b.next_run_at ?? "~"),
      cell: (w) => (
        <span className="text-muted-foreground">{w.is_active ? until(w.next_run_at) : "—"}</span>
      ),
    },
    {
      id: "updated",
      header: "Updated",
      width: "7.5rem",
      hideBelow: "md",
      sort: (a, b) => a.updated_at.localeCompare(b.updated_at),
      cell: (w) => <span className="text-muted-foreground">{ago(w.updated_at)}</span>,
    },
  ];

  return (
    <>
      <PageHeader
        title="Workflows"
        description="Join your pipelines, models, retrains, notebooks and swarms into one graph, with branches, retries and approval steps."
        meta={
          workflows.length > 0 ? (
            <TitleCount>
              {workflows.length} {workflows.length === 1 ? "workflow" : "workflows"}
            </TitleCount>
          ) : null
        }
        actions={
          <Button onClick={onNew}>
            <Plus className="mr-1.5 h-4 w-4" /> New workflow
          </Button>
        }
      />
      {workflows.length === 0 ? (
        <EmptyState
          icon={Workflow}
          title="No workflows yet"
          description="A workflow runs the work you already have (pipelines, notebooks, models, swarms) in order, on a schedule or when something happens, and records it as one run."
          action={
            <Button onClick={onNew}>
              <Plus className="mr-1.5 h-4 w-4" /> New workflow
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          <ListToolbar
            search={query}
            onSearch={onQuery}
            placeholder="Search workflows by name, description or schedule"
            filters={<FavouritesFilter filter={favourites} />}
          />
          <ListTable
            label="Workflows"
            rows={shown}
            columns={columns}
            rowKey={(w) => w.id}
            empty={null}
            noMatch={
              <p className="text-center text-sm text-muted-foreground">
                {favourites.on
                  ? "None of your favourite workflows matches."
                  : `No workflow matches “${query.trim()}”.`}
              </p>
            }
            footer={`${shown.length} of ${workflows.length} ${workflows.length === 1 ? "workflow" : "workflows"}`}
            actions={(w) => (
              <>
                <StarButton kind="workflow" id={w.id} name={w.name} />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      aria-label={`More actions for ${w.name}`}
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44">
                    <DropdownMenuItem onSelect={() => onOpen(w.id)}>
                      <Pencil className="mr-2 h-3.5 w-3.5" /> Open
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={() => onDelete(w)}
                    >
                      <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          />
        </div>
      )}
    </>
  );
}
