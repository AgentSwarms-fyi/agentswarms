// First-run onboarding dialog. Shown to any authenticated user whose profile
// is missing first_name or last_name.
//
// The name is what the rest of the app calls this person: the dashboard
// greeting, the sidebar, the IAM user list, the audit log's actor column and
// the per-person spend breakdown. Without it every one of those falls back to
// the email local-part, so "Rohan Ghosh" shows up as "Rghosh044".
//
// Where single sign-on sent both names it saves them and stays shut.
//
// Cannot be dismissed without saving — both fields are required. What a name
// may hold, and how long it may be, is in personName.ts.
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { profileSaved } from "@/hooks/use-profile";
import {
  ORGANIZATION_MAX_LENGTH,
  PERSON_NAME_MAX_LENGTH,
  clipName,
  nameFromProvider,
  organizationProblem,
  personNameProblem,
  tidyName,
} from "@/lib/personName";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";

export function OnboardingDialog({
  onPendingChange,
}: {
  /** True until it is known that this box is not needed, and while it is open. */
  onPendingChange: (pending: boolean) => void;
}) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(true);
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [organization, setOrganization] = useState("");
  const [saving, setSaving] = useState(false);
  // Problems show once Continue has been pressed, then follow the typing.
  const [tried, setTried] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);
  const lastRef = useRef<HTMLInputElement>(null);
  const orgRef = useRef<HTMLInputElement>(null);

  const firstProblem = personNameProblem(first, "first name");
  const lastProblem = personNameProblem(last, "last name");
  const orgProblem = organizationProblem(organization);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      setChecking(true);
      const { data, error } = await supabase
        .from("profiles")
        .select("first_name,last_name,organization,display_name")
        .eq("user_id", user.id)
        .maybeSingle();
      if (cancelled) return;
      // A read that failed is not a profile without a name. FOUND FROM THE UI:
      // the account deleted on another device, this one's reads were refused,
      // and the dialog greeted the person as new, asking for a name. The
      // session check signs such a browser out (use-ended-session-sign-out);
      // this only keeps the dialog shut meanwhile.
      if (error) {
        setChecking(false);
        return;
      }

      const row = data as {
        first_name?: string | null;
        last_name?: string | null;
        organization?: string | null;
        display_name?: string | null;
      } | null;
      // A stored name made only of spaces or invisible characters is no name.
      const hasName = !!(tidyName(row?.first_name ?? "") && tidyName(row?.last_name ?? ""));
      if (!hasName) {
        // No profile row also reads as no name, and a deleted account has none:
        // where the database does not refuse an ended session's token, the read
        // above succeeds and finds nothing. Ask Auth whether the account still
        // stands before greeting anyone as new.
        // caller-lookup: any refusal or failure only keeps the dialog shut this
        // time; signing out is decided by use-ended-session-sign-out.
        const { error: accountError } = await supabase.auth.getUser();
        if (cancelled) return;
        if (accountError) {
          setChecking(false);
          return;
        }
        const org = clipName(tidyName(row?.organization ?? ""), ORGANIZATION_MAX_LENGTH);
        const name = nameFromProvider(
          (user.user_metadata ?? {}) as Record<string, unknown>,
          row?.display_name,
        );
        // The company's identity provider sent both names: nothing to ask. A
        // save that fails falls through to the dialog, with them filled in.
        if (name.sent && !(await saveName(user.id, name.first, name.last, org))) {
          if (!cancelled) setChecking(false);
          return;
        }
        if (cancelled) return;
        setFirst(name.first);
        setLast(name.last);
        setOrganization(org);
        setOpen(true);
      }
      setChecking(false);
    })();
    return () => {
      cancelled = true;
    };
    // Keyed to the user's id: the user object is replaced on every token refresh, and the check is
    // once per user.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const pending = checking || open;
  useEffect(() => {
    onPendingChange(pending);
  }, [pending, onPendingChange]);

  async function handleSave(e?: React.FormEvent) {
    e?.preventDefault();
    if (!user || saving) return;
    setTried(true);
    const wrong = firstProblem ? firstRef : lastProblem ? lastRef : orgProblem ? orgRef : null;
    if (wrong) {
      wrong.current?.focus();
      return;
    }
    const f = tidyName(first);
    const l = tidyName(last);
    const org = tidyName(organization);
    setSaving(true);
    try {
      const error = await saveName(user.id, f, l, org);
      if (error) throw error;
      toast.success("Your profile is set up.");
      setOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  if (checking || !user) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        /* not dismissible until saved */ if (!saving && v) setOpen(true);
      }}
    >
      <DialogContent
        className="sm:max-w-md [&>button.absolute]:hidden"
        onPointerDownOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" /> Welcome to AgentSwarms
          </DialogTitle>
          <DialogDescription>
            Tell us your name so the app can address you properly — it appears in your dashboard,
            the user list, and the audit log beside anything you do.
          </DialogDescription>
        </DialogHeader>

        <form className="space-y-4 pt-2" onSubmit={handleSave} noValidate>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="ob-first">First name *</Label>
              <Input
                id="ob-first"
                ref={firstRef}
                autoFocus
                autoComplete="given-name"
                maxLength={PERSON_NAME_MAX_LENGTH}
                value={first}
                onChange={(e) => setFirst(e.target.value)}
                onBlur={() => setFirst(tidyName(first))}
                aria-invalid={tried && !!firstProblem}
                aria-describedby={tried && firstProblem ? "ob-first-error" : undefined}
                placeholder="Ada"
              />
              {tried && firstProblem && <FieldError id="ob-first-error">{firstProblem}</FieldError>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ob-last">Last name *</Label>
              <Input
                id="ob-last"
                ref={lastRef}
                autoComplete="family-name"
                maxLength={PERSON_NAME_MAX_LENGTH}
                value={last}
                onChange={(e) => setLast(e.target.value)}
                onBlur={() => setLast(tidyName(last))}
                aria-invalid={tried && !!lastProblem}
                aria-describedby={tried && lastProblem ? "ob-last-error" : undefined}
                placeholder="Lovelace"
              />
              {tried && lastProblem && <FieldError id="ob-last-error">{lastProblem}</FieldError>}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ob-org">Organization (optional)</Label>
            <Input
              id="ob-org"
              ref={orgRef}
              autoComplete="organization"
              maxLength={ORGANIZATION_MAX_LENGTH}
              value={organization}
              onChange={(e) => setOrganization(e.target.value)}
              onBlur={() => setOrganization(tidyName(organization))}
              aria-invalid={tried && !!orgProblem}
              aria-describedby={tried && orgProblem ? "ob-org-error" : undefined}
              placeholder="Acme Inc."
            />
            {tried && orgProblem && <FieldError id="ob-org-error">{orgProblem}</FieldError>}
          </div>
          <p className="text-xs text-muted-foreground">
            You can change this any time under <span className="font-medium">Account</span>.
          </p>
          <Button type="submit" className="w-full" disabled={saving}>
            {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            Continue
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Save the name, and tell the rest of the app. Returns the error, or null. */
async function saveName(userId: string, first: string, last: string, org: string) {
  const display = `${first} ${last}`;
  const payload = {
    user_id: userId,
    first_name: first,
    last_name: last,
    display_name: display,
    organization: org || null,
  } as Record<string, unknown>;
  const { error } = await supabase
    .from("profiles")
    .upsert(payload as never, { onConflict: "user_id" });
  // The account menu shows the new name now, not the email's first part.
  if (!error) profileSaved(userId, { display_name: display });
  return error;
}

function FieldError({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} role="alert" className="text-xs text-destructive">
      {children}
    </p>
  );
}
