// A notebook's SQL cell (src/lib/notebookSqlCell.ts): the SQL, the name its
// result takes for the cells after it, and where it runs.
import CodeMirror from "@uiw/react-codemirror";
import { sql as sqlLanguage, PostgreSQL } from "@codemirror/lang-sql";
import type { Extension } from "@codemirror/state";
import { EditorView, placeholder } from "@codemirror/view";
import { vscodeDark, vscodeLight } from "@uiw/codemirror-theme-vscode";
import { Database, Loader2, Play } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { editorName } from "@/lib/editorName";
import { DEFAULT_SQL_SOURCE, sqlNameProblem } from "@/lib/notebookSqlCell";

export type SqlConnectionChoice = { id: string; name: string; provider: string };

export function SqlCell({
  index,
  source,
  name,
  dataSource,
  connections,
  running,
  isDark,
  extensions,
  onChange,
  onRun,
}: {
  index: number;
  source: string;
  name: string;
  dataSource: string;
  connections: SqlConnectionChoice[];
  running: boolean;
  isDark: boolean;
  /** The editor's shared extensions: the run key, the theme. */
  extensions: Extension[];
  onChange: (patch: { source?: string; name?: string; dataSource?: string }) => void;
  onRun: () => void;
}) {
  const problem = sqlNameProblem(name);
  const current = dataSource || DEFAULT_SQL_SOURCE;
  // A connection the notebook names that this person cannot list (shared, or
  // renamed since) stays selectable as it is, rather than vanishing.
  const known =
    current === "lakehouse" ||
    current === "notebook" ||
    connections.some((c) => `connection:${c.name}` === current);

  return (
    <div className="px-2 py-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1 pb-1.5 pt-1 text-xs">
        <label className="flex items-center gap-1.5">
          <span className="text-muted-foreground">Result</span>
          <Input
            aria-label={`Cell ${index + 1} result name`}
            value={name}
            onChange={(e) => onChange({ name: e.target.value.trim() })}
            className="h-7 w-36 font-mono text-xs"
            aria-invalid={problem ? true : undefined}
          />
        </label>
        <label className="flex items-center gap-1.5">
          <span className="text-muted-foreground">Runs on</span>
          <select
            aria-label={`Cell ${index + 1} runs on`}
            value={current}
            onChange={(e) => onChange({ dataSource: e.target.value })}
            className="h-7 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="lakehouse">Lakehouse</option>
            <option value="notebook">Notebook data (this notebook&apos;s frames)</option>
            {connections.length ? (
              <optgroup label="Connections">
                {connections.map((c) => (
                  <option key={c.id} value={`connection:${c.name}`}>
                    {c.name} ({c.provider})
                  </option>
                ))}
              </optgroup>
            ) : null}
            {!known ? <option value={current}>{current.replace(/^connection:/, "")}</option> : null}
          </select>
        </label>
        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Database className="h-3 w-3" aria-hidden />
          {"{{name}}"} brings in a Python value
        </span>
      </div>
      {problem ? <p className="px-1 pb-1 text-[11px] text-destructive">{problem}</p> : null}
      <div className="flex items-start gap-1">
        <Button
          size="sm"
          variant="ghost"
          className="mt-1 h-7 w-7 shrink-0 p-0 text-primary"
          title="Run cell (Shift+Enter)"
          aria-label={`Run cell ${index + 1}`}
          disabled={running || !!problem}
          onClick={onRun}
        >
          {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
        </Button>
        <div className="min-w-0 flex-1">
          <CodeMirror
            value={source}
            onChange={(v) => onChange({ source: v })}
            extensions={[
              ...extensions,
              sqlLanguage({ dialect: PostgreSQL, upperCaseKeywords: true }),
              EditorView.lineWrapping,
              placeholder(
                current === "notebook"
                  ? "SELECT * FROM df1 WHERE …   (any frame in this notebook, by its name)"
                  : "SELECT …",
              ),
              editorName(`Cell ${index + 1} SQL`),
            ]}
            theme={isDark ? vscodeDark : vscodeLight}
            basicSetup={{ lineNumbers: true, foldGutter: false }}
          />
        </div>
      </div>
    </div>
  );
}
