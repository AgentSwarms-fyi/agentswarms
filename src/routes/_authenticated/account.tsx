import { PageHeader } from "@/components/PageHeader";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { deleteMyAccount } from "@/lib/account.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Separator } from "@/components/ui/separator";
import {
  LogOut,
  KeyRound,
  Mail,
  ShieldCheck,
  UserCircle2,
  Trash2,
  AlertTriangle,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { ProfileSettingsPanel } from "@/components/settings/ProfileSettingsPanel";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import {
  EMAIL_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  authErrorMessage,
  isCurrentPassword,
  newEmailProblem,
  newPasswordProblem,
} from "@/lib/accountSecurity";
import { rememberSignedOutBecause } from "@/lib/endedSession";

export const Route = createFileRoute("/_authenticated/account")({
  head: () => ({
    meta: [{ title: "Account — AgentSwarms" }],
  }),
  component: AccountPage,
});

function AccountPage() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  // Set once the account is deleted, so the way out does not ask about the
  // profile form's unsaved edits (R282).
  const accountGoneRef = useRef(false);
  const callDelete = useServerFn(deleteMyAccount);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);

  // Auth controls
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwLoading, setPwLoading] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [emailLoading, setEmailLoading] = useState(false);

  // A company's sign-in (SSO) owns the password and the email: Supabase Auth
  // refuses to change either. An account made with Google or GitHub has no
  // password yet, so there is no current one to ask for.
  const ssoManaged = !!user?.is_sso_user;
  const hasPassword = !!user?.identities?.some((i) => i.provider === "email");

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email || pwLoading) return;
    if (hasPassword && !currentPassword) {
      toast.error("Enter your current password");
      return;
    }
    const problem = newPasswordProblem(
      newPassword,
      confirmPassword,
      hasPassword ? currentPassword : undefined,
    );
    if (problem) {
      toast.error(problem);
      return;
    }
    setPwLoading(true);
    try {
      if (hasPassword && !(await isCurrentPassword(user.email, currentPassword))) {
        toast.error("Your current password is not right");
        return;
      }
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
        ...(hasPassword ? { current_password: currentPassword } : {}),
      });
      if (error) throw error;
      // Every session ends, this one too, so whoever held one (another
      // device, a stolen token) has to sign in again with the new password.
      // Auth has ended the others already; this ends the rest and leaves the
      // login page a note. If the network drops this call, this browser at
      // least signs out.
      rememberSignedOutBecause("password_changed");
      const { error: outError } = await supabase.auth.signOut({ scope: "global" });
      if (outError) await supabase.auth.signOut({ scope: "local" });
      window.location.replace("/login");
    } catch (err) {
      toast.error(authErrorMessage(err, "Failed to update password"));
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
      await callDelete();
      toast.success("Your account has been deleted");
      await supabase.auth.signOut();
      accountGoneRef.current = true;
      navigate({ to: "/" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete account");
      setDeleting(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <PageHeader
        eyebrow="Settings"
        title="Account"
        description="Change your profile, password and email, or sign out."
      />

      {/* PROFILE EDITOR — shared with the quick Settings dialog's Profile
          tab (see src/components/settings/ProfileSettingsPanel.tsx) so
          there's exactly one copy of this logic, not two that drift. */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <UserCircle2 className="h-4 w-4 text-primary" /> Public profile
          </CardTitle>
          <CardDescription>
            How you appear across the app — the dashboard greeting, the user list, and the audit log
            beside anything you do.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileSettingsPanel goneRef={accountGoneRef} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4 text-primary" /> Account
          </CardTitle>
          <CardDescription>Your current sign-in info.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Email</span>
            <span className="font-medium">{user?.email ?? "—"}</span>
          </div>
          {user?.new_email && (
            <div className="flex items-center justify-between" data-testid="pending-email">
              <span className="text-muted-foreground">Waiting to confirm</span>
              <span className="font-medium">{user.new_email}</span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">User ID</span>
            <span className="font-mono text-xs text-muted-foreground">{user?.id ?? "—"}</span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <KeyRound className="h-4 w-4 text-primary" /> Change password
          </CardTitle>
          <CardDescription>
            {ssoManaged
              ? "Your company's sign-in (SSO) manages your password."
              : hasPassword
                ? "Your current password is required. Changing it signs you out on every device, this one too: you then sign in with the new password."
                : "You signed up with Google or another provider. Set a password to also sign in with your email; every device is then signed out."}
          </CardDescription>
        </CardHeader>
        {!ssoManaged && (
          <CardContent>
            <form onSubmit={handlePasswordChange} className="space-y-4" noValidate>
              {hasPassword && (
                <div className="space-y-2">
                  <Label htmlFor="current-password">Current password</Label>
                  <Input
                    id="current-password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="••••••••"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                  />
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="new-password">New password</Label>
                <Input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="••••••••"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  aria-describedby="new-password-hint"
                />
                <p id="new-password-hint" className="text-xs text-muted-foreground">
                  At least {PASSWORD_MIN_LENGTH} characters.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm-password">Confirm new password</Label>
                <Input
                  id="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="••••••••"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={pwLoading}>
                {pwLoading ? "Updating..." : hasPassword ? "Update password" : "Set password"}
              </Button>
            </form>
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Mail className="h-4 w-4 text-primary" /> Change email
          </CardTitle>
          <CardDescription>
            {ssoManaged
              ? "Your company's sign-in (SSO) manages your email."
              : "We'll send a confirmation link to your new email address."}
          </CardDescription>
        </CardHeader>
        {!ssoManaged && (
          <CardContent>
            <form onSubmit={handleEmailChange} className="space-y-4" noValidate>
              <div className="space-y-2">
                <Label htmlFor="new-email">New email</Label>
                <Input
                  id="new-email"
                  type="email"
                  autoComplete="email"
                  maxLength={EMAIL_MAX_LENGTH}
                  placeholder="you@example.com"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                />
              </div>
              <Button type="submit" variant="outline" disabled={emailLoading}>
                {emailLoading ? "Sending..." : "Send confirmation"}
              </Button>
            </form>
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <LogOut className="h-4 w-4 text-muted-foreground" /> Session
          </CardTitle>
          <CardDescription>
            Sign out of AgentSwarms on this device, or on every device at once (for example if you
            lost one).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Separator className="mb-4" />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={signOut}>
              <LogOut className="mr-2 h-4 w-4" /> Sign out
            </Button>
            <Button variant="ghost" onClick={() => void signOutEverywhere()}>
              Sign out of all devices
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="border-destructive/60">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-destructive">
            <AlertTriangle className="h-4 w-4" /> Delete account
          </CardTitle>
          <CardDescription>
            Permanently delete your account and all associated data — agents, swarms, knowledge
            bases, chats, traces, and credentials. This action cannot be undone.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AlertDialog
            onOpenChange={(open) => {
              if (!open) setDeleteConfirm("");
            }}
          >
            <AlertDialogTrigger asChild>
              <Button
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
                  This will permanently delete your account and all data associated with it. You
                  will be signed out immediately. This cannot be undone.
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
        </CardContent>
      </Card>
    </div>
  );
}
