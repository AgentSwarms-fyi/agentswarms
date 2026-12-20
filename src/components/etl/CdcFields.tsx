// A change-data-capture source's fields: where its changes are read from (the
// source's log, or a column that moves forward), what that needs, the first
// run's snapshot, and "Check setup", which asks the database itself. What each
// method reads and needs is src/lib/etlProviders.ts.
import { useServerFn } from "@tanstack/react-start";
import { Check, CircleHelp, X } from "lucide-react";
import { useState } from "react";

import { ColumnCombo, type ColumnHints } from "@/components/etl/TransformFields";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { CDC_METHODS, cdcMethodOf, pipelineCapability } from "@/lib/etlProviders";
import { checkEtlCdcSetup } from "@/utils/etl.functions";

type Cfg = {
  type?: string;
  connection_id?: string;
  provider?: string;
  schema?: string;
  table?: string;
  initial_snapshot?: boolean;
  cdc_method?: string;
  cdc_column?: string;
  cdc_deleted_column?: string;
};
type Result = Awaited<ReturnType<typeof checkEtlCdcSetup>>;

const NOTE = "text-[11px] text-muted-foreground";

export function CdcFields({
  token,
  config: c,
  columns,
  onChange,
}: {
  token: string;
  config: Cfg;
  columns: ColumnHints;
  onChange: (patch: Partial<Cfg>) => void;
}) {
  const lake = c.type === "lakehouse";
  const cap = pipelineCapability(c.provider);
  const log = lake || !c.provider || !!cap?.cdc;
  const method = cdcMethodOf(c);
  const byColumn = method === "by_column";
  return (
    <>
      {lake ? null : (
        <div>
          <Label className="text-xs">Read changes from</Label>
          <Select
            value={byColumn || !log ? "by_column" : "log"}
            onValueChange={(v) => onChange({ cdc_method: v })}
          >
            <SelectTrigger aria-label="Read changes from" className="h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="log" disabled={!log}>
                The source&apos;s change log
              </SelectItem>
              <SelectItem value="by_column">A column that moves forward</SelectItem>
            </SelectContent>
          </Select>
          {log || !cap?.cdcWhyNot ? null : <p className={`mt-1 ${NOTE}`}>{cap.cdcWhyNot}.</p>}
        </div>
      )}
      {byColumn ? (
        <>
          <div>
            <Label className="text-xs">Column that moves forward</Label>
            <div>
              <ColumnCombo
                value={c.cdc_column ?? ""}
                onChange={(v) => onChange({ cdc_column: v.trim() || undefined })}
                columns={columns}
                placeholder="updated_at"
                ariaLabel="Column that moves forward"
              />
            </div>
          </div>
          <div>
            <Label className="text-xs">Column that marks a row deleted (optional)</Label>
            <div>
              <ColumnCombo
                value={c.cdc_deleted_column ?? ""}
                onChange={(v) => onChange({ cdc_deleted_column: v.trim() || undefined })}
                columns={columns}
                placeholder="deleted_at"
                ariaLabel="Column that marks a row deleted"
              />
            </div>
            <p className={`mt-1 ${NOTE}`}>
              True, 1, yes, deleted or any time counts as deleted; empty, 0 and false do not.
            </p>
          </div>
        </>
      ) : null}
      {method ? (
        <div className={`space-y-1 ${NOTE}`}>
          <p>Reads {CDC_METHODS[method].reads}.</p>
          <p>Needs {CDC_METHODS[method].needs}.</p>
        </div>
      ) : null}
      {byColumn ? null : (
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-medium">Initial snapshot</div>
            <div className={NOTE}>
              The first run reads the whole table. Off, it only notes where to start.
            </div>
          </div>
          <Switch
            aria-label="Initial snapshot"
            checked={c.initial_snapshot !== false}
            onCheckedChange={(v) => onChange({ initial_snapshot: v })}
          />
        </div>
      )}
      <CdcCheckPanel
        // What was found is about this table and this method only.
        key={[c.connection_id, c.schema, c.table, method, c.cdc_column, c.cdc_deleted_column].join(
          "|",
        )}
        token={token}
        c={c}
      />
      <p className={NOTE}>
        Rows carry _cdc_action, _cdc_deleted, _cdc_lsn and _cdc_seq, and pass through row-wise
        steps; a merge target with primary keys applies the latest change per key, deletes included.{" "}
        <a
          href="/docs/etl/cdc#limits"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-foreground"
        >
          What it cannot do
        </a>
        .
      </p>
    </>
  );
}

/** What the source has and lacks for this, as the database itself says. */
function CdcCheckPanel({ token, c }: { token: string; c: Cfg }) {
  const checkFn = useServerFn(checkEtlCdcSetup);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const lake = c.type === "lakehouse";
  // A database source keeps its table as schema.table.
  const at = (c.table ?? "").indexOf(".");
  const schema = lake ? (c.schema ?? "") : at > 0 ? c.table!.slice(0, at) : "";
  const table = lake ? (c.table ?? "") : at > 0 ? c.table!.slice(at + 1) : "";
  const ready = Boolean(schema && table && (lake || c.connection_id));
  const run = async () => {
    setBusy(true);
    try {
      setResult(
        await checkFn({
          data: {
            access_token: token,
            lakehouse: lake || undefined,
            connection_id: lake ? undefined : c.connection_id,
            cdc_method: c.cdc_method,
            schema,
            table,
            cdc_column: c.cdc_column,
            cdc_deleted_column: c.cdc_deleted_column,
          },
        }),
      );
    } catch (e) {
      setResult({ ok: false, error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 rounded-md border p-2">
      <p className={NOTE}>
        {ready
          ? "Ask the source what is turned on and what is missing. Reads only."
          : "Choose the table to check its setup."}
      </p>
      <Button
        size="sm"
        variant="outline"
        className="h-7 w-full"
        disabled={!ready || busy}
        onClick={() => void run()}
      >
        {busy ? "Checking…" : "Check setup"}
      </Button>
      {result && !result.ok ? (
        <p className="break-words text-[11px] text-destructive">{result.error}</p>
      ) : null}
      {result?.ok ? (
        <div className="space-y-1.5" role="status">
          <p className="text-[11px] font-medium">
            {result.ready ? "Nothing is missing" : "Something is missing"}
          </p>
          <ul className="space-y-1">
            {result.checks.map((x) => (
              <li key={x.what} className="rounded bg-muted/50 px-2 py-1 text-[11px]">
                <div className="flex items-start gap-1.5">
                  {x.ok === null ? (
                    <CircleHelp
                      aria-label="Not known"
                      className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground"
                    />
                  ) : x.ok ? (
                    <Check aria-label="Met" className="mt-0.5 h-3 w-3 shrink-0 text-emerald-600" />
                  ) : (
                    <X aria-label="Missing" className="mt-0.5 h-3 w-3 shrink-0 text-red-600" />
                  )}
                  <span className="min-w-0 break-words">
                    <span className="font-medium">{x.what}</span>: {x.found}
                  </span>
                </div>
                {x.fix ? (
                  <p className="mt-0.5 break-words pl-[18px] font-mono text-[10px] text-muted-foreground">
                    {x.fix}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
