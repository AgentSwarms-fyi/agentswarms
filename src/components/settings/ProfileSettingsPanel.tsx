import { useEffect, useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { profileSaved } from "@/hooks/use-profile";
import {
  ORGANIZATION_MAX_LENGTH,
  PERSON_NAME_MAX_LENGTH,
  organizationProblem,
  personNameProblem,
  tidyName,
} from "@/lib/personName";
import {
  AVATAR_EXTENSION,
  BIO_MAX_LENGTH,
  DISPLAY_NAME_MAX_LENGTH,
  JOB_TITLE_MAX_LENGTH,
  bioProblem,
  composedDisplayName,
  displayNameProblem,
  jobTitleProblem,
  ownAvatarPath,
  tidyText,
} from "@/lib/profileFields";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { CharCount } from "@/components/ui/char-count";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Separator } from "@/components/ui/separator";
import { Upload, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";

/** What the avatars bucket accepts. No SVG: it can carry script, and avatars are public. */
const AVATAR_TYPES = Object.keys(AVATAR_EXTENSION);

export type ProfileRow = {
  id?: string;
  user_id: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_url: string | null;
  role: string | null;
  designation: string | null;
  organization: string | null;
  bio: string | null;
};

/** The fields the profile form saves; the avatar saves on its own. */
function profileForm(p: ProfileRow): string {
  return JSON.stringify([
    p.first_name ?? "",
    p.last_name ?? "",
    p.display_name ?? "",
    p.role ?? "",
    p.designation ?? "",
    p.organization ?? "",
    p.bio ?? "",
  ]);
}

/**
 * The public-profile editor — avatar, name, role, org, bio. Shared between
 * the full /account page and the quick Settings dialog's Profile tab so
 * there is exactly one place this logic can drift, not two copies that
 * quietly disagree.
 *
 * `goneRef`: set by a page that deletes the account, so the way out does not
 * ask about this form's unsaved edits.
 */
export function ProfileSettingsPanel({ goneRef }: { goneRef?: { current: boolean } } = {}) {
  const { user } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileSaving, setProfileSaving] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  // Why the profile could not be read. The form is not offered then: it
  // would open blank, and Save would write the blanks over the stored
  // profile (R282).
  const [profileError, setProfileError] = useState<string | null>(null);
  // The form as loaded or last saved, so the page can tell what is unsaved
  // (R282, sweep 8).
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const unsaved = profile !== null && savedAs !== null && profileForm(profile) !== savedAs;
  // Whether the display name follows the first and last name. Saving put
  // "first last" over whatever was typed in it, so it could not be changed;
  // now it follows the name until the person types their own, and follows
  // again if they empty it.
  const [followsName, setFollowsName] = useState(true);

  useEffect(() => {
    if (!user) return;
    void loadProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  async function loadProfile() {
    if (!user) return;
    setProfileLoading(true);
    setProfileError(null);
    const { data, error } = await supabase
      .from("profiles")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) {
      setProfileError(error.message);
      setProfileLoading(false);
      return;
    }
    // No row is a profile not yet saved, which starts from the email.
    const loaded: ProfileRow = data
      ? (data as unknown as ProfileRow)
      : {
          user_id: user.id,
          display_name: user.email ?? "",
          first_name: null,
          last_name: null,
          avatar_url: null,
          role: null,
          designation: null,
          organization: null,
          bio: null,
        };
    setProfile(loaded);
    setSavedAs(profileForm(loaded));
    const shown = tidyName(loaded.display_name ?? "");
    setFollowsName(
      !shown ||
        shown === composedDisplayName(loaded.first_name ?? "", loaded.last_name ?? "") ||
        shown === user.email,
    );
    setProfileLoading(false);
  }

  /** A first or last name typed: the display name follows it unless it is the person's own. */
  function setName(field: "first_name" | "last_name", value: string) {
    if (!profile) return;
    const next = { ...profile, [field]: value };
    if (followsName)
      next.display_name = composedDisplayName(next.first_name ?? "", next.last_name ?? "");
    setProfile(next);
  }

  async function saveProfile() {
    if (!user || !profile) return;
    // The same rules as the welcome dialog: a name the dialog would refuse
    // cannot be saved here instead (personName.ts).
    const problem =
      personNameProblem(profile.first_name ?? "", "first name") ??
      personNameProblem(profile.last_name ?? "", "last name") ??
      displayNameProblem(profile.display_name ?? "") ??
      jobTitleProblem(profile.role ?? "", "current role") ??
      jobTitleProblem(profile.designation ?? "", "designation") ??
      organizationProblem(profile.organization ?? "") ??
      bioProblem(profile.bio ?? "");
    if (problem) {
      toast.error(problem);
      return;
    }
    setProfileSaving(true);
    try {
      const first = tidyName(profile.first_name ?? "");
      const last = tidyName(profile.last_name ?? "");
      // The person's own display name, or else their name (followsName).
      const display =
        tidyName(profile.display_name ?? "") || composedDisplayName(first, last) || null;
      const payload = {
        user_id: user.id,
        first_name: first || null,
        last_name: last || null,
        display_name: display,
        role: tidyName(profile.role ?? "") || null,
        designation: tidyName(profile.designation ?? "") || null,
        organization: tidyName(profile.organization ?? "") || null,
        bio: tidyText(profile.bio ?? "") || null,
        avatar_url: profile.avatar_url ?? null,
      } as Record<string, unknown>;
      const { error } = await supabase
        .from("profiles")
        .upsert(payload as never, { onConflict: "user_id" });
      if (error) throw error;
      // The form shows what was stored, and records it as saved; an edit
      // typed while the save was out stays on screen, unsaved.
      const stored: ProfileRow = { ...profile, ...(payload as Partial<ProfileRow>) };
      const sentForm = profileForm(profile);
      setProfile((p) => (p && profileForm(p) === sentForm ? stored : p));
      setSavedAs(profileForm(stored));
      // Every avatar showing you (the app's account menu, the home page's)
      // takes the new name and picture now, in this tab and your others.
      profileSaved(user.id, { display_name: display, avatar_url: profile.avatar_url ?? null });
      toast.success("Profile updated");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save profile");
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleAvatarChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    if (!AVATAR_TYPES.includes(file.type)) {
      toast.error("Please choose a PNG, JPEG, WebP or GIF image");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Image must be under 5 MB");
      return;
    }
    setAvatarUploading(true);
    const previous = ownAvatarPath(profile?.avatar_url, user.id);
    try {
      const path = `${user.id}/avatar-${Date.now()}.${AVATAR_EXTENSION[file.type]}`;
      const { error: upErr } = await supabase.storage
        .from("avatars")
        .upload(path, file, { upsert: true, contentType: file.type });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from("avatars").getPublicUrl(path);
      const publicUrl = pub.publicUrl;

      const { error: updErr } = await supabase
        .from("profiles")
        .upsert({ user_id: user.id, avatar_url: publicUrl } as never, { onConflict: "user_id" });
      if (updErr) throw updErr;

      setProfile((p) => (p ? { ...p, avatar_url: publicUrl } : p));
      profileSaved(user.id, { avatar_url: publicUrl });
      toast.success("Profile picture updated");
      // The old picture stayed public at its address, and every change left
      // one more behind. Deleted once the profile no longer points at it.
      if (previous && previous !== path) await deleteAvatarFile(previous);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setAvatarUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  /** Deletes one of this person's picture files; says so if it stays. */
  async function deleteAvatarFile(path: string) {
    const { error } = await supabase.storage.from("avatars").remove([path]);
    if (error) toast.warning(`The old picture file could not be deleted: ${error.message}`);
  }

  async function handleAvatarRemove() {
    if (!user || !profile?.avatar_url) return;
    setAvatarUploading(true);
    const file = ownAvatarPath(profile.avatar_url, user.id);
    try {
      const { error } = await supabase
        .from("profiles")
        .upsert({ user_id: user.id, avatar_url: null } as never, { onConflict: "user_id" });
      if (error) throw error;
      setProfile((p) => (p ? { ...p, avatar_url: null } : p));
      profileSaved(user.id, { avatar_url: null });
      toast.success("Profile picture removed");
      // "Remove" only cleared the link: the picture stayed public at its
      // address. The file goes too, once the profile no longer shows it.
      if (file) await deleteAvatarFile(file);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to remove");
    } finally {
      setAvatarUploading(false);
    }
  }

  const initials = (profile?.display_name || user?.email || "?")
    .split(/\s+/)
    .map((s) => s[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  // FOUND IN R282: the profile form kept no record of what was saved, so a
  // link or a closed tab left its edits behind without a word.
  useBlocker({
    shouldBlockFn: async () =>
      !goneRef?.current &&
      !(await confirmAsk({
        title: "Discard the changes to your profile?",
        body: "They are not saved. Leaving the page drops them.",
        actionLabel: "Discard changes",
      })),
    enableBeforeUnload: unsaved,
    disabled: !unsaved,
  });

  if (profileError !== null) {
    return (
      <div className="space-y-2 text-sm" data-testid="profile-load-error">
        <p className="text-destructive">Your profile could not be read: {profileError}</p>
        <Button size="sm" variant="outline" onClick={() => void loadProfile()}>
          Try again
        </Button>
      </div>
    );
  }

  if (profileLoading || !profile) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading profile…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Avatar */}
      <div className="flex items-center gap-4">
        <Avatar className="h-20 w-20 border border-border">
          {profile.avatar_url ? <AvatarImage src={profile.avatar_url} alt="Profile" /> : null}
          <AvatarFallback className="text-lg">{initials}</AvatarFallback>
        </Avatar>
        <div className="space-y-2">
          <input
            ref={fileInputRef}
            type="file"
            accept={AVATAR_TYPES.join(",")}
            className="hidden"
            onChange={handleAvatarChange}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={avatarUploading}
              onClick={() => fileInputRef.current?.click()}
            >
              {avatarUploading ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="mr-1.5 h-3.5 w-3.5" />
              )}
              {profile.avatar_url ? "Change picture" : "Upload picture"}
            </Button>
            {profile.avatar_url && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={avatarUploading}
                onClick={handleAvatarRemove}
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Remove
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">PNG, JPEG, WebP or GIF, up to 5 MB.</p>
        </div>
      </div>

      <Separator />

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="first-name">
            First name <span className="text-destructive">*</span>
          </Label>
          <Input
            id="first-name"
            autoComplete="given-name"
            maxLength={PERSON_NAME_MAX_LENGTH}
            value={profile.first_name ?? ""}
            onChange={(e) => setName("first_name", e.target.value)}
            placeholder="Ada"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="last-name">
            Last name <span className="text-destructive">*</span>
          </Label>
          <Input
            id="last-name"
            autoComplete="family-name"
            maxLength={PERSON_NAME_MAX_LENGTH}
            value={profile.last_name ?? ""}
            onChange={(e) => setName("last_name", e.target.value)}
            placeholder="Lovelace"
          />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="display-name">
            Display name{" "}
            <span className="text-xs font-normal text-muted-foreground">
              (your first and last name unless you change it; shown in the sidebar and user list)
            </span>
          </Label>
          <Input
            id="display-name"
            maxLength={DISPLAY_NAME_MAX_LENGTH}
            value={profile.display_name ?? ""}
            onChange={(e) => {
              const typed = e.target.value;
              setFollowsName(
                !tidyName(typed) ||
                  tidyName(typed) ===
                    composedDisplayName(profile.first_name ?? "", profile.last_name ?? ""),
              );
              setProfile({ ...profile, display_name: typed });
            }}
            placeholder={
              composedDisplayName(profile.first_name ?? "", profile.last_name ?? "") || "Your name"
            }
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="role">Current role</Label>
          <Input
            id="role"
            autoComplete="organization-title"
            maxLength={JOB_TITLE_MAX_LENGTH}
            value={profile.role ?? ""}
            onChange={(e) => setProfile({ ...profile, role: e.target.value })}
            placeholder="e.g. AI Engineer"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="designation">Designation</Label>
          <Input
            id="designation"
            maxLength={JOB_TITLE_MAX_LENGTH}
            value={profile.designation ?? ""}
            onChange={(e) => setProfile({ ...profile, designation: e.target.value })}
            placeholder="e.g. Senior Staff"
          />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="organization">Organization</Label>
          <Input
            id="organization"
            autoComplete="organization"
            maxLength={ORGANIZATION_MAX_LENGTH}
            value={profile.organization ?? ""}
            onChange={(e) => setProfile({ ...profile, organization: e.target.value })}
            placeholder="e.g. Acme Inc."
          />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="bio">Short bio</Label>
          <Textarea
            id="bio"
            rows={3}
            maxLength={BIO_MAX_LENGTH}
            value={profile.bio ?? ""}
            onChange={(e) => setProfile({ ...profile, bio: e.target.value })}
            placeholder="A short bio for your profile."
          />
          <CharCount value={profile.bio ?? ""} max={BIO_MAX_LENGTH} />
        </div>
      </div>

      <div className="flex items-center justify-end gap-3">
        {unsaved && (
          <span
            className="text-xs text-amber-600 dark:text-amber-400"
            data-testid="profile-unsaved"
          >
            Unsaved changes
          </span>
        )}
        <Button onClick={saveProfile} disabled={profileSaving}>
          {profileSaving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
          Save profile
        </Button>
      </div>
    </div>
  );
}
