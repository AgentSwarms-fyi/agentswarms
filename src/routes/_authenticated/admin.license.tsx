// /admin/license: the installation's licence. AgentSwarms is free for one
// user, the root admin who installed it; a licence or a trial key adds users.
// Superadmins see where it stands, who holds a seat, the install ID a key is
// for, and where to paste a key. Everything is checked offline, here.
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Check, Copy, KeyRound, Loader2, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { useIsSuperadmin } from "@/hooks/use-iam";
import { useTokenRef } from "@/hooks/use-token-ref";
import { daysUntil, REMIND_FROM_DAYS, type LicenseStatus } from "@/lib/license/rules";
import { cn } from "@/lib/utils";
import { applyLicense, getLicense, type LicensePage } from "@/utils/license.functions";
import { LICENSE_CHANGED } from "@/components/LicenseBanner";

export const Route = createFileRoute("/_authenticated/admin/license")({
  head: () => ({
    meta: [
      { title: "Licence — AgentSwarms" },
      {
        name: "description",
        content:
          "This installation's licence: who holds a seat, its install ID, and applying a key.",
      },
    ],
  }),
  component: AdminLicensePage,
});

const date = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

function headline(s: LicenseStatus): {
  title: string;
  detail: string;
  tone: "calm" | "warning" | "critical";
} {
  switch (s.state) {
    case "free":
      return {
        title: "Free for one user",
        detail:
          "Only you use AgentSwarms here, and that is free for good. A licence or a 30-day trial adds users; you never count as one.",
        tone: "calm",
      };
    case "grace":
      return {
        title: `A key is needed by ${date(s.graceUntil)}`,
        detail: `This installation had ${s.otherUsers} other user${s.otherUsers === 1 ? "" : "s"} before licensing arrived. They keep signing in until then; after that they need a licence or a trial.`,
        tone: daysUntil(s.graceUntil, new Date()) <= 14 ? "critical" : "warning",
      };
    case "admin_only":
      return {
        title: "Only you can sign in",
        detail: `${s.otherUsers} other user${s.otherUsers === 1 ? " has" : "s have"} an account but cannot sign in: AgentSwarms is free for one user, and a licence or a trial adds more. Their work is kept.`,
        tone: "critical",
      };
    case "active": {
      const days = daysUntil(s.key.expiresAt, new Date());
      return {
        title: `${s.key.kind === "trial" ? "Trial" : "Licensed"}: ${s.key.seats} user${s.key.seats === 1 ? "" : "s"} until ${date(s.key.expiresAt)}`,
        detail:
          `${s.seatsUsed} of ${s.key.seats} seats in use, besides you. ${days <= REMIND_FROM_DAYS ? `It ends in ${days} day${days === 1 ? "" : "s"}.` : ""}`.trim(),
        tone: days <= 14 ? "critical" : days <= REMIND_FROM_DAYS ? "warning" : "calm",
      };
    }
    case "expired":
      return {
        title: `The ${s.key.kind === "trial" ? "trial" : "licence"} ended on ${date(s.key.expiresAt)}`,
        detail:
          "Only you can sign in until a new key is applied. Nobody's work, keys or settings are touched; everyone gets back in as soon as it is.",
        tone: "critical",
      };
  }
}

function CopyLine({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      className="gap-1.5"
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          toast.error("Could not copy: select the text and copy it instead");
        }
      }}
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}

