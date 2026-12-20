// A generated document, opened for reading before it is downloaded.
//
// The user, 2026-12-17: "if we click on the generated document it should open
// a preview ... if its powerpoint/pdf we should be able to scroll through it,
// if its excel we should be able to take a look into all sheets by clicking".
//
// Each preview reads the file itself, the one Download saves, so what is shown
// is what is sent: a deck slide after slide (lib/docPreview/pptx), a workbook
// sheet by sheet with its tabs (Sheets' own reader and engine), a Word report
// as its text, headings, tables and pictures (mammoth), a PDF page after page
// (pdf.js). Everything is read in the browser; nothing is uploaded.
import { useEffect, useRef, useState } from "react";
import { Download, FileWarning, Loader2 } from "lucide-react";

import { SheetsView } from "@/components/playground/SheetsView";
import { SlidesView } from "@/components/playground/SlidesView";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { loadMammoth, loadPdfjs } from "@/lib/fileParsers";
import type { DeckModel } from "@/lib/docPreview/pptx";
import { sanitizeDocHtml } from "@/lib/docPreview/sanitize";
import type { ImportedSheet } from "@/lib/sheets/xlsx";
import { userErrorMessage } from "@/lib/userError";

export type PreviewFormat = "pptx" | "docx" | "xlsx" | "pdf";

type Loaded =
  | { kind: "pptx"; deck: DeckModel; urls: string[] }
  | { kind: "xlsx"; sheets: ImportedSheet[] }
  | { kind: "docx"; html: string }
  | { kind: "pdf"; data: ArrayBuffer };

const COUNT_LABEL = {
  pptx: (n: number) => `${n} slide${n === 1 ? "" : "s"}`,
  xlsx: (n: number) => `${n} sheet${n === 1 ? "" : "s"}`,
  pdf: (n: number) => `${n} page${n === 1 ? "" : "s"}`,
};

async function read(format: PreviewFormat, blob: Blob): Promise<Loaded> {
  const buf = await blob.arrayBuffer();
  if (format === "pptx") {
    const { readPptx } = await import("@/lib/docPreview/pptx");
    const urls: string[] = [];
    const deck = readPptx(new Uint8Array(buf), (_part, bytes, mime) => {
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
      urls.push(url);
      return url;
    });
    return { kind: "pptx", deck, urls };
  }
  if (format === "xlsx") {
    const { readXlsx } = await import("@/lib/sheets/xlsx");
    const out = await readXlsx(buf, { maxCells: 500_000 });
    return { kind: "xlsx", sheets: out.sheets };
  }
  if (format === "docx") {
    const mammoth = await loadMammoth();
    const out = await mammoth.convertToHtml({ arrayBuffer: buf });
    return { kind: "docx", html: sanitizeDocHtml(String(out?.value ?? "")) };
  }
  return { kind: "pdf", data: buf };
}

function PdfView({ data, onPages }: { data: ArrayBuffer; onPages: (n: number) => void }) {
  const holder = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let doc: any = null;
    const observers: IntersectionObserver[] = [];
    (async () => {
      try {
        const pdfjs = await loadPdfjs();
        doc = await pdfjs.getDocument({ data: data.slice(0), isEvalSupported: false }).promise;
        if (cancelled || !holder.current) return;
        onPages(doc.numPages);
        const width = Math.min(holder.current.clientWidth - 32, 1000);
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n);
          if (cancelled) return;
          const base = page.getViewport({ scale: 1 });
          const scale = width / base.width;
          const view = page.getViewport({ scale: scale * (window.devicePixelRatio || 1) });
          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(view.width);
          canvas.height = Math.floor(view.height);
          canvas.style.width = `${Math.floor(base.width * scale)}px`;
          canvas.style.height = `${Math.floor(base.height * scale)}px`;
          canvas.className = "mx-auto block rounded-sm bg-white shadow-md ring-1 ring-black/10";
          canvas.setAttribute("aria-label", `Page ${n}`);
          holder.current?.appendChild(canvas);
          // Drawn when it comes near the view: a long PDF opens at once.
          const io = new IntersectionObserver(
            (entries) => {
              if (!entries.some((e) => e.isIntersecting)) return;
              io.disconnect();
              const ctx = canvas.getContext("2d");
              if (ctx) page.render({ canvasContext: ctx, viewport: view });
            },
            { rootMargin: "600px" },
          );
          io.observe(canvas);
          observers.push(io);
        }
      } catch (e) {
        console.warn("The PDF preview could not be drawn", e);
        if (!cancelled) setError(userErrorMessage(e, "This PDF could not be read."));
      }
    })();
    return () => {
      cancelled = true;
      observers.forEach((o) => o.disconnect());
      doc?.destroy?.();
    };
  }, [data, onPages]);
  if (error) return <Problem text={error} />;
  return <div ref={holder} className="flex flex-col gap-6 px-4 py-6" />;
}

