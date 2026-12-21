// One profile for every avatar that shows you, and no second one on the home page.
//
// FOUND FROM THE UI: signed in as "Nitesh Kumar" (theniteshdev@…), the home
// page's avatar said T and the app's account menu said N. The home page used
// the email's first letter and never read the profile. It no longer has an
// account menu: signed in, the way in is "Open dashboard", and your account is
// at the bottom of the app's sidebar.
//
// That menu read the profile on its own, once, so a new name or picture saved
// in Settings showed only after a reload. It now reads one store
// (src/hooks/use-profile.ts): one read per tab, and a save shows at once, in
// this tab and the browser's other tabs.
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  reads: [] as string[],
  answer: { data: { display_name: "Nitesh Kumar", avatar_url: null }, error: null } as {
    data: unknown;
    error: unknown;
  },
  gate: null as Promise<void> | null,
  /** Per person, when a test needs their reads to come back in a set order. */
  perUid: {} as Record<string, { answer: { data: unknown; error: unknown }; gate: Promise<void> }>,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => {
      let who = "";
      const q = {
        select: () => q,
        eq: (_col: string, uid: string) => {
          h.reads.push(uid);
          who = uid;
          return q;
        },
        maybeSingle: async () => {
          const mine = h.perUid[who];
          if (mine) {
            await mine.gate;
            return mine.answer;
          }
          if (h.gate) await h.gate;
          return h.answer;
        },
      };
      return q;
    },
  },
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: null, loading: false }) }));

import { PROFILE_CACHE_KEY, profileSaved, profileStore } from "@/hooks/use-profile";
import { profileDisplayName, profileInitial } from "@/lib/profileName";

const kept = new Map<string, string>();
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  kept.clear();
  h.reads = [];
  h.answer = { data: { display_name: "Nitesh Kumar", avatar_url: null }, error: null };
  h.gate = null;
  h.perUid = {};
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => kept.set(k, String(v)),
      removeItem: (k: string) => kept.delete(k),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  profileStore.reset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the name and the letter", () => {
  it("are the profile's name and its first letter: N, not the email's T", () => {
    const email = "theniteshdev@admin.me";
    expect(profileDisplayName({ display_name: "Nitesh Kumar" }, email)).toBe("Nitesh Kumar");
    expect(profileInitial("Nitesh Kumar")).toBe("N");
    // Without a name, the email's part before the @, as before.
    expect(profileDisplayName({ display_name: null }, email)).toBe("theniteshdev");
    expect(profileInitial(profileDisplayName(null, email))).toBe("T");
  });

  it("trim, fall back, and take a whole letter in any script", () => {
    expect(profileDisplayName({ display_name: "   " }, "a@b.c")).toBe("a");
    expect(profileDisplayName(null, null)).toBe("Account");
    expect(profileInitial("  nitesh")).toBe("N");
    expect(profileInitial("नितेश")).toBe("न");
    expect(profileInitial("😀 Bot")).toBe("😀");
    expect(profileInitial("")).toBe("U");
  });
});

