// A target's merge (write mode Merge): a strategy, and the fields it needs.
// The strategies and their rules are src/lib/etlMerge.ts; which a target takes
// is src/lib/etlProviders.ts.
import { ColumnChips, ColumnCombo, type ColumnHints } from "@/components/etl/TransformFields";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  DEFAULT_DELETED_FLAG,
  DEFAULT_VALID_FROM,
  DEFAULT_VALID_TO,
  KEYED_STRATEGIES,
  MERGE_MATCHED_LABELS,
  MERGE_NOT_MATCHED_LABELS,
  MERGE_STRATEGY_LABELS,
  mergeActions,
  mergeProblem,
  mergeStrategy,
  mergeTemplate,
  type MergeMatched,
  type MergeNotMatched,
  type MergeOptions,
  type MergeStrategy,
} from "@/lib/etlMerge";
import type { MergeDialect } from "@/lib/etlProviders";

/** One line under each strategy, saying what it does to the table. */
const STRATEGY_HELP: Record<MergeStrategy, string> = {
  upsert: "A row whose key is already there is replaced; a new key is added.",
  actions: "Say what a matching key does to its row, and whether a new key is added.",
  newer:
    "A matching row is replaced only when the run's row is newer by the column you pick; a new key is added.",
  replace_by:
    "Every row whose value in these columns arrives is deleted, then the run's rows go in: a day's rows replace that day.",
  soft_delete:
    "A row marked deleted sets a flag column instead of being removed; the rest update and insert.",
  scd2: "A changed row is closed and a new version added, so the table keeps every version with the time it was valid.",
  custom: "Statements of your own over {{target}} and {{source}}.",
};

