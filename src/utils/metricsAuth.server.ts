// Who may read the scrape endpoints (/api/metrics, /api/metrics/containers):
// whoever presents METRICS_TOKEN as a bearer. Unset, both are off (404), so
// nothing about the install is exposed until an operator chooses to.

/** Constant-time string compare (lengths are not secret here). */
export function tokenMatches(presented: string, expected: string): boolean {
  if (presented.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++)
    diff |= presented.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

/** The answer refusing this request, or null when it may read the metrics. */
export function metricsRefusal(request: Request): Response | null {
  const token = process.env.METRICS_TOKEN;
  if (!token) {
    return new Response("metrics endpoint is disabled (set METRICS_TOKEN)", { status: 404 });
  }
  const auth = request.headers.get("authorization");
  const presented = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!presented || !tokenMatches(presented, token)) {
    return new Response("unauthorized", { status: 401 });
  }
  return null;
}

/** Headers for a Prometheus text answer. */
export const PROMETHEUS_TEXT_HEADERS = {
  "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
  "Cache-Control": "no-store",
} as const;
