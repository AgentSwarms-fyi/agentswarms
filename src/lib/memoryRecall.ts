// What an agent remembered for a turn, as /api/chat says so before the answer
// (`event: memory_used`, withMemoryUsedPreamble in src/routes/api/chat.ts):
// `{ recalled: [{ id, kind, content }], summaryUsed }`.
//
// Agent Chat read `items` and `summary_used` from it, names the route never
// sent, so the "Memory: N items recalled" chip under an answer never showed
// (found 2026-12-16 while mapping the chat for clarifying questions). The
// swarm canvas and the API gateway keep the payload whole, so the route's
// names stay and this reads them.

export type MemoryRecallItem = { id: string; kind: string; content: string };

export type MemoryRecall = { items: MemoryRecallItem[]; summaryUsed: boolean };

/** The memory_used event's payload as the chip shows it; anything else reads as nothing recalled. */
export function memoryRecallFrom(payload: unknown): MemoryRecall {
  const p = (payload && typeof payload === "object" ? payload : {}) as {
    recalled?: unknown;
    summaryUsed?: unknown;
  };
  const items = (Array.isArray(p.recalled) ? p.recalled : []).flatMap((r): MemoryRecallItem[] => {
    const item = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    if (typeof item.content !== "string" || !item.content.trim()) return [];
    return [
      {
        id: typeof item.id === "string" ? item.id : "",
        kind: typeof item.kind === "string" ? item.kind : "memory",
        content: item.content,
      },
    ];
  });
  return { items, summaryUsed: p.summaryUsed === true };
}
