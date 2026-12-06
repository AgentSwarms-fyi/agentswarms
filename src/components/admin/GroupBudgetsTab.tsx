// IAM → Budgets: monthly AI spend ceilings for IAM groups.
//
// The per-USER cap lives on the /budgets page (budget_settings) and the
// per-CREDENTIAL cap sits next to each embed / API key. This tab covers the
// team ceiling: spend by every member of a group, against one shared limit.
// All three are evaluated together at call time — the most restrictive wins.
//
// Rows are written directly under RLS (budget_limits allows superadmins to
// manage scope_type='group'), so no server function is needed.
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Wallet } from "lucide-react";

import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { floorTotal, formatSpend, spendCaveat, type SpendTotal } from "@/lib/spendCompleteness";
import { groupSpendTotals, type GroupSpend } from "@/utils/budgetAdmin.functions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type GroupOption = { id: string; name: string };

type BudgetLimitRow = {
  id: string;
  scope_type: string;
  alerts_enabled?: boolean;
  alert_thresholds?: number[] | null;
  scope_id: string;
  monthly_cap_usd: number;
  is_active: boolean;
};

export function GroupBudgetsTab({ groups }: { groups: GroupOption[] }) {
  const { session } = useAuth();
  const readGroupSpend = useServerFn(groupSpendTotals);
  const [limits, setLimits] = useState<BudgetLimitRow[] | null>(null);
  // Per group: the figure, or why there isn't one. A number alone cannot
  // carry "we could not tell", and $0 is a perfectly ordinary right answer.
  const [spend, setSpend] = useState<Record<string, GroupSpend>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const byGroup = useMemo(() => {
    const m = new Map<string, BudgetLimitRow>();
    for (const l of limits ?? []) if (l.scope_type === "group") m.set(l.scope_id, l);
    return m;
  }, [limits]);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("budget_limits")
      .select(
        "id, scope_type, scope_id, monthly_cap_usd, is_active, alerts_enabled, alert_thresholds",
      )
      .eq("scope_type", "group");
    // Via unknown: types.ts is generated from the DEPLOYED schema and the
    // alert columns ship in migration 20260782000000, so the generated row
    // type does not know them yet. Regenerating types after applying it
    // removes this.
    setLimits((data ?? []) as unknown as BudgetLimitRow[]);

    // Month-to-date spend per group, asked of the path that ENFORCES it.
    //
    // This used to be a browser sum over the month's execution_traces rows,
    // selected by user_id and cost_usd with no bound at all, which is three of
    // this sweep's findings in one read. (Written in prose rather than as the
    // call it was: a test asserts the chained form is gone, and a comment
    // quoting it would satisfy that assertion forever.) PostgREST caps the
    // response at db-max-rows (1,000 on a default Supabase project, against
    // 1,104 traces in the current month when this was measured) so the sum was
    // over a prefix; `traces ?? []` read a failed query as an empty month; and
    // `cost_usd ?? 0` counted calls on unpriced models as free, which is the
    // thing R34 had already fixed in budgetGuard. A display of a governed
    // figure has to be the same figure.
    try {
      setSpend(await readGroupSpend({ data: { access_token: session?.access_token ?? "" } }));
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Spend could not be read";
      const failed: Record<string, GroupSpend> = {};
      for (const g of groups) failed[g.id] = { ok: false, error: msg };
      setSpend(failed);
    }
  }, [groups, readGroupSpend, session?.access_token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveCap(groupId: string) {
    const raw = drafts[groupId]?.trim() ?? "";
    setSavingId(groupId);
    try {
      const existing = byGroup.get(groupId);
      // Empty input clears the ceiling entirely rather than storing 0 — a cap
      // of zero would block the group outright, which is never what "no limit"
      // should mean.
      if (raw === "") {
        if (existing) {
          const { error } = await supabase.from("budget_limits").delete().eq("id", existing.id);
          if (error) throw error;
        }
        toast.success("Budget removed");
      } else {
        const cap = Number(raw);
        if (!Number.isFinite(cap) || cap <= 0) throw new Error("Enter an amount above 0");
        const { error } = await supabase.from("budget_limits").upsert(
          {
            scope_type: "group",
            scope_id: groupId,
            monthly_cap_usd: cap,
            is_active: existing?.is_active ?? true,
          },
          { onConflict: "scope_type,scope_id" },
        );
        if (error) throw error;
        toast.success("Budget saved");
      }
      setDrafts((d) => {
        const next = { ...d };
        delete next[groupId];
        return next;
      });
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the budget");
    } finally {
      setSavingId(null);
    }
  }

  async function toggleActive(row: BudgetLimitRow) {
    const { error } = await supabase
      .from("budget_limits")
      .update({ is_active: !row.is_active })
      .eq("id", row.id);
    if (error) return toast.error("Could not update the budget");
    await load();
  }

  /**
   * Warning emails for this group cap, sent to superadmins at each threshold.
   *
   * Separate from "Enforced": a team can be warned without being blocked, and
   * blocked without being warned. Collapsing them into one switch would remove
   * the only safe way to introduce a cap — watch first, enforce later.
   */
  async function toggleAlerts(row: BudgetLimitRow) {
    const { error } = await supabase
      .from("budget_limits")
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .update({ alerts_enabled: !row.alerts_enabled } as any)
      .eq("id", row.id);
    if (error) return toast.error("Could not update alerts");
    await load();
  }

  return (
    <Card className="border-border/50">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Wallet className="h-4 w-4 text-primary" /> Group budgets
        </CardTitle>
        <CardDescription>
          A shared monthly ceiling for everything the group's members spend on AI. Enforcement is
          opt-in per instance (<code className="text-xs">ENFORCE_BUDGET_CAP=1</code>); when on, a
          call is refused if the user's own cap, any of their groups' caps, or the credential's cap
          is exhausted — whichever binds first. Each person sets their own cap under{" "}
          <Link to="/budgets" className="text-primary underline-offset-4 hover:underline">
            Observability → AI Budgets
          </Link>
          .
        </CardDescription>
      </CardHeader>
      <CardContent>
        {limits === null ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : groups.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            No groups yet — create one on the Groups tab first.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Group</TableHead>
                <TableHead className="w-40">Monthly cap (USD)</TableHead>
                <TableHead className="w-40">Spent this month</TableHead>
                <TableHead className="w-24">Enforced</TableHead>
                <TableHead className="w-28">Alerts</TableHead>
                <TableHead className="w-20" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((g) => {
                const row = byGroup.get(g.id);
                // A group with no members has spent nothing, and that is a
                // fact rather than a gap — the server only returns groups it
                // found memberships for.
                const s = spend[g.id] ?? { ok: true as const, total: 0, unpricedRows: 0 };
                const total: SpendTotal | null = s.ok ? floorTotal(s.total, s.unpricedRows) : null;
                const used = total?.total ?? 0;
                const cap = row ? Number(row.monthly_cap_usd) : 0;
                const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0;
                const draft = drafts[g.id];
                const dirty = draft !== undefined && draft !== (cap > 0 ? String(cap) : "");
                return (
                  <TableRow key={g.id}>
                    <TableCell className="font-medium">{g.name}</TableCell>
                    <TableCell>
                      <Input
                        aria-label={`Monthly cap for ${g.name}`}
                        type="number"
                        min={0}
                        step="1"
                        className="h-8 text-xs"
                        placeholder="No limit"
                        value={draft ?? (cap > 0 ? String(cap) : "")}
                        onChange={(e) => setDrafts((d) => ({ ...d, [g.id]: e.target.value }))}
                      />
                    </TableCell>
                    <TableCell>
                      {total === null ? (
                        // The figure is unavailable. "$0.00" is the one thing
                        // it must not say, because that is also what an
                        // untouched group legitimately shows.
                        <span className="text-muted-foreground" title={s.ok ? undefined : s.error}>
                          unknown
                        </span>
                      ) : (
                        <span
                          className={
                            cap > 0 && used >= cap
                              ? "text-destructive"
                              : pct >= 80
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-muted-foreground"
                          }
                          title={spendCaveat(total) ?? undefined}
                        >
                          {formatSpend(total)}
                          {cap > 0 && (
                            // A partial total is a FLOOR, so the percentage is
                            // one too — and "over cap" stays sound while
                            // "under cap" does not, which is why only the
                            // number moves and the red stays.
                            <span className="ml-1 text-[11px]">
                              ({total.partial ? "≥" : ""}
                              {pct}%)
                            </span>
                          )}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {row ? (
                        <Switch
                          aria-label={`Enforce cap for ${g.name}`}
                          checked={row.is_active}
                          onCheckedChange={() => void toggleActive(row)}
                        />
                      ) : (
                        <Badge variant="outline" className="text-[10px]">
                          none
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {row ? (
                        <div className="flex items-center gap-1.5">
                          <Switch
                            aria-label={`Alerts for ${g.name}`}
                            checked={Boolean(row.alerts_enabled)}
                            onCheckedChange={() => void toggleAlerts(row)}
                          />
                          {row.alerts_enabled && (
                            <span className="text-[10px] text-muted-foreground">
                              {(row.alert_thresholds ?? [50, 75, 90]).join("/")}%
                            </span>
                          )}
                        </div>
                      ) : (
                        <Badge variant="outline" className="text-[10px]">
                          none
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        aria-label={`Save cap for ${g.name}`}
                        disabled={!dirty || savingId === g.id}
                        onClick={() => void saveCap(g.id)}
                      >
                        {savingId === g.id ? <Loader2 className="h-3 w-3 animate-spin" /> : "Save"}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
