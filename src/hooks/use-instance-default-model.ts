// The instance default model (Admin → Developer runtime → AI services →
// Default model), for forms that start a new thing with a model already
// chosen and for pickers that name what "no choice" runs on.
import { useEffect, useState } from "react";
import {
  getInstanceProviderStatus,
  type InstanceProviderStatus,
} from "@/utils/providers/instanceProviders.functions";

export type InstanceDefaultModel = InstanceProviderStatus["defaultModel"];

let cached: Promise<InstanceProviderStatus | null> | null = null;

/**
 * What this deployment connects by itself and its default model, read once a
 * session; null when it could not be read, and then asked again next time.
 */
export function loadInstanceStatus(): Promise<InstanceProviderStatus | null> {
  cached ??= getInstanceProviderStatus().catch(() => {
    cached = null; // try again next time rather than remembering a failure
    return null;
  });
  return cached;
}

export function useInstanceDefaultModel(): InstanceDefaultModel | null {
  const [value, setValue] = useState<InstanceDefaultModel | null>(null);
  useEffect(() => {
    let live = true;
    void loadInstanceStatus().then((s) => {
      if (live) setValue(s?.defaultModel ?? null);
    });
    return () => {
      live = false;
    };
  }, []);
  return value;
}
