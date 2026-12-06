// Audit trail viewer: who did what, when. Merges activity events
// (dashboard views, dataset/warehouse queries, catalog crawls) with
// every model call from execution_traces. Regular users see their own
// trail; superadmins see all users with emails and can configure the
// retention window (events are purged hourly past it).
import { formatUsd } from "@/lib/usd";
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import {
  Bot,
  Clock,
  Database,
  LayoutDashboard,
  Loader2,
  MessageSquare,
  Network,
  Radar,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Workflow as WorkflowIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { auditWindowHeadline } from "@/lib/auditWindow";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { useTokenRef } from "@/hooks/use-token-ref";
import {
  auditChainVerify,
  auditListEvents,
  auditSetRetention,
  type AuditRow,
} from "@/utils/audit.functions";
import { reportFailure } from "@/lib/silentFailureNet";
import { filesPassLine, stagedUnderKeyBit } from "@/utils/lakehouse/customerKeyFiles";
import { storedFilesPassLine } from "@/utils/storage/storedFiles";

const ACTION_META: Record<string, { label: string; className: string }> = {
  "model.call": { label: "model call", className: "bg-primary/10 text-primary" },
  "agent.chat": {
    label: "agent chat",
    className: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  },
  "swarm.run": {
    label: "swarm run",
    className: "bg-fuchsia-500/10 text-fuchsia-600 dark:text-fuchsia-400",
  },
  "dataset.query": {
    label: "dataset query",
    className: "bg-teal-500/10 text-teal-600 dark:text-teal-400",
  },
  "warehouse.query": {
    label: "warehouse query",
    className: "bg-sky-500/10 text-sky-600 dark:text-sky-400",
  },
  "dashboard.view": {
    label: "dashboard view",
    className: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
  },
  "catalog.crawl": {
    label: "catalog crawl",
    className: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  },
  // Authorization denials on the internet-facing surfaces (embeds, swarm API
  // keys). Styled as destructive because these are security signals, not
  // routine activity.
  "embed.access.denied": {
    label: "embed denied",
    className: "bg-destructive/10 text-destructive",
  },
  "swarm.api_key.denied": {
    label: "API key denied",
    className: "bg-destructive/10 text-destructive",
  },
  // Orchestration. A workflow starts work across several subsystems on a
  // schedule or from an API call, which makes "who set this running, and how"
  // the question an auditor asks first.
  "workflow.run": {
    label: "workflow run",
    className: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
  },
  "workflow.run.finished": {
    label: "workflow finished",
    className: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
  },
  "workflow.run.cancel": {
    label: "workflow cancelled",
    className: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  },
  // These three come from the `audit_workflows` DATABASE trigger rather than
  // from a handler — a direct write to the table cannot dodge them. They are
  // named here only so the log shows words rather than a slug.
  "workflow.create": {
    label: "workflow created",
    className: "bg-muted text-muted-foreground",
  },
  "workflow.update": {
    label: "workflow edited",
    className: "bg-muted text-muted-foreground",
  },
  "workflow.delete": {
    label: "workflow deleted",
    className: "bg-muted text-muted-foreground",
  },
  "workflow.trigger_token.rotate": {
    label: "workflow token minted",
    className: "bg-muted text-muted-foreground",
  },
  "workflow.trigger_token.revoke": {
    label: "workflow token revoked",
    className: "bg-muted text-muted-foreground",
  },
  // A bearer token refused against a workflow that exists — the same class of
  // signal as an embed or swarm API key denial, and styled the same way.
  "workflow.trigger.denied": {
    label: "workflow trigger denied",
    className: "bg-destructive/10 text-destructive",
  },
};

function actionIcon(action: string) {
  switch (action) {
    case "model.call":
      return <Bot className="h-3.5 w-3.5" />;
    case "agent.chat":
      return <MessageSquare className="h-3.5 w-3.5" />;
    case "swarm.run":
      return <Network className="h-3.5 w-3.5" />;
    case "dashboard.view":
      return <LayoutDashboard className="h-3.5 w-3.5" />;
    case "warehouse.query":
      return <Server className="h-3.5 w-3.5" />;
    case "catalog.crawl":
      return <Radar className="h-3.5 w-3.5" />;
    default:
      if (action.startsWith("workflow.")) return <WorkflowIcon className="h-3.5 w-3.5" />;
      return <Database className="h-3.5 w-3.5" />;
  }
}

function describeDetail(r: AuditRow): string {
  const d = (r.detail ?? {}) as Record<string, unknown>;
  const bits: string[] = [];
  if (typeof d.surface === "string") bits.push(String(d.surface));
  if (typeof d.tokens === "number" && d.tokens > 0) bits.push(`${d.tokens.toLocaleString()} tok`);
  if (typeof d.cost_usd === "number" && d.cost_usd > 0) bits.push(formatUsd(d.cost_usd));
  if (typeof d.model === "string") bits.push(String(d.model));
  if (Array.isArray(d.tables) && d.tables.length > 0) bits.push(`tables: ${d.tables.join(", ")}`);
  if (typeof d.steps === "number") bits.push(`${d.steps} steps`);
  if (typeof d.rows === "number") bits.push(`${d.rows} rows`);
  // A sandbox read's staged copy under the owner's customer key (R442).
  const staged = stagedUnderKeyBit(d);
  if (staged) bits.push(staged);
  if (typeof d.assets === "number") bits.push(`${d.assets} assets`);
  if (typeof d.sql === "string") bits.push(String(d.sql));
  // Where a lakehouse statement came from: the SQL page ("ui"), an ontology
  // ("ontology:ask", "ontology:rule", …), a pipeline.
  if (typeof d.via === "string") bits.push(`via ${String(d.via)}`);
  // Workflow events: how it was started, and how it ended.
  if (typeof d.trigger === "string") bits.push(`via ${String(d.trigger)}`);
  if (typeof d.outcome === "string") bits.push(String(d.outcome));
  if (typeof d.reason === "string") bits.push(String(d.reason));
  if (typeof d.schedule === "string") bits.push(String(d.schedule));
  if (Array.isArray(d.kinds) && d.kinds.length > 0) bits.push(d.kinds.join(", "));
  // A key's fingerprint: a credential data key (security.kms.*), a customer
  // key or a user key (R438: its UI round found a customer key's called a
  // "data key").
  if (typeof d.kid === "string") {
    const which = r.action.startsWith("security.customer_key.")
      ? "customer key"
      : r.action.startsWith("security.user_key.")
        ? "user key"
        : "data key";
    bits.push(`${which} ${String(d.kid)}`);
  }
  // What a customer key assignment moved, and what a destroy erased (R438).
  const count = (n: unknown, one: string, many: string) =>
    typeof n === "number" ? `${n} ${n === 1 ? one : many}` : null;
  for (const bit of [
    count(d.users, "user", "users"),
    typeof d.user_keys_rewrapped === "number" && d.user_keys_rewrapped > 0
      ? count(d.user_keys_rewrapped, "user key re-wrapped", "user keys re-wrapped")
      : null,
    typeof d.values_reencrypted === "number" && d.values_reencrypted > 0
      ? count(d.values_reencrypted, "value re-encrypted", "values re-encrypted")
      : null,
    count(d.user_keys_erased, "user key erased", "user keys erased"),
    count(
      d.lakehouse_schemas_left_under_key,
      "lakehouse schema left under the customer's KMS key",
      "lakehouse schemas left under the customer's KMS key",
    ),
    count(
      d.models_left_under_key,
      "model left under the customer's KMS key",
      "models left under the customer's KMS key",
    ),
  ]) {
    if (bit) bits.push(bit);
  }
  // A lakehouse files pass (R440): what it checked, moved and could not.
  if (r.action === "security.lakehouse_files.reencrypt") bits.push(filesPassLine(d));
  // A stored files pass (R441): documents and dataset copies put under their owners' keys.
  if (r.action === "security.stored_files.seal") bits.push(storedFilesPassLine(d));
  if (d.status === "error") bits.push("ERROR");
  // A call whose caller left before its answer ended (R363), in the Traces
  // page's word for it. It read like a success.
  if (d.status === "cancelled") bits.push("STOPPED");
  return bits.join(" · ");
}

export function AuditLog() {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const { tokenRef, signedIn } = useTokenRef(token);
  const listFn = useServerFn(auditListEvents);
  const retentionFn = useServerFn(auditSetRetention);
  const verifyFn = useServerFn(auditChainVerify);

  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [retention, setRetention] = useState(14);
  const [retentionInput, setRetentionInput] = useState("14");
  const [savingRetention, setSavingRetention] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [action, setAction] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  // Why the list could not be read, or null. This is the one page where a
  // false "No audit events" is not merely wrong but exculpatory — MEASURED:
  // a failed read rendered exactly that sentence, durable after the toast,
  // over a window holding 1,922 events.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [boundary, setBoundary] = useState<string | null>(null);

  const load = useCallback(
    async (actionFilter: string) => {
      const token = tokenRef.current;
      if (!token) return;
      setLoading(true);
      try {
        const res = await listFn({
          data: {
            access_token: token,
            action: actionFilter === "all" ? undefined : actionFilter,
          },
        });
        if (!res.ok) throw new Error(res.error);
        setRows(res.rows);
        setIsAdmin(res.is_admin);
        setRetention(res.retention_days);
        setRetentionInput(String(res.retention_days));
        setTotal(res.total);
        setBoundary(res.boundary);
        setLoadError(null);
      } catch (e) {
        toast.error((e as Error).message);
        setLoadError((e as Error).message);
        setRows([]);
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signedIn, listFn],
  );

  // Reloaded when the filter changes, not when the session refreshes (R125):
  // that put the saved retention back over a number typed but not yet set.
  useEffect(() => {
    void load(action);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, action]);

  async function saveRetention() {
    const days = Number(retentionInput);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      return toast.error("Retention must be 1–365 days");
    }
    setSavingRetention(true);
    try {
      const res = await retentionFn({ data: { access_token: token, days } });
      if (!res.ok) throw new Error(res.error);
      setRetention(days);
      toast.success(`Audit events now kept for ${days} days`);
      await load(action);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSavingRetention(false);
    }
  }

  const q = search.trim().toLowerCase();
  const filtered = (rows ?? []).filter((r) => {
    if (!q) return true;
    return `${r.user_email ?? ""} ${r.action} ${r.resource_name ?? ""} ${describeDetail(r)}`
      .toLowerCase()
      .includes(q);
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label={isAdmin ? "Search user, resource, detail" : "Search resource, detail"}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isAdmin ? "Search user, resource, detail…" : "Search resource, detail…"}
            className="h-8 w-72 pl-8 text-xs"
          />
        </div>
        <Select value={action} onValueChange={setAction}>
          <SelectTrigger aria-label="Activity type" className="h-8 w-44 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-xs">
              All activity
            </SelectItem>
            {Object.entries(ACTION_META).map(([value, meta]) => (
              <SelectItem key={value} value={value} className="text-xs">
                {meta.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          size="sm"
          variant="ghost"
          className="h-8 gap-1.5 px-2.5 text-xs"
          onClick={() => void load(action)}
          disabled={loading}
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          Refresh
        </Button>
        <span className="ml-auto flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Clock className="h-3 w-3" /> Events kept for {retention} days
        </span>
        {isAdmin && (
          <span className="flex items-center gap-1.5">
            <Input
              aria-label="Retention window in days"
              value={retentionInput}
              onChange={(e) => setRetentionInput(e.target.value)}
              className="h-7 w-16 text-xs"
              inputMode="numeric"
              title="Retention window in days (1–365)"
            />
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-[11px]"
              disabled={savingRetention || Number(retentionInput) === retention}
              onClick={() => void saveRetention()}
            >
              {savingRetention ? <Loader2 className="h-3 w-3 animate-spin" /> : "Set"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-[11px]"
              disabled={verifying}
              title="Recompute the audit hash chain — detects any event edited or deleted in place"
              onClick={async () => {
                if (!token) return;
                setVerifying(true);
                try {
                  const res = await verifyFn({ data: { access_token: token } });
                  if (!res.ok) toast.error(res.error);
                  else if (res.firstBrokenSeq === null)
                    toast.success(`Chain intact — ${res.checked} events verified`);
                  else
                    // A known benign cause is named when the evidence fits, so
                    // the reader chases the right thing. Without it, the only
                    // reading available is "someone tampered with your log".
                    toast.error(
                      res.likelyCause
                        ? `Chain BROKEN at sequence ${res.firstBrokenSeq}. ${res.likelyCause}`
                        : `Chain BROKEN at sequence ${res.firstBrokenSeq} — an event was altered or removed`,
                      { duration: Infinity },
                    );
                } catch (e) {
                  reportFailure("verify the audit chain", e);
                } finally {
                  setVerifying(false);
                }
              }}
            >
              {verifying ? <Loader2 className="h-3 w-3 animate-spin" /> : "Verify integrity"}
            </Button>
          </span>
        )}
      </div>

      {rows !== null && loadError === null && !q && (
        <p className="text-xs text-muted-foreground">
          {auditWindowHeadline({ shown: rows.length, total, boundary, windowDays: retention })}
        </p>
      )}

      {rows === null ? (
        <div className="space-y-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : loadError !== null ? (
        <div
          role="alert"
          className="rounded-lg border border-dashed border-warning/40 py-10 text-center text-xs"
        >
          <p className="text-warning">The audit log could not be loaded — {loadError}.</p>
          <p className="mt-1 text-muted-foreground">
            The events themselves are still recorded; this page just cannot read them right now.
          </p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void load(action)}>
            Try again
          </Button>
        </div>
      ) : filtered.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
          No audit events in the retention window{q ? " match the search" : ""}.
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-36 text-xs">When</TableHead>
                {isAdmin && <TableHead className="text-xs">User</TableHead>}
                <TableHead className="w-40 text-xs">Action</TableHead>
                <TableHead className="text-xs">Resource</TableHead>
                <TableHead className="text-xs">Detail</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((r) => {
                const meta = ACTION_META[r.action] ?? {
                  label: r.action,
                  className: "bg-muted text-muted-foreground",
                };
                return (
                  <TableRow key={r.id}>
                    <TableCell
                      className="whitespace-nowrap text-[11px] text-muted-foreground"
                      title={new Date(r.created_at).toLocaleString()}
                    >
                      {formatDistanceToNow(new Date(r.created_at), { addSuffix: true })}
                    </TableCell>
                    {isAdmin && (
                      <TableCell className="max-w-48 truncate text-xs">
                        {r.user_email ?? (r.user_id ? r.user_id.slice(0, 8) : "deleted account")}
                      </TableCell>
                    )}
                    <TableCell>
                      <Badge
                        className={`gap-1 border-0 text-[10px] font-medium hover:bg-transparent ${meta.className}`}
                      >
                        {actionIcon(r.action)}
                        {meta.label}
                      </Badge>
                    </TableCell>
                    <TableCell
                      className="max-w-64 truncate font-mono text-[11px]"
                      title={r.resource_name ?? undefined}
                    >
                      {r.resource_name ?? "—"}
                    </TableCell>
                    <TableCell
                      className="max-w-80 truncate text-[11px] text-muted-foreground"
                      title={describeDetail(r)}
                    >
                      {describeDetail(r)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <p className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
        <ShieldCheck className="h-3 w-3" />
        {isAdmin
          ? "You see all users' activity as a superadmin. Events past the retention window are purged automatically."
          : "You see your own activity. Administrators can see instance-wide activity."}
      </p>
    </div>
  );
}
