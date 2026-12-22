// The page learns that an indexing has finished, whenever it finished.
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const table = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("@/integrations/supabase/client", () => {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq"]) q[m] = () => q;
  q.limit = async () => ({ data: table.rows, error: null });
  return { supabase: { from: () => q } };
});
import { useKbIndexJobs } from "@/components/knowledge/useKbIndexJobs";
import { closePage, renderHook, showPage, stubPage } from "../fixtures/renderHook";

const job = {
  document_id: "d",
  state: "running",
  stored: 0,
  expected: 3,
  error: null,
  attempts: 1,
};
beforeEach(() => {
  stubPage();
  vi.useFakeTimers();
});
afterEach(() => {
  closePage();
  vi.useRealTimers();
});
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

it("counts once when the job ended before it could be seen going", async () => {
  table.rows = [];
  const settled = vi.fn();
  const { result } = renderHook(() => useKbIndexJobs("kb", settled));
  await pass(10);
  expect(settled).not.toHaveBeenCalled(); // opening the page counts for itself
  act(() => result.current.reload());
  await pass(10);
  expect(settled).toHaveBeenCalledTimes(1);
  await pass(20_000);
  expect(settled).toHaveBeenCalledTimes(1);
});

it("counts when a job it was following ends", async () => {
  table.rows = [job];
  const settled = vi.fn();
  const { result } = renderHook(() => useKbIndexJobs("kb", settled));
  act(() => result.current.reload());
  await pass(4_100);
  expect(result.current.jobs.size).toBe(1);
  expect(settled).not.toHaveBeenCalled();
  table.rows = [];
  await pass(2_100);
  expect(settled).toHaveBeenCalledTimes(1);
  expect(result.current.jobs.size).toBe(0);
});

it("counts again on coming back to the tab, for an indexing started elsewhere", async () => {
  // Found on the page (2026-12-22): a sample indexed by its first question, asked
  // in another tab, still said "Not indexed" in this one.
  table.rows = [];
  const settled = vi.fn();
  renderHook(() => useKbIndexJobs("kb", settled));
  await pass(10);
  expect(settled).not.toHaveBeenCalled();
  showPage(false);
  await pass(10);
  expect(settled, "left the tab").not.toHaveBeenCalled();
  showPage(true);
  await pass(10);
  expect(settled).toHaveBeenCalledTimes(1);
  await pass(20_000);
  expect(settled).toHaveBeenCalledTimes(1);
});
