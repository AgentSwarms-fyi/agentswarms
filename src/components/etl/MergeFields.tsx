// A target's merge (write mode Merge): by key, with what happens to a
// matching key and to a new one, or with a MERGE statement of the owner's
// own. The options and their rules are src/lib/etlMerge.ts.
import { ColumnChips, type ColumnHints } from "@/components/etl/TransformFields";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  isCustomMerge,
  MERGE_MATCHED_LABELS,
  MERGE_NOT_MATCHED_LABELS,
  mergeActions,
  mergeProblem,
  mergeTemplate,
  type MergeMatched,
  type MergeNotMatched,
  type MergeOptions,
} from "@/lib/etlMerge";

export function MergeFields({
  merge,
  primaryKey,
  columns,
  where,
  hasMerge = true,
  onChange,
}: {
  merge: MergeOptions | undefined;
  primaryKey: string[];
  columns: ColumnHints;
  where: "lakehouse" | "database";
  /** False for a database with no MERGE statement: only update and insert run there. */
  hasMerge?: boolean;
  onChange: (patch: { merge?: MergeOptions; primary_key?: string[] }) => void;
}) {
  const custom = isCustomMerge(merge);
  const { matched, notMatched } = mergeActions(merge);
  const problem = mergeProblem(merge, primaryKey, where);
  const setMerge = (next: MergeOptions) => onChange({ merge: next });
  const nonDefault = !custom && !(matched === "update" && notMatched === "insert");

  return (
    <div className="space-y-2">
      <div>
        <Label className="text-xs">How rows merge</Label>
        <Select
          value={custom ? "custom" : "keys"}
          onValueChange={(v) =>
            v === "custom"
              ? setMerge({
                  ...merge,
                  mode: "custom",
                  sql: merge?.sql?.trim() ? merge.sql : mergeTemplate(primaryKey, where, columns),
                })
              : setMerge({ ...merge, mode: "keys" })
          }
        >
          <SelectTrigger aria-label="How rows merge" className="h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="keys">By key: choose what happens</SelectItem>
            <SelectItem value="custom">With a MERGE statement</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {custom ? (
        <div className="space-y-1">
          <Label className="text-xs" htmlFor="merge-sql">
            MERGE statement
          </Label>
          <Textarea
            id="merge-sql"
            rows={7}
            className="font-mono text-xs"
            value={merge?.sql ?? ""}
            onChange={(e) => setMerge({ ...merge, mode: "custom", sql: e.target.value })}
          />
          <p className="text-[11px] text-muted-foreground">
            <code className="font-mono">{"{{target}}"}</code> is this target&apos;s table;{" "}
            <code className="font-mono">{"{{source}}"}</code> is a table holding this run&apos;s
            rows.{" "}
            {where === "lakehouse"
              ? "It is dropped after. The statement runs as you, with the Lakehouse query editor's rights, and takes one WHEN MATCHED action (an UPDATE or a DELETE) beside WHEN NOT MATCHED. A table that does not exist yet is made first."
              : "It sits next to the target as <table>__stage_<step> and is emptied after. The statement runs in the database with the connection's sign-in, in its own SQL. The table must exist: run once with Append, or create it. A table a run created has dlt's _dlt_load_id and _dlt_id columns; insert them too, as the starting statement does."}
          </p>
        </div>
      ) : (
        <>
          <div>
            <Label className="text-xs">Primary key columns</Label>
            <ColumnChips
              value={primaryKey}
              onChange={(primary_key) => onChange({ primary_key })}
              columns={columns}
              emptyMeans="Pick the column(s) rows are matched on."
            />
          </div>
          <div>
            <Label className="text-xs">When a key matches a row</Label>
            <Select
              value={matched}
              onValueChange={(v) =>
                setMerge({ ...merge, mode: "keys", when_matched: v as MergeMatched })
              }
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
              onValueChange={(v) =>
                setMerge({ ...merge, mode: "keys", when_not_matched: v as MergeNotMatched })
              }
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

      {problem && (problem !== "needs primary key columns" || primaryKey.length === 0) ? (
        <p className="text-[11px] text-red-500">This merge {problem}.</p>
      ) : null}
      {where === "database" && !hasMerge && (custom || nonDefault) ? (
        <p className="text-[11px] text-red-500">
          This database has no MERGE statement: here a merge updates matching rows and inserts new
          ones.
        </p>
      ) : null}
    </div>
  );
}
