// Filter rows as conditions: one row per condition (a column, an operator,
// a value), kept when all of them hold or when any does. The rows are saved
// with the step and written out as the condition text it runs
// (src/lib/etlFilter.ts), so the compiler sees exactly what typing the same
// condition would give. "Write it" is the escape hatch for what rows cannot
// say; a typed condition of simple shape reads back into rows.
import { Plus, X } from "lucide-react";
import { useMemo, type ReactNode } from "react";

import { ColumnCombo, type ColumnHints } from "@/components/etl/TransformFields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  conditionReady,
  FILTER_OPS,
  filterExpr,
  filterOpTakes,
  parseFilterExpr,
  type FilterCondition,
  type FilterOp,
  type FilterSpec,
} from "@/lib/etlFilter";

export type FilterConfig = {
  expr?: string;
  /** The rows, when the condition is built from rows. */
  builder?: FilterSpec;
  /** "text": the person chose to write the condition. */
  filter_mode?: "text";
};

/** Which way the step is edited: its rows, else rows read from its text, else the text. */
export function filterView(c: FilterConfig): { mode: "rows" | "text"; spec: FilterSpec | null } {
  if (c.builder) return { mode: "rows", spec: c.builder };
  if (c.filter_mode === "text") return { mode: "text", spec: null };
  const parsed = parseFilterExpr(c.expr ?? "");
  return parsed ? { mode: "rows", spec: parsed } : { mode: "text", spec: null };
}

const EMPTY_ROW: FilterCondition = { column: "", op: "eq", value: "" };

export function FilterBuilder({
  config,
  columns,
  onChange,
  textEditor,
}: {
  config: FilterConfig;
  columns: ColumnHints;
  onChange: (patch: FilterConfig) => void;
  /** The typed-condition editor, for "Write it". */
  textEditor: ReactNode;
}) {
  const view = useMemo(() => filterView(config), [config]);
  const spec: FilterSpec =
    view.spec && view.spec.conditions.length
      ? view.spec
      : { combine: view.spec?.combine ?? "and", conditions: [EMPTY_ROW] };

  const save = (next: FilterSpec) =>
    onChange({ builder: next, expr: filterExpr(next), filter_mode: undefined });
  const setRow = (i: number, patch: Partial<FilterCondition>) =>
    save({
      ...spec,
      conditions: spec.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)),
    });
  const readable = parseFilterExpr(config.expr ?? "");

  return (
    <div className="space-y-2">
      <div role="tablist" aria-label="How the condition is given" className="flex gap-1 text-xs">
        {(
          [
            ["rows", "Build it"],
            ["text", "Write it"],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={view.mode === m}
            className={cn(
              "rounded-md px-2 py-1",
              view.mode === m
                ? "bg-primary/10 font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => {
              if (m === view.mode) return;
              if (m === "text") onChange({ filter_mode: "text", builder: undefined });
              else if (readable) onChange({ builder: readable, filter_mode: undefined });
              else onChange({ builder: undefined, filter_mode: undefined });
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {view.mode === "text" ? (
        <>
          {textEditor}
          {!readable && (config.expr ?? "").trim() ? (
            <p className="text-[11px] text-muted-foreground">
              Rows cannot hold this condition; it stays as written.{" "}
              <button
                type="button"
                className="underline"
                onClick={() =>
                  onChange({
                    builder: { combine: "and", conditions: [EMPTY_ROW] },
                    expr: "",
                    filter_mode: undefined,
                  })
                }
              >
                Start over with rows
              </button>
            </p>
          ) : null}
        </>
      ) : (
        <>
          {spec.conditions.length > 1 ? (
            <Select
              value={spec.combine}
              onValueChange={(v) => save({ ...spec, combine: v as "and" | "or" })}
            >
              <SelectTrigger aria-label="Keep rows that match" className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="and">Keep rows that match all of these</SelectItem>
                <SelectItem value="or">Keep rows that match any of these</SelectItem>
              </SelectContent>
            </Select>
          ) : null}
          {spec.conditions.map((c, i) => (
            <ConditionRow
              key={i}
              index={i}
              condition={c}
              columns={columns}
              onChange={(patch) => setRow(i, patch)}
              onRemove={
                spec.conditions.length > 1
                  ? () => save({ ...spec, conditions: spec.conditions.filter((_, j) => j !== i) })
                  : undefined
              }
            />
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            onClick={() => save({ ...spec, conditions: [...spec.conditions, EMPTY_ROW] })}
          >
            <Plus className="mr-1 h-3.5 w-3.5" /> Add condition
          </Button>
          <p className="text-[11px] text-muted-foreground">
            A number compares as a number; put text that looks like one in quotes: &apos;0123&apos;.
            Separate a list with commas. {"{{params.name}}"} works as a value.
          </p>
          {config.expr?.trim() ? (
            <p className="break-words text-[11px] text-muted-foreground">
              Runs as <code className="font-mono">{config.expr}</code>
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

function ConditionRow({
  index,
  condition: c,
  columns,
  onChange,
  onRemove,
}: {
  index: number;
  condition: FilterCondition;
  columns: ColumnHints;
  onChange: (patch: Partial<FilterCondition>) => void;
  onRemove?: () => void;
}) {
  const takes = filterOpTakes(c.op);
  const n = index + 1;
  return (
    <div
      role="group"
      aria-label={`Condition ${n}`}
      className={cn("space-y-1.5 rounded-md border p-2", !conditionReady(c) && "border-dashed")}
    >
      <div className="flex items-center gap-1">
        <ColumnCombo
          value={c.column}
          onChange={(column) => onChange({ column })}
          columns={columns}
          placeholder="column"
          ariaLabel={`Condition ${n} column`}
          className="h-8 flex-1"
        />
        {onRemove ? (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-7 w-7 shrink-0"
            aria-label={`Remove condition ${n}`}
            onClick={onRemove}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        ) : null}
      </div>
      <Select value={c.op} onValueChange={(op) => onChange({ op: op as FilterOp })}>
        <SelectTrigger aria-label={`Condition ${n} operator`} className="h-8 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {FILTER_OPS.map((o) => (
            <SelectItem key={o.op} value={o.op}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {takes === "one" || takes === "list" ? (
        <Input
          aria-label={`Condition ${n} value`}
          className="h-8 font-mono text-xs"
          value={c.value ?? ""}
          placeholder={takes === "list" ? "DE, FR, US" : "a value"}
          onChange={(e) => onChange({ value: e.target.value })}
        />
      ) : takes === "two" ? (
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <Input
            aria-label={`Condition ${n} from`}
            className="h-8 font-mono text-xs"
            value={c.value ?? ""}
            placeholder="from"
            onChange={(e) => onChange({ value: e.target.value })}
          />
          and
          <Input
            aria-label={`Condition ${n} to`}
            className="h-8 font-mono text-xs"
            value={c.value2 ?? ""}
            placeholder="to"
            onChange={(e) => onChange({ value2: e.target.value })}
          />
        </div>
      ) : null}
    </div>
  );
}
