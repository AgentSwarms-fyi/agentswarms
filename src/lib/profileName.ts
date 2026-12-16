// What to call you, and the letter on your avatar, from your profile and email.
//
// One rule for every place that shows you: the profile's name when there is
// one ("Nitesh Kumar" → N), the email's first part only when there is not.

export type ProfileLite = {
  display_name: string | null;
  avatar_url: string | null;
};

/** The profile's name; without one, the part of the email before the @. */
export function profileDisplayName(
  profile: Pick<ProfileLite, "display_name"> | null | undefined,
  email: string | null | undefined,
): string {
  const name = profile?.display_name?.trim();
  if (name) return name;
  const local = email?.split("@")[0]?.trim();
  return local || "Account";
}

/** The first letter of the name, capital where the script has capitals. */
export function profileInitial(displayName: string): string {
  // Array.from, so a letter outside the basic plane is one letter, not half.
  const first = Array.from(displayName.trim())[0];
  return first ? first.toLocaleUpperCase() : "U";
}