function Problem({ text }: { text: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-sm text-muted-foreground">
      <FileWarning className="h-6 w-6" aria-hidden="true" />
      <p className="max-w-md">{text}</p>
      <p className="max-w-md text-xs">Download the file to open it in its own app.</p>
    </div>
  );
}

export function DocPreviewDialog({
  open,
  onOpenChange,
  format,
  filename,
  load,
  onDownload,
  downloading,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  format: PreviewFormat;
  filename: string;
  /** The file's bytes: the session's copy, or the stored one. */
  load: () => Promise<Blob>;
  onDownload?: () => void;
  downloading?: boolean;
}) {
  const [state, setState] = useState<
    { phase: "loading" } | { phase: "ready"; doc: Loaded } | { phase: "error"; message: string }
  >({ phase: "loading" });
  const [pdfPages, setPdfPages] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let urls: string[] = [];
    setState({ phase: "loading" });
    (async () => {
      try {
        const doc = await read(format, await load());
        if (doc.kind === "pptx") urls = doc.urls;
        if (!cancelled) setState({ phase: "ready", doc });
      } catch (e) {
        console.warn("The document preview could not be opened", e);
        if (!cancelled)
          setState({
            phase: "error",
            message: userErrorMessage(e, "This document could not be opened for preview."),
          });
      }
    })();
    return () => {
      cancelled = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
    // `load` is a fresh closure on every render of the card; the file is the
    // same for as long as the dialog is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, format]);

  const count =
    state.phase !== "ready"
      ? null
      : state.doc.kind === "pptx"
        ? COUNT_LABEL.pptx(state.doc.deck.slides.length)
        : state.doc.kind === "xlsx"
          ? COUNT_LABEL.xlsx(state.doc.sheets.filter((s) => !s.hidden).length)
          : state.doc.kind === "pdf" && pdfPages !== null
            ? COUNT_LABEL.pdf(pdfPages)
            : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[90vh] w-[min(1200px,96vw)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        <div className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-3 pr-12">
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-sm font-medium">{filename}</DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Preview{count ? ` · ${count}` : ""}
            </DialogDescription>
          </div>
          {onDownload && (
            <Button size="sm" className="h-8 gap-1.5" onClick={onDownload} disabled={downloading}>
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              {downloading ? "Preparing…" : "Download"}
            </Button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-auto bg-muted/40">
          {state.phase === "loading" ? (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Opening {filename}…
            </div>
          ) : state.phase === "error" ? (
            <Problem text={state.message} />
          ) : state.doc.kind === "pptx" ? (
            state.doc.deck.slides.length ? (
              <SlidesView deck={state.doc.deck} />
            ) : (
              <Problem text="This deck has no slides." />
            )
          ) : state.doc.kind === "xlsx" ? (
            <SheetsView sheets={state.doc.sheets} />
          ) : state.doc.kind === "docx" ? (
            <article
              className="doc-preview mx-auto my-6 max-w-[816px] bg-white px-[72px] py-[64px] text-[15px] leading-relaxed text-neutral-900 shadow-md ring-1 ring-black/10"
              // Sanitised (lib/docPreview/sanitize): no scripts, handlers,
              // frames or links that run anything.
              dangerouslySetInnerHTML={{ __html: state.doc.html }}
            />
          ) : (
            <PdfView data={state.doc.data} onPages={setPdfPages} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
