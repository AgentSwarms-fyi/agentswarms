// The BI Workspace's projects, as a thumbnail grid or a list (2026-12-17).
//
// A BI library is browsed two ways: by sight, when the reader remembers what
// a dashboard looks like, and by facts, when they remember who made it or when
// it changed. So both, with one switch, and the choice remembered. The tiles
// are drawn as the Sheets gallery draws its workbooks — the picture, the name
// as the way in (the whole card opens it), a line of description, then the
// status, size and date — so the two libraries read as one product.
import { Link } from "@tanstack/react-router";
import {
  Check,
  FolderInput,
  Globe,
  Link2,
  MoreHorizontal,
  Rocket,
  Trash2,
  Users,
} from "lucide-react";

import { BiThumbnail } from "@/components/bi/BiThumbnail";
import { Chip, ListTable, type ListColumn } from "@/components/list/ListPage";
import { StarButton } from "@/components/StarButton";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { dashboardSize, type BiDashboardRow } from "@/lib/biDashboards";
import { ago } from "@/lib/listFormat";

export type BiProjectView = "grid" | "list";

type Props = {
  rows: BiDashboardRow[];
  view: BiProjectView;
  userId: string | undefined;
  /** Promote is offered only when there is a workspace to promote into. */
  canPromote: boolean;
  copiedId: string | null;
  onCopyLink: (d: BiDashboardRow) => void;
  onPromote: (d: BiDashboardRow) => void;
  onMove: (d: BiDashboardRow) => void;
  onDelete: (d: BiDashboardRow) => void;
};

function sizeLine(d: BiDashboardRow): string {
  // Counted from `pages`, the source of truth — NOT from the top-level
  // `widgets` mirror, which only ever holds page 1.
  const size = dashboardSize(d);
  // Pages are shown only when there is more than one: on a single-page
  // project the word adds nothing, but its absence is what made a four-page
  // dashboard read like a small one.
  return `${size.widgets} widget${size.widgets === 1 ? "" : "s"}${
    size.pages > 1 ? ` · ${size.pages} pages` : ""
  }`;
}

