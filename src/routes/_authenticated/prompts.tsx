// Prompt Library page — browse all built-in prompts (read-only), and
// create / edit / delete the user's own saved prompts.
//
// Built-ins are shipped in src/lib/promptLibrary.ts and cannot be removed.
// User prompts are persisted to public.user_prompts (RLS: owner-only).
import { PageHeader } from "@/components/PageHeader";

import {
  Chip,
  ListTable,
  ListTabs,
  ListToolbar,
  NameCell,
  type ListColumn,
} from "@/components/list/ListPage";

import { ago } from "@/lib/listFormat";

import { EmptyState } from "@/components/ui/empty-state";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { confirmAsk } from "@/components/ui/confirm-dialog";

import { createFileRoute } from "@tanstack/react-router";

import { useEffect, useMemo, useState } from "react";

import { supabase } from "@/integrations/supabase/client";

import { useAuth } from "@/hooks/use-auth";

import { usePageIntent } from "@/hooks/use-page-intent";

import { readPageIntent } from "@/lib/pageIntent";

import { toast } from "sonner";

import {
  BookMarked,
  Search,
  Plus,
  Pencil,
  Trash2,
  Copy,
  Eye,
  FileText,
  MoreHorizontal,
} from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";

import { Button } from "@/components/ui/button";

import { Input } from "@/components/ui/input";

import { Label } from "@/components/ui/label";

import { Textarea } from "@/components/ui/textarea";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { BUILT_IN_PROMPTS, PROMPT_CATEGORIES, type PromptCategory } from "@/lib/promptLibrary";

import { listClaim } from "@/lib/listClaim";

import { matchesPromptQuery } from "@/lib/promptSearch";

import { StarButton } from "@/components/StarButton";

import { FavouritesFilter } from "@/components/FavouritesFilter";

import { useFavouritesFilter } from "@/hooks/use-favourites-filter";

import { useRecordOpened } from "@/hooks/use-object-marks";

import { moveToTrash } from "@/hooks/use-trash";

import { RESTORE_HINT } from "@/lib/trash";

export const Route = createFileRoute("/_authenticated/prompts")({
  component: PromptsPage,
  head: () => ({ meta: [{ title: "Prompt Library — AgentSwarms" }] }),
  // `?new=1` starts a new prompt and `?open=<id>` opens one — how search
  // results and the "New" menu link here (src/lib/pageIntent.ts).
  validateSearch: (s: Record<string, unknown>) => readPageIntent(s),
});

/** A prompt as either list shows it: a built-in one, or one of yours. */
type PromptRow = {
  id: string;
  title: string;
  description: string | null;
  category: string;
  tags: string[];
  content: string;
  updated_at?: string;
};

type UserPrompt = {
  id: string;
  title: string;
  description: string | null;
  category: string;
  tags: string[];
  content: string;
  updated_at: string;
};

const EMPTY_FORM = {
  id: null as string | null,
  title: "",
  description: "",
  category: "custom" as PromptCategory,
  tags: "",
  content: "",
};

