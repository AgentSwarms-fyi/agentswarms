// The settings a request reads, read once.
//
// FOUND BY THE TEST TEAM ON AWS (2026-12-22): one chat turn made about 77
// requests to the app's own database service, and took 14 seconds to its first
// word. Each check looks up what it needs for itself, which is right for a
// check and wrong for a turn: who the caller is, which groups they are in and
// which model rules apply were each read again by the model choice, the provider
// key, the tools and the trace, one after another.
//
// Inside `withSharedReads`, a second read of the same settings with the same
// sign-in gets the first one's answer, or waits for it if it is still on its
// way. So a request can also ask for everything it will need at the start, all
// at once, and the code that needs it later finds it there.
//
// What keeps it safe:
//  · only the tables below, which hold settings. A person's data is always
//    read afresh;
//  · only within one request, and only for the same credentials, so nobody is
//    given an answer row-level security made for someone else;
//  · for ten seconds at most. A turn with many tool rounds runs for minutes, and
//    access taken away has to be noticed;
//  · a write to any of these tables, and a read that failed, are forgotten.
import { AsyncLocalStorage } from "node:async_hooks";

import { shareReadsThrough } from "@/integrations/supabase/nulSafeFetch";

export const SHARED_FOR_MS = 10_000;

const SETTINGS = new Set([
  "agents",
  "agent_memory_config",
  "customer_key_members",
  "iam_group_members",
  "iam_model_rules",
  "iam_resource_grants",
  "iam_settings",
  "integrations",
  "provider_credentials",
  "user_roles",
]);

type Kept = { at: number; answer: Promise<Response> };
const reads = new AsyncLocalStorage<Map<string, Kept>>();

/** Headers that change what the same address answers. */
const ANSWER_HEADERS = ["authorization", "apikey", "accept", "accept-profile", "range", "prefer"];

shareReadsThrough(async (url, init, go) => {
  const kept = reads.getStore();
  if (!kept) return go();
  const path = new URL(url).pathname;
  const table = /\/rest\/v1\/([^/]+)$/.exec(path)?.[1] ?? "";
  const signIn = path.endsWith("/auth/v1/user");
  if (!SETTINGS.has(table) && !signIn) return go();
  if ((init?.method ?? "GET").toUpperCase() !== "GET") {
    // Forgotten before and after: a read made while the write is on its way
    // may have either answer.
    kept.clear();
    try {
      return await go();
    } finally {
      kept.clear();
    }
  }
  // A read its caller may abandon is that caller's own.
  if (init?.signal) return go();
  const headers = new Headers(init?.headers);
  const key = [url, ...ANSWER_HEADERS.map((h) => headers.get(h) ?? "")].join("\n");
  let hit = kept.get(key);
  if (!hit || Date.now() - hit.at >= SHARED_FOR_MS) {
    hit = { at: Date.now(), answer: go() };
    kept.set(key, hit);
    const mine = hit;
    const forget = () => {
      if (kept.get(key) === mine) kept.delete(key);
    };
    // 406 is PostgREST's "no such row", which is an answer.
    mine.answer.then((r) => {
      if (!r.ok && r.status !== 406) forget();
    }, forget);
  }
  // The kept one is never read itself, so it can be copied for the next caller.
  return (await hit.answer).clone();
});

/** Run a request so that its repeated reads of settings are shared. */
export function withSharedReads<T>(work: () => T): T {
  return reads.getStore() ? work() : reads.run(new Map(), work);
}

/**
 * Ask now for what a request will need later. The answers are left where the
 * code that needs them will find them; a failure is left for it to meet itself.
 */
export function readAhead(...asks: (() => PromiseLike<unknown> | null | undefined)[]): void {
  if (!reads.getStore()) return;
  for (const ask of asks) {
    try {
      void Promise.resolve(ask()).catch(() => {});
    } catch {
      // The same.
    }
  }
}
