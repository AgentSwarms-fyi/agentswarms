import { PageHeader } from "@/components/PageHeader";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { loadBudgetData } from "@/lib/budgetLoad";
import { useCallback, useEffect, useRef, useState } from "react";
import { budgetPolicy, type BudgetPolicy } from "@/utils/budgetPolicy.functions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Bell, AlertTriangle, DollarSign } from "lucide-react";
import { monthStartIso, mySpendSince } from "@/lib/budgetSpendClient";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useIsSuperadmin } from "@/hooks/use-iam";
import { toast } from "sonner";

import { fieldsLeft, makePatchWriter, typedAmount, type PatchWriter } from "@/lib/latestWrite";
import { saveStatusText, type SaveState } from "@/lib/saveStatus";

export const Route = createFileRoute("/_authenticated/budgets")({
  component: BudgetsPage,
  head: () => ({ meta: [{ title: "AI Budgets — AgentSwarms" }] }),
});

type Budget = {
  id: string;
  monthly_cap_usd: number;
  alerts_enabled: boolean;
  alert_thresholds: number[];
};

type Agent = {
  id: string;
  name: string;
  is_active: boolean;
};

type AgentLimit = {
  id: string;
  agent_id: string;
  max_spend_per_day_usd: number;
  auto_disable_on_limit: boolean;
};

/** The named fields of `row`. */
function pick<T extends object>(row: T, keys: (keyof T)[]): Partial<T> {
  return Object.fromEntries(keys.map((k) => [k, row[k]])) as Partial<T>;
}

/** What an agent with no limit row shows: the column defaults. */
function defaultLimit(agent_id: string): AgentLimit {
  return { id: "", agent_id, max_spend_per_day_usd: 10, auto_disable_on_limit: false };
}

/**
 * A number field that auto-saves. It keeps what is typed, so an emptied field
 * shows empty instead of writing 0, and writes only a figure; leaving it
 * empty puts the value back.
 */
function AmountInput({
  value,
  onAmount,
  ...rest
}: {
  value: number;
  onAmount: (n: number) => void;
  min?: number;
  step?: number;
  className?: string;
}) {
  const [text, setText] = useState(String(value));
  // Follow a value set from elsewhere - the slider, a reload, a failed write
  // put back - unless the text already says it ("2.50" is 2.5).
  useEffect(() => {
    setText((t) => (typedAmount(t) === value ? t : String(value)));
  }, [value]);
  return (
    <Input
      type="number"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = typedAmount(e.target.value);
        if (n !== null) onAmount(n);
      }}
      onBlur={() => setText(String(value))}
      {...rest}
    />
  );
}

const THRESHOLD_PRESETS = [
  { label: "90% only", value: "90" },
  { label: "75% and 90%", value: "75,90" },
  { label: "50%, 75%, 90%", value: "50,75,90" },
  { label: "25%, 50%, 75%, 90%", value: "25,50,75,90" },
];

