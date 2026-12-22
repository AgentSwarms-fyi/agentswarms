// The Swarms gallery can be reached with Settings → Layout → "Default Swarms
// view" set to "Last opened", and "Last opened" returns to a swarm that is
// still there.
//
// FOUND FROM THE UI. Every visit to the Swarms page landed on
// /swarms?swarm=<id>&view=canvas. "Last opened" sent a bare /swarms to the last
// swarm's canvas, and the canvas's own "Gallery" button went to a bare /swarms
// too, so the same rule sent the reader straight back: the gallery could not
// be reached. The bookmark was written only from the address and never
// cleared, so a swarm moved to the trash was opened again on every visit.
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<typeof import("@tanstack/react-router")>()),
  createFileRoute: () => (options: unknown) => ({ options, useSearch: () => ({}) }),
}));

import {
  forgetLastSwarm,
  LAST_SWARM_ID_KEY,
  lastOpenedRedirect,
  readLastSwarm,
  rememberLastSwarm,
} from "@/lib/swarmLanding";

const A = "764af01b-e979-4cfd-bb07-39d303a29ffc";
const B = "00000000-0000-4000-8000-0000000000bb";

/** A browser's localStorage, or one that refuses every call. */
function storage(refuse = false) {
  const items = new Map<string, string>();
  const no = () => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  };
  return {
    items,
    getItem: refuse ? no : (k: string) => items.get(k) ?? null,
    setItem: refuse ? no : (k: string, v: string) => void items.set(k, v),
    removeItem: refuse ? no : (k: string) => void items.delete(k),
  };
}

let store: ReturnType<typeof storage>;
beforeEach(() => {
  store = storage();
  vi.stubGlobal("window", { localStorage: store });
});
afterEach(() => vi.unstubAllGlobals());

describe("lastOpenedRedirect", () => {
  const bare = {
    showCanvas: false,
    startNew: false,
    gallery: false,
    defaultSwarmView: "last-opened" as const,
    lastId: A,
  };

  it("opens the last swarm on a bare visit, under 'Last opened'", () => {
    expect(lastOpenedRedirect(bare)).toBe(A);
  });

  it("shows the gallery when the gallery is asked for by name", () => {
    expect(lastOpenedRedirect({ ...bare, gallery: true })).toBeNull();
  });

  it("leaves an address that already says what to show", () => {
    expect(lastOpenedRedirect({ ...bare, showCanvas: true })).toBeNull();
    expect(lastOpenedRedirect({ ...bare, startNew: true })).toBeNull();
  });

  it("does nothing under 'Gallery', or with nothing bookmarked", () => {
    expect(lastOpenedRedirect({ ...bare, defaultSwarmView: "gallery" })).toBeNull();
    expect(lastOpenedRedirect({ ...bare, lastId: null })).toBeNull();
    expect(lastOpenedRedirect({ ...bare, lastId: "" })).toBeNull();
  });
});

describe("the bookmark", () => {
  it("remembers the swarm open on the canvas", () => {
    rememberLastSwarm(A);
    expect(store.items.get(LAST_SWARM_ID_KEY)).toBe(A);
    expect(readLastSwarm()).toBe(A);
    rememberLastSwarm(B);
    expect(readLastSwarm()).toBe(B);
  });

  it("forgets a swarm moved to the trash only when it is the one bookmarked", () => {
    rememberLastSwarm(A);
    forgetLastSwarm(B);
    expect(readLastSwarm()).toBe(A);
    forgetLastSwarm(A);
    expect(readLastSwarm()).toBeNull();
    expect(store.items.has(LAST_SWARM_ID_KEY)).toBe(false);
  });

  it("with storage turned off: nothing bookmarked, and nothing thrown", () => {
    vi.stubGlobal("window", { localStorage: storage(true) });
    expect(readLastSwarm()).toBeNull();
    expect(() => rememberLastSwarm(A)).not.toThrow();
    expect(() => forgetLastSwarm(A)).not.toThrow();
  });
});