describe("the store", () => {
  it("reads your profile once per tab, however many avatars ask", async () => {
    profileStore.ensure("u1");
    profileStore.ensure("u1");
    await settle();
    profileStore.ensure("u1");
    expect(h.reads).toEqual(["u1"]);
    expect(profileStore.get()).toEqual({
      uid: "u1",
      profile: { display_name: "Nitesh Kumar", avatar_url: null },
      loaded: true,
    });
    // And keeps a copy, so the next page opens with N.
    expect(JSON.parse(kept.get(PROFILE_CACHE_KEY)!)).toEqual({
      uid: "u1",
      display_name: "Nitesh Kumar",
      avatar_url: null,
    });
  });

  it("opens with the browser's copy, before the read comes back", async () => {
    kept.set(
      PROFILE_CACHE_KEY,
      JSON.stringify({ uid: "u1", display_name: "Nitesh Kumar", avatar_url: "https://x/a.png" }),
    );
    let open!: () => void;
    h.gate = new Promise<void>((r) => (open = r));
    profileStore.ensure("u1");
    expect(profileStore.get()?.profile?.display_name).toBe("Nitesh Kumar");
    expect(profileStore.get()?.loaded).toBe(false);
    open();
    await settle();
    expect(profileStore.get()?.loaded).toBe(true);
  });

  it("never shows one person's copy to another", () => {
    kept.set(PROFILE_CACHE_KEY, JSON.stringify({ uid: "someone-else", display_name: "Asha" }));
    h.gate = new Promise<void>(() => {});
    profileStore.ensure("u1");
    expect(profileStore.get()?.profile).toBeNull();
  });

  it("drops an answer that comes back after a different person signed in", async () => {
    let openU1!: () => void;
    let openU2!: () => void;
    h.perUid = {
      u1: {
        answer: { data: { display_name: "Nitesh Kumar", avatar_url: null }, error: null },
        gate: new Promise<void>((r) => (openU1 = r)),
      },
      u2: {
        answer: { data: { display_name: "Asha", avatar_url: null }, error: null },
        gate: new Promise<void>((r) => (openU2 = r)),
      },
    };
    profileStore.ensure("u1");
    profileStore.ensure("u2");
    openU2();
    await settle();
    expect(profileStore.get()?.profile?.display_name).toBe("Asha");
    // u1's read comes back last: it is not Asha's profile, and is dropped.
    openU1();
    await settle();
    expect(profileStore.get()).toMatchObject({ uid: "u2", profile: { display_name: "Asha" } });
  });

  it("keeps what it shows when the read fails", async () => {
    profileSaved("u1", { display_name: "Nitesh Kumar" });
    profileStore.reset();
    kept.set(PROFILE_CACHE_KEY, JSON.stringify({ uid: "u1", display_name: "Nitesh Kumar" }));
    h.answer = { data: null, error: { message: "offline" } };
    profileStore.ensure("u1");
    await settle();
    expect(profileStore.get()?.profile?.display_name).toBe("Nitesh Kumar");
  });

  it("a save shows at once in this tab, and is written for the others", () => {
    const seen: number[] = [];
    const off = profileStore.subscribe(() => seen.push(1));
    profileStore.ensure("u1");
    profileSaved("u1", { display_name: "Nitesh K", avatar_url: "https://x/new.png" });
    expect(profileStore.get()).toMatchObject({
      profile: { display_name: "Nitesh K", avatar_url: "https://x/new.png" },
      loaded: true,
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(JSON.parse(kept.get(PROFILE_CACHE_KEY)!).display_name).toBe("Nitesh K");
    off();
  });

  it("another tab's save shows here, through the browser's storage event", () => {
    profileSaved("u1", { display_name: "Nitesh Kumar" });
    kept.set(
      PROFILE_CACHE_KEY,
      JSON.stringify({ uid: "u1", display_name: "N. Kumar", avatar_url: null }),
    );
    profileStore.onStorage({ key: "something-else" });
    expect(profileStore.get()?.profile?.display_name).toBe("Nitesh Kumar");
    profileStore.onStorage({ key: PROFILE_CACHE_KEY });
    expect(profileStore.get()?.profile?.display_name).toBe("N. Kumar");
  });

  it("signing out forgets it, here and in the browser's copy", () => {
    profileSaved("u1", { display_name: "Nitesh Kumar" });
    profileStore.forget();
    expect(profileStore.get()).toBeNull();
    expect(kept.has(PROFILE_CACHE_KEY)).toBe(false);
  });
});

describe("every avatar in the app reads it", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  const home = read("src/routes/index.tsx");
  const menu = read("src/components/UserMenu.tsx");
  const hook = read("src/hooks/use-profile.ts");

  it("the home page has no account menu; signed in, the way in is the dashboard", () => {
    expect(home).toContain("<SiteHeader over />");
    const nav = read("src/components/SiteBar.tsx");
    expect(nav).not.toContain("Account menu");
    expect(home).not.toMatch(/user\?\.email\?\.\[0\]/);
    expect(home).not.toContain("useProfile");
    // On a wide screen, the button; on a phone, the item in the menu.
    expect(nav).toMatch(
      /showAuthed \? \(\s*<Link to="\/dashboard" className="hidden sm:inline">[\s\S]*?Open dashboard/,
    );
    expect(nav).toMatch(/<Link to="\/dashboard">Open dashboard<\/Link>/);
  });

  it("the app's account menu has no read of its own any more", () => {
    expect(menu).toContain("const { user, displayName, initial, avatarUrl } = useProfile();");
    expect(menu).not.toContain("supabase");
    expect(menu).not.toContain("useEffect");
  });

  it("Settings and first-run setup tell it whenever they save a name or picture", () => {
    const settings = read("src/components/settings/ProfileSettingsPanel.tsx");
    expect(settings.match(/profileSaved\(user\.id, /g)).toHaveLength(3);
    expect(settings).toContain(
      "profileSaved(user.id, { display_name: display, avatar_url: profile.avatar_url ?? null });",
    );
    expect(settings).toContain("profileSaved(user.id, { avatar_url: publicUrl });");
    expect(settings).toContain("profileSaved(user.id, { avatar_url: null });");
    const onboarding = read("src/components/OnboardingDialog.tsx");
    expect(onboarding).toContain("profileSaved(user.id, { display_name: display });");
  });

  it("is keyed on the user's id, not the user object (R220)", () => {
    expect(hook).toMatch(/useEffect\(\(\) => \{[\s\S]*?\}, \[uid, loading\]\);/);
  });
});
