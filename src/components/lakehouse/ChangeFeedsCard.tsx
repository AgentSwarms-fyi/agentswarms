// Change feeds on a lakehouse table (SQL round 2, 2026-12-13): create one,
// see how far it has read, read it in the Query tab, skip it to now, or
// delete it. Reading and moving a feed happen in SQL, changes(feed => '…');
// see changeFeeds.server.ts.
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Plus, Radio } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuth } from "@/hooks/use-auth";
import { useTokenRef } from "@/hooks/use-token-ref";
import { CHANGE_FEED_NAME_RE } from "@/lib/workflowFeeds";
import {
  createChangeFeed,
  deleteChangeFeed,
  listChangeFeeds,
  resetChangeFeed,
  type ChangeFeedView,
} from "@/utils/changeFeeds.functions";

const NAME_RE = CHANGE_FEED_NAME_RE;

function waitingWords(f: ChangeFeedView): string {
  if (f.position === null) return "lost its place: reset it";
  if (f.waiting === null) return `read to v${f.position}`;
  if (f.waiting === 0) return `up to date (v${f.position})`;
  return `${f.waiting.toLocaleString()} ${f.waiting === 1 ? "change" : "changes"} waiting · read to v${f.position}`;
}

export function ChangeFeedsCard({
  schema,
  table,
  onQueryIt,
}: {
  schema: string;
  table: string;
  onQueryIt: (sql: string) => void;
}) {
  const { session } = useAuth();
  const { tokenRef, signedIn } = useTokenRef(session?.access_token);
  const listFn = useServerFn(listChangeFeeds);
  const createFn = useServerFn(createChangeFeed);
  const resetFn = useServerFn(resetChangeFeed);
  const deleteFn = useServerFn(deleteChangeFeed);
  const [feeds, setFeeds] = useState<ChangeFeedView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [start, setStart] = useState<"now" | "beginning">("now");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!tokenRef.current) return;
    try {
      setFeeds(await listFn({ data: { access_token: tokenRef.current, schema, table } }));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
      setFeeds([]);
    }
  };
  useEffect(() => {
    setFeeds(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, schema, table]);

  const nameProblem =
    name && !NAME_RE.test(name)
      ? "Lower-case letters, digits and underscores, starting with a letter."
      : null;

  const create = async () => {
    if (!name || nameProblem) return;
    setBusy(true);
    try {
      await createFn({
        data: { access_token: tokenRef.current, name, schema, table, start },
      });
      toast.success(`Change feed ${name} created`);
      setAdding(false);
      setName("");
      setStart("now");
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reset = async (f: ChangeFeedView) => {
    const ok = await confirmAsk({
      title: `Skip ${f.name} to now?`,
      body:
        f.waiting && f.waiting > 0
          ? `Its ${f.waiting.toLocaleString()} waiting ${f.waiting === 1 ? "change" : "changes"} will not be read: the next read starts after the newest snapshot.`
          : "The next read starts after the newest snapshot.",
      actionLabel: "Skip to now",
    });
    if (!ok) return;
    try {
      await resetFn({ data: { access_token: tokenRef.current, id: f.id } });
      toast.success(`${f.name} now reads from here on`);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const remove = async (f: ChangeFeedView) => {
    const ok = await confirmAsk({
      title: `Delete the change feed ${f.name}?`,
      body: `Statements that read changes(feed => '${f.name}') will stop working. The table and its history are not touched.`,
      actionLabel: "Delete feed",
    });
    if (!ok) return;
    try {
      await deleteFn({ data: { access_token: tokenRef.current, id: f.id } });
      toast.success(`Change feed ${f.name} deleted`);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="overflow-hidden rounded-lg border bg-card" data-testid="change-feeds">
      <div className="flex items-center gap-1 border-b px-2.5 py-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        <Radio className="h-3 w-3" /> Change feeds
        <button
          className="ml-auto flex items-center gap-0.5 font-normal normal-case tracking-normal text-primary hover:underline disabled:opacity-50"
          onClick={() => setAdding((v) => !v)}
          disabled={busy}
          aria-expanded={adding}
        >
          <Plus className="h-3 w-3" /> New feed
        </button>
      </div>
      <div className="space-y-1.5 px-2.5 py-1.5 text-[11px]">
        {adding && (
          <div className="space-y-1.5 rounded-md bg-muted/50 p-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Input
                aria-label="Feed name"
                name="change-feed-name"
                placeholder="orders_feed"
                className="h-7 w-40 font-mono text-[11px]"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <Select value={start} onValueChange={(v) => setStart(v as "now" | "beginning")}>
                <SelectTrigger aria-label="Where the feed starts" className="h-7 w-56 text-[11px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="now">Only changes from now on</SelectItem>
                  <SelectItem value="beginning">
                    Every change since the table was created
                  </SelectItem>
                </SelectContent>
              </Select>
              <Button
                size="sm"
                className="h-7 px-2.5 text-[11px]"
                disabled={busy || !name || !!nameProblem}
                onClick={() => void create()}
              >
                {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                Create
              </Button>
            </div>
            {nameProblem && <p className="text-destructive">{nameProblem}</p>}
          </div>
        )}
        {error && <p className="text-destructive">{error}</p>}
        {feeds === null && !error && (
          <p className="flex items-center gap-1 text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" /> Loading
          </p>
        )}
        {feeds?.length === 0 && !error && !adding && (
          <p className="text-muted-foreground">
            None yet. A feed remembers how far you have read this table&apos;s changes: read it with{" "}
            <code className="font-mono">changes(feed =&gt; &apos;name&apos;)</code>, and a write
            that reads it moves it on.
          </p>
        )}
        {feeds?.map((f) => (
          <div key={f.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-5">
            <span className="font-mono">{f.name}</span>
            <span className="text-muted-foreground">{waitingWords(f)}</span>
            <span className="ml-auto flex items-center gap-2">
              <button
                className="text-primary hover:underline"
                title="Put a query that reads this feed into the editor"
                aria-label={`Read ${f.name}`}
                onClick={() => onQueryIt(`SELECT *\nFROM changes(feed => '${f.name}')\nLIMIT 100`)}
              >
                Read
              </button>
              <button
                className="text-primary hover:underline"
                aria-label={`Skip to now for ${f.name}`}
                onClick={() => void reset(f)}
              >
                Skip to now
              </button>
              <button
                className="text-destructive hover:underline"
                aria-label={`Delete ${f.name}`}
                onClick={() => void remove(f)}
              >
                Delete
              </button>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
