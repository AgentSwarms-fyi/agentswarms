// The builder's preview of the visual being built: the chart itself, the
// real table with its cell styles, or the raw rows while no chart is chosen.
// Moved out of BiBuilderPane in R499 (it owns no state: values in).
import { useMemo } from "react";
import { BiChartRender } from "@/components/bi/BiChartRender";
import { WidgetDataTable } from "@/components/bi/BiDataTable";
import { fmtBiValue } from "@/components/bi/biChartData";
import { ResultValue } from "@/components/data/ResultValue";
import type { BiColumnFormat, ChartSpec } from "@/lib/biAgent";
import { keepsWhole, readsAsRatios, wholeColumns, wholeText } from "@/lib/biColumnKinds";
import { queryNotAdditive } from "@/lib/biQueryColumns";
import { adviseQuery, notableAdvice } from "@/lib/queryAdvice";

export function BiBuildPreview({
  chartSpec,
  chartType,
  preview,
  colFormats,
  sql,
  engine,
}: {
  chartSpec: ChartSpec | null;
  chartType: string;
  preview: { columns: string[]; rows: Record<string, unknown>[] };
  colFormats: Record<string, BiColumnFormat>;
  /** The query being built, read for its averages as the dashboard will read it (R573). */
  sql?: string;
  /** What will run it, for the tips: "browser", or the connection's provider. */
  engine?: string;
}) {
  const queryColumns = useMemo(
    () => queryNotAdditive(sql, preview.columns),
    [sql, preview.columns],
  );
  // Query history's tips, read before the widget is saved: what would make
  // its query read more than it needs, every time the dashboard refreshes.
  const tips = useMemo(
    () =>
      sql?.trim()
        ? notableAdvice(
            adviseQuery({
              sql,
              engine: engine ?? "browser",
              rowCount: preview.rows.length,
              durationMs: null,
              bytesScanned: null,
            }),
          )
        : [],
    [sql, engine, preview.rows.length],
  );
  // A Percent column of ratios prints 14%, as the table does (R512).
  const formatFor = (c: string): BiColumnFormat | undefined => {
    const f = colFormats[c];
    return f?.format === "percent" && !f.percentOf && readsAsRatios(preview.rows, [c])
      ? { ...f, percentOf: "ratio" }
      : f;
  };
  // Years and ids read whole here too, as they will in the table (R567, R569).
  const whole = wholeColumns(preview.rows, preview.columns);
  const formatCell = (c: string) => (n: number) =>
    whole.has(c) && keepsWhole(colFormats[c]) ? wholeText(n) : fmtBiValue(n, formatFor(c));
  return (
    <div className="space-y-1.5">
      <div className="rounded-lg border border-border/60 bg-card p-2">
        {chartSpec && chartSpec.type !== "table" ? (
          <BiChartRender chart={chartSpec} rows={preview.rows} queryColumns={queryColumns} />
        ) : chartType === "table" ? (
          // The real table, so cell styles show as they will on the dashboard.
          <div className="h-56">
            <WidgetDataTable
              columns={preview.columns}
              rows={preview.rows}
              columnFormats={colFormats}
              totals={chartSpec?.type === "table" ? chartSpec.totals !== false : true}
              queryColumns={queryColumns}
            />
          </div>
        ) : (
          <div className="max-h-48 overflow-auto rounded border border-border/50">
            <table className="w-full text-left">
              <thead>
                <tr>
                  {preview.columns.map((c) => (
                    <th
                      key={c}
                      className="sticky top-0 bg-muted px-2 py-1 text-[9px] font-medium uppercase tracking-wider text-muted-foreground"
                    >
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.rows.slice(0, 20).map((row, i) => (
                  <tr key={i} className="border-t border-border/40">
                    {preview.columns.map((c) => (
                      <td key={c} className="px-2 py-1 font-mono text-[10px]">
                        <ResultValue value={row[c]} formatNumber={formatCell(c)} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {tips.length > 0 && (
        <ul aria-label="Tips for this query" className="space-y-0.5">
          {tips.slice(0, 2).map((t) => (
            <li key={t.id} className="text-[11px] text-muted-foreground">
              <span className="font-medium text-amber-800 dark:text-amber-300">{t.title}.</span>{" "}
              {t.detail}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
