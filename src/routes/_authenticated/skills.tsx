import { PageHeader } from "@/components/PageHeader";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { usePageIntent } from "@/hooks/use-page-intent";
import { readPageIntent } from "@/lib/pageIntent";
import { sessionUser } from "@/lib/sessionUser";
import { Button } from "@/components/ui/button";
import { Plus, Pencil, Trash2, Copy, BookOpen, Eye, MoreHorizontal } from "lucide-react";
import {
  Chip,
  ListTable,
  ListTabs,
  ListToolbar,
  NameCell,
  type ListColumn,
} from "@/components/list/ListPage";
import { ago, matches } from "@/lib/listFormat";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { SAMPLE_SKILLS } from "@/lib/sampleSkills";
import { SkillEditorDialog } from "@/components/skills/SkillEditorDialog";
import { listClaim } from "@/lib/listClaim";
import { StarButton } from "@/components/StarButton";
import { FavouritesFilter } from "@/components/FavouritesFilter";
import { useFavouritesFilter } from "@/hooks/use-favourites-filter";
import { useRecordOpened } from "@/hooks/use-object-marks";
import { moveToTrash } from "@/hooks/use-trash";
import { RESTORE_HINT } from "@/lib/trash";

/** A skill as either tab lists it: a sample has no saved date. */
type SkillListRow = {
  id: string;
  name: string;
  description: string | null;
  body: string;
  tags: string[];
  updated_at?: string;
};

type SkillRow = {
  id: string;
  name: string;
  description: string | null;
  body: string;
  tags: string[];
  updated_at: string;
};

export const Route = createFileRoute("/_authenticated/skills")({
  component: SkillLibraryPage,
  head: () => ({ meta: [{ title: "Skill Library — AgentSwarms" }] }),
  // `?new=1` starts a new skill and `?open=<id>` opens one — how search
  // results and the "New" menu link here (src/lib/pageIntent.ts).
  validateSearch: (s: Record<string, unknown>) => readPageIntent(s),
});

