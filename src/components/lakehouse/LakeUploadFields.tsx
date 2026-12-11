// The parts of an upload into a new lakehouse table that every place offering
// one shares (R690): the file, an Excel file's sheet, what the server allows,
// and how far the upload has got. The Lakehouse page and the Data Catalog use
// them as they are; the two Sheets dialogs show the same progress bar.

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  fileSizeText,
  LAKE_UPLOAD_ACCEPT,
  LAKE_UPLOAD_FORMATS_TEXT,
  type LakeUploadProgress,
} from "@/lib/lakehouseUpload";
import { cn } from "@/lib/utils";
import type { LakeUploadFileState } from "./useLakeUploadFile";

/** The file picker, its size and limit, and an Excel file's sheet. */
export function LakeFileInput({
  state,
  disabled,
  id = "lake-upload-file",
  onPicked,
}: {
  state: LakeUploadFileState;
  disabled?: boolean;
  id?: string;
  /** Told the file's name without its extension, to suggest a table name. */
  onPicked?: (base: string) => void;
}) {
  const { file, info, sheets, sheet, setSheet, problem } = state;
  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Label htmlFor={id} className="text-xs">
          File ({LAKE_UPLOAD_FORMATS_TEXT}; its first row names the columns)
        </Label>
        <Input
          id={id}
          type="file"
          accept={LAKE_UPLOAD_ACCEPT}
          disabled={disabled}
          className="h-9"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            state.setFile(f);
            if (f) onPicked?.(f.name.replace(/\.[A-Za-z0-9]+$/, ""));
          }}
        />
        <p className="text-[11px] text-muted-foreground">
          {file
            ? `${file.name} · ${fileSizeText(file.size)}`
            : info
              ? `Up to ${fileSizeText(info.maxMb * 1024 * 1024)}, into a new table that holds as many rows as the lakehouse does.`
              : "Reading the upload limit…"}
        </p>
      </div>
      {sheets && sheets.length > 1 && (
        <div className="space-y-1">
          <Label className="text-xs">Excel sheet</Label>
          <Select value={sheet} onValueChange={setSheet} disabled={disabled}>
            <SelectTrigger aria-label="Excel sheet" className="h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sheets.map((s) => (
                <SelectItem key={s.name} value={s.name}>
                  {s.name}
                  {s.hidden ? " (hidden)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-[11px] text-muted-foreground">
            One sheet per upload. An Excel sheet holds at most 1,048,576 rows; for more, upload CSV
            or Parquet.
          </p>
        </div>
      )}
      {problem && (
        <p
          className={cn(
            "text-xs",
            problem.startsWith("Reading") ? "text-muted-foreground" : "text-destructive",
          )}
        >
          {problem}
        </p>
      )}
    </div>
  );
}

/** How far an upload has got: the bytes sent, then the engine's load. */
export function LakeUploadProgressBar({ progress }: { progress: LakeUploadProgress | null }) {
  if (!progress) return null;
  return (
    <div className="space-y-1" aria-live="polite" data-testid="lake-upload-progress">
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full bg-primary transition-[width]",
            progress.stage === "loading" && "animate-pulse",
          )}
          style={{
            width:
              progress.stage === "sending"
                ? `${Math.round((progress.sent / Math.max(1, progress.total)) * 100)}%`
                : "100%",
          }}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {progress.stage === "sending"
          ? `Sending ${fileSizeText(progress.sent)} of ${fileSizeText(progress.total)}…`
          : `Loading into the lakehouse…${progress.seconds ? ` ${progress.seconds} s` : ""}`}
      </p>
    </div>
  );
}
