// The keyboard shortcuts list opens by itself once, on the first visit.
//
// Since #77 it opened on every fresh load until "Don't show this again" was
// ticked, taking the keyboard from whatever page had just opened: reloading
// the Account page after closing it with Escape opened it again, and keys
// typed into the profile form went to the list instead. "?" still opens it
// any time.
//
// On a first sign-in it opened together with the welcome box that asks for a
// name, and lay behind it. The hook now waits for that box. It runs here under
// a small stand-in for React's hooks (as in useRacePlayback.test.ts): state
// kept per call, effects run again only when their dependencies changed.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  effects: [] as (() => void)[],
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState<T>(initial: T) {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = initial;
    return [hooks.slots[i] as T, (v: T) => void (hooks.slots[i] = v)] as const;
  },
  useRef<T>(initial: T) {
    const i = hooks.cursor++;
    return (hooks.slots[i] ??= { current: initial }) as { current: T };
  },
  useEffect(effect: () => void, deps: unknown[]) {
    const i = hooks.cursor++;
    const prev = hooks.slots[i] as unknown[] | undefined;
    if (prev && deps.every((d, k) => Object.is(d, prev[k]))) return;
    hooks.slots[i] = deps;
    hooks.effects.push(effect);
  },
}));

const navigate = vi.hoisted(() => () => {});
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));

const { SHORTCUTS_SEEN_KEY, firstVisitShowsShortcuts } = await import("@/lib/shortcuts");
const { useGlobalShortcuts } = await import("@/hooks/use-global-shortcuts");

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    items,
  };
}

describe("the shortcuts list on its own", () => {
  it("opens on the first visit, and not on the next", () => {
    const storage = memoryStorage();
    expect(firstVisitShowsShortcuts(storage)).toBe(true);
    expect(storage.items.get(SHORTCUTS_SEEN_KEY)).toBe("true");
    expect(firstVisitShowsShortcuts(storage)).toBe(false);
    expect(firstVisitShowsShortcuts(storage)).toBe(false);
  });

  it("stays closed for whoever ticked the old Don't show this again", () => {
    expect(SHORTCUTS_SEEN_KEY).toBe("agentswarms.shortcuts-help.dismissed");
    expect(firstVisitShowsShortcuts(memoryStorage({ [SHORTCUTS_SEEN_KEY]: "true" }))).toBe(false);
  });

  it("stays closed when storage cannot keep 'once'", () => {
    expect(firstVisitShowsShortcuts(null)).toBe(false);
    const throwing = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {},
    };
    expect(firstVisitShowsShortcuts(throwing)).toBe(false);
    const readOnly = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(firstVisitShowsShortcuts(readOnly)).toBe(false);
  });
});

describe("on a first sign-in, beside the welcome box", () => {
  let storage: ReturnType<typeof memoryStorage>;

  /** A new page load: the browser's storage stays, the page's state does not. */
  function load() {
    hooks.slots.length = 0;
  }

  /** What AppLayout does with the hook. */
  function Layout({ welcomePending }: { welcomePending: boolean }) {
    hooks.cursor = 0;
    return useGlobalShortcuts({ welcomePending }).helpOpen;
  }

  /** Render, run the effects, and say whether the list is open after them. */
  function listOpen(welcomePending: boolean) {
    Layout({ welcomePending });
    for (const effect of hooks.effects.splice(0)) effect();
    return Layout({ welcomePending });
  }

  beforeEach(() => {
    storage = memoryStorage();
    vi.stubGlobal("window", {
      localStorage: storage,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    load();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("waits for the welcome box, then opens once the name is saved", () => {
    expect(listOpen(true)).toBe(false); // the profile is being read
    expect(listOpen(true)).toBe(false); // the box is up
    expect(storage.items.has(SHORTCUTS_SEEN_KEY)).toBe(false);
    expect(listOpen(false)).toBe(true);
    expect(storage.items.get(SHORTCUTS_SEEN_KEY)).toBe("true");
  });

  it("is still owed on the next visit when the tab closed at the welcome box", () => {
    expect(listOpen(true)).toBe(false);
    load();
    expect(listOpen(true)).toBe(false);
    expect(listOpen(false)).toBe(true);
    load();
    expect(listOpen(true)).toBe(false);
    expect(listOpen(false)).toBe(false);
  });
});

describe("the wiring", () => {
  const hook = readFileSync("src/hooks/use-global-shortcuts.ts", "utf8");
  const dialog = readFileSync("src/components/ShortcutsHelpDialog.tsx", "utf8");
  const layout = readFileSync("src/components/AppLayout.tsx", "utf8");
  const welcome = readFileSync("src/components/OnboardingDialog.tsx", "utf8");

  it("opens it on mount only when this is the first visit", () => {
    expect(hook).toContain("if (firstVisitShowsShortcuts(storage)) setHelpOpen(true);");
    expect(hook.match(/setHelpOpen\(true\)/g)).toHaveLength(2); // that, and "?"
  });

  it("the layout holds it from the start, until the welcome box says it is done", () => {
    expect(layout).toContain("const [welcomePending, setWelcomePending] = useState(true);");
    expect(layout).toContain("useGlobalShortcuts({ welcomePending })");
    expect(layout).toContain("<OnboardingDialog onPendingChange={setWelcomePending} />");
    // Not done while the profile is still being read, nor while the box is up.
    expect(welcome).toContain("const [checking, setChecking] = useState(true);");
    expect(welcome).toContain("const pending = checking || open;");
    expect(welcome).toContain("onPendingChange(pending);");
  });

  it("has no Don't show this again left to tick", () => {
    expect(dialog).not.toContain("Don't show this again");
    expect(dialog).not.toContain("onNeverShowAgain");
    expect(layout).not.toContain("onNeverShowAgain");
  });
});
