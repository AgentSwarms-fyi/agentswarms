// GET /api/metrics/containers — what every container of this install uses,
// in the Prometheus text format (observability round O2). The bundled metrics
// store scrapes it every 15 seconds; Monitoring → System draws it.
//
// Same token as /api/metrics (METRICS_TOKEN; unset = off). When nothing can be
// read here (no container runtime this app can see, no metrics API), the
// answer says why in a comment and reports zero containers, so the store
// records "nothing read" rather than a failed scrape.
import { createFileRoute } from "@tanstack/react-router";

import { containerExposition } from "@/lib/containerMetrics";
import { readContainers } from "@/utils/containerStats.server";
import { metricsRefusal, PROMETHEUS_TEXT_HEADERS } from "@/utils/metricsAuth.server";

export const Route = createFileRoute("/api/metrics/containers")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const refused = metricsRefusal(request);
        if (refused) return refused;
        const reading = await readContainers();
        const body = reading.ok
          ? containerExposition(reading.samples, reading.source)
          : `# ${reading.reason.replace(/\s+/g, " ")}\n` +
            "# TYPE agentswarms_containers_read gauge\n" +
            'agentswarms_containers_read{source="none"} 0\n';
        return new Response(body, { status: 200, headers: PROMETHEUS_TEXT_HEADERS });
      },
    },
  },
});