function BudgetsPage() {
  const { user } = useAuth();
  // Only a superadmin can open the group budgets; for everyone else the path
  // is named, not linked.
  const isSuperadmin = useIsSuperadmin();
  const [budget, setBudget] = useState<Budget | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [limits, setLimits] = useState<Record<string, AgentLimit>>({});
  // null = the figure could not be computed. Deliberately distinct from 0,
  // which would otherwise render "spent nothing" when the query failed.
  const [mtdSpend, setMtdSpend] = useState<number | null>(0);
  const [loading, setLoading] = useState(true);
  // Why the page could not load, or null. Every read below feeds a spend
  // guardrail, so a discarded error reads as "unprotected" rather than
  // "unknown" — see lib/budgetLoad.
  const [loadError, setLoadError] = useState<string | null>(null);
  /** What the last auto-save did; the status line and its toast read this, never a constant. */
  const [saveState, setSaveState] = useState<SaveState>(null);
  // What is stored, as far as this page knows: the rows last read or written.
  // A failed write is undone to these, never to whatever was on screen before
  // its own keystroke.
  const savedBudgetRef = useRef<Budget | null>(null);
  const savedLimitsRef = useRef<Record<string, AgentLimit>>({});
  const budgetWriterRef = useRef<PatchWriter<Partial<Budget>> | null>(null);
  const limitWritersRef = useRef(new Map<string, PatchWriter<Partial<AgentLimit>>>());
  // Whether this deployment actually enforces the cap. Server-side env, so it
  // has to be asked for; null until it answers, so the page never guesses.
  const [policy, setPolicy] = useState<BudgetPolicy | null>(null);
  const fetchPolicy = useServerFn(budgetPolicy);

  useEffect(() => {
    void fetchPolicy({})
      .then((p) => setPolicy(p as BudgetPolicy))
      .catch(() => setPolicy(null));
  }, [fetchPolicy]);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setLoadError(null);
    const res = await loadBudgetData({
      readBudget: async () => await supabase.from("budget_settings").select("*").maybeSingle(),
      createBudget: async () =>
        await supabase.from("budget_settings").insert({ user_id: user.id }).select().single(),
      readAgents: async () => await supabase.from("agents").select("id, name, is_active"),
      readLimits: async () => await supabase.from("agent_limits").select("*"),
    });
    if (!res.ok) {
      setLoadError(res.error);
      setLoading(false);
      return;
    }
    setBudget(res.data.budget as Budget);
    setAgents(res.data.agents as Agent[]);
    setLimits(res.data.limits as Record<string, AgentLimit>);
    savedBudgetRef.current = res.data.budget as Budget;
    savedLimitsRef.current = res.data.limits as Record<string, AgentLimit>;

    // MTD spend, aggregated in the database — already a discriminated result
    // (null = could not compute, distinct from 0). See lib/budgetSpendClient.
    const spend = await mySpendSince(user.id, monthStartIso());
    setMtdSpend(spend.ok ? spend.spend : null);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  // FOUND FROM THE UI. Every write here was optimistic and dropped its
  // error, so a cap whose save was rejected stayed on screen as the cap
  // until a reload. A write that fails is undone on screen, said in a
  // toast, and recorded so the status line below tells the truth.
  const failedSave = (what: string, error: { message: string }) => {
    setSaveState({ ok: false, error: `${what}: ${error.message}`, at: new Date() });
    toast.error(`Could not save the ${what}`, {
      description: `${error.message}. The value shown is what is saved.`,
    });
  };

  // FOUND IN R293. Each change was written as its own request, all of them in
  // flight together. Typing 2500 stored a $25 cap under a field that said
  // 2500 and a status that said Saved; on an agent with no limit row yet,
  // typing 25 sent two inserts, the second refused as a duplicate, and $2 was
  // stored. Each row now has one writer (lib/latestWrite): one write in
  // flight, later edits merged into the next, so the last edit is the last
  // write.
  const updateBudget = (patch: Partial<Budget>) => {
    if (!savedBudgetRef.current) return;
    setBudget((b) => (b ? { ...b, ...patch } : b));
    budgetWriterRef.current ??= makePatchWriter<Partial<Budget>>(
      async (p) =>
        await supabase
          .from("budget_settings")
          .update(p)
          .eq("id", (savedBudgetRef.current as Budget).id),
      {
        saved: (p) => {
          savedBudgetRef.current = { ...(savedBudgetRef.current as Budget), ...p };
          setSaveState({ ok: true, at: new Date() });
        },
        failed: (p, error, newer) => {
          // Fields a newer edit is about to write stay as typed; that write
          // reports for them.
          const undo = fieldsLeft(p, newer);
          if (undo.length === 0) return;
          const saved = savedBudgetRef.current as Budget;
          setBudget((b) => (b ? { ...b, ...pick(saved, undo) } : b));
          failedSave("budget", error);
        },
      },
    );
    void budgetWriterRef.current.set(patch);
  };

  const upsertLimit = (agent_id: string, patch: Partial<AgentLimit>) => {
    if (!user) return;
    // Shown at once, row or no row: an agent with no limit yet snapped back
    // to the default while its insert was in flight.
    setLimits((l) => ({
      ...l,
      [agent_id]: { ...(l[agent_id] ?? defaultLimit(agent_id)), ...patch },
    }));
    let writer = limitWritersRef.current.get(agent_id);
    if (!writer) {
      writer = makePatchWriter<Partial<AgentLimit>, AgentLimit>(
        // One statement for the first write and every later one: the agent's
        // row if it has one, a new row if not.
        async (p) =>
          await supabase
            .from("agent_limits")
            .upsert({ user_id: user.id, agent_id, ...p }, { onConflict: "agent_id" })
            .select()
            .single(),
        {
          saved: (_p, row) => {
            if (row) savedLimitsRef.current = { ...savedLimitsRef.current, [agent_id]: row };
            setSaveState({ ok: true, at: new Date() });
          },
          failed: (p, error, newer) => {
            const undo = fieldsLeft(p, newer);
            if (undo.length === 0) return;
            const saved = savedLimitsRef.current[agent_id] ?? defaultLimit(agent_id);
            setLimits((l) => ({
              ...l,
              [agent_id]: { ...(l[agent_id] ?? saved), ...pick(saved, undo) },
            }));
            failedSave("agent limit", error);
          },
        },
      );
      limitWritersRef.current.set(agent_id, writer);
    }
    void writer.set(patch);
  };

  if (loadError !== null) {
    return (
      <div className="p-6">
        <div
          role="alert"
          className="rounded-lg border border-dashed border-warning/40 p-8 text-center text-sm"
        >
          <p className="text-warning">Your budget settings could not be loaded — {loadError}.</p>
          <p className="mt-1 text-muted-foreground">
            Your caps and limits are unchanged and still enforced server-side; this page just cannot
            show them right now.
          </p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  if (loading || !budget) {
    return (
      <div className="p-6 space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-48" />
        <Skeleton className="h-48" />
      </div>
    );
  }

  const cap = Number(budget.monthly_cap_usd);
  const pct = cap > 0 && mtdSpend != null ? Math.min(100, (mtdSpend / cap) * 100) : 0;
  const isOver = pct >= 100;
  const isWarn = pct >= 75;

  return (
    <div className="p-6 space-y-6 max-w-5xl">
      <div>
        <PageHeader
          title="AI Budgets"
          description="Set a monthly spend cap, spend alerts and per-agent limits for the AI calls you make."
        />
        {/* Three budgets can stop a call and only one of them is on this page.
            Saying where the other two are is what keeps this from reading as
            the whole story, and the other screens from reading as copies. */}
        <p className="mt-2 max-w-3xl text-xs text-muted-foreground">
          Up to three budgets apply to a call, and the strictest wins: yours, set here; a shared
          ceiling for each group you belong to, set by an administrator in{" "}
          {isSuperadmin ? (
            <Link
              to="/admin/iam"
              search={{ tab: "budgets" }}
              className="text-primary underline-offset-4 hover:underline"
            >
              Admin → IAM → Budgets
            </Link>
          ) : (
            "Admin → IAM → Budgets"
          )}
          ; and a cap on the key or embed that made the call, set where that key is created.
        </p>
      </div>

      {/* Global Budget */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <DollarSign className="h-4 w-4 text-primary" />
            Monthly hard cap
          </CardTitle>
          {/* What this cap DOES depends on the deployment, so say which.
              Claiming a hard stop that is switched off is the failure
              guardrails.ts refuses to make about its own inert fields. */}
          {policy?.enforced === false ? (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              Tracked but <strong>not enforced</strong> on this deployment — spend can pass this
              cap. Set <code className="font-mono">ENFORCE_BUDGET_CAP=true</code> to make agents
              refuse new requests once it is reached.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Agents will refuse new requests once this cap is reached.
              {policy?.failsClosed === false &&
                " If month-to-date spend cannot be read, calls are allowed through."}
            </p>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-[1fr_180px] items-end">
            <div className="space-y-2">
              <Label className="text-xs">Cap amount</Label>
              <Slider
                aria-label="Cap amount"
                value={[cap]}
                min={10}
                max={5000}
                step={10}
                onValueChange={(v) => updateBudget({ monthly_cap_usd: v[0] })}
              />
            </div>
            <div className="space-y-2">
              <Label className="text-xs">USD / month</Label>
              <AmountInput
                aria-label="USD / month"
                min={10}
                step={10}
                value={cap}
                onAmount={(n) => updateBudget({ monthly_cap_usd: n })}
                className="font-mono"
              />
            </div>
          </div>

          <div className="space-y-1.5 pt-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                Month-to-date spend:{" "}
                <span className="font-mono font-semibold text-foreground">
                  {mtdSpend == null ? "unavailable" : `$${mtdSpend.toFixed(2)}`}
                </span>{" "}
                / ${cap.toFixed(2)}
              </span>
              <Badge
                variant="outline"
                className={
                  isOver
                    ? "text-red-400 border-red-500/30"
                    : isWarn
                      ? "text-amber-400 border-amber-500/30"
                      : "text-emerald-400 border-emerald-500/30"
                }
              >
                {pct.toFixed(1)}% used
              </Badge>
            </div>
            <Progress
              value={pct}
              className={`h-2 ${isOver ? "[&>*]:bg-red-500" : isWarn ? "[&>*]:bg-amber-500" : ""}`}
            />
          </div>
        </CardContent>
      </Card>

      {/* Alerts */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Bell className="h-4 w-4 text-primary" />
            Spend alerts
          </CardTitle>
          <p className="text-xs text-muted-foreground">Get notified before you hit your cap.</p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <Label className="text-sm">Enable spend alerts</Label>
              <p className="text-xs text-muted-foreground">
                Email notifications at the selected thresholds.
              </p>
            </div>
            <Switch
              aria-label="Enable spend alerts"
              checked={budget.alerts_enabled}
              onCheckedChange={(v) => updateBudget({ alerts_enabled: v })}
            />
          </div>

          {budget.alerts_enabled && (
            <div className="space-y-2">
              <Label className="text-xs">Alert thresholds</Label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {THRESHOLD_PRESETS.map((p) => {
                  const current = budget.alert_thresholds.join(",");
                  const isSelected = current === p.value;
                  return (
                    <Button
                      key={p.value}
                      variant={isSelected ? "default" : "outline"}
                      aria-pressed={isSelected}
                      size="sm"
                      className="h-9 text-xs"
                      onClick={() =>
                        updateBudget({ alert_thresholds: p.value.split(",").map(Number) })
                      }
                    >
                      {p.label}
                    </Button>
                  );
                })}
              </div>
              <p className="text-[11px] text-muted-foreground pt-1">
                You'll be alerted when spend crosses each threshold.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Per-agent limits */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-primary" />
            Agent-specific limits
          </CardTitle>
          {/* FOUND IN R294. This read "Cap daily spend per agent and
              optionally auto-disable on limit reached", and nothing in the
              platform reads agent_limits: an agent with a $0 limit and
              auto-disable on answered twice and stayed active. Enforcing it
              needs the spend aggregate to filter by agent, which is a
              migration; until then the card says what it does.
              agentLimitsDisclosure.test.ts keeps this sentence in step with
              the code. */}
          <p className="text-xs text-muted-foreground">
            A daily spend figure per agent, and whether to switch the agent off when it is reached.
          </p>
          <p className="text-xs text-amber-600 dark:text-amber-400">
            Stored, but <strong>not enforced yet</strong>: an agent past its daily figure keeps
            running and is never switched off. The monthly cap above is the limit that can refuse
            calls.
          </p>
        </CardHeader>
        <CardContent className="p-0 @container">
          {loading ? (
            <p className="p-6 text-center text-sm text-muted-foreground">Loading agents…</p>
          ) : agents.length === 0 ? (
            // Only once the fetch has returned. Sending someone to the Agent
            // Builder to "create one first" while their agents are still in
            // flight is worse than saying nothing.
            <p className="p-6 text-center text-sm text-muted-foreground">
              No agents yet. Create one in the Agent Builder first.
            </p>
          ) : (
            // FOUND FROM THE UI. One agent named with a single 120-character
            // word (the longest name the database allows) was wider than the
            // page, so the whole table scrolled sideways, the two columns on
            // the right were squeezed until the amount box was too narrow to
            // show its number, and their headers broke over four lines. A
            // fixed layout keeps the right columns at their widths whatever
            // the names are, and a long name is cut with "…" (full name on
            // hover).
            //
            // On a phone the same fixed columns leave no room for the name,
            // and a table that scrolls sideways hides which agent each row
            // is. So when the card itself is narrower than 36rem (a phone,
            // or a small window with the sidebar open), each agent becomes
            // two lines: the name, then its two settings, each labelled.
            <Table className="table-fixed @max-xl:block">
              <TableHeader className="@max-xl:hidden">
                <TableRow>
                  <TableHead>Agent</TableHead>
                  <TableHead className="w-[180px]">Max spend / day</TableHead>
                  <TableHead className="w-[200px] text-center">Auto-disable on limit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="@max-xl:block">
                {agents.map((a) => {
                  const lim = limits[a.id];
                  return (
                    <TableRow
                      key={a.id}
                      className="@max-xl:grid @max-xl:grid-cols-[minmax(0,1fr)_auto] @max-xl:items-center @max-xl:gap-x-3"
                    >
                      <TableCell className="@max-xl:col-span-2 @max-xl:pb-0">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="min-w-0 truncate font-medium text-sm" title={a.name}>
                            {a.name}
                          </span>
                          {a.is_active ? (
                            <Badge
                              variant="outline"
                              className="shrink-0 text-[10px] text-emerald-400 border-emerald-500/30"
                            >
                              Active
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="shrink-0 text-[10px] text-muted-foreground"
                            >
                              Inactive
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          {/* The header row is hidden on a phone, so each
                              setting says what it is there. */}
                          <span
                            aria-hidden="true"
                            className="hidden shrink-0 text-xs text-muted-foreground @max-xl:inline"
                          >
                            Max / day
                          </span>
                          <span className="text-xs text-muted-foreground">$</span>
                          <AmountInput
                            min={0}
                            step={0.5}
                            value={Number(lim?.max_spend_per_day_usd ?? 10)}
                            onAmount={(n) => upsertLimit(a.id, { max_spend_per_day_usd: n })}
                            className="h-8 font-mono"
                            aria-label={`Max spend per day for ${a.name}`}
                          />
                        </div>
                      </TableCell>
                      <TableCell className="text-center">
                        <div className="flex items-center justify-center gap-2">
                          <span
                            aria-hidden="true"
                            className="hidden text-xs text-muted-foreground @max-xl:inline"
                          >
                            Auto-disable
                          </span>
                          <Switch
                            checked={lim?.auto_disable_on_limit ?? false}
                            onCheckedChange={(v) => upsertLimit(a.id, { auto_disable_on_limit: v })}
                            aria-label={`Auto-disable ${a.name} on limit`}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end">
        {/* This used to toast "All settings auto-saved" on every click, over
            writes whose failure the page had dropped. The status is what the
            last write did, and so is the toast. */}
        <Button
          onClick={() =>
            saveState && !saveState.ok
              ? toast.error(saveStatusText(saveState))
              : toast.success(saveStatusText(saveState))
          }
          variant="outline"
          size="sm"
          className={saveState && !saveState.ok ? "border-destructive text-destructive" : undefined}
          role="status"
        >
          {saveStatusText(saveState)}
        </Button>
      </div>
    </div>
  );
}
