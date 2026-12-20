// Integrations → Web search: what agents search the web with (2026-12-20).
//
// On an AWS deployment that is Bedrock AgentCore, with the app's own role, so
// it is shown first and needs nothing from anybody. Firecrawl and Tavily are
// what a person connects instead or beside it, once for all the agents that
// run as them, and either can be put first. Which one a run uses is decided by
// defaultWebSearch (src/utils/tools/registry.server.ts); this says the same.
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Check, CloudCog, Globe, Loader2, Search, X } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { SecretSelect } from "@/components/secrets/SecretSelect";
import { savedSecretField } from "@/lib/secretRefs";
import { supabase } from "@/integrations/supabase/client";
import {
  agentcoreSearchStatus,
  saveIntegration,
  testFirecrawlKey,
  testTavilyKey,
} from "@/utils/integrations.functions";
import { FIRECRAWL_API, TAVILY_API } from "@/utils/providers/integrationHosts";

type Saved = {
  id: string;
  type: string;
  name: string;
  is_active: boolean;
  config: Record<string, unknown>;
};
type Outcome = { ok: boolean; detail: string };

async function token(): Promise<string | null> {
  const t = (await supabase.auth.getSession()).data.session?.access_token ?? null;
  if (!t) toast.error("Please sign in again first");
  return t;
}

