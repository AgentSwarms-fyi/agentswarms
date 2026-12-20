// Add Source dialog for the Knowledge Base "Sources" tab.
// Four kinds:
//   - URL: scraped via Firecrawl (server route /api/kb/ingest-url)
//   - GitHub: walks the repo tree (server route /api/kb/ingest-github)
//   - Upload (file): handled by the existing parseFileToText pipeline; we just
//     write the kb_sources row alongside the knowledge_documents row.
//   - Manual paste: same, kind="manual"
//
// All four are real ingestion paths — no stubs.
import { formatUsd } from "@/lib/usd";
import { useCallback, useRef, useState } from "react";
import { useDropzone } from "react-dropzone";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { parseFileForKb } from "@/lib/fileParsers";
import { joinPageTexts, PAGES_PER_REQUEST } from "@/lib/documentVision";
import { documentVisionExtract } from "@/utils/documentVision.functions";
import { embedKbDocuments } from "@/utils/tools/kbEmbed.functions";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { indexNote, stillIndexing, type EmbedOutcome } from "@/lib/kbIndexNote";
import {
  fileReadText,
  kbErrorText,
  KB_TRY_AGAIN,
  rejectedFileText,
  sourceErrorText,
} from "@/lib/kbErrorText";
import { Globe, GitBranch, UploadCloud, FileText, Loader2, X } from "lucide-react";
import { reportFailure } from "@/lib/silentFailureNet";

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  knowledgeBaseId: string;
  userId: string;
  onAdded: () => void;
  // Hands off to the Connect dialog. Cloud connectors live behind a separate
  // button, and a person looking for Google Drive lands here first — without
  // a pointer they conclude connectors don't exist.
  onConnectInstead?: () => void;
};

/**
 * A source whose document did not land read "ok · 0 docs" in the Sources
 * list, as if the file were there (R192). Take the source back; if even that
 * fails, mark it so the list says what happened.
 */
async function withdrawSource(sourceId: string, why: string) {
  const { error } = await supabase.from("kb_sources").delete().eq("id", sourceId);
  if (error) {
    await supabase
      .from("kb_sources")
      .update({ status: "error", error: `The document was not saved. ${why}` })
      .eq("id", sourceId);
  }
}

