// Schedule & alerts dialog for a BI dashboard (owner-only). The schedule
// and alert rules are plain rows under owner RLS; the server-side processor
// (see utils/bi/refresh.server.ts) picks them up with the service role.
import { useContext, useEffect, useState } from "react";
import { toast } from "sonner";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { CalendarClock, Loader2, Plus, Trash2, Mail } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { supabase } from "@/integrations/supabase/client";
import { BiViewContext } from "@/components/bi/biParamContext";
import type { BiWidget } from "@/lib/biDashboards";
import type { FreshnessSchedule } from "@/components/bi/BiDataFreshness";
import { fillAtDefaults } from "@/lib/biInteract";
import {
  CADENCES,
  CADENCE_LABELS,
  cadenceMinutes,
  isFrequentCadence,
  nextRunAfter,
} from "@/lib/biScheduleCadence";

type ScheduleRow = {
  id: string;
  enabled: boolean;
  cadence: string;
  at_hour: number;
  weekday: number;
  email_report: boolean;
  last_run_at: string | null;
  last_status: string | null;
  last_error: string | null;
};

type AlertRow = {
  id: string;
  widget_id: string;
  label: string;
  column_name: string;
  aggregation: string;
  operator: string;
  threshold: number;
  is_active: boolean;
  email_enabled: boolean;
  last_state: string;
  last_value: number | null;
  basis?: string | null;
  horizon?: number | null;
};

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const OPERATORS = [
  { v: "gt", label: "> greater than" },
  { v: "gte", label: "≥ at least" },
  { v: "lt", label: "< less than" },
  { v: "lte", label: "≤ at most" },
  { v: "eq", label: "= equals" },
  { v: "neq", label: "≠ not equal" },
];
const AGGREGATIONS = ["first", "sum", "avg", "min", "max", "count"];

/** The server's next-run math (UTC), shared with it since R576. */
function nextRunIso(cadence: string, atHour: number, weekday: number): string {
  return nextRunAfter(cadence, atHour, weekday, new Date()).toISOString();
}