function PromptsPage() {
  const { user } = useAuth();
  const search = Route.useSearch();
  const [tab, setTab] = useState<"builtin" | "mine">("builtin");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<PromptCategory | "all">("all");
  const [userPrompts, setUserPrompts] = useState<UserPrompt[]>([]);
  /** Why the saved prompts could not be read — see loadUserPrompts. */
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The read has returned, one way or the other. */
  const [loaded, setLoaded] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [previewPrompt, setPreviewPrompt] = useState<{
    title: string;
    description?: string | null;
    content: string;
  } | null>(null);

  useEffect(() => {
    loadUserPrompts();
  }, []);
  // A new prompt has no id yet, so nothing is recorded for it.
  useRecordOpened("prompt", dialogOpen ? form.id : null);
  const favourites = useFavouritesFilter(
    "prompt",
    userPrompts.map((p) => p.id),
  );

  async function loadUserPrompts() {
    const { data, error } = await supabase
      .from("user_prompts")
      .select("id, title, description, category, tags, content, updated_at")
      .order("updated_at", { ascending: false });
    if (error) {
      // The toast alone was not enough. MEASURED: with a 403 on this query the
      // page showed "My Prompts (0)", "You haven't saved any prompts yet." and
      // "Create your first prompt" — while the toast said the load had failed.
      // The page contradicted itself, and the half that persists is the false
      // half, because the toast fades and the empty state does not.
      setLoadError(error.message);
      setLoaded(true);
      toast.error("Failed to load your prompts");
      return;
    }
    setLoadError(null);
    setLoaded(true);
    if (data) setUserPrompts(data as UserPrompt[]);
  }

  function openNew() {
    setForm(EMPTY_FORM);
    setDialogOpen(true);
  }

  function openEdit(p: UserPrompt) {
    setForm({
      id: p.id,
      title: p.title,
      description: p.description ?? "",
      category: (p.category as PromptCategory) ?? "custom",
      tags: p.tags.join(", "),
      content: p.content,
    });
    setDialogOpen(true);
  }

  // A link here can ask for a new prompt or for one prompt to be opened. A
  // saved prompt opens in its editor, on its own tab so it is the card behind
  // the dialog; a built-in one cannot be edited, so it opens in the preview.
  usePageIntent(search, {
    ready: loaded && !loadError,
    noun: "prompt",
    onNew: openNew,
    onOpen: (id) => {
      const mine = userPrompts.find((p) => p.id === id);
      if (mine) {
        setTab("mine");
        openEdit(mine);
        return;
      }
      const builtIn = BUILT_IN_PROMPTS.find((p) => p.id === id);
      if (!builtIn) return false;
      setTab("builtin");
      setPreviewPrompt({
        title: builtIn.title,
        description: builtIn.description,
        content: builtIn.content,
      });
    },
  });

  async function savePrompt() {
    if (!user) return;
    if (!form.title.trim() || !form.content.trim()) {
      toast.error("Title and prompt content are required");
      return;
    }
    setSaving(true);
    const tags = form.tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const payload = {
      user_id: user.id,
      title: form.title.trim(),
      description: form.description.trim() || null,
      category: form.category,
      tags,
      content: form.content.trim(),
    };
    const res = form.id
      ? await supabase.from("user_prompts").update(payload).eq("id", form.id)
      : await supabase.from("user_prompts").insert(payload);
    setSaving(false);
    if (res.error) {
      toast.error(res.error.message);
      return;
    }
    toast.success(form.id ? "Prompt updated" : "Prompt saved");
    setDialogOpen(false);
    loadUserPrompts();
  }

  async function deletePrompt(id: string, title: string) {
    if (
      !(await confirmAsk({
        title: `Move “${title}” to the trash?`,
        body: RESTORE_HINT,
        actionLabel: "Move to trash",
      }))
    )
      return;
    const r = await moveToTrash({
      kind: "prompt",
      id,
      name: title,
      onRestored: () => void loadUserPrompts(),
    });
    if (!r.ok) return;
    loadUserPrompts();
  }

  function copyContent(content: string) {
    navigator.clipboard.writeText(content);
    toast.success("Prompt copied to clipboard");
  }

  // Both tabs run the SAME matcher — see lib/promptSearch. They used to hold
  // two copies of it, which is how one tab gets a search fix and the other
  // quietly keeps the old behaviour.
  const filteredBuiltins = useMemo(
    () => BUILT_IN_PROMPTS.filter((p) => matchesPromptQuery(p, query, category)),
    [query, category],
  );

  const filteredUser = useMemo(
    () => userPrompts.filter((p) => matchesPromptQuery(p, query, category)),
    [query, category, userPrompts],
  ).filter((p) => favourites.keep(p.id));

  // What the "My Prompts" tab may claim — the same rule the notebooks list and
  // the publish dialog use. Counts the WHOLE collection, not the filtered view:
  // the tab label is about the account, not about the current search.
  const mineClaim = listClaim({ loaded, error: loadError, count: userPrompts.length });

  // One row shape for both tabs: a built-in prompt has no saved date.
  const promptColumns: ListColumn<PromptRow>[] = [
    {
      id: "title",
      header: "Title",
      width: "44%",
      sort: (a, b) => a.title.localeCompare(b.title),
      cell: (p) => (
        <NameCell
          icon={<FileText />}
          name={p.title}
          description={p.description}
          link={(children) => (
            <button
              type="button"
              className="min-w-0 truncate text-left"
              aria-label={`Open ${p.title}`}
              onClick={() =>
                setPreviewPrompt({ title: p.title, description: p.description, content: p.content })
              }
            >
              {children}
            </button>
          )}
        />
      ),
    },
    {
      id: "category",
      header: "Category",
      width: "17%",
      hideBelow: "sm",
      sort: (a, b) => a.category.localeCompare(b.category),
      cell: (p) => (
        <Chip>{PROMPT_CATEGORIES.find((c) => c.id === p.category)?.label ?? p.category}</Chip>
      ),
    },
    {
      id: "tags",
      header: "Tags",
      width: "17%",
      hideBelow: "lg",
      cell: (p) => (
        <span className="block truncate text-xs text-muted-foreground">
          {p.tags.map((t) => `#${t}`).join(" ") || "—"}
        </span>
      ),
    },
    {
      id: "updated",
      header: "Updated",
      width: "7.5rem",
      hideBelow: "md",
      sort: (a, b) => (a.updated_at ?? "").localeCompare(b.updated_at ?? ""),
      cell: (p) => (
        <span className="text-muted-foreground">
          {p.updated_at ? ago(p.updated_at) : "Built-in"}
        </span>
      ),
    },
  ];

  return (
    <div className="flex">
      <div className="min-w-0 flex-1 space-y-6 p-6">
        <PageHeader
          title="Prompt Library"
          description="Browse the built-in system prompts and save your own to use in any agent."
          actions={
            <Button onClick={openNew}>
              <Plus className="h-4 w-4 mr-2" /> New prompt
            </Button>
          }
        />

        <ListTabs
          label="Built-in or your own prompts"
          value={tab}
          onChange={(t) => setTab(t as "builtin" | "mine")}
          tabs={[
            { id: "builtin", label: "Built-in", count: BUILT_IN_PROMPTS.length },
            // Not userPrompts.length: that is 0 on a failed read, which is the
            // one number this tab cannot stand behind.
            { id: "mine", label: "My prompts", count: mineClaim.countLabel },
          ]}
        />
        <ListToolbar
          search={query}
          onSearch={setQuery}
          placeholder="Search by title, description, or tag"
          filters={
            <>
              <Select
                value={category}
                onValueChange={(v) => setCategory(v as PromptCategory | "all")}
              >
                <SelectTrigger aria-label="Category" className="h-10 w-[190px] bg-card shadow-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {PROMPT_CATEGORIES.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {/* Built-in prompts cannot be starred, so the chip is for "My prompts" only. */}
              {tab === "mine" && <FavouritesFilter filter={favourites} />}
            </>
          }
        />

        {tab === "builtin" ? (
          <ListTable
            label="Built-in prompts"
            rows={filteredBuiltins}
            columns={promptColumns}
            rowKey={(p) => p.id}
            empty={null}
            noMatch={
              <p className="text-center text-sm text-muted-foreground">
                No built-in prompts match your search.
              </p>
            }
            footer={`${filteredBuiltins.length} of ${BUILT_IN_PROMPTS.length} built-in prompts`}
            actions={(p) => (
              <>
                <Button
                  aria-label={`Preview ${p.title}`}
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() =>
                    setPreviewPrompt({
                      title: p.title,
                      description: p.description,
                      content: p.content,
                    })
                  }
                >
                  <Eye className="h-3.5 w-3.5" />
                </Button>
                <Button
                  aria-label={`Copy ${p.title}`}
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => copyContent(p.content)}
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>
              </>
            )}
          />
        ) : mineClaim.message === "error" ? (
          // Neither "you haven't saved any" nor an invitation to create a first
          // one: both assert this account is empty, and a refused read is no
          // grounds for either.
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-10 text-center"
          >
            <p className="mb-1 text-sm text-destructive">
              Could not load your saved prompts — {loadError}
            </p>
            <p className="text-xs text-muted-foreground">
              Any prompts you have saved are still there. Reload to try again.
            </p>
          </div>
        ) : mineClaim.message === "empty" ? (
          <EmptyState
            icon={BookMarked}
            title="You haven't saved any prompts yet."
            description="Save a system prompt here and use it in any agent. Start from a built-in one, or write your own."
            action={
              <Button onClick={openNew}>
                <Plus className="h-4 w-4 mr-2" /> New prompt
              </Button>
            }
          />
        ) : (
          <ListTable
            label="My prompts"
            rows={filteredUser}
            columns={promptColumns}
            rowKey={(p) => p.id}
            loading={!loaded}
            empty={null}
            noMatch={
              <p className="text-center text-sm text-muted-foreground">
                No saved prompts match your search.
              </p>
            }
            footer={`${filteredUser.length} of ${mineClaim.countLabel} saved prompts`}
            actions={(p) => (
              <>
                <Button
                  aria-label={`Preview ${p.title}`}
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() =>
                    setPreviewPrompt({
                      title: p.title,
                      description: p.description,
                      content: p.content,
                    })
                  }
                >
                  <Eye className="h-3.5 w-3.5" />
                </Button>
                <Button
                  aria-label={`Copy ${p.title}`}
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => copyContent(p.content)}
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>
                <StarButton kind="prompt" id={p.id} name={p.title} />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      aria-label={`More actions for ${p.title}`}
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-40">
                    <DropdownMenuItem onSelect={() => openEdit(p as UserPrompt)}>
                      <Pencil className="mr-2 h-3.5 w-3.5" /> Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={() => deletePrompt(p.id, p.title)}
                    >
                      <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          />
        )}

        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{form.id ? "Edit prompt" : "Create prompt"}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>Title *</Label>
                <Input
                  aria-label="Title *"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="e.g. Marketing copy reviewer"
                />
              </div>
              <div className="space-y-2">
                <Label>Description</Label>
                <Input
                  aria-label="Description"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="One-line summary of what this prompt does"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>Category</Label>
                  <Select
                    value={form.category}
                    onValueChange={(v) => setForm({ ...form, category: v as PromptCategory })}
                  >
                    <SelectTrigger aria-label="Category">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PROMPT_CATEGORIES.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Tags (comma-separated)</Label>
                  <Input
                    aria-label="Tags (comma-separated)"
                    value={form.tags}
                    onChange={(e) => setForm({ ...form, tags: e.target.value })}
                    placeholder="marketing, copy, editor"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>Prompt content *</Label>
                <Textarea
                  aria-label="Prompt content *"
                  rows={14}
                  value={form.content}
                  onChange={(e) => setForm({ ...form, content: e.target.value })}
                  placeholder="You are a..."
                  className="font-mono text-xs"
                />
                <p className="text-[10px] text-muted-foreground">
                  Tip: a great system prompt names the role, defines the process step-by-step, gives
                  output format, and lists what the agent should refuse.
                </p>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
                Cancel
              </Button>
              <Button onClick={savePrompt} disabled={saving}>
                {saving ? "Saving…" : form.id ? "Save changes" : "Create prompt"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={!!previewPrompt} onOpenChange={(o) => !o && setPreviewPrompt(null)}>
          <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col">
            <DialogHeader>
              <DialogTitle>{previewPrompt?.title}</DialogTitle>
              {previewPrompt?.description && (
                <p className="text-sm text-muted-foreground">{previewPrompt.description}</p>
              )}
            </DialogHeader>
            <ScrollArea className="flex-1 border border-border rounded-md bg-muted/30">
              <pre className="p-4 text-xs leading-relaxed whitespace-pre-wrap font-mono text-foreground/90">
                {previewPrompt?.content}
              </pre>
            </ScrollArea>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPreviewPrompt(null)}>
                Close
              </Button>
              <Button
                onClick={() => {
                  if (previewPrompt) {
                    copyContent(previewPrompt.content);
                    setPreviewPrompt(null);
                  }
                }}
              >
                <Copy className="h-3.5 w-3.5 mr-2" /> Copy prompt
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