export function MergeFields({
  merge,
  primaryKey,
  columns,
  where,
  strategies,
  dialect = null,
  cdc = false,
  onChange,
}: {
  merge: MergeOptions | undefined;
  primaryKey: string[];
  columns: ColumnHints;
  where: "lakehouse" | "database";
  /** The strategies this target takes. */
  strategies: MergeStrategy[];
  /** A database target's merge dialect, for its starting SQL and checks. */
  dialect?: MergeDialect | null;
  /** The rows are change events from a CDC source. */
  cdc?: boolean;
  onChange: (patch: { merge?: MergeOptions; primary_key?: string[] }) => void;
}) {
  const strategy = mergeStrategy(merge);
  const { matched, notMatched } = mergeActions(merge);
  const problem = mergeProblem(merge, primaryKey, where, { cdc, dialect });
  const setMerge = (next: MergeOptions) => onChange({ merge: next });
  const patch = (p: Partial<MergeOptions>) => setMerge({ ...merge, ...p });
  const offered = strategies.includes(strategy) ? strategies : [...strategies, strategy];
  const userColumns = columns.filter((c) => !c.startsWith("_cdc_"));

  return (
    <div className="space-y-2">
      <div>
        <Label className="text-xs">How rows merge</Label>
        <Select
          value={strategy}
          onValueChange={(v) => {
            const next = v as MergeStrategy;
            setMerge({
              ...merge,
              strategy: next,
              mode: undefined,
              ...(next === "custom" && !merge?.sql?.trim()
                ? { sql: mergeTemplate(primaryKey, where, userColumns, dialect) }
                : {}),
            });
          }}
        >
          {/* The strategies' names are long; they wrap rather than cut off. */}
          <SelectTrigger
            aria-label="How rows merge"
            className="h-auto min-h-8 whitespace-normal py-1.5 text-left text-xs [&>span]:line-clamp-none"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {offered.map((s) => (
              <SelectItem key={s} value={s}>
                {MERGE_STRATEGY_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="mt-1 text-[11px] text-muted-foreground">{STRATEGY_HELP[strategy]}</p>
        {cdc && strategy !== "custom" ? (
          <p className="mt-1 text-[11px] text-muted-foreground">
            These rows are change events: the latest per key wins, and a delete{" "}
            {strategy === "soft_delete"
              ? "sets the flag"
              : strategy === "scd2"
                ? "closes the current version"
                : "deletes its row"}
            .
          </p>
        ) : null}
      </div>

      {KEYED_STRATEGIES.includes(strategy) && (
        <div>
          <Label className="text-xs">Primary key columns</Label>
          <ColumnChips
            value={primaryKey}
            onChange={(primary_key) => onChange({ primary_key })}
            columns={userColumns}
            emptyMeans="Pick the column(s) rows are matched on."
          />
        </div>
      )}

      {strategy === "actions" && (
        <>
          <div>
            <Label className="text-xs">When a key matches a row</Label>
            <Select
              value={matched}
              onValueChange={(v) => patch({ when_matched: v as MergeMatched })}
            >
              <SelectTrigger aria-label="When a key matches a row" className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(MERGE_MATCHED_LABELS) as MergeMatched[]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {MERGE_MATCHED_LABELS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">When a key is new</Label>
            <Select
              value={notMatched}
              onValueChange={(v) => patch({ when_not_matched: v as MergeNotMatched })}
            >
              <SelectTrigger aria-label="When a key is new" className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(MERGE_NOT_MATCHED_LABELS) as MergeNotMatched[]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {MERGE_NOT_MATCHED_LABELS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </>
      )}

      {strategy === "newer" && (
        <div>
          <Label className="text-xs">Newer by</Label>
          <ColumnCombo
            value={merge?.newer_column ?? ""}
            onChange={(v) => patch({ newer_column: v })}
            columns={userColumns}
            placeholder="updated_at"
            ariaLabel="Newer by column"
          />
        </div>
      )}

      {strategy === "replace_by" && (
        <div>
          <Label className="text-xs">Replace the rows for each value of</Label>
          <ColumnChips
            value={merge?.replace_by ?? []}
            onChange={(replace_by) => patch({ replace_by })}
            columns={userColumns}
            emptyMeans="Pick the column(s) whose values replace their rows, for example a date."
          />
        </div>
      )}

      {strategy === "soft_delete" && (
        <>
          <div>
            <Label className="text-xs">Deleted when</Label>
            <ColumnCombo
              value={merge?.deleted_when ?? ""}
              onChange={(v) => patch({ deleted_when: v || undefined })}
              columns={userColumns}
              placeholder={cdc ? "a CDC delete (optional)" : "is_deleted"}
              ariaLabel="Deleted when column"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">
              The run&apos;s column that marks a row deleted: true, 1, yes, y or deleted.
              {cdc ? " Change events need none: a delete event counts." : ""}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs" htmlFor="merge-flag">
                Flag column
              </Label>
              <Input
                id="merge-flag"
                className="h-8 font-mono text-xs"
                value={merge?.deleted_flag ?? DEFAULT_DELETED_FLAG}
                onChange={(e) => patch({ deleted_flag: e.target.value })}
              />
            </div>
            <div>
              <Label className="text-xs" htmlFor="merge-deleted-at">
                Deleted-at column
              </Label>
              <Input
                id="merge-deleted-at"
                className="h-8 font-mono text-xs"
                placeholder="optional"
                value={merge?.deleted_at ?? ""}
                onChange={(e) => patch({ deleted_at: e.target.value || undefined })}
              />
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            The table gains these columns if it lacks them.
          </p>
        </>
      )}

      {strategy === "scd2" && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs" htmlFor="merge-valid-from">
                Valid from column
              </Label>
              <Input
                id="merge-valid-from"
                className="h-8 font-mono text-xs"
                value={merge?.valid_from ?? DEFAULT_VALID_FROM}
                onChange={(e) => patch({ valid_from: e.target.value })}
              />
            </div>
            <div>
              <Label className="text-xs" htmlFor="merge-valid-to">
                Valid to column
              </Label>
              <Input
                id="merge-valid-to"
                className="h-8 font-mono text-xs"
                value={merge?.valid_to ?? DEFAULT_VALID_TO}
                onChange={(e) => patch({ valid_to: e.target.value })}
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-medium">Close rows a run does not bring</div>
              <div className="text-[11px] text-muted-foreground">
                On when each run reads the whole table; off when it reads only what changed.
              </div>
            </div>
            <Switch
              aria-label="Close rows a run does not bring"
              checked={!!merge?.close_missing}
              disabled={cdc}
              onCheckedChange={(v) => patch({ close_missing: v })}
            />
          </div>
          <p className="text-[11px] text-muted-foreground">
            The current version has no valid-to time.
          </p>
        </>
      )}

      {strategy === "custom" && (
        <div className="space-y-1">
          <Label className="text-xs" htmlFor="merge-sql">
            {where === "lakehouse" ? "MERGE statement" : "SQL"}
          </Label>
          <Textarea
            id="merge-sql"
            rows={8}
            className="font-mono text-xs"
            value={merge?.sql ?? ""}
            onChange={(e) => patch({ sql: e.target.value })}
          />
          <p className="text-[11px] text-muted-foreground">
            <code className="font-mono">{"{{target}}"}</code> is this target&apos;s table;{" "}
            <code className="font-mono">{"{{source}}"}</code> is a table holding this run&apos;s
            rows.{" "}
            {where === "lakehouse"
              ? "It is dropped after. The statement runs as you, with the Lakehouse query editor's rights, and takes one WHEN MATCHED action (an UPDATE or a DELETE) beside WHEN NOT MATCHED. A table that does not exist yet is made first."
              : dialect === "redshift" || dialect === "trino" || dialect === "clickhouse"
                ? "It sits next to the target as <table>__stage_<step> and is dropped after. Statements separated by semicolons run in order, in its own SQL, with the connection's sign-in; on Redshift, in one transaction. The table must exist: run once with Append, or create it."
                : "It sits next to the target as <table>__stage_<step> and is emptied after. Statements separated by semicolons run in order, in one transaction where the database has them, in its own SQL, with the connection's sign-in. The table must exist: run once with Append, or create it. A table a run created has dlt's _dlt_load_id and _dlt_id columns; insert them too, as the starting SQL does."}
            {cdc ? " The rows keep their _cdc_ columns here." : ""}
          </p>
        </div>
      )}

      {problem && (problem !== "needs primary key columns" || primaryKey.length === 0) ? (
        <p className="text-[11px] text-red-500">This merge {problem}.</p>
      ) : null}
    </div>
  );
}
