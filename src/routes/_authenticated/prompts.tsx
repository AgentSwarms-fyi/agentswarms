// Prompt Library page — browse all built-in prompts (read-only), and
// create / edit / delete the user's own saved prompts.
//
// Built-ins are shipped in src/lib/promptLibrary.ts and cannot be removed.
// User prompts are persisted to public.user_prompts (RLS: owner-only).
import { PageHeader } from "@/components/PageHeader";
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
  Lock,
  User as UserIcon,
  Copy,
  Eye,
} from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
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

        <div className="flex gap-3 flex-wrap items-center">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              aria-label="Search by title, description, or tag"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by title, description, or tag…"
              className="pl-9"
            />
          </div>
          <Select value={category} onValueChange={(v) => setCategory(v as PromptCategory | "all")}>
            <SelectTrigger aria-label="Category" className="w-[200px]">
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
          {/* Built-in prompts cannot be starred, so the chip is for "My Prompts" only. */}
          {tab === "mine" && <FavouritesFilter filter={favourites} />}
        </div>

        <Tabs value={tab} onValueChange={(v) => setTab(v as "builtin" | "mine")}>
          <TabsList>
            <TabsTrigger value="builtin" className="gap-2">
              <BookMarked className="h-3.5 w-3.5" />
              Built-in ({BUILT_IN_PROMPTS.length})
            </TabsTrigger>
            <TabsTrigger value="mine" className="gap-2">
              <UserIcon className="h-3.5 w-3.5" />
              {/* Not userPrompts.length — that is 0 on a failed read, which is
                  the one number this tab cannot stand behind. */}
              My prompts ({mineClaim.countLabel})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="builtin" className="mt-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredBuiltins.map((p) => (
                <Card key={p.id} className="border-border/50 flex flex-col">
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle className="text-base leading-tight">{p.title}</CardTitle>
                      <Badge variant="outline" className="shrink-0 text-[10px] gap-1">
                        <Lock className="h-2.5 w-2.5" /> Built-in
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground line-clamp-2">{p.description}</p>
                  </CardHeader>
                  <CardContent className="flex-1 flex flex-col">
                    <div className="flex items-center gap-1 mb-2 flex-wrap">
                      <Badge variant="secondary" className="text-[10px]">
                        {PROMPT_CATEGORIES.find((c) => c.id === p.category)?.label}
                      </Badge>
                      {p.tags.map((t) => (
                        <span key={t} className="text-[10px] text-muted-foreground">
                          #{t}
                        </span>
                      ))}
                    </div>
                    <pre className="text-[10.5px] leading-relaxed whitespace-pre-wrap font-mono text-foreground/80 line-clamp-[8] mb-3 flex-1">
                      {p.content}
                    </pre>
                    <div className="flex gap-1">
                      <Button
                        aria-label={`Preview ${p.title}`}
                        variant="outline"
                        size="sm"
                        className="flex-1 gap-1.5"
                        onClick={() =>
                          setPreviewPrompt({
                            title: p.title,
                            description: p.description,
                            content: p.content,
                          })
                        }
                      >
                        <Eye className="h-3 w-3" /> Preview
                      </Button>
                      <Button
                        aria-label={`Copy ${p.title}`}
                        variant="outline"
                        size="sm"
                        className="flex-1 gap-1.5"
                        onClick={() => copyContent(p.content)}
                      >
                        <Copy className="h-3 w-3" /> Copy
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
            {filteredBuiltins.length === 0 && (
              <Card className="border-dashed">
                <CardContent className="text-center py-12 text-muted-foreground text-sm">
                  No built-in prompts match your search.
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="mine" className="mt-4">
            {mineClaim.message === "error" ? (
              // Neither "you haven't saved any" nor an invitation to create a
              // first one: both assert this account is empty, and a refused
              // read is no grounds for either.
              <Card className="border-2 border-destructive/40 bg-destructive/5">
                <CardContent className="flex flex-col items-center justify-center py-12 text-center">
                  <BookMarked className="mb-4 h-12 w-12 text-destructive" />
                  <p className="mb-1 text-sm text-destructive">
                    Could not load your saved prompts — {loadError}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Any prompts you have saved are still there. Reload to try again.
                  </p>
                </CardContent>
              </Card>
            ) : filteredUser.length === 0 ? (
              <Card className="border-dashed border-2 border-border/50">
                <CardContent className="flex flex-col items-center justify-center py-12">
                  <BookMarked className="h-12 w-12 text-muted-foreground mb-4" />
                  <p className="text-muted-foreground mb-4">
                    {userPrompts.length === 0
                      ? "You haven't saved any prompts yet."
                      : "No saved prompts match your search."}
                  </p>
                  <Button onClick={openNew}>
                    <Plus className="h-4 w-4 mr-2" /> Create your first prompt
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredUser.map((p) => (
                  <Card key={p.id} className="border-border/50 flex flex-col">
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between gap-2">
                        <CardTitle className="text-base leading-tight">{p.title}</CardTitle>
                        <StarButton
                          kind="prompt"
                          id={p.id}
                          name={p.title}
                          className="-my-1 ml-auto"
                        />
                        <Badge variant="default" className="shrink-0 text-[10px]">
                          Mine
                        </Badge>
                      </div>
                      {p.description && (
                        <p className="text-xs text-muted-foreground line-clamp-2">
                          {p.description}
                        </p>
                      )}
                    </CardHeader>
                    <CardContent className="flex-1 flex flex-col">
                      <div className="flex items-center gap-1 mb-2 flex-wrap">
                        <Badge variant="secondary" className="text-[10px]">
                          {PROMPT_CATEGORIES.find((c) => c.id === p.category)?.label ?? p.category}
                        </Badge>
                        {p.tags.map((t) => (
                          <span key={t} className="text-[10px] text-muted-foreground">
                            #{t}
                          </span>
                        ))}
                      </div>
                      <pre className="text-[10.5px] leading-relaxed whitespace-pre-wrap font-mono text-foreground/80 line-clamp-[8] mb-3 flex-1">
                        {p.content}
                      </pre>
                      <div className="flex gap-1">
                        <Button
                          aria-label={`Preview ${p.title}`}
                          variant="outline"
                          size="sm"
                          className="gap-1.5"
                          onClick={() =>
                            setPreviewPrompt({
                              title: p.title,
                              description: p.description,
                              content: p.content,
                            })
                          }
                        >
                          <Eye className="h-3 w-3" /> Preview
                        </Button>
                        <Button
                          aria-label={`Copy ${p.title}`}
                          variant="outline"
                          size="sm"
                          className="flex-1 gap-1.5"
                          onClick={() => copyContent(p.content)}
                        >
                          <Copy className="h-3 w-3" /> Copy
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Edit ${p.title}`}
                          title="Edit"
                          onClick={() => openEdit(p)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Delete ${p.title}`}
                          title="Delete"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => deletePrompt(p.id, p.title)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>
        </Tabs>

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
