// Your own profile, name and picture, for every place in the app that shows
// you (today the account menu at the bottom of the sidebar). Read once per
// tab, whichever asks first, so every avatar shows the same name and picture.
//
// CHANGES SHOW AT ONCE. The account menu read the profile on its own, once,
// so a new name or picture saved in Settings showed only after a reload. When Settings (or first-run setup) saves your name or
// picture it calls profileSaved(), and every avatar in the tab updates without
// a reload. The copy is kept in localStorage, so other open tabs of this
// browser update too (the storage event), and the next page opens with your
// letter instead of the email's until the read comes back. It is removed when
// you sign out.
import { useEffect, useSyncExternalStore } from "react";

import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { type ProfileLite, profileDisplayName, profileInitial } from "@/lib/profileName";

export const PROFILE_CACHE_KEY = "agentswarms:profile.v1";

type Snapshot = {
  uid: string;
  profile: ProfileLite | null;
  /** Read from the server (or just saved), not only the browser's copy. */
  loaded: boolean;
};

let snapshot: Snapshot | null = null;
/** The user whose profile is being read now, so two callers share one read. */
let reading: string | null = null;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readCopy(uid: string): ProfileLite | null {
  try {
    const raw = storage()?.getItem(PROFILE_CACHE_KEY);
    const v = raw ? (JSON.parse(raw) as Record<string, unknown> | null) : null;
    if (!v || v.uid !== uid) return null;
    return {
      display_name: typeof v.display_name === "string" ? v.display_name : null,
      avatar_url: typeof v.avatar_url === "string" ? v.avatar_url : null,
    };
  } catch {
    return null;
  }
}

function emit() {
  for (const listener of listeners) listener();
}

function set(next: Snapshot) {
  snapshot = next;
  if (next.loaded) {
    const copy = JSON.stringify({
      uid: next.uid,
      display_name: next.profile?.display_name ?? null,
      avatar_url: next.profile?.avatar_url ?? null,
    });
    try {
      // Only when it changed: every write is an event in every other tab.
      if (storage()?.getItem(PROFILE_CACHE_KEY) !== copy) {
        storage()?.setItem(PROFILE_CACHE_KEY, copy);
      }
    } catch {
      /* private mode: this tab still updates */
    }
  }
  emit();
}

async function read(uid: string) {
  reading = uid;
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("display_name, avatar_url")
      .eq("user_id", uid)
      .maybeSingle();
    // Someone else signed in while this was out: the answer is not theirs.
    // And a failed read keeps what is shown; the next page asks again.
    if (error || snapshot?.uid !== uid) return;
    set({ uid, profile: (data as ProfileLite | null) ?? null, loaded: true });
  } catch {
    /* offline: keep what is shown */
  } finally {
    if (reading === uid) reading = null;
  }
}

/** Read the profile of `uid`, once per tab: a second caller shares the first read. */
function ensure(uid: string) {
  if (snapshot?.uid === uid && (snapshot.loaded || reading === uid)) return;
  if (snapshot?.uid !== uid) set({ uid, profile: readCopy(uid), loaded: false });
  void read(uid);
}

/** Signed out: forget the profile, here and in the browser's copy. */
function forget() {
  if (snapshot === null && !storage()?.getItem(PROFILE_CACHE_KEY)) return;
  snapshot = null;
  try {
    storage()?.removeItem(PROFILE_CACHE_KEY);
  } catch {
    /* nothing kept */
  }
  emit();
}

/** Another tab saved or read the profile: show what it wrote. */
function onStorage(event: Pick<StorageEvent, "key">) {
  if (event.key !== PROFILE_CACHE_KEY || !snapshot) return;
  const copy = readCopy(snapshot.uid);
  if (!copy) return;
  snapshot = { uid: snapshot.uid, profile: copy, loaded: true };
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

/**
 * Your profile was just saved: every avatar in this tab shows it now, and the
 * browser's copy carries it to your other tabs.
 */
export function profileSaved(uid: string, saved: Partial<ProfileLite>) {
  const before = snapshot?.uid === uid ? snapshot.profile : readCopy(uid);
  set({
    uid,
    profile: { display_name: null, avatar_url: null, ...before, ...saved },
    loaded: true,
  });
}

/** The store itself, for tests. */
export const profileStore = {
  ensure,
  forget,
  onStorage,
  subscribe,
  get: () => snapshot,
  reset: () => {
    snapshot = null;
    reading = null;
    listeners.clear();
  },
};

/** You, as every avatar shows you: name, its first letter, and picture. */
export function useProfile() {
  const { user, loading } = useAuth();
  const uid = user?.id ?? null;
  const snap = useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => null,
  );
  // Keyed on the id, not on the user object: useAuth hands out a new object
  // on every auth event (R220), and it is still the same profile.
  useEffect(() => {
    if (uid) ensure(uid);
    else if (!loading) forget();
  }, [uid, loading]);
  const profile = uid && snap?.uid === uid ? snap.profile : null;
  const displayName = profileDisplayName(profile, user?.email);
  return {
    user,
    displayName,
    initial: profileInitial(displayName),
    avatarUrl: profile?.avatar_url ?? null,
  };
}
