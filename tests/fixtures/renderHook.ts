// Runs one hook in the real React, with no browser and no package for one.
//
// React DOM needs a container to render into, and a component that draws
// nothing asks very little of it: this page has events and that is all. For
// what a component draws, use renderToStaticMarkup.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";

class Page extends EventTarget {
  nodeType = 9;
  visibilityState = "visible";
  activeElement = null;
  defaultView: unknown = null;
}

const mounted = new Set<() => void>();

/** End what is still mounted, then take the page away: React works on after a test. */
export function closePage(): void {
  for (const unmount of mounted) unmount();
  vi.unstubAllGlobals();
}

/** Stand in for `window` and `document`, until closePage(). */
export function stubPage(): { window: EventTarget; document: EventTarget } {
  const document = new Page();
  const window = Object.assign(new EventTarget(), {
    document,
    event: undefined,
    HTMLIFrameElement: class {}, // React asks whether the focus is in one
  });
  document.defaultView = window;
  const kept = new Map<string, string>();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
    clear: () => kept.clear(),
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { window, document };
}

/** Leave the tab, or come back to it. */
export function showPage(shown: boolean): void {
  const page = document as unknown as Page;
  page.visibilityState = shown ? "visible" : "hidden";
  act(() => void page.dispatchEvent(new Event("visibilitychange")));
}

export function renderHook<T>(hook: () => T): { result: { current: T }; unmount: () => void } {
  const result = {} as { current: T };
  const Host = () => {
    result.current = hook();
    return null;
  };
  const container = Object.assign(new EventTarget(), {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    ownerDocument: document,
    textContent: "",
  });
  const root = createRoot(container as unknown as Element);
  act(() => root.render(createElement(Host)));
  const unmount = () => {
    mounted.delete(unmount);
    act(() => root.unmount());
  };
  mounted.add(unmount);
  return { result, unmount };
}
