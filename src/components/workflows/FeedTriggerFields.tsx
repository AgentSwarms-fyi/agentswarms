// "Also start when a change feed has new rows" on a workflow's settings (SQL
// round 4, 2026-12-13): which of the owner's feeds, and how often to look.
// The run's own SQL step consumes the feed; see feedTriggers.server.ts.
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { formatDistanceToNow } from "date-fns";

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
import { useAuth } from "@/hooks/use-auth";
import { useTokenRef } from "@/hooks/use-token-ref";
import {
  FEED_CHECK_DEFAULT_MINUTES,
  FEED_CHECK_MAX_MINUTES,
  type FeedNote,
  type FeedTrigger,
} from "@/lib/workflowFeeds";
import { listMyChangeFeeds } from "@/utils/changeFeeds.functions";

function lastWords(last: FeedNote): string {
  const when = formatDistanceToNow(new Date(last.at), { addSuffix: true });
  if (last.started) {
    return `Last look ${when}: ${last.waiting?.toLocaleString() ?? "some"} changes waiting, so it started a run.`;
  }
  return `Last look ${when}: ${last.reason ?? "it did not start"}`;
}

export function FeedTriggerFields({
  value,
  onChange,
  last,
}: {
  value: FeedTrigger | null;
  onChange: (next: FeedTrigger | null) => void;
  last: FeedNote | null;
}) {
  const { session } = useAuth();
  const { tokenRef, signedIn } = useTokenRef(session?.access_token);
  const listFn = useServerFn(listMyChangeFeeds);
  const [feeds, setFeeds] = useState<
    { name: string; schema_name: string; table_name: string }[] | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  // Held as text so a half-typed number does not become the trigger.
  const [minutes, setMinutes] = useState(String(value?.everyMinutes ?? FEED_CHECK_DEFAULT_MINUTES));
  useEffect(
    () => setMinutes(String(value?.everyMinutes ?? FEED_CHECK_DEFAULT_MINUTES)),
    [value?.everyMinutes],
  );

  useEffect(() => {
    if (!tokenRef.current) return;
    listFn({ data: { access_token: tokenRef.current } })
      .then((rows) => {
        setFeeds(rows);
        setError(null);
      })
      .catch((e) => setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  const on = value !== null;
  const known = new Set((feeds ?? []).map((f) => f.name));
  const minutesProblem = (() => {
    const n = Number(minutes.trim());
    return minutes.trim() === "" || !Number.isInteger(n) || n < 1 || n > FEED_CHECK_MAX_MINUTES
      ? "Check every: a whole number of minutes from 1 to 1,440."
      : null;
  })();

  return (
    <div className="space-y-2 border-t pt-2">
      <label className="flex items-center gap-2 text-xs">
        <Switch
          checked={on}
          aria-label="Also start when a change feed has new rows"
          onCheckedChange={(v) =>
            onChange(
              v
                ? {
                    feed: feeds?.[0]?.name ?? "",
                    everyMinutes: FEED_CHECK_DEFAULT_MINUTES,
                  }
                : null,
            )
          }
        />
        Also start when a change feed has new rows
      </label>
      {!on ? (
        <p className="text-[11px] text-muted-foreground">
          Off. Switched on, the workflow starts whenever one of your change feeds has changes
          waiting; a SQL step that reads it,{" "}
          <code className="font-mono">changes(feed =&gt; &apos;…&apos;)</code> in a write, takes
          them.
        </p>
      ) : (
        <div className="space-y-2.5 rounded-md border bg-muted/30 p-2.5">
          <div className="space-y-1">
            <Label className="text-xs">Change feed</Label>
            {error ? (
              <p className="text-[11px] text-destructive">{error}</p>
            ) : feeds && feeds.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">
                You have no change feeds yet. Create one on a table&apos;s page in the Lakehouse,
                under Change feeds.
              </p>
            ) : (
              <Select
                value={value?.feed || undefined}
                onValueChange={(feed) => value && onChange({ ...value, feed })}
              >
                <SelectTrigger
                  aria-label="Change feed that starts this workflow"
                  className="h-8 text-xs"
                >
                  <SelectValue placeholder="Pick a change feed…" />
                </SelectTrigger>
                <SelectContent>
                  {(feeds ?? []).map((f) => (
                    <SelectItem key={f.name} value={f.name} className="text-xs">
                      {f.name} · {f.schema_name}.{f.table_name}
                    </SelectItem>
                  ))}
                  {value?.feed && feeds && !known.has(value.feed) ? (
                    <SelectItem value={value.feed} className="text-xs text-destructive">
                      {value.feed} (no longer exists)
                    </SelectItem>
                  ) : null}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="wf-feed-minutes" className="text-xs">
              Check every (minutes)
            </Label>
            <Input
              id="wf-feed-minutes"
              name="wf-feed-minutes"
              inputMode="numeric"
              className="h-8 w-24 text-xs tabular-nums"
              value={minutes}
              onChange={(e) => {
                setMinutes(e.target.value);
                const n = Number(e.target.value.trim());
                if (value && Number.isInteger(n) && n >= 1 && n <= FEED_CHECK_MAX_MINUTES) {
                  onChange({ ...value, everyMinutes: n });
                }
              }}
            />
            {minutesProblem ? (
              <p className="text-[11px] text-destructive">{minutesProblem}</p>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                A run starts at a check only when the feed has changes waiting.
              </p>
            )}
          </div>
          {last ? <p className="text-[11px] text-muted-foreground">{lastWords(last)}</p> : null}
        </div>
      )}
    </div>
  );
}
