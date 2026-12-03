// The server's DuckDB client, loaded once and set to write as the engines run.
//
// Every DuckDB engine in the app runs in UTC (R195, ENGINE_TIME_ZONE). The
// client library writes a TIMESTAMPTZ value's text itself, though, and does it
// at the server process's own UTC offset, read when the library loads.
//
// FOUND IN R589. With the process's zone four hours ahead of UTC, the local
// dataset engine wrote TIMESTAMPTZ '2024-01-02 03:04:05+00' as
// "2024-01-02 07:04:05+04", where the browser's engine, and the same server in
// a container with no zone set, wrote "2024-01-02 03:04:05+00". A self-hosted
// stack given a TZ variable answered every zoned timestamp in its own zone.
// The library's offset is set to UTC before any engine starts.

type DuckDbClient = typeof import("@duckdb/node-api");

let client: Promise<DuckDbClient> | null = null;

/** The DuckDB client library, writing zoned timestamps in UTC. */
export function loadDuckDbClient(): Promise<DuckDbClient> {
  if (!client) {
    client = import("@duckdb/node-api").then((mod) => {
      mod.DuckDBTimestampTZValue.timezoneOffsetInMinutes = 0;
      return mod;
    });
    client.catch(() => {
      client = null;
    });
  }
  return client;
}