describe("the Swarms page address", () => {
  // The page brings most of the app with it: loaded here, so that the first
  // test's time limit does not pay for it.
  beforeAll(async () => {
    await import("@/routes/_authenticated/swarms");
  });

  it("reads the gallery by name, and a swarm or template still wins", async () => {
    const { Route } = await import("@/routes/_authenticated/swarms");
    const read = (
      Route as unknown as {
        options: { validateSearch: (s: Record<string, unknown>) => Record<string, unknown> };
      }
    ).options.validateSearch;
    expect(read({ view: "gallery" })).toEqual({ view: "gallery" });
    expect(read({ view: "canvas" })).toEqual({ view: "canvas" });
    expect(read({ view: "something" })).toEqual({});
    expect(read({})).toEqual({});
    expect(read({ swarm: A, view: "gallery" })).toEqual({ swarm: A, view: "gallery" });
  });

  it("the Gallery button's address is shown, not sent back to the canvas", async () => {
    const { Route } = await import("@/routes/_authenticated/swarms");
    const read = (
      Route as unknown as {
        options: { validateSearch: (s: Record<string, unknown>) => { view?: string } };
      }
    ).options.validateSearch;
    rememberLastSwarm(A);
    // The address goToGallery sends (undefined keys drop out of a URL).
    const search = read({ view: "gallery" });
    expect(
      lastOpenedRedirect({
        showCanvas: false,
        startNew: false,
        gallery: search.view === "gallery",
        defaultSwarmView: "last-opened",
        lastId: readLastSwarm(),
      }),
    ).toBeNull();
  });
});

describe("the page, the canvas and the gallery", () => {
  const page = readFileSync("src/routes/_authenticated/swarms.tsx", "utf8");
  const gallery = readFileSync("src/components/swarms/SwarmGallery.tsx", "utf8");
  const slice = (src: string, from: string, to: string) =>
    src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));

  it("the Gallery button asks for the gallery by name", () => {
    const go = slice(page, "const goToGallery = () => {", "};");
    expect(go).toContain('search: { template: undefined, swarm: undefined, view: "gallery" },');
    expect(go).not.toContain("view: undefined");
  });

  it("the redirect leaves the gallery alone, and follows what the address asks", () => {
    expect(page).toContain('const showGallery = view === "gallery" && !template && !swarm;');
    const effect = slice(page, "const lastId = lastOpenedRedirect({", "const goToGallery");
    expect(effect).toContain("gallery: showGallery,");
    expect(effect).toContain("lastId: readLastSwarm(),");
    expect(effect).toContain(
      "}, [showCanvas, startNew, showGallery, defaultSwarmView, navigate]);",
    );
  });

  it("bookmarks what the canvas has open, not what the address asked for", () => {
    expect(page).toMatch(
      /useEffect\(\(\) => \{\s*if \(swarmId\) rememberLastSwarm\(swarmId\);\s*\}, \[swarmId\]\);/,
    );
    expect(page).not.toContain("window.localStorage.setItem(LAST_SWARM_ID_KEY, swarm)");
    expect(page).not.toContain('const LAST_SWARM_ID_KEY = "agentswarms.lastSwarmId";');
  });

  it("a swarm moved to the trash leaves the bookmark, from the canvas and the gallery", () => {
    const canvas = slice(page, "const performDeleteSwarm = async () => {", "const remaining =");
    expect(canvas).toContain("if (!r.ok) {");
    expect(canvas.indexOf("forgetLastSwarm(trashed.id);")).toBeGreaterThan(
      canvas.indexOf("if (!r.ok) {"),
    );
    const del = slice(gallery, "async function handleDelete(", "function openSwarm(");
    expect(del.indexOf("forgetLastSwarm(id);")).toBeGreaterThan(del.indexOf("if (!r.ok) return;"));
  });
});
