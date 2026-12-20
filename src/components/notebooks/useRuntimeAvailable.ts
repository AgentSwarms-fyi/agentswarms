import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import { notebookRuntimeAvailable } from "@/utils/notebookRuntime/availability.functions";

/**
 * Whether the server would start a kernel now; null until it has answered.
 *
 * A question that failed is not "no": the page opens, and starting a kernel
 * says what is wrong. Answering "no" sent people to install a runtime they had.
 */
export function useRuntimeAvailable(): boolean | null {
  const ask = useServerFn(notebookRuntimeAvailable);
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    ask()
      .then((r) => live && setAvailable(r.enabled))
      .catch(() => live && setAvailable(true));
    return () => {
      live = false;
    };
  }, [ask]);
  return available;
}
