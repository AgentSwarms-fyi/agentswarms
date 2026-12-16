// /metrics — the metric catalog is the Metrics tab of the Semantic Layer
// (2026-12-17): the definitions and the catalog of them are one place now.
// Old links and bookmarks still arrive there. `?open=<model>.<metric>`, how
// search results name a metric (src/lib/pageIntent.ts), becomes the tab's
// `?metric=`, which puts that name into the catalog's search.
import { createFileRoute, redirect } from "@tanstack/react-router";
import { readPageIntent } from "@/lib/pageIntent";

export const Route = createFileRoute("/_authenticated/metrics")({
  validateSearch: (s: Record<string, unknown>) => readPageIntent(s),
  beforeLoad: ({ search }) => {
    throw redirect({
      to: "/semantics",
      search: { tab: "metrics", metric: search.open },
      replace: true,
    });
  },
});