function Result({ outcome }: { outcome: Outcome }) {
  return (
    <div
      role="status"
      className={`rounded-md border p-2.5 ${outcome.ok ? "border-primary/30 bg-primary/5" : "border-destructive/40 bg-destructive/10"}`}
    >
      <p
        className={`flex items-center gap-1.5 text-xs font-semibold ${outcome.ok ? "text-primary" : "text-destructive"}`}
      >
        {outcome.ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
        {outcome.ok ? "Connected" : "Connection failed"}
      </p>
      <p
        className={`mt-0.5 break-words text-xs ${outcome.ok ? "text-muted-foreground" : "text-destructive/90"}`}
      >
        {outcome.detail}
      </p>
    </div>
  );
}

/** Bedrock AgentCore: the deployment's own, or what would turn it on. */
function AgentcoreCard({ region }: { region: string | null | undefined }) {
  const status = useServerFn(agentcoreSearchStatus);
  const [checking, setChecking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function check() {
    const access_token = await token();
    if (!access_token) return;
    setChecking(true);
    setOutcome(null);
    try {
      setOutcome((await status({ data: { access_token, check: true } })).test);
    } catch (e) {
      setOutcome({ ok: false, detail: (e as Error).message });
    } finally {
      setChecking(false);
    }
  }

  return (
    <Card className="border-border/50">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted">
            <CloudCog className="h-4 w-4 text-primary" />
          </div>
          <CardTitle>Amazon Bedrock AgentCore</CardTitle>
          {region ? (
            <Badge variant="outline" className="border-primary/30 text-primary">
              <Check className="mr-1 h-3 w-3" /> On for everyone
            </Badge>
          ) : null}
        </div>
        <CardDescription>
          {region
            ? `Agents search the web with it by default. It uses this deployment's AWS role, so there is no key, and searches go to ${region}.`
            : "The default on an AWS deployment, with its own role and no key. This app is not set up for it."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {region ? (
          <>
            {outcome ? <Result outcome={outcome} /> : null}
            <Button variant="outline" onClick={check} disabled={checking}>
              {checking ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : null}
              {checking ? "Searching…" : "Try a search"}
            </Button>
          </>
        ) : region === null ? (
          <p className="text-sm text-muted-foreground">
            Whoever runs the server turns it on by naming an AWS region in{" "}
            <code>AGENTCORE_SEARCH_REGION</code>. The AWS deployments do it themselves where AWS
            offers it.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

const PROVIDERS = {
  firecrawl: {
    name: "Firecrawl",
    site: "firecrawl.dev",
    does: "Searches the web, and reads pages that need JavaScript.",
    destination: FIRECRAWL_API,
    secret: "FIRECRAWL_API_KEY",
    test: testFirecrawlKey,
    icon: Globe,
  },
  tavily: {
    name: "Tavily",
    site: "tavily.com",
    does: "Searches the web. Pages are read by the app's own reader.",
    destination: TAVILY_API,
    secret: "TAVILY_API_KEY",
    test: testTavilyKey,
    icon: Search,
  },
} as const;

function KeyCard({
  type,
  saved,
  other,
  health,
  onSaved,
}: {
  type: keyof typeof PROVIDERS;
  saved: Saved | undefined;
  /** The other provider's row: only one of them can be first. */
  other: Saved | undefined;
  health: string | null;
  onSaved: () => void;
}) {
  const p = PROVIDERS[type];
  const stored = savedSecretField(saved?.config, "api_key");
  const [key, setKey] = useState(stored.ref);
  const [first, setFirst] = useState(saved?.config.use_first === true);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  useEffect(() => {
    setKey(stored.ref);
    setFirst(saved?.config.use_first === true);
    // Read again when the saved row changes, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);
  const connected = Boolean(saved?.is_active && (stored.ref || stored.stored));

  async function save(useFirst: boolean) {
    const typed = key.trim();
    if (!typed && !connected) {
      toast.error(`Pick the secret holding your ${p.name} API key first`);
      return;
    }
    const access_token = await token();
    if (!access_token) return;
    setBusy(true);
    setOutcome(null);
    try {
      // A saved key cannot be read back, so only one that was picked is tried.
      const tried: Outcome =
        typed && typed !== stored.ref
          ? await p.test({ data: { access_token, api_key: typed } })
          : { ok: true, detail: "Saved." };
      if (!tried.ok) {
        setOutcome(tried);
        return;
      }
      const out = await saveIntegration({
        data: {
          access_token,
          id: saved?.id,
          type,
          provider: type,
          name: p.name,
          config: {
            api_key: typed,
            use_first: useFirst,
            last_test_status: "success",
            last_test_detail: tried.detail,
            last_tested_at: new Date().toISOString(),
          },
          is_active: true,
        },
      });
      if (!out.ok) {
        toast.error(`${p.name} was not saved: ${out.error}`);
        return;
      }
      if (useFirst && other?.config.use_first === true) {
        await saveIntegration({
          data: {
            access_token,
            id: other.id,
            type: other.type,
            provider: other.type,
            name: other.name,
            // Its key left blank, which keeps the saved one; a picked secret stays.
            config: {
              ...other.config,
              api_key: savedSecretField(other.config, "api_key").ref,
              use_first: false,
            },
            is_active: other.is_active,
          },
        });
      }
      setOutcome(tried);
      toast.success(
        useFirst ? `Agents running as you search with ${p.name} first` : `${p.name} saved`,
      );
      onSaved();
    } catch (e) {
      toast.error(`${p.name} was not saved: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="border-border/50">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted">
            <p.icon className="h-4 w-4 text-primary" />
          </div>
          <CardTitle>{p.name}</CardTitle>
          {connected ? (
            health ? (
              <Badge
                variant="outline"
                className="border-warning/40 text-warning"
                title={health ?? undefined}
              >
                <X className="mr-1 h-3 w-3" /> Key failing health checks
              </Badge>
            ) : (
              <Badge variant="outline" className="border-primary/30 text-primary">
                <Check className="mr-1 h-3 w-3" /> Connected
              </Badge>
            )
          ) : null}
        </div>
        <CardDescription>
          {p.does} Used by agents running as you; everyone connects their own. Get a key at{" "}
          <a
            href={`https://${p.site}`}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            {p.site}
          </a>
          .
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor={`${type}-api-key`}>{p.name} API key</Label>
          <SecretSelect
            id={`${type}-api-key`}
            value={key}
            onChange={setKey}
            storedKey={stored.stored}
            destination={p.destination}
            suggestedName={p.secret}
            purpose={`For web search with ${p.name}.`}
          />
          <p className="text-[11px] text-muted-foreground">
            A secret holding the key, sent only to {p.name}. Its value stays encrypted in Secrets
            and is never shown.
          </p>
        </div>
        <div className="flex items-start justify-between gap-4">
          <Label htmlFor={`${type}-first`} className="leading-snug">
            Search with {p.name} first
            <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
              Off, it is used when nothing before it is set up, or when that fails.
            </span>
          </Label>
          <Switch
            id={`${type}-first`}
            checked={first}
            disabled={busy}
            onCheckedChange={(v) => {
              setFirst(v);
              if (connected) void save(v);
            }}
          />
        </div>
        {outcome ? <Result outcome={outcome} /> : null}
        <Button onClick={() => save(first)} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : null}
          {busy ? "Validating…" : "Validate & Save"}
        </Button>
      </CardContent>
    </Card>
  );
}

export function WebSearchCards({
  integrations,
  healthOf,
  onSaved,
}: {
  integrations: Saved[];
  healthOf: (type: string) => string | null;
  onSaved: () => void;
}) {
  const status = useServerFn(agentcoreSearchStatus);
  // undefined while asked; null where the server has none.
  const [region, setRegion] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void (async () => {
      const t = (await supabase.auth.getSession()).data.session?.access_token;
      if (!t) return;
      const r = await status({ data: { access_token: t, check: false } }).catch(() => null);
      if (live) setRegion(r?.region ?? null);
    })();
    return () => {
      live = false;
    };
  }, [status]);

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
        What agents search the web with when they have no provider of their own: the first of these
        that is set up, then the next if it fails. With none, a search answers from
        DuckDuckGo&apos;s instant answers, which are encyclopedia entries, and pages are read by the
        app&apos;s own reader, which does not run JavaScript.
      </p>
      <div className="grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        <AgentcoreCard region={region} />
        {(["firecrawl", "tavily"] as const).map((type) => (
          <KeyCard
            key={type}
            type={type}
            saved={integrations.find((i) => i.type === type)}
            other={integrations.find(
              (i) => i.type === (type === "tavily" ? "firecrawl" : "tavily"),
            )}
            health={healthOf(type)}
            onSaved={onSaved}
          />
        ))}
      </div>
    </div>
  );
}
