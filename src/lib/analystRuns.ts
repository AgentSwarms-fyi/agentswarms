// The analyses being worked out in this tab, kept outside the page.
//
// FOUND BY THE TEST TEAM (2026-12-22): somebody who opened another page while
// an analysis ran came back to nothing: no question, no steps, no sign it was
// still going. The work had gone on (nothing stops it) and its answer was
// saved, but only the page that started it knew. As swarm runs are
// (swarmRunManager.ts), it is held here, and the page shows what is held.
//
// Closing or reloading the tab does end an analysis: the browser is what works
// it out. So the tab asks before closing on one, and a question that was cut
// off that way is offered again. It is kept for this tab only and until it is
// answered, never in the browser's lasting storage.
import { useSyncExternalStore } from "react";

import type { AnalystTurn } from "@/lib/aiAnalyst";

export type AnalystRun = {
  analystId: string;
  /** The analysis the question was asked in; null for a new one. */
  threadId: string | null;
  question: string;
  /** What is worked out so far; the question alone, from the moment it is asked. */
  turn: AnalystTurn;
};

const runs = new Map<string, AnalystRun>();
const listeners = new Set<() => void>();
const keyOf = (userId: string, analystId: string) => `${userId}:${analystId}`;
const storageKey = (key: string) => `analyst-question:${key}`;

/** One function for the page's lifetime: React subscribes anew to a new one. */
function subscribe(told: () => void): () => void {
  listeners.add(told);
  return () => listeners.delete(told);
}

function told() {
  for (const l of listeners) l();
}

const askBeforeClosing = (e: BeforeUnloadEvent) => e.preventDefault();

/** Hold a question while it is worked out. The caller ends it, whatever came of it. */
export function startAnalystRun(
  userId: string,
  run: Omit<AnalystRun, "turn">,
): { update: (turn: AnalystTurn) => void; end: () => void } {
  const key = keyOf(userId, run.analystId);
  if (runs.size === 0) window.addEventListener("beforeunload", askBeforeClosing);
  const turn: AnalystTurn = {
    question: run.question,
    steps: [],
    status: "planning",
    at: new Date().toISOString(),
  };
  runs.set(key, { ...run, turn });
  try {
    sessionStorage.setItem(storageKey(key), run.question);
  } catch {
    /* no storage: it is not offered again after a reload */
  }
  told();
  return {
    update: (turn) => {
      const held = runs.get(key);
      if (!held) return;
      runs.set(key, { ...held, turn });
      told();
    },
    end: () => {
      runs.delete(key);
      forgetQuestion(userId, run.analystId);
      if (runs.size === 0) window.removeEventListener("beforeunload", askBeforeClosing);
      told();
    },
  };
}

export const analystRunOf = (userId: string, analystId: string): AnalystRun | null =>
  runs.get(keyOf(userId, analystId)) ?? null;

/** What this analyst is working on in this tab, whichever page asked it. */
export function useAnalystRun(
  userId: string | undefined,
  analystId: string | null,
): AnalystRun | null {
  const read = () => (userId && analystId ? analystRunOf(userId, analystId) : null);
  return useSyncExternalStore(subscribe, read, () => null);
}

/** A question the tab was closed or reloaded on before it was answered. */
export function cutOffQuestion(userId: string, analystId: string): string | null {
  const key = keyOf(userId, analystId);
  if (runs.has(key)) return null;
  try {
    return sessionStorage.getItem(storageKey(key));
  } catch {
    return null;
  }
}

export function forgetQuestion(userId: string, analystId: string): void {
  try {
    sessionStorage.removeItem(storageKey(keyOf(userId, analystId)));
  } catch {
    /* no storage */
  }
}
