import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { deleteMyAccount, myAccountDeletionWindow } from "@/lib/account.functions";
import { EMAIL_MAX_LENGTH, authErrorMessage, newEmailProblem } from "@/lib/accountSecurity";
import { monthStartIso, mySpendSince } from "@/lib/budgetSpendClient";
import { PASSWORD_CHANGE_NOTE, changePassword } from "@/lib/changePassword";
import { reportFailure } from "@/lib/silentFailureNet";
import { downloadBlob } from "@/lib/docGen/build";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import {
  AlertTriangle,
  ArrowRight,
  DollarSign,
  Download,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { ProfileSettingsPanel } from "@/components/settings/ProfileSettingsPanel";

// Supabase's own field for how this session authenticated — "email",
// "google", "apple", etc. Not in the generated Database type (it's on the
// auth user, not a table), hence the loose read.
function authProviderLabel(user: User | null): string {
  const provider = user?.app_metadata?.provider;
  if (!provider || provider === "email") return "Email & password";
  return provider[0].toUpperCase() + provider.slice(1);
}

/**
 * A note on "subscription/usage tier status": this is the self-hosted,
 * source-available build (see README's "This repo vs agentswarms.fyi") —
 * there is no billing plan to show here, your own Supabase project and
 * model keys are the only limits. What DOES exist and is genuinely
 * equivalent — "how much have I used, against what cap" — is the budget
 * system, so that's what this card shows, reusing the same
 * budget_spend_since RPC the full Budgets page uses rather than
 * re-summing execution_traces in the browser (see budgetSpendClient.ts for
 * why that naive version silently under-reports past ~1000 rows).
 */
function UsageSummaryCard() {
  const { user } = useAuth();
  const [capUsd, setCapUsd] = useState<number | null>(null);
  const [spendUsd, setSpendUsd] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      const [budgetRes, spendRes] = await Promise.all([
        supabase.from("budget_settings").select("monthly_cap_usd").maybeSingle(),
        mySpendSince(user.id, monthStartIso()),
      ]);
      if (cancelled) return;
      if (budgetRes.error) setError(budgetRes.error.message);
      else
        setCapUsd((budgetRes.data as { monthly_cap_usd: number } | null)?.monthly_cap_usd ?? null);
      if (!spendRes.ok) setError((e) => e ?? spendRes.error);
      else setSpendUsd(spendRes.spend);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  return (
    <div className="rounded-lg border border-border bg-muted/30 p-4">
      <div className="flex items-center gap-2 text-sm font-medium text-foreground">
        <DollarSign className="h-4 w-4 text-primary" /> Usage this month
      </div>
      {error ? (
        <p className="mt-1.5 text-xs text-muted-foreground">Couldn't load usage: {error}</p>
      ) : spendUsd === null ? (
        <p className="mt-1.5 text-xs text-muted-foreground">Loading…</p>
      ) : (
        <p className="mt-1.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">${spendUsd.toFixed(2)}</span> spent
          {capUsd ? (
            <>
              {" "}
              of a <span className="font-medium text-foreground">${capUsd.toFixed(0)}</span> monthly
              cap
            </>
          ) : (
            " — no monthly cap set"
          )}
        </p>
      )}
      <Link
        to="/budgets"
        className="mt-2 inline-flex items-center gap-1 text-xs text-primary hover:underline"
      >
        Manage budgets &amp; per-agent limits <ArrowRight className="h-3 w-3" />
      </Link>
    </div>
  );
}

/**
 * Settings → Account: everything about your own account, in one place. The
 * profile (ProfileSettingsPanel), how you sign in, the password and the email,
 * this month's usage, signing out, and deleting the account. (There was an
 * Account page at /account with the same controls; it now opens this tab.)
 */
/**
 * "Download my data": a ZIP of the person's own conversations, threads,
 * documents, memory, inbox and newest runs, opened with their key, and what
 * they have connected by name only (/api/account/export).
 */
function DownloadMyData() {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) {
        toast.error("Sign in again to download your data.");
        return;
      }
      const res = await fetch("/api/account/export", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        toast.error(body?.error ?? `The export did not start (${res.status}).`);
        return;
      }
      // The ZIP is streamed as it is gathered: a failure part way through
      // rejects here, and nothing half-made is saved.
      const blob = await res.blob();
      const name =
        /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ??
        "agentswarms-export.zip";
      downloadBlob(blob, name);
      toast.success(`Downloaded ${name}`);
    } catch (e) {
      toast.error(`The export stopped part way: ${(e as Error).message}. Try again.`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
        <Download className="h-4 w-4 text-primary" /> Your data
      </h3>
      <p className="text-xs text-muted-foreground">
        One ZIP of your conversations, AI Analyst threads, the documents your agents made, what they
        remember, your inbox and your newest runs, readable without AgentSwarms. What you have
        connected is listed by name; passwords, keys and tokens are never included.{" "}
        <Link
          to="/docs/self-hosting/moving-out"
          hash="step-conversations"
          className="underline underline-offset-2"
        >
          What is in it
        </Link>
      </p>
      <Button size="sm" variant="outline" onClick={() => void download()} disabled={busy}>
        {busy ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <Download className="mr-2 h-4 w-4" />
        )}
        {busy ? "Preparing your data…" : "Download my data"}
      </Button>
    </div>
  );
}