/** The row's menu: copy the public link, promote, move, delete. */
function ProjectMenu({ d, ...p }: Props & { d: BiDashboardRow }) {
  const mine = d.user_id === p.userId;
  const canCopy = d.published && !!d.public_slug;
  if (!canCopy && !mine) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative z-10 h-7 w-7 text-muted-foreground"
          aria-label={`More actions for ${d.name}`}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {canCopy && (
          <DropdownMenuItem onSelect={() => p.onCopyLink(d)}>
            {p.copiedId === d.id ? (
              <Check className="mr-2 h-3.5 w-3.5 text-emerald-500" />
            ) : (
              <Link2 className="mr-2 h-3.5 w-3.5" />
            )}
            Copy public link
          </DropdownMenuItem>
        )}
        {mine && p.canPromote && (
          <DropdownMenuItem onSelect={() => p.onPromote(d)}>
            <Rocket className="mr-2 h-3.5 w-3.5" /> Promote to a workspace
          </DropdownMenuItem>
        )}
        {mine && (
          <DropdownMenuItem onSelect={() => p.onMove(d)}>
            <FolderInput className="mr-2 h-3.5 w-3.5" /> Move to a workspace or folder
          </DropdownMenuItem>
        )}
        {mine && (
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => p.onDelete(d)}
          >
            <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete project
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Status({ d }: { d: BiDashboardRow }) {
  return d.published ? (
    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
      <Globe className="h-3 w-3" aria-hidden /> Published
    </span>
  ) : (
    <span className="text-muted-foreground">Draft</span>
  );
}

export function BiProjectList(props: Props) {
  const { rows, view, userId } = props;

  if (view === "list") {
    const columns: ListColumn<BiDashboardRow>[] = [
      {
        id: "name",
        header: "Name",
        width: "42%",
        sort: (a, b) => a.name.localeCompare(b.name),
        cell: (d) => (
          <div className="flex min-w-0 items-center gap-3">
            <BiThumbnail
              dashboardId={d.id}
              cacheKey={`${d.id}:${d.updated_at}`}
              widgets={d.widgets}
              layout={d.layout}
              pages={d.pages}
              theme={d.theme}
              className="h-9 w-14 shrink-0 rounded border border-border"
            />
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-1.5">
                <Link
                  to="/bi/$dashboardId"
                  params={{ dashboardId: d.id }}
                  className="min-w-0 truncate font-medium text-foreground hover:underline"
                  aria-label={`Open ${d.name}`}
                >
                  {d.name}
                </Link>
                {d.user_id !== userId ? <Chip>Shared with you</Chip> : null}
              </div>
              {d.description ? (
                <p className="truncate text-xs text-muted-foreground">{d.description}</p>
              ) : null}
            </div>
          </div>
        ),
      },
      {
        id: "status",
        header: "Status",
        width: "12%",
        sort: (a, b) => Number(b.published) - Number(a.published),
        cell: (d) => <Status d={d} />,
      },
      {
        id: "size",
        header: "Size",
        width: "14%",
        hideBelow: "lg",
        cell: (d) => <span className="text-muted-foreground">{sizeLine(d)}</span>,
      },
      {
        id: "views",
        header: "Views",
        width: "9%",
        align: "right",
        hideBelow: "md",
        sort: (a, b) => (a.view_count ?? 0) - (b.view_count ?? 0),
        cell: (d) => (d.view_count ?? 0).toLocaleString(),
      },
      {
        id: "updated",
        header: "Edited",
        width: "7.5rem",
        hideBelow: "sm",
        sort: (a, b) => a.updated_at.localeCompare(b.updated_at),
        cell: (d) => (
          <span className="text-muted-foreground" title={new Date(d.updated_at).toLocaleString()}>
            {ago(d.updated_at)}
          </span>
        ),
      },
    ];
    return (
      <ListTable
        label="BI projects"
        rows={rows}
        columns={columns}
        rowKey={(d) => d.id}
        empty={null}
        actions={(d) => (
          <>
            <StarButton kind="dashboard" id={d.id} name={d.name} />
            <ProjectMenu {...props} d={d} />
          </>
        )}
      />
    );
  }

  return (
    <ul
      className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
      aria-label="BI projects"
    >
      {rows.map((d) => (
        <li key={d.id}>
          <article className="group relative flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm transition duration-200 focus-within:border-primary/50 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg motion-reduce:transition-none motion-reduce:hover:translate-y-0">
            <BiThumbnail
              dashboardId={d.id}
              cacheKey={`${d.id}:${d.updated_at}`}
              widgets={d.widgets}
              layout={d.layout}
              pages={d.pages}
              theme={d.theme}
              className="aspect-[16/9] w-full shrink-0 rounded-none border-x-0 border-t-0 border-b"
            />
            <div className="flex flex-1 flex-col gap-1.5 p-4 pt-3">
              <div className="flex items-start gap-2">
                <h3 className="min-w-0 flex-1 truncate font-medium leading-8">
                  {/* The whole card opens the project; the star and the menu
                      sit above the link. */}
                  <Link
                    to="/bi/$dashboardId"
                    params={{ dashboardId: d.id }}
                    className="outline-none after:absolute after:inset-0 after:content-[''] focus-visible:underline"
                  >
                    {d.name}
                  </Link>
                </h3>
                <StarButton
                  kind="dashboard"
                  id={d.id}
                  name={d.name}
                  className="relative z-10 mt-0.5"
                />
                <ProjectMenu {...props} d={d} />
              </div>
              {d.user_id !== userId && (
                <p className="-mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                  <Users className="h-3 w-3" aria-hidden /> Shared with you
                </p>
              )}
              {d.description && (
                <p className="-mt-1 line-clamp-2 text-sm text-muted-foreground">{d.description}</p>
              )}
              <div className="mt-auto flex items-end justify-between gap-3 pt-2 text-xs">
                <span className="flex min-w-0 items-center gap-1.5 truncate text-muted-foreground">
                  <Status d={d} />
                  <span aria-hidden>·</span>
                  <span className="truncate">{sizeLine(d)}</span>
                  {(d.view_count ?? 0) > 0 && (
                    <>
                      <span aria-hidden>·</span>
                      <span className="shrink-0">
                        {d.view_count} view{d.view_count === 1 ? "" : "s"}
                      </span>
                    </>
                  )}
                </span>
                <time
                  dateTime={d.updated_at}
                  title={`Edited ${new Date(d.updated_at).toLocaleString()}`}
                  className="shrink-0 tabular-nums text-muted-foreground"
                >
                  {ago(d.updated_at)}
                </time>
              </div>
            </div>
          </article>
        </li>
      ))}
    </ul>
  );
}