function AdminLicensePage() {
  const { user, session } = useAuth();
  const isSuperadmin = useIsSuperadmin();
  const { tokenRef, signedIn } = useTokenRef(session?.access_token);
  const load = useServerFn(getLicense);
  const apply = useServerFn(applyLicense);
  const [page, setPage] = useState<LicensePage | null>(null);
  const [key, setKey] = useState("");
  const [applying, setApplying] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const token = tokenRef.current;
    if (!token) return;
    try {
      setPage(await load({ data: { access_token: token } }));
    } catch (e) {
      setPage({ ok: false, error: (e as Error).message });
    }
  }, [load, tokenRef]);

  useEffect(() => {
    if (signedIn && isSuperadmin) void reload();
  }, [signedIn, isSuperadmin, reload]);

  if (!user) return null;
  if (!isSuperadmin) {
    return (
      <div className="p-6">
        <Card className="mx-auto mt-12 max-w-lg border-destructive/40">
          <CardContent className="p-8 text-center">
            <ShieldAlert className="mx-auto mb-3 h-10 w-10 text-destructive" />
            <h2 className="mb-1 text-lg font-semibold">Restricted area</h2>
            <p className="mb-4 text-sm text-muted-foreground">
              The licence is only shown to superadmins.
            </p>
            <Link to="/dashboard" className="text-sm text-primary hover:underline">
              Go back to dashboard
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const onApply = async () => {
    setApplying(true);
    setRefusal(null);
    try {
      const r = await apply({ data: { access_token: tokenRef.current, key } });
      if (!r.ok) return setRefusal(r.error);
      setKey("");
      toast.success(
        `${r.license.kind === "trial" ? "Trial" : "Licence"} applied: ${r.license.seats} user${r.license.seats === 1 ? "" : "s"} until ${date(r.license.expiresAt)}`,
      );
      await reload();
      window.dispatchEvent(new Event(LICENSE_CHANGED));
    } catch (e) {
      setRefusal((e as Error).message);
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-6 p-6">
      <PageHeader
        title="Licence"
        description="AgentSwarms is free for one user: you. A licence or a trial adds users, and is checked here, offline; nothing is sent anywhere."
      />
      <div className="max-w-3xl space-y-4">
        {!page ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Reading the licence…
          </p>
        ) : !page.ok ? (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 p-3 text-sm text-destructive"
          >
            {page.error}
          </p>
        ) : (
          <>
            <LicenseSummary page={page} />

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Install ID</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p className="text-muted-foreground">
                  A key is made for one installation. Send this ID with a request for a key or a
                  trial.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <code
                    className="rounded bg-muted px-2 py-1 font-mono text-sm"
                    aria-label="Install ID"
                  >
                    {page.installId}
                  </code>
                  <CopyLine value={page.installId} label="Copy the install ID" />
                </div>
                <details className="group">
                  <summary className="cursor-pointer text-sm text-primary">
                    A request, ready to send
                  </summary>
                  <RequestText page={page} />
                </details>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <KeyRound className="h-4 w-4" aria-hidden /> Apply a key
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p className="text-muted-foreground">
                  Paste the whole key, from <code>AGS1.</code> to its last character. It takes
                  effect at once and replaces the one in use; a key with fewer seats keeps the
                  people who have held one longest.
                </p>
                <Textarea
                  aria-label="Licence key"
                  placeholder="AGS1.…"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  rows={4}
                  className="font-mono text-xs"
                  spellCheck={false}
                />
                {refusal ? (
                  <p role="alert" className="text-sm text-destructive">
                    {refusal}
                  </p>
                ) : null}
                <Button
                  onClick={() => void onApply()}
                  disabled={applying || !key.trim()}
                  className="gap-1.5"
                >
                  {applying ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  Apply key
                </Button>
              </CardContent>
            </Card>

            {page.key ? <KeyDetails page={page} /> : null}
          </>
        )}
      </div>
    </div>
  );
}

function LicenseSummary({ page }: { page: Extract<LicensePage, { ok: true }> }) {
  const h = headline(page.status);
  return (
    <Card
      className={cn(
        h.tone === "warning" && "border-amber-500/50",
        h.tone === "critical" && "border-destructive/50",
      )}
    >
      <CardContent className="space-y-3 p-5 text-sm">
        <div>
          <h2 className="text-lg font-semibold">{h.title}</h2>
          <p className="mt-1 text-muted-foreground">{h.detail}</p>
        </div>
        {page.keyProblem ? (
          <p role="alert" className="text-destructive">
            The key applied here is not being honoured: {page.keyProblem}
          </p>
        ) : null}
        {page.settingProblem ? (
          <p role="alert" className="text-amber-700 dark:text-amber-400">
            {page.settingProblem}
          </p>
        ) : null}
        {page.status.state === "active" || page.holders.length > 0 ? (
          <div>
            <h3 className="mb-1 font-medium">Who holds a seat</h3>
            {page.holders.length === 0 ? (
              <p className="text-muted-foreground">
                Nobody yet. People take a seat when an admin adds them, or at their first sign-in.
              </p>
            ) : (
              <ul className="divide-y rounded-md border">
                {page.holders.map((h) => (
                  <li key={h.userId} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="min-w-0 truncate">
                      {h.name ? `${h.name} · ` : ""}
                      <span className="text-muted-foreground">{h.email}</span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      since {date(h.since)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              Deactivating or deleting someone in{" "}
              <Link to="/admin/iam" className="text-primary hover:underline">
                IAM
              </Link>{" "}
              frees their seat.{" "}
              {page.youAreRoot ? "You are the root admin and never take one." : ""}
            </p>
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {page.mailer
            ? `From ${REMIND_FROM_DAYS} days before the end, the admins are emailed a reminder every week until a new key is applied.`
            : "No mail server is set up, so no reminder emails can be sent; this page and the banner show the date instead."}
        </p>
      </CardContent>
    </Card>
  );
}

function RequestText({ page }: { page: Extract<LicensePage, { ok: true }> }) {
  const text = [
    "Licence request for AgentSwarms",
    `Install ID: ${page.installId}`,
    `Organisation: ${page.key?.licensee ?? ""}`,
    `Users besides the administrator: ${page.otherUsers}`,
    `Current key: ${page.key ? `${page.key.id} (${page.key.kind}, ${page.key.seats} users, until ${page.key.expiresAt.slice(0, 10)})` : "none"}`,
  ].join("\n");
  return (
    <div className="mt-2 space-y-2">
      <pre
        className="whitespace-pre-wrap rounded-md bg-muted p-3 font-mono text-xs"
        aria-label="Licence request"
      >
        {text}
      </pre>
      <CopyLine value={text} label="Copy the request" />
    </div>
  );
}

function KeyDetails({ page }: { page: Extract<LicensePage, { ok: true }> }) {
  const k = page.key!;
  const rows: [string, string][] = [
    ["For", k.licensee],
    ["Kind", k.kind === "trial" ? "Trial" : "Licence"],
    ["Users besides the root admin", String(k.seats)],
    ["Valid", `${date(k.notBefore)} to ${date(k.expiresAt)}`],
    ["Key", k.id],
    ["Applied", page.appliedAt ? date(page.appliedAt) : "From the AGENTSWARMS_LICENSE_KEY setting"],
  ];
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">The key in use</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}
