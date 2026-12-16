// A notebook step's logs, opened from the workflow's run view: what its cells
// printed and what display() showed, and the error when it failed. Read when
// the dialog opens, from the run's own session (getNotebookRunLogs).
import { useServerFn } from "@tanstack/react-start";
import { FileText, Loader2 } from "lucide-react";
import { useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getNotebookRunLogs, type NotebookRunLogs } from "@/utils/notebookRunLogs.functions";

export function NotebookRunLogsButton({
  sessionId,
  stepLabel,
  getToken,
}: {
  sessionId: string;
  stepLabel: string;
  getToken: () => string;
}) {
  const readFn = useServerFn(getNotebookRunLogs);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<NotebookRunLogs | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function show() {
    setOpen(true);
    setLoaded(null);
    setProblem(null);
    try {
      setLoaded(await readFn({ data: { access_token: getToken(), session_id: sessionId } }));
    } catch (e) {
      setProblem((e as Error).message);
    }
  }

  const running = loaded && ["queued", "starting", "ready", "running"].includes(loaded.status);
  return (
    <>
      <button
        type="button"
        onClick={show}
        className="mt-0.5 inline-flex items-center gap-1 text-[10px] text-primary hover:underline"
        title={`Run ${sessionId}`}
      >
        <FileText className="h-2.5 w-2.5" />
        Logs
        <span className="font-mono opacity-60">{sessionId.slice(0, 8)}</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{stepLabel}: logs</DialogTitle>
            <DialogDescription>
              What the notebook&apos;s cells printed in this run, and what <code>display()</code>{" "}
              showed, as text. Secrets the run was handed read as ***.
            </DialogDescription>
          </DialogHeader>
          {problem ? (
            <p className="text-sm text-destructive">{problem}</p>
          ) : !loaded ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Reading the run&apos;s logs…
            </p>
          ) : (
            <div className="space-y-2">
              {running ? (
                <p className="text-sm text-muted-foreground">
                  The run is still going; its logs arrive when it ends.
                </p>
              ) : null}
              {loaded.logs ? (
                <pre
                  aria-label="The run's output"
                  className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-md border bg-muted/40 p-2 font-mono text-[11px] leading-snug"
                >
                  {loaded.logs}
                </pre>
              ) : running ? null : (
                <p className="text-sm text-muted-foreground">The run printed nothing.</p>
              )}
              {loaded.error ? (
                <pre
                  aria-label="The run's error"
                  className="max-h-[30vh] overflow-auto whitespace-pre-wrap rounded-md border border-destructive/40 p-2 font-mono text-[11px] leading-snug text-destructive"
                >
                  {loaded.error}
                </pre>
              ) : null}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
