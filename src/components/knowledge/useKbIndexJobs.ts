// A knowledge base's unfinished indexings, followed while any is going.
//
// Indexing goes on after the request that started it (a large document takes
// minutes), in kb_index_jobs, which whoever can read the document can read.
// This reads the rows that are not done: every two seconds while one is going,
// and once otherwise. `settled` is told when one finishes or stops, so the
// page can count its passages again.
//
// FOUND BY THE TEST TEAM (2026-12-22): a collection said "Not indexed" until the
// page was reloaded, though its indexing had finished. The page counted its
// passages when Index returned and followed what was still going from there; a
// job that ended between the two was in neither. So following an indexing now
// ends with a count, whether or not this ever saw it going. Coming back to the
// tab reads again too: a browser slows a hidden tab's timers to one a minute,
// and an indexing may have been started, and finished, somewhere else. The first
// question put to a sample indexes it, from a chat in another tab.
import { useCallback, useEffect, useRef, useState } from "react";

import { supabase } from "@/integrations/supabase/client";
import { indexing, type IndexJob } from "@/lib/kbIndexProgress";

const POLL_MS = 2000;

export function useKbIndexJobs(knowledgeBaseId: string | null, settled: () => void) {
  const [jobs, setJobs] = useState<ReadonlyMap<string, IndexJob>>(new Map());
  const [tick, setTick] = useState(0);
  const settledRef = useRef(settled);
  settledRef.current = settled;

  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    setJobs(new Map());
    if (!knowledgeBaseId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let before = new Set<string>();
    let counted = tick === 0;
    const read = async () => {
      const { data, error } = await supabase
        .from("kb_index_jobs")
        .select("document_id, state, stored, expected, error, attempts")
        .eq("knowledge_base_id", knowledgeBaseId)
        .neq("state", "done")
        .limit(1000);
      if (!live) return;
      // An install whose database is older than this table has no jobs to
      // follow; a read that failed in passing is tried again if one was going.
      if (error) {
        if (before.size > 0) timer = setTimeout(() => void read(), POLL_MS * 2);
        return;
      }
      const now = new Map((data ?? []).map((j) => [j.document_id, j as IndexJob]));
      setJobs(now);
      const going = new Set([...now.values()].filter(indexing).map((j) => j.document_id));
      const ended = [...before].some((id) => !going.has(id));
      if (ended || (going.size === 0 && !counted)) settledRef.current();
      if (going.size === 0) counted = true;
      before = going;
      if (going.size > 0) timer = setTimeout(() => void read(), POLL_MS);
    };
    void read();
    const shown = () => {
      if (document.visibilityState !== "visible") return;
      if (before.size === 0) counted = false;
      clearTimeout(timer);
      void read();
    };
    document.addEventListener("visibilitychange", shown);
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [knowledgeBaseId, tick]);

  return { jobs, reload };
}