export function ScheduleDialog({
  open,
  onOpenChange,
  dashboardId,
  userId,
  widgets,
  onScheduleChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  dashboardId: string;
  userId: string;
  widgets: BiWidget[];
  /**
   * Each stored change, so the toolbar's "every 5 min" follows at once
   * rather than at the page's next check a minute later (R576).
   */
  onScheduleChange?: (s: FreshnessSchedule) => void;
}) {
  const view = useContext(BiViewContext);
  const [loading, setLoading] = useState(false);
  const [schedule, setSchedule] = useState<ScheduleRow | null>(null);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  // New-alert form
  const [aWidget, setAWidget] = useState("");
  const [aColumn, setAColumn] = useState("");
  const [aAgg, setAAgg] = useState("first");
  const [aOp, setAOp] = useState("gt");
  // "actual" compares the refreshed rows; "forecast" the next N projected periods.
  const [aBasis, setABasis] = useState("actual");
  const [aHorizon, setAHorizon] = useState("3");
  const [aThreshold, setAThreshold] = useState("");

  const chartWidgets = widgets.filter((w) => w.kind === "chart" && w.sql);
  const pickedWidget = chartWidgets.find((w) => w.id === aWidget);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    void (async () => {
      const [{ data: s }, { data: a }] = await Promise.all([
        supabase.from("bi_schedules").select("*").eq("dashboard_id", dashboardId).maybeSingle(),
        supabase.from("bi_alerts").select("*").eq("dashboard_id", dashboardId).order("created_at"),
      ]);
      setSchedule((s as ScheduleRow) ?? null);
      setAlerts((a as AlertRow[]) ?? []);
      setLoading(false);
    })();
  }, [open, dashboardId]);

  async function upsertSchedule(patch: Partial<ScheduleRow>) {
    const merged = {
      cadence: schedule?.cadence ?? "daily",
      at_hour: schedule?.at_hour ?? 6,
      weekday: schedule?.weekday ?? 1,
      enabled: schedule?.enabled ?? true,
      ...patch,
    };
    const next_run_at = nextRunIso(merged.cadence, merged.at_hour, merged.weekday);
    const told: FreshnessSchedule = merged.enabled
      ? {
          cadence: merged.cadence,
          at_hour: merged.at_hour,
          weekday: merged.weekday,
          next_run_at,
        }
      : null;
    if (schedule) {
      const { error } = await supabase
        .from("bi_schedules")
        .update({ ...merged, next_run_at })
        .eq("id", schedule.id);
      if (error) return toast.error(error.message);
      setSchedule({ ...schedule, ...merged });
      onScheduleChange?.(told);
    } else {
      const { data, error } = await supabase
        .from("bi_schedules")
        .insert({ dashboard_id: dashboardId, user_id: userId, ...merged, next_run_at })
        .select("*")
        .single();
      if (error) return toast.error(error.message);
      setSchedule(data as ScheduleRow);
      onScheduleChange?.(told);
    }
  }

  // FOUND FROM THE UI (R70). Every write below dropped its error, so a
  // schedule whose delete failed vanished from the dialog and kept running,
  // an alert switched off stayed on in the database and kept firing, and an
  // alert whose delete failed left the list and kept firing. A write that
  // fails is said, and the dialog shows what is actually stored.
  async function removeSchedule() {
    if (!schedule) return;
    // R242, as above.
    if (
      !(await confirmAsk({
        title: "Remove this schedule?",
        body: "The dashboard stops refreshing and sending on its own. This cannot be undone.",
        actionLabel: "Remove schedule",
      }))
    )
      return;
    const { error } = await supabase.from("bi_schedules").delete().eq("id", schedule.id);
    if (error) {
      toast.error("Could not remove the schedule", {
        description: `${error.message}. It is still scheduled.`,
      });
      return;
    }
    setSchedule(null);
    onScheduleChange?.(null);
  }

  async function addAlert() {
    if (!aWidget || !aThreshold.trim() || !Number.isFinite(Number(aThreshold))) {
      return toast.error("Pick a widget and a numeric threshold");
    }
    const { data, error } = await supabase
      .from("bi_alerts")
      .insert({
        dashboard_id: dashboardId,
        user_id: userId,
        widget_id: aWidget,
        label: "",
        column_name: aAgg === "count" ? "" : aColumn,
        aggregation: aAgg,
        operator: aOp,
        threshold: Number(aThreshold),
        basis: aBasis,
        horizon: aBasis === "forecast" ? Math.max(1, Number(aHorizon) || 3) : null,
      })
      .select("*")
      .single();
    if (error) return toast.error(error.message);
    setAlerts((prev) => [...prev, data as AlertRow]);
    setAThreshold("");
    toast.success("Alert added — it's checked after every scheduled refresh");
  }

  async function deleteAlert(id: string) {
    // R242. The failure already says what the stored state will do, which is
    // R70's rule; the question before it is R72's, and this control did not
    // ask.
    if (
      !(await confirmAsk({
        title: "Delete this alert?",
        body: "It stops watching and its threshold and recipients are not kept. This cannot be undone.",
        actionLabel: "Delete alert",
      }))
    )
      return;
    const { error } = await supabase.from("bi_alerts").delete().eq("id", id);
    if (error) {
      toast.error("Could not delete the alert", {
        description: `${error.message}. It is still set and will still fire.`,
      });
      return;
    }
    setAlerts((prev) => prev.filter((a) => a.id !== id));
  }

  async function toggleAlert(a: AlertRow, on: boolean) {
    setAlerts((prev) => prev.map((x) => (x.id === a.id ? { ...x, is_active: on } : x)));
    const { error } = await supabase.from("bi_alerts").update({ is_active: on }).eq("id", a.id);
    if (error) {
      // Undo the optimistic switch: the stored alert is what will fire.
      setAlerts((prev) => prev.map((x) => (x.id === a.id ? { ...x, is_active: !on } : x)));
      toast.error(on ? "Could not switch the alert on" : "Could not switch the alert off", {
        description: `${error.message}. It is ${on ? "still off" : "still on and will still fire"}.`,
      });
    }
  }

  async function toggleAlertEmail(a: AlertRow) {
    const next = !a.email_enabled;
    const { error } = await supabase
      .from("bi_alerts")
      .update({ email_enabled: next })
      .eq("id", a.id);
    if (error) {
      toast.error("Could not change the alert's email setting", {
        description: `${error.message}. It is unchanged.`,
      });
      return;
    }
    setAlerts((prev) => prev.map((x) => (x.id === a.id ? { ...x, email_enabled: next } : x)));
  }

  const widgetTitle = (id: string) => widgets.find((w) => w.id === id)?.title ?? "deleted widget";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <CalendarClock className="h-4 w-4 text-primary" /> Schedule &amp; alerts
          </DialogTitle>
          <DialogDescription className="text-xs">
            Refresh this dashboard's data on a schedule (server-side, no browser needed) and get
            notified when a metric crosses a threshold. Open views, shared links included, show new
            data within a minute of a refresh. Times are UTC.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="space-y-4">
            {/* Schedule */}
            <div className="rounded-lg border border-border p-3">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold">Scheduled refresh</Label>
                <Switch
                  aria-label="Scheduled refresh"
                  checked={Boolean(schedule?.enabled)}
                  onCheckedChange={(on) => {
                    if (!schedule && on) void upsertSchedule({ enabled: true });
                    else if (schedule && !on) void removeSchedule();
                    else void upsertSchedule({ enabled: on });
                  }}
                />
              </div>
              {schedule?.enabled && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Select
                    value={schedule.cadence}
                    onValueChange={(v) => void upsertSchedule({ cadence: v })}
                  >
                    <SelectTrigger className="h-8 w-40 text-xs" aria-label="How often">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CADENCES.map((c) => (
                        <SelectItem key={c} value={c} className="text-xs">
                          {CADENCE_LABELS[c]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {schedule.cadence === "weekly" && (
                    <Select
                      value={String(schedule.weekday)}
                      onValueChange={(v) => void upsertSchedule({ weekday: Number(v) })}
                    >
                      <SelectTrigger aria-label="Day of the week" className="h-8 w-32 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {WEEKDAYS.map((d, i) => (
                          <SelectItem key={d} value={String(i)} className="text-xs">
                            {d}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  {schedule.cadence !== "hourly" && cadenceMinutes(schedule.cadence) === null && (
                    <Select
                      value={String(schedule.at_hour)}
                      onValueChange={(v) => void upsertSchedule({ at_hour: Number(v) })}
                    >
                      <SelectTrigger aria-label="Time of day" className="h-8 w-28 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="max-h-64">
                        {Array.from({ length: 24 }, (_, h) => (
                          <SelectItem key={h} value={String(h)} className="text-xs">
                            {String(h).padStart(2, "0")}:00 UTC
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  {schedule.last_run_at && (
                    <span className="text-[10px] text-muted-foreground">
                      Last run {new Date(schedule.last_run_at).toLocaleString()} —{" "}
                      {schedule.last_status}
                    </span>
                  )}
                </div>
              )}
              {schedule?.enabled && isFrequentCadence(schedule.cadence) && (
                // R576: a run every few minutes keeps the data current and
                // checks alerts; a report or a note per run would be noise.
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Every few minutes the data is refreshed and alerts are checked. Reports by email
                  and &ldquo;what changed&rdquo; notes come with hourly, daily or weekly refreshes.
                </p>
              )}
              {schedule?.enabled && !isFrequentCadence(schedule.cadence) && (
                <Label className="mt-2 flex cursor-pointer items-center gap-2 text-[11px] font-normal">
                  <Switch
                    checked={Boolean(schedule.email_report)}
                    onCheckedChange={(on) => void upsertSchedule({ email_report: on })}
                    className="scale-75"
                  />
                  Email me a report after each refresh (KPIs + refresh summary)
                </Label>
              )}
              {/* R510: the other email a dashboard can send, to other people. */}
              <p className="mt-2 text-[11px] text-muted-foreground">
                To send this dashboard as a PDF to other people, use Export, then Email on a
                schedule.
              </p>
            </div>

            {/* Alerts */}
            <div className="rounded-lg border border-border p-3">
              <Label className="text-xs font-semibold">Data alerts</Label>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                Checked after each scheduled refresh; a rule notifies once when it trips and re-arms
                when the condition clears.
              </p>
              <div className="mt-2 space-y-1.5">
                {alerts.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center gap-2 rounded-md border border-border/60 px-2 py-1.5 text-[11px]"
                  >
                    <Switch
                      aria-label={`Alert on ${widgetTitle(a.widget_id)}`}
                      checked={a.is_active}
                      onCheckedChange={(on) => void toggleAlert(a, on)}
                      className="scale-75"
                    />
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium">{widgetTitle(a.widget_id)}</span>
                      {" · "}
                      {a.basis === "forecast" ? `forecast (next ${a.horizon ?? 3}) ` : ""}
                      {a.column_name ? `${a.aggregation}(${a.column_name})` : "row count"}{" "}
                      {OPERATORS.find((o) => o.v === a.operator)?.label.slice(0, 1)} {a.threshold}
                    </span>
                    {a.last_state === "triggered" && (
                      <Badge className="h-4 bg-red-500/15 px-1.5 text-[9px] text-red-600 hover:bg-red-500/15 dark:text-red-400">
                        triggered{a.last_value !== null ? ` · ${a.last_value}` : ""}
                      </Badge>
                    )}
                    <Button
                      aria-pressed={!!a.email_enabled}
                      variant="ghost"
                      size="icon"
                      className={`h-6 w-6 ${a.email_enabled ? "text-primary" : "text-muted-foreground"}`}
                      title={
                        a.email_enabled
                          ? "Email on trigger: on — click to disable"
                          : "Also email me when this alert triggers"
                      }
                      onClick={() => void toggleAlertEmail(a)}
                    >
                      <Mail className="h-3 w-3" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 text-muted-foreground hover:text-destructive"
                      aria-label={`Delete the alert on ${widgetTitle(a.widget_id)}`}
                      title="Delete"
                      onClick={() => void deleteAlert(a.id)}
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                ))}
              </div>

              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <Select value={aWidget || undefined} onValueChange={setAWidget}>
                  <SelectTrigger aria-label="Widget" className="h-8 text-xs">
                    <SelectValue placeholder="Widget" />
                  </SelectTrigger>
                  <SelectContent>
                    {chartWidgets.map((w) => (
                      <SelectItem key={w.id} value={w.id} className="text-xs">
                        {/* An alert checks the widget at the parameters' defaults. */}
                        {fillAtDefaults(w.title, view?.params ?? [])}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={aAgg} onValueChange={setAAgg}>
                  <SelectTrigger aria-label="Aggregation" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {AGGREGATIONS.map((g) => (
                      <SelectItem key={g} value={g} className="text-xs">
                        {g === "count" ? "row count" : g}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {aAgg !== "count" && (
                  <Select value={aColumn || undefined} onValueChange={setAColumn}>
                    <SelectTrigger aria-label="Column" className="h-8 text-xs">
                      <SelectValue placeholder="Column" />
                    </SelectTrigger>
                    <SelectContent>
                      {(pickedWidget?.columns ?? []).map((c) => (
                        <SelectItem key={c} value={c} className="text-xs">
                          {c}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <Select value={aBasis} onValueChange={setABasis}>
                  <SelectTrigger aria-label="Values to check" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="actual" className="text-xs">
                      latest values
                    </SelectItem>
                    <SelectItem value="forecast" className="text-xs">
                      forecast (next periods)
                    </SelectItem>
                  </SelectContent>
                </Select>
                {aBasis === "forecast" && (
                  <Input
                    aria-label="Periods ahead"
                    value={aHorizon}
                    onChange={(e) => setAHorizon(e.target.value)}
                    className="h-8 w-16 text-xs"
                    inputMode="numeric"
                    placeholder="3"
                    title="Periods ahead"
                  />
                )}
                <Select value={aOp} onValueChange={setAOp}>
                  <SelectTrigger aria-label="Comparison" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {OPERATORS.map((o) => (
                      <SelectItem key={o.v} value={o.v} className="text-xs">
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  aria-label="Threshold"
                  value={aThreshold}
                  onChange={(e) => setAThreshold(e.target.value)}
                  placeholder="Threshold"
                  inputMode="decimal"
                  className="h-8 text-xs"
                />
                <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => void addAlert()}>
                  <Plus className="h-3 w-3" /> Add alert
                </Button>
              </div>
              {!schedule?.enabled && alerts.length > 0 && (
                <p className="mt-2 text-[10px] text-amber-600 dark:text-amber-400">
                  Enable the scheduled refresh above — alerts are evaluated when it runs.
                </p>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