export function AccountSettingsPanel() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  // Set once the account is deleted, so the way out does not ask about the
  // profile form's unsaved edits (R282).
  const accountGoneRef = useRef(false);
  const callDelete = useServerFn(deleteMyAccount);
  const callDeletionWindow = useServerFn(myAccountDeletionWindow);
  // Days an admin can still recover a deleted account (Admin → IAM →
  // Settings → Data retention → Deleted accounts); 0 = deleted at once.
  // Null until read, and when it could not be: the dialog then says neither.
  const [recoveryDays, setRecoveryDays] = useState<number | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwLoading, setPwLoading] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [emailLoading, setEmailLoading] = useState(false);

  const providerLabel = authProviderLabel(user);
  // A company's sign-in (SSO) owns the password and the email: Supabase Auth
  // refuses to change either. An account made with Google or GitHub has no
  // password yet, so there is no current one to ask for.
  const ssoManaged = !!user?.is_sso_user;
  const hasPassword = !!user?.identities?.some((i) => i.provider === "email");

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email || pwLoading) return;
    setPwLoading(true);
    try {
      const problem = await changePassword({
        email: user.email,
        hasPassword,
        currentPassword,
        newPassword,
        confirmPassword,
      });
      if (problem) toast.error(problem);
    } catch (err) {
      reportFailure("change your password", err);
    } finally {
      setPwLoading(false);
    }
  };

  const handleEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (emailLoading) return;
    const problem = newEmailProblem(newEmail, user?.email);
    if (problem) {
      toast.error(problem);
      return;
    }
    const email = newEmail.trim();
    setEmailLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ email });
      if (error) throw error;
      // Supabase Auth's "secure email change" (on by default) also mails the
      // current address, and the change waits for both links.
      toast.success(
        `Open the link we sent to ${email} to finish. If your current address gets one too, open that as well.`,
      );
      setNewEmail("");
    } catch (err) {
      toast.error(authErrorMessage(err, "Failed to update email"));
    } finally {
      setEmailLoading(false);
    }
  };

  const signOutEverywhere = async () => {
    const ok = await confirmAsk({
      title: "Sign out of all devices?",
      body: "You will be signed out here and on every other phone or computer, and will need to sign in again on each.",
      actionLabel: "Sign out everywhere",
    });
    if (!ok) return;
    const { error } = await supabase.auth.signOut({ scope: "global" });
    if (error) toast.error(authErrorMessage(error, "Failed to sign out"));
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirm !== "DELETE") {
      toast.error("Type DELETE to confirm");
      return;
    }
    setDeleting(true);
    try {
      const res = await callDelete();
      toast.success("Your account has been deleted", {
        description: res.recoverableUntil
          ? `An administrator can recover it until ${new Date(res.recoverableUntil).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}. After that it is permanently deleted.`
          : undefined,
        duration: 10_000,
      });
      // This device only: deleting ended every session already, so a global
      // sign-out would be refused (scope "local" drops it here regardless).
      await supabase.auth.signOut({ scope: "local" });
      accountGoneRef.current = true;
      navigate({ to: "/" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete account");
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <ProfileSettingsPanel goneRef={accountGoneRef} />

      <Separator />

      <div className="space-y-2">
        <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
          <ShieldCheck className="h-4 w-4 text-primary" /> Sign-in
        </h3>
        <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-muted-foreground">
              <Mail className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{user?.email ?? "—"}</span>
            </div>
            <Badge variant="outline">{providerLabel}</Badge>
          </div>
          {user?.new_email && (
            <div
              className="flex items-center justify-between gap-2 text-xs"
              data-testid="pending-email"
            >
              <span className="text-muted-foreground">Waiting to confirm</span>
              <span className="truncate font-medium">{user.new_email}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground">User ID</span>
            <span className="truncate font-mono text-muted-foreground">{user?.id ?? "—"}</span>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
          <KeyRound className="h-4 w-4 text-primary" /> Change password
        </h3>
        <p className="text-xs text-muted-foreground">
          {ssoManaged
            ? "Your company's sign-in (SSO) manages your password."
            : hasPassword
              ? PASSWORD_CHANGE_NOTE
              : "You signed up with Google or another provider. Set a password to also sign in with your email; every device is then signed out."}
        </p>
        {!ssoManaged && (
          <form onSubmit={handlePasswordChange} className="space-y-3" noValidate>
            {hasPassword && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="settings-current-password" className="text-xs">
                    Current password
                  </Label>
                  <Input
                    id="settings-current-password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="••••••••"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                  />
                </div>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="settings-new-password" className="text-xs">
                  New password
                </Label>
                <Input
                  id="settings-new-password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="••••••••"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="settings-confirm-password" className="text-xs">
                  Confirm new password
                </Label>
                <Input
                  id="settings-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="••••••••"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>
            </div>
            <Button type="submit" size="sm" disabled={pwLoading}>
              {pwLoading ? "Updating…" : hasPassword ? "Update password" : "Set password"}
            </Button>
          </form>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
          <Mail className="h-4 w-4 text-primary" /> Change email
        </h3>
        <p className="text-xs text-muted-foreground">
          {ssoManaged
            ? "Your company's sign-in (SSO) manages your email."
            : "We'll send a confirmation link to your new email address."}
        </p>
        {!ssoManaged && (
          <form onSubmit={handleEmailChange} className="space-y-3" noValidate>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="settings-new-email" className="text-xs">
                  New email
                </Label>
                <Input
                  id="settings-new-email"
                  type="email"
                  autoComplete="email"
                  maxLength={EMAIL_MAX_LENGTH}
                  placeholder="you@example.com"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                />
              </div>
            </div>
            <Button type="submit" size="sm" variant="outline" disabled={emailLoading}>
              {emailLoading ? "Sending…" : "Send confirmation"}
            </Button>
          </form>
        )}
      </div>

      <Separator />

      <UsageSummaryCard />

      <Separator />

      <DownloadMyData />

      <Separator />

      <div className="space-y-2">
        <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
          <LogOut className="h-4 w-4 text-muted-foreground" /> Session
        </h3>
        <p className="text-xs text-muted-foreground">
          Sign out of AgentSwarms on this device, or on every device at once (for example if you
          lost one).
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={signOut}>
            <LogOut className="mr-2 h-4 w-4" /> Sign out
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void signOutEverywhere()}>
            Sign out of all devices
          </Button>
        </div>
      </div>

      <div className="space-y-2 rounded-lg border border-destructive/60 p-4">
        <h3 className="flex items-center gap-2 text-sm font-medium text-destructive">
          <AlertTriangle className="h-4 w-4" /> Delete account
        </h3>
        <p className="text-xs text-muted-foreground">
          Delete your account and all associated data — agents, swarms, knowledge bases, chats,
          traces, and credentials. Your administrator may be able to recover it for a while after.
        </p>
        <AlertDialog
          onOpenChange={(open) => {
            if (!open) setDeleteConfirm("");
            if (open) {
              setRecoveryDays(null);
              void callDeletionWindow()
                .then((r) => setRecoveryDays(r.days))
                .catch(() => setRecoveryDays(null));
            }
          }}
        >
          <AlertDialogTrigger asChild>
            <Button
              size="sm"
              variant="outline"
              className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="mr-2 h-4 w-4" /> Delete my account
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete your account?</AlertDialogTitle>
              <AlertDialogDescription>
                {recoveryDays && recoveryDays > 0
                  ? `Your account will be deleted and you will be signed out on every device. For ${recoveryDays} ${recoveryDays === 1 ? "day" : "days"} an administrator can recover it, with everything in it, if you ask. After that it and all its data are permanently deleted.`
                  : recoveryDays === 0
                    ? "This will permanently delete your account and all data associated with it. You will be signed out on every device. This cannot be undone."
                    : "Your account will be deleted and you will be signed out on every device."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-2">
              <Label htmlFor="confirm-delete">
                Type <span className="font-mono font-semibold">DELETE</span> to confirm
              </Label>
              <Input
                id="confirm-delete"
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
                placeholder="DELETE"
                autoComplete="off"
              />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                disabled={deleting || deleteConfirm !== "DELETE"}
                onClick={(e) => {
                  e.preventDefault();
                  void handleDeleteAccount();
                }}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {deleting ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="mr-2 h-4 w-4" />
                )}
                Permanently delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}
