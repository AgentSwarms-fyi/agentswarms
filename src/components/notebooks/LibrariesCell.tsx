// A notebook's Libraries cell: the libraries its owner picks by clicking,
// imported when the kernel starts (src/lib/notebookLibraries.ts).
//
// The cell's source is the import lines; the chips are read back from it, so
// a Libraries cell from a file (a .ipynb, a committed .py) shows its chips as
// well. Turning a chip on while the kernel runs imports it there and then;
// turning one off cannot unload a module, so it says so and takes effect at
// the next start.
import { useMemo, useState } from "react";
import { Check, ChevronDown, ChevronRight, Library, Loader2, Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  LIBRARY_GROUPS,
  MAX_PACKAGES,
  NOTEBOOK_LIBRARIES,
  checkPackage,
  librariesCode,
  parseLibrariesCode,
} from "@/lib/notebookLibraries";

/**
 * Under a cell that failed for a name a library defines and the notebook does
 * not pick (`pl` with Polars off): what is missing, and a button that picks it.
 */
export function MissingLibraryHint({
  name,
  label,
  onTurnOn,
}: {
  name: string;
  label: string;
  onTurnOn: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border/60 bg-muted/30 px-4 py-2 text-xs">
      <Library className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
      <span>
        <code className="font-mono">{name}</code> comes from {label}, which this notebook does not
        pick.
      </span>
      <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={onTurnOn}>
        <Plus className="h-3 w-3" /> Turn on {label}
      </Button>
    </div>
  );
}

export function LibrariesCell({
  source,
  onChange,
  onImport,
  kernelRunning,
  running,
  readOnly = false,
}: {
  source: string;
  /** The cell's new source, after a chip or a package changed. */
  onChange: (source: string) => void;
  /** Run these lines in the running kernel (a library turned on). */
  onImport?: (code: string) => void;
  /** A kernel is up, so a library turned on can be imported now. */
  kernelRunning: boolean;
  /** The cell is running (at kernel start, or after a change). */
  running: boolean;
  readOnly?: boolean;
}) {
  const { libraries, packages } = useMemo(() => parseLibrariesCode(source), [source]);
  const chosen = new Set(libraries);
  const [showCode, setShowCode] = useState(false);
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);
  // Turned off while this kernel ran: still loaded until it restarts.
  const [unloaded, setUnloaded] = useState<string[]>([]);

  const toggle = (key: string) => {
    if (readOnly) return;
    const lib = NOTEBOOK_LIBRARIES.find((l) => l.key === key);
    if (!lib) return;
    const on = !chosen.has(key);
    const next = on ? [...libraries, key] : libraries.filter((k) => k !== key);
    onChange(librariesCode(next, packages));
    if (on) {
      setUnloaded((u) => u.filter((k) => k !== key));
      if (kernelRunning) onImport?.(lib.imports.join("\n"));
    } else if (kernelRunning) {
      setUnloaded((u) => (u.includes(key) ? u : [...u, key]));
    }
  };

  const addPackage = () => {
    const r = checkPackage(draft);
    if (!r.ok) {
      setDraftError(r.why);
      return;
    }
    if (packages.includes(r.spec)) {
      setDraftError(`${r.spec} is already listed`);
      return;
    }
    if (packages.length >= MAX_PACKAGES) {
      setDraftError(`At most ${MAX_PACKAGES} packages`);
      return;
    }
    const next = [...packages, r.spec];
    onChange(librariesCode(libraries, next));
    setDraft("");
    setDraftError(null);
    if (kernelRunning)
      onImport?.(`import agentswarms\nagentswarms.install(${JSON.stringify(r.spec)})`);
  };

  const removePackage = (spec: string) => {
    if (readOnly) return;
    onChange(
      librariesCode(
        libraries,
        packages.filter((p) => p !== spec),
      ),
    );
  };

  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <Library className="h-3.5 w-3.5" aria-hidden />
        <span>
          Imported when the kernel starts, before any other cell.
          {kernelRunning ? " Turning one on imports it now." : ""}
        </span>
        {running ? (
          <span className="inline-flex items-center gap-1 text-foreground" role="status">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Importing…
          </span>
        ) : null}
      </div>

      <div className="space-y-2">
        {LIBRARY_GROUPS.map((group) => {
          const libs = NOTEBOOK_LIBRARIES.filter((l) => l.group === group);
          return (
            <div key={group} className="flex flex-wrap items-center gap-1.5">
              <span className="w-28 shrink-0 text-[11px] font-medium text-muted-foreground">
                {group}
              </span>
              {libs.map((lib) => {
                const on = chosen.has(lib.key);
                return (
                  <button
                    key={lib.key}
                    type="button"
                    aria-pressed={on}
                    aria-label={lib.label}
                    aria-description={`${lib.about}. ${lib.imports.join("; ")}`}
                    disabled={readOnly}
                    title={`${lib.about}\n${lib.imports.join("\n")}`}
                    onClick={() => toggle(lib.key)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition",
                      on
                        ? "border-primary/50 bg-primary/10 text-foreground"
                        : "border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                      readOnly && "cursor-default",
                    )}
                  >
                    {on ? <Check className="h-3 w-3 text-primary" aria-hidden /> : null}
                    {lib.label}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-start gap-1.5">
        <span className="w-28 shrink-0 pt-1 text-[11px] font-medium text-muted-foreground">
          Packages
        </span>
        <div className="min-w-0 flex-1 space-y-1.5">
          {packages.length ? (
            <div className="flex flex-wrap gap-1.5">
              {packages.map((spec) => (
                <span
                  key={spec}
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 py-0.5 pl-2.5 pr-1 font-mono text-[11px]"
                >
                  {spec}
                  {!readOnly ? (
                    <button
                      type="button"
                      aria-label={`Remove ${spec}`}
                      className="rounded-full p-0.5 text-muted-foreground hover:text-destructive"
                      onClick={() => removePackage(spec)}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  ) : null}
                </span>
              ))}
            </div>
          ) : null}
          {!readOnly ? (
            <form
              className="flex max-w-md items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                addPackage();
              }}
            >
              <Input
                aria-label="Add a package from PyPI"
                placeholder="Any other package from PyPI, e.g. rich==13.9.4"
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setDraftError(null);
                }}
                className="h-7 font-mono text-xs"
              />
              <Button type="submit" size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs">
                <Plus className="h-3 w-3" /> Add
              </Button>
            </form>
          ) : null}
          {draftError ? <p className="text-[11px] text-destructive">{draftError}</p> : null}
          {packages.length ? (
            <p className="text-[11px] text-muted-foreground">
              Installed from PyPI as the kernel starts, which adds a few seconds.
            </p>
          ) : null}
        </div>
      </div>

      {unloaded.length ? (
        <p className="text-[11px] text-muted-foreground">
          {unloaded.map((k) => NOTEBOOK_LIBRARIES.find((l) => l.key === k)?.label ?? k).join(", ")}{" "}
          {unloaded.length === 1 ? "stays" : "stay"} loaded in the running kernel until it restarts.
        </p>
      ) : null}

      <div>
        <button
          type="button"
          className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
          aria-expanded={showCode}
          onClick={() => setShowCode((s) => !s)}
        >
          {showCode ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          The code this runs
        </button>
        {showCode ? (
          <pre className="mt-1.5 overflow-x-auto rounded-md bg-muted/60 px-3 py-2 font-mono text-[11px] leading-relaxed">
            {source}
          </pre>
        ) : null}
      </div>
    </div>
  );
}