function SkillLibraryPage() {
  const search = Route.useSearch();
  const [tab, setTab] = useState<string>("mine");
  const [mine, setMine] = useState<SkillRow[]>([]);
  const [loading, setLoading] = useState(true);
  /** Why the skills could not be read — see refresh. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<SkillRow | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const refresh = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("agent_skills")
      .select("id, name, description, body, tags, updated_at")
      .order("updated_at", { ascending: false });
    if (error) {
      // `setMine(data ?? [])` ran even here, so a 403 produced "My skills (0)",
      // "You haven't created any skills yet." and "Create your first skill" —
      // MEASURED, and still saying it seven seconds later once the toast had
      // gone. The toast was the only trace, and it does not last.
      setLoadError(error.message);
      toast.error(error.message);
      setLoading(false);
      return;
    }
    setLoadError(null);
    setMine((data ?? []) as SkillRow[]);
    setLoading(false);
  };

  useEffect(() => {
    refresh();
  }, []);
  useRecordOpened("skill", editorOpen ? (editing?.id ?? null) : null);
  const favourites = useFavouritesFilter(
    "skill",
    mine.map((s) => s.id),
  );
  const [query, setQuery] = useState("");
  const shownMine = mine.filter(
    (s) => favourites.keep(s.id) && matches(query, s.name, s.description, ...(s.tags ?? [])),
  );
  const shownSamples = SAMPLE_SKILLS.filter((s) =>
    matches(query, s.name, s.description, ...s.tags),
  );
  const previewed: SkillListRow | null =
    SAMPLE_SKILLS.find((s) => s.id === previewId) ?? mine.find((s) => s.id === previewId) ?? null;
  const previewedIsSample = SAMPLE_SKILLS.some((s) => s.id === previewId);

  const handleNew = () => {
    setEditing(null);
    setEditorOpen(true);
  };

  const handleEdit = (s: SkillRow) => {
    setEditing(s);
    setEditorOpen(true);
  };

  // A link here can ask for a new skill or for one skill to be opened in the
  // editor, the way its pencil button does.
  usePageIntent(search, {
    ready: !loading && !loadError,
    noun: "skill",
    // From the template gallery: a sample skill is shown, open, on its tab.
    // Duplicating it stays the reader's choice.
    onNew: (from) => {
      if (!from) return handleNew();
      if (!SAMPLE_SKILLS.some((s) => s.id === from)) return false;
      setTab("samples");
      setPreviewId(from);
    },
    onOpen: (id) => {
      const skill = mine.find((s) => s.id === id);
      if (!skill) return false;
      setTab("mine");
      handleEdit(skill);
    },
  });

  const handleDelete = async (id: string, name: string) => {
    if (
      !(await confirmAsk({
        title: `Move “${name}” to the trash?`,
        body: `Agents that reference it drop it. ${RESTORE_HINT}`,
        actionLabel: "Move to trash",
      }))
    )
      return;
    const r = await moveToTrash({ kind: "skill", id, name, onRestored: () => void refresh() });
    if (!r.ok) return;
    refresh();
  };

  const handleDuplicateSample = async (sampleId: string) => {
    const sample = SAMPLE_SKILLS.find((s) => s.id === sampleId);
    if (!sample) return;
    const user = await sessionUser();
    // It used to return here in silence: "Duplicate to my skills" did nothing.
    if (!user) {
      toast.error("Not signed in");
      return;
    }
    const { error } = await supabase.from("agent_skills").insert({
      user_id: user.id,
      name: `${sample.name} (copy)`,
      description: sample.description,
      body: sample.body,
      tags: sample.tags,
    });
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Copied to your skills");
    setTab("mine");
    refresh();
  };

  const renderPreview = (body: string) => (
    <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md border border-border/60 bg-muted/40 p-3 text-[11px] leading-relaxed">
      {body}
    </pre>
  );

  // What the "My skills" tab may claim — same rule as the notebooks list and
  // the prompt library.
  const mineClaim = listClaim({ loaded: !loading, error: loadError, count: mine.length });

  const skillColumns: ListColumn<SkillListRow>[] = [
    {
      id: "name",
      header: "Name",
      width: "56%",
      sort: (a, b) => a.name.localeCompare(b.name),
      cell: (row) => {
        const own = mine.find((m) => m.id === row.id);
        return (
          <NameCell
            icon={<BookOpen />}
            name={row.name}
            description={row.description}
            badge={own ? null : <Chip>Sample</Chip>}
            link={(children) => (
              <button
                type="button"
                className="min-w-0 truncate text-left"
                aria-label={own ? `Edit ${row.name}` : `Open ${row.name}`}
                onClick={() => (own ? handleEdit(own) : setPreviewId(row.id))}
              >
                {children}
              </button>
            )}
          />
        );
      },
    },
    {
      id: "tags",
      header: "Tags",
      width: "26%",
      hideBelow: "md",
      cell: (row) =>
        row.tags?.length ? (
          <span className="flex min-w-0 gap-1 overflow-hidden">
            {row.tags.slice(0, 3).map((t) => (
              <Chip key={t}>{t}</Chip>
            ))}
            {row.tags.length > 3 ? (
              <span className="text-xs text-muted-foreground">+{row.tags.length - 3}</span>
            ) : null}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    ...(tab === "mine"
      ? [
          {
            id: "updated",
            header: "Updated",
            width: "18%",
            hideBelow: "sm" as const,
            sort: (a: SkillListRow, b: SkillListRow) =>
              (a.updated_at ?? "").localeCompare(b.updated_at ?? ""),
            cell: (row: SkillListRow) => (
              <span className="text-muted-foreground">{ago(row.updated_at)}</span>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="flex">
      <div className="container mx-auto min-w-0 flex-1 space-y-6 p-6">
        <PageHeader
          title="Skill Library"
          description="Write reusable playbooks and attach them to any agent or swarm node; they are added to its system prompt when it runs."
          actions={
            <Button onClick={handleNew}>
              <Plus className="mr-2 h-4 w-4" />
              New skill
            </Button>
          }
        />

        <ListTabs
          label="Your skills or the samples"
          value={tab}
          onChange={setTab}
          tabs={[
            // Not mine.length: that is 0 on a failed read.
            { id: "mine", label: "My skills", count: mineClaim.countLabel },
            { id: "samples", label: "Sample skills", count: SAMPLE_SKILLS.length },
          ]}
        />
        <ListToolbar
          search={query}
          onSearch={setQuery}
          placeholder="Search skills by name, description, or tag"
          filters={
            // Sample skills cannot be starred, so the chip is for "My skills" only.
            tab === "mine" ? <FavouritesFilter filter={favourites} /> : null
          }
        />

        {tab === "samples" ? (
          <>
            <p className="text-xs text-muted-foreground">
              Built-in skills are always available to every agent. They cannot be edited or deleted,
              but you can duplicate one into your library and customise the copy.
            </p>
            <ListTable
              label="Sample skills"
              rows={shownSamples}
              columns={skillColumns}
              rowKey={(s) => s.id}
              empty={null}
              noMatch={
                <p className="text-center text-sm text-muted-foreground">
                  No sample skills match your search.
                </p>
              }
              footer={`${shownSamples.length} of ${SAMPLE_SKILLS.length} sample skills`}
              actions={(s) => (
                <>
                  <Button
                    aria-label={`Show skill.md for ${s.name}`}
                    title="Show skill.md"
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    onClick={() => setPreviewId(s.id)}
                  >
                    <Eye className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    aria-label={`Duplicate to my skills: ${s.name}`}
                    title="Duplicate to my skills"
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    onClick={() => handleDuplicateSample(s.id)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </>
              )}
            />
          </>
        ) : mineClaim.message === "error" ? (
          // Not the empty state: "you haven't created any" and "create your
          // first" both assert this account is empty, and a refused read does
          // not support either.
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-10 text-center"
          >
            <p className="text-sm text-destructive">Could not load your skills — {loadError}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Any skills you have created are still there. Reload to try again.
            </p>
          </div>
        ) : mineClaim.message === "empty" ? (
          <EmptyState
            icon={BookOpen}
            title="You haven't created any skills yet."
            description="A skill is a reusable playbook added to an agent's system prompt when it runs. Generate one with AI, write your own, or start from a sample."
            action={
              <div className="flex gap-2">
                <Button onClick={handleNew}>
                  <Plus className="mr-2 h-4 w-4" />
                  New skill
                </Button>
                <Button variant="outline" onClick={() => setTab("samples")}>
                  Browse samples
                </Button>
              </div>
            }
          />
        ) : (
          <ListTable
            label="My skills"
            rows={shownMine}
            columns={skillColumns}
            rowKey={(s) => s.id}
            loading={loading}
            empty={null}
            noMatch={
              <p className="text-center text-sm text-muted-foreground">
                No skills match your search.
              </p>
            }
            footer={`${shownMine.length} of ${mineClaim.countLabel} skills`}
            actions={(s) => (
              <>
                <Button
                  aria-label={`Show skill.md for ${s.name}`}
                  title="Show skill.md"
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7"
                  onClick={() => setPreviewId(s.id)}
                >
                  <Eye className="h-3.5 w-3.5" />
                </Button>
                <StarButton kind="skill" id={s.id} name={s.name} />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      aria-label={`More actions for ${s.name}`}
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-40">
                    <DropdownMenuItem onSelect={() => handleEdit(s as SkillRow)}>
                      <Pencil className="mr-2 h-3.5 w-3.5" /> Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={() => void handleDelete(s.id, s.name)}
                    >
                      <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          />
        )}

        {/* skill.md, read in place. From the template gallery a sample opens
            here, on its tab; duplicating it stays the reader's choice. */}
        <Dialog open={!!previewed} onOpenChange={(o) => !o && setPreviewId(null)}>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>{previewed?.name}</DialogTitle>
              {previewed?.description ? (
                <DialogDescription>{previewed.description}</DialogDescription>
              ) : null}
            </DialogHeader>
            {previewed ? renderPreview(previewed.body) : null}
            <DialogFooter>
              {previewed && previewedIsSample ? (
                <Button
                  aria-label={`Duplicate to my skills: ${previewed.name}`}
                  onClick={() => {
                    const id = previewed.id;
                    setPreviewId(null);
                    void handleDuplicateSample(id);
                  }}
                >
                  <Copy className="mr-2 h-4 w-4" />
                  Duplicate to my skills
                </Button>
              ) : previewed ? (
                <Button
                  onClick={() => {
                    const s = mine.find((m) => m.id === previewed.id);
                    setPreviewId(null);
                    if (s) handleEdit(s);
                  }}
                >
                  <Pencil className="mr-2 h-4 w-4" />
                  Edit
                </Button>
              ) : null}
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <SkillEditorDialog
          open={editorOpen}
          onOpenChange={setEditorOpen}
          onSaved={refresh}
          initial={editing}
        />
      </div>
    </div>
  );
}
