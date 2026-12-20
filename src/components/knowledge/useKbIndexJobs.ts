// A knowledge base's unfinished indexings, followed while any is going.
//
// Indexing goes on after the request that started it (a large document takes
// minutes), in kb_index_jobs, which whoever can read the document can read.
// This reads the rows that are not done: every two seconds while one is going,
// and once otherwise. `settled` is told when one finishes or stops, so the
// page can count its passages again.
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
      if ([...before].some((id) => !going.has(id))) settledRef.current();
      before = going;
      if (going.size > 0) timer = setTimeout(() => void read(), POLL_MS);
    };
    void read();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [knowledgeBaseId, tick]);

  return { jobs, reload };
}
