// The BI Workspace's projects, as a thumbnail grid or a list (2026-12-17).
//
// A BI library is browsed two ways: by sight, when the reader remembers what
// a dashboard looks like, and by facts, when they remember who made it or when
// it changed. So both, with one switch, and the choice remembered. Each tile
// is the picture, the name and one quiet line; status and actions are words
// and a menu, not stacked badges and a row of icons.
import { Link } from "@tanstack/react-router";
import {
  Check,
  FolderInput,
  Globe,
  LayoutDashboard,
  Link2,
  MoreHorizontal,
  Rocket,
  Trash2,
} from "lucide-react";

import { BiThumbnail } from "@/components/bi/BiThumbnail";
import { Chip, ListTable, NameCell, type ListColumn } from "@/components/list/ListPage";
import { StarButton } from "@/components/StarButton";
import { StarMark } from "@/components/search/parts";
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
  isStarred: (id: string) => boolean;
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
          className="h-7 w-7 text-muted-foreground"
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
        width: "38%",
        sort: (a, b) => a.name.localeCompare(b.name),
        cell: (d) => (
          <NameCell
            icon={<LayoutDashboard />}
            name={d.name}
            description={d.description}
            badge={d.user_id !== userId ? <Chip>Shared with you</Chip> : null}
            link={(children) => (
              <Link
                to="/bi/$dashboardId"
                params={{ dashboardId: d.id }}
                className="min-w-0 truncate"
                aria-label={`Open ${d.name}`}
              >
                {children}
              </Link>
            )}
          />
        ),
      },
      {
        id: "status",
        header: "Status",
        width: "13%",
        sort: (a, b) => Number(b.published) - Number(a.published),
        cell: (d) => <Status d={d} />,
      },
      {
        id: "size",
        header: "Size",
        width: "15%",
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
        header: "Updated",
        width: "13%",
        hideBelow: "sm",
        sort: (a, b) => a.updated_at.localeCompare(b.updated_at),
        cell: (d) => <span className="text-muted-foreground">{ago(d.updated_at)}</span>,
      },
    ];
    return (
      <ListTable
        label="BI projects"
        rows={rows}
        columns={columns}
        rowKey={(d) => d.id}
        empty={null}
        defaultSort={{ id: "updated", dir: "desc" }}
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
    <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
      {rows.map((d) => (
        <div
          key={d.id}
          className="group/star group relative flex flex-col overflow-hidden rounded-lg border border-border bg-card transition-colors hover:border-foreground/20"
        >
          <Link
            to="/bi/$dashboardId"
            params={{ dashboardId: d.id }}
            aria-label={`Open ${d.name}`}
            className="flex flex-1 flex-col focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <BiThumbnail
              widgets={d.widgets}
              layout={d.layout}
              theme={d.theme}
              className="aspect-[16/9] w-full shrink-0 rounded-none border-x-0 border-t-0 border-b"
            />
            <div className="min-w-0 px-3 pb-3 pt-2.5 pr-16">
              <p className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium text-foreground">
                <span className="truncate" title={d.description ?? undefined}>
                  {d.name}
                </span>
                {/* The star is in the corner on hover; a favourite says so
                    while nothing is hovered too. */}
                {props.isStarred(d.id) && <StarMark />}
              </p>
              <p className="mt-0.5 flex min-w-0 items-center gap-1.5 truncate text-[11px] text-muted-foreground">
                <Status d={d} />
                <span aria-hidden>·</span>
                <span className="truncate">
                  {d.user_id !== userId ? "Shared · " : ""}
                  {ago(d.updated_at)}
                </span>
              </p>
            </div>
          </Link>
          <div className="absolute bottom-2 right-2 flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
            <StarButton kind="dashboard" id={d.id} name={d.name} />
            <ProjectMenu {...props} d={d} />
          </div>
        </div>
      ))}
    </div>
  );
}