export function AddSourceDialog({
  open,
  onOpenChange,
  knowledgeBaseId,
  userId,
  onAdded,
  onConnectInstead,
}: Props) {
  const [tab, setTab] = useState<"file" | "url" | "github" | "manual">("file");
  const [busy, setBusy] = useState(false);
  const embedFn = useServerFn(embedKbDocuments);
  /** Said beside "added" when a large document is still being indexed. */
  const goingOn = useRef<string | null>(null);
  /** Embed what was just added, and say what came of it (R208). */
  const embedAndNote = async (documentIds: string[]): Promise<string | null> => {
    let outcome: EmbedOutcome;
    try {
      outcome = { ok: await embedFn({ data: { documentIds } }) };
    } catch (err) {
      outcome = { error: err };
    }
    goingOn.current = stillIndexing(outcome);
    return indexNote(outcome);
  };
  const addedWith = () => (goingOn.current ? { description: goingOn.current } : undefined);
  const visionFn = useServerFn(documentVisionExtract);

  // ── URL state ──────────────────────────────────────────────────────────
  const [url, setUrl] = useState("");
  const [urlLabel, setUrlLabel] = useState("");

  // ── GitHub state ───────────────────────────────────────────────────────
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("");
  const [globs, setGlobs] = useState("*.md, *.mdx, *.txt");

  // ── Manual paste state ─────────────────────────────────────────────────
  const [manualName, setManualName] = useState("");
  const [manualBody, setManualBody] = useState("");

  // ── File upload state ──────────────────────────────────────────────────
  type Ocr = { pages: number; model: string; cost_usd: number | null };
  const [files, setFiles] = useState<
    { name: string; content: string; size: number; ocr: Ocr | null }[]
  >([]);
  /** A scanned document being read page by page, for the progress line. */
  const [reading, setReading] = useState<{ name: string; done: number; total: number } | null>(
    null,
  );
  const onDropFiles = useCallback(
    (accepted: File[], rejected: { file?: File; errors?: { message?: string }[] }[]) => {
      rejected?.forEach((r) => toast.error(rejectedFileText(r.file?.name || "A file", r.errors)));
      accepted.forEach(async (file) => {
        if (file.size > 50 * 1024 * 1024) {
          toast.error(`${file.name} exceeds 50MB`);
          return;
        }
        try {
          const parsed = await parseFileForKb(file);
          let text = parsed.text;
          let ocr: Ocr | null = null;
          if (parsed.pages) {
            // A scanned PDF or an image: the server reads the pages with the
            // vision model, a few at a time so each request stays small.
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData.session?.access_token;
            if (!token) {
              toast.error("Sign in again to read scanned pages");
              return;
            }
            const total = parsed.pages.length;
            const texts: string[] = [];
            let cost: number | null = null;
            let model = "";
            setReading({ name: file.name, done: 0, total });
            try {
              for (let off = 0; off < total; off += PAGES_PER_REQUEST) {
                const batch = parsed.pages.slice(off, off + PAGES_PER_REQUEST);
                const r = await visionFn({
                  data: {
                    access_token: token,
                    name: file.name,
                    pages: batch,
                    page_offset: off,
                    total_pages: total,
                  },
                });
                if (!r.ok) throw new Error(kbErrorText(r.error, "Its pages could not be read."));
                texts.push(...r.texts);
                model = r.model;
                if (r.cost_usd !== null) cost = (cost ?? 0) + r.cost_usd;
                setReading({ name: file.name, done: Math.min(total, off + batch.length), total });
              }
            } finally {
              setReading(null);
            }
            text = joinPageTexts(texts);
            ocr = { pages: total, model, cost_usd: cost };
            toast.success(
              `${file.name}: read ${total} page${total === 1 ? "" : "s"} with ${model}${cost !== null ? ` · ${formatUsd(cost)}` : ""}`,
            );
          }
          if (!text || !text.trim()) {
            toast.error(
              parsed.pages
                ? `${file.name}: the vision model found no text on its pages`
                : `${file.name}: no extractable text`,
            );
            return;
          }
          setFiles((prev) => [...prev, { name: file.name, content: text, size: file.size, ocr }]);
        } catch (err) {
          console.warn(`${file.name} could not be read`, err);
          toast.error(`${file.name} could not be read. ${fileReadText(err)}`);
        }
      });
    },
    [visionFn],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: onDropFiles,
    validator: (file: File) => {
      const allowed = [
        ".txt",
        ".md",
        ".markdown",
        ".csv",
        ".tsv",
        ".log",
        ".html",
        ".htm",
        ".xml",
        ".yaml",
        ".yml",
        ".json",
        ".rtf",
        ".pdf",
        ".docx",
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
        ".gif",
      ];
      // While a drag hovers, the browser offers items without names; only a
      // dropped file has one. Judge what has a name and let the rest pass.
      const lower = (file?.name ?? "").toLowerCase();
      if (!lower) return null;
      return allowed.some((ext) => lower.endsWith(ext))
        ? null
        : { code: "file-invalid-type", message: `Unsupported. Allowed: ${allowed.join(", ")}` };
    },
    multiple: true,
    maxSize: 50 * 1024 * 1024,
  } as unknown as Parameters<typeof useDropzone>[0]);

  function reset() {
    setUrl("");
    setUrlLabel("");
    setRepo("");
    setBranch("");
    setGlobs("*.md, *.mdx, *.txt");
    setManualName("");
    setManualBody("");
    setFiles([]);
  }

  async function handleSubmit() {
    if (busy) return;
    setBusy(true);
    try {
      if (tab === "url") {
        if (!url.trim()) {
          toast.error("Enter a URL");
          return;
        }
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        const res = await fetch("/api/kb/ingest-url", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            knowledge_base_id: knowledgeBaseId,
            url: url.trim(),
            label: urlLabel.trim() || undefined,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (json.error) console.warn("The page was not imported", json.error);
          toast.error(
            `The page was not imported. ${json.error ? sourceErrorText(json.error) : KB_TRY_AGAIN}`,
          );
          return;
        }
        toast.success(`Scraped 1 page (${json.chars?.toLocaleString() || "?"} chars)`);
        reset();
        onAdded();
        onOpenChange(false);
      } else if (tab === "github") {
        if (!repo.match(/^[\w.-]+\/[\w.-]+$/)) {
          toast.error("repo must be owner/name");
          return;
        }
        const globList = globs
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        const res = await fetch("/api/kb/ingest-github", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            knowledge_base_id: knowledgeBaseId,
            repo: repo.trim(),
            branch: branch.trim() || undefined,
            globs: globList.length > 0 ? globList : undefined,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (json.error) console.warn("The repository was not imported", json.error);
          toast.error(
            `The repository was not imported. ${json.error ? sourceErrorText(json.error) : KB_TRY_AGAIN}`,
          );
          return;
        }
        toast.success(
          `Imported ${json.documents} file${json.documents === 1 ? "" : "s"} from ${repo}@${json.branch}`,
        );
        reset();
        onAdded();
        onOpenChange(false);
      } else if (tab === "manual") {
        if (!manualName.trim() || !manualBody.trim()) {
          toast.error("Name and content are required");
          return;
        }
        // Insert source + doc in a small client-side "transaction" (best-effort).
        const { data: src, error: srcErr } = await supabase
          .from("kb_sources")
          .insert({
            knowledge_base_id: knowledgeBaseId,
            user_id: userId,
            kind: "manual",
            label: manualName.trim(),
            config: {},
            status: "ok",
            last_synced_at: new Date().toISOString(),
          })
          .select("id")
          .single();
        if (srcErr || !src) {
          if (srcErr) console.warn("The source was not recorded", srcErr);
          toast.error(
            `The source was not recorded. ${srcErr ? kbErrorText(srcErr) : KB_TRY_AGAIN}`,
          );
          return;
        }
        const { data: insertedDoc, error: docErr } = await supabase
          .from("knowledge_documents")
          .insert({
            knowledge_base_id: knowledgeBaseId,
            user_id: userId,
            source_id: src.id,
            name: manualName.trim(),
            content: manualBody,
            metadata: { source: "manual" },
          })
          .select("id")
          .single();
        if (docErr || !insertedDoc) {
          if (docErr) console.warn("The document was not added", docErr);
          const why = docErr ? kbErrorText(docErr) : "No row came back.";
          await withdrawSource(src.id, why);
          toast.error("The document was not added", { description: why });
          return;
        }
        const note = await embedAndNote([insertedDoc.id]);
        if (note) toast.warning("Document added, not fully indexed", { description: note });
        else toast.success("Document added", addedWith());
        reset();
        onAdded();
        onOpenChange(false);
      } else {
        // file
        if (files.length === 0) {
          toast.error("Drop at least one file");
          return;
        }
        const newDocIds: string[] = [];
        // FOUND IN R192: with one document insert refused, two files said "2
        // files added", the dialog closed, and the refused file's source
        // stayed in the list as "ok · 0 docs". Each file now either lands
        // with its source or leaves neither, and the ones that did not land
        // stay in the dialog for another try.
        const notAdded: { file: (typeof files)[number]; why: string }[] = [];
        for (const f of files) {
          const ext = f.name.split(".").pop()?.toLowerCase() || "";
          const kind = ext === "pdf" ? "pdf" : ext === "csv" ? "csv" : "manual";
          const { data: src, error: srcErr } = await supabase
            .from("kb_sources")
            .insert({
              knowledge_base_id: knowledgeBaseId,
              user_id: userId,
              kind,
              label: f.name,
              config: { filename: f.name, size_bytes: f.size },
              status: "ok",
              last_synced_at: new Date().toISOString(),
            })
            .select("id")
            .single();
          if (srcErr || !src) {
            if (srcErr) console.warn(`The source for ${f.name} was not recorded`, srcErr);
            notAdded.push({
              file: f,
              why: srcErr ? kbErrorText(srcErr) : "The source was not recorded.",
            });
            continue;
          }
          const { data: insertedDoc, error: docErr } = await supabase
            .from("knowledge_documents")
            .insert({
              knowledge_base_id: knowledgeBaseId,
              user_id: userId,
              source_id: src.id,
              name: f.name,
              content: f.content,
              metadata: { source: "upload", size_bytes: f.size, ...(f.ocr ? { ocr: f.ocr } : {}) },
            })
            .select("id")
            .single();
          if (docErr || !insertedDoc) {
            if (docErr) console.warn(`${f.name} was not added`, docErr);
            const why = docErr ? kbErrorText(docErr) : "No row came back.";
            await withdrawSource(src.id, why);
            notAdded.push({ file: f, why });
            continue;
          }
          newDocIds.push(insertedDoc.id);
        }
        const note = newDocIds.length > 0 ? await embedAndNote(newDocIds) : null;
        const added = files.length - notAdded.length;
        if (notAdded.length > 0) {
          const reasons = notAdded.map((n) => `${n.file.name}: ${n.why}`).join("; ");
          toast.error(
            added > 0
              ? `${added} of ${files.length} files added`
              : notAdded.length === 1
                ? "The file was not added"
                : `None of the ${notAdded.length} files were added`,
            {
              description: `Not added, still listed here to try again: ${reasons}${note ? ` ${note}` : ""}`,
            },
          );
          // Even with nothing added, a source that could not be withdrawn is
          // now marked as an error, and the Sources list should show it.
          onAdded();
          setFiles(notAdded.map((n) => n.file));
          return;
        }
        const addedTitle = `${added} file${added === 1 ? "" : "s"} added`;
        if (note) toast.warning(`${addedTitle}, not fully indexed`, { description: note });
        else toast.success(addedTitle, addedWith());
        reset();
        onAdded();
        onOpenChange(false);
      }
    } catch (e) {
      reportFailure("add the source", e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add source</DialogTitle>
        </DialogHeader>
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList className="w-full">
            <TabsTrigger value="file" className="flex-1">
              <UploadCloud className="h-3 w-3 mr-1" /> File
            </TabsTrigger>
            <TabsTrigger value="url" className="flex-1">
              <Globe className="h-3 w-3 mr-1" /> URL
            </TabsTrigger>
            <TabsTrigger value="github" className="flex-1">
              <GitBranch className="h-3 w-3 mr-1" /> GitHub
            </TabsTrigger>
            <TabsTrigger value="manual" className="flex-1">
              <FileText className="h-3 w-3 mr-1" /> Manual
            </TabsTrigger>
          </TabsList>

          <TabsContent value="file" className="space-y-3 mt-4">
            <div
              {...(getRootProps() as React.HTMLAttributes<HTMLDivElement>)}
              className={cn(
                "border-2 border-dashed rounded-lg p-6 text-center cursor-pointer transition-all",
                isDragActive
                  ? "border-primary bg-primary/5"
                  : "border-border hover:border-primary/50",
              )}
            >
              <input {...(getInputProps() as React.InputHTMLAttributes<HTMLInputElement>)} />
              <div
                className={cn(
                  "mx-auto mb-2.5 grid h-11 w-11 place-items-center rounded-xl transition-colors",
                  isDragActive ? "bg-primary/20 text-primary" : "bg-primary/10 text-primary",
                )}
              >
                <UploadCloud className="h-5 w-5" />
              </div>
              <p className="text-sm font-medium">
                {isDragActive ? "Drop to add" : "Drop files here or click to browse"}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                PDF, DOCX, TXT, MD, CSV, JSON, HTML, PNG, JPG — up to 50MB each. A scanned PDF or an
                image is read with the vision model.
              </p>
            </div>
            {reading && (
              <div className="flex items-center gap-2 rounded-md border border-border/60 bg-muted/30 px-2 py-1.5 text-xs">
                <Loader2 className="h-3 w-3 shrink-0 animate-spin text-primary" />
                <span className="truncate">
                  Reading {reading.name} with the vision model — page {reading.done} of{" "}
                  {reading.total}
                </span>
              </div>
            )}
            {files.length > 0 && (
              <div className="space-y-1 max-h-40 overflow-y-auto">
                {files.map((f, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between rounded-md border border-border/60 bg-muted/30 px-2 py-1.5 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="h-3 w-3 shrink-0 text-muted-foreground" />
                      <span className="truncate">{f.name}</span>
                      <span className="text-muted-foreground shrink-0">
                        ({(f.size / 1024).toFixed(1)} KB)
                      </span>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 w-6 p-0"
                      aria-label={`Remove ${f.name}`}
                      title="Remove"
                      onClick={() => setFiles((p) => p.filter((_, idx) => idx !== i))}
                    >
                      <X className="h-3 w-3" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="url" className="space-y-3 mt-4">
            <div className="space-y-1">
              <Label className="text-xs">URL to scrape</Label>
              <Input
                aria-label="URL to scrape"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/docs/intro"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Label (optional)</Label>
              <Input
                aria-label="Label (optional)"
                value={urlLabel}
                onChange={(e) => setUrlLabel(e.target.value)}
                placeholder="Defaults to page title"
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              Only the page's main content is captured (no nav / footer). Uses Firecrawl when a key
              is connected, otherwise the built-in fetcher, which reads server-rendered pages but
              does not run JavaScript. Re-sync any time to refresh.
            </p>
          </TabsContent>

          <TabsContent value="github" className="space-y-3 mt-4">
            <div className="space-y-1">
              <Label className="text-xs">Repo (owner/name)</Label>
              <Input
                aria-label="Repo (owner/name)"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="vercel/next.js"
                className="font-mono text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs">Branch (optional)</Label>
                <Input
                  aria-label="Branch (optional)"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="main"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">File patterns</Label>
                <Input
                  aria-label="File patterns"
                  value={globs}
                  onChange={(e) => setGlobs(e.target.value)}
                  placeholder="*.md, *.mdx, *.txt"
                  className="font-mono text-xs"
                />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Walks the repo's git tree and imports up to 50 matching files (≤1 MB each). Public
              repos work without auth; rate-limited to 60 reqs/h unless GITHUB_TOKEN is configured.
            </p>
          </TabsContent>

          <TabsContent value="manual" className="space-y-3 mt-4">
            <div className="space-y-1">
              <Label className="text-xs">Name</Label>
              <Input
                aria-label="Name"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder="Product FAQ"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Content</Label>
              <Textarea
                aria-label="Content"
                rows={8}
                value={manualBody}
                onChange={(e) => setManualBody(e.target.value)}
                placeholder="Paste your text here…"
              />
            </div>
          </TabsContent>
        </Tabs>

        <Button onClick={handleSubmit} disabled={busy} className="w-full mt-4">
          {busy ? (
            <>
              <Loader2 className="h-4 w-4 mr-2 animate-spin" /> Working…
            </>
          ) : (
            "Add source"
          )}
        </Button>
        {onConnectInstead && (
          <p className="mt-3 text-center text-xs text-muted-foreground">
            Google Drive, Notion, SharePoint or Dropbox?{" "}
            <button
              type="button"
              onClick={onConnectInstead}
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              Connect a source
            </button>{" "}
            instead.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
