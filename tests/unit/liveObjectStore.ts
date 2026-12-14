// The S3 server the live object-store suites run against
// (objectStoreLakeLive, objectStoreParquet, objectStoreLake).
//
// By default a throwaway copy of the bundled store, with a dummy key:
//
//   docker run -d --name as-lake-test -p 127.0.0.1:9010:9000 \
//     -e AWS_ACCESS_KEY_ID=probeaccesskey -e AWS_SECRET_ACCESS_KEY=probesecretkey123 \
//     ghcr.io/agentswarms-fyi/object-store:local
//
// Or a running install's store, without starting anything:
//
//   OBJECT_STORE_LIVE_ENDPOINT=127.0.0.1:9000 \
//   OBJECT_STORE_LIVE_KEY_ID=… OBJECT_STORE_LIVE_SECRET=… npx vitest run tests/unit/objectStore
//
// Each suite works in buckets of its own and removes what it wrote.
export const LIVE_ENDPOINT = process.env.OBJECT_STORE_LIVE_ENDPOINT?.trim() || "127.0.0.1:9010";
export const LIVE_KEY_ID = process.env.OBJECT_STORE_LIVE_KEY_ID?.trim() || "probeaccesskey";
export const LIVE_SECRET = process.env.OBJECT_STORE_LIVE_SECRET?.trim() || "probesecretkey123";

/**
 * Does an S3 server answer there? The bundled store's readiness path, or the
 * one MinIO-style servers use, so the suites also run against those.
 */
export async function liveStoreAnswers(endpoint = LIVE_ENDPOINT): Promise<boolean> {
  for (const path of ["/healthz", "/minio/health/live"]) {
    try {
      const r = await fetch(`http://${endpoint}${path}`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return true;
    } catch {
      // try the next path
    }
  }
  return false;
}
