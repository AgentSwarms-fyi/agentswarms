import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle } from "lucide-react";

import { agentToolReadiness } from "@/utils/agents/toolReadiness.functions";

export type ToolReadinessInput = {
  toggles: Record<string, boolean>;
  knowledgeBaseIds: string[];
  sqlTables?: string[];
  sqlConnections?: string[];
  metricModels?: string[];
  ontologies?: string[];
  mlModels?: string[];
  webSearchProvider?: string;
};

/**
 * What each switched-on tool is missing, by tool id. Asked again shortly after
 * the switches or the picks change; a check that fails says nothing, since a
 * wrong "nothing to use" is worse than none.
 */
export function useToolReadiness(input: ToolReadinessInput): Map<string, string> {
  const ask = useServerFn(agentToolReadiness);
  const [missing, setMissing] = useState<Map<string, string>>(new Map());
  const key = JSON.stringify(input);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      ask({ data: JSON.parse(key) as ToolReadinessInput })
        .then((r) => live && setMissing(new Map(r.inactive.map((i) => [i.id, i.needs]))))
        .catch(() => {});
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [ask, key]);
  return missing;
}

export function ToolMissing({ needs }: { needs: string }) {
  return (
    <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
      <span>Nothing to use yet: needs {needs}.</span>
    </p>
  );
}
