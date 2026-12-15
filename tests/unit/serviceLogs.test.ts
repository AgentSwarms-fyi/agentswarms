// Service logs (observability round O4): the questions the Monitoring page
// asks the log store, reading the answers back, and the server functions.
//
// The query forms were measured against VictoriaLogs 1.55.0 fed by
// deploy/logs/fluent-bit.yaml: an exact service, a stream, a time window, a
// cursor for older lines, and the search as an escaped case-insensitive regex
// (a phrase filter matches whole words only, so "catal" found nothing; the
// regex finds "Catalog"; and an unescaped "run.42" matched "run 42").
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it } from "vitest";

import {
  LOG_PAGE,
  LOG_SEARCH_MAX,
  cleanSearch,
  entriesFromLines,
  escapeRegex,
  logClock,
  logsQuery,
  noLinesText,
} from "@/lib/logsQueries";
import { METRIC_WINDOWS } from "@/lib/metricsQueries";
import { serviceLabel } from "@/lib/metricsHistory";
import { NO_LOGS_STORE, readLogServices, readLogVolume, readLogs } from "@/utils/logsStore.server";

const TAIL = ` | sort by (_time desc) limit ${LOG_PAGE} | fields _time, _msg, service, stream, component, level`;

afterEach(() => {
  delete process.env.LOGS_STORE_URL;
});

describe("the question asked of the store", () => {
  it("is the window, newest first, one page, only the fields the page shows", () => {
    expect(logsQuery({ window: "1h" })).toBe(`_time:3600s${TAIL}`);
    expect(logsQuery({ window: "7d" })).toBe(`_time:604800s${TAIL}`);
  });

  it("names a service exactly, and refuses anything that is not a service name", () => {
    expect(logsQuery({ window: "15m", service: "notebook-gateway" })).toBe(
      `_time:900s service:="notebook-gateway"${TAIL}`,
    );
    for (const bad of ['x" or _time:*', "A", "", "a b", "a|b", "-x"]) {
      if (!bad) continue; // empty means all services
      expect(() => logsQuery({ window: "1h", service: bad }), bad).toThrow(/service/);
    }
  });

  it("picks output or errors", () => {
    expect(logsQuery({ window: "1h", stream: "stderr" })).toBe(`_time:3600s stream:=stderr${TAIL}`);
  });

  it("searches for the text as typed, any case, part of a word included", () => {
    expect(logsQuery({ window: "1h", search: "catal" })).toBe(`_time:3600s ~"(?i)catal"${TAIL}`);
  });

  it("never lets the search be query syntax or a pattern", () => {
    // Every regex metacharacter is escaped, then the whole is one LogsQL string.
    const q = logsQuery({ window: "1h", search: 'run.42 (x) | "q" \\ *[a]{2}^$+?' });
    expect(q).toBe(
      `_time:3600s ~${JSON.stringify('(?i)run\\.42 \\(x\\) \\| "q" \\\\ \\*\\[a\\]\\{2\\}\\^\\$\\+\\?')}${TAIL}`,
    );
    // Read back by the store, the string is the escaped pattern: a literal match.
    const literal = new RegExp(escapeRegex('run.42 (x) | "q" \\ *[a]{2}^$+?'));
    expect(literal.test('run.42 (x) | "q" \\ *[a]{2}^$+?')).toBe(true);
    expect(new RegExp(escapeRegex("run.42")).test("run 42")).toBe(false);
  });

  it("turns pasted control characters into spaces and caps the length", () => {
    expect(cleanSearch("  a\nb\tc\u0000d\u007f  ")).toBe("a b c d");
    expect(cleanSearch("x".repeat(LOG_SEARCH_MAX + 50))).toHaveLength(LOG_SEARCH_MAX);
    expect(cleanSearch(undefined)).toBe("");
    expect(logsQuery({ window: "1h", search: "  \n " })).toBe(`_time:3600s${TAIL}`);
  });

  it("reads older lines inside the range picked, ending at the store's own time", () => {
    // From the range's start now, never a further range back from the cursor:
    // with 15 minutes picked, Older never shows a line from 20 minutes ago.
    // The end is kept to the nanosecond as the store wrote it: rounded to a
    // millisecond, lines of that millisecond older than the cursor would be
    // skipped.
    const now = Date.parse("2026-12-14T21:10:00.000Z");
    expect(logsQuery({ window: "15m", before: "2026-12-14T21:05:24.876511Z" }, now)).toBe(
      `_time:[2026-12-14T20:55:00.000Z, 2026-12-14T21:05:24.876511Z)${TAIL}`,
    );
    for (const bad of ["yesterday", "2026-12-14 21:05:24", "2026-12-14T21:05:24+01:00", "x)|*"]) {
      expect(() => logsQuery({ window: "1h", before: bad }), bad).toThrow(/before/);
    }
  });
});

describe("paging back to the start of the range", () => {
  it("asks nothing once the cursor is at or before the range's start", async () => {
    process.env.LOGS_STORE_URL = "http://logs:9428";
    const now = Date.parse("2026-12-14T21:10:00.000Z");
    let asked = 0;
    const fetcher = (async () => {
      asked += 1;
      return new Response("");
    }) as typeof fetch;
    expect(
      await readLogs({ window: "15m", before: "2026-12-14T20:55:00Z" }, { fetcher, now }),
    ).toEqual({ ok: true, entries: [] });
    expect(
      await readLogs({ window: "15m", before: "2026-12-14T20:40:00Z" }, { fetcher, now }),
    ).toEqual({ ok: true, entries: [] });
    expect(asked).toBe(0);
    // A millisecond in: the comparison is in milliseconds, as JavaScript keeps time.
    await readLogs({ window: "15m", before: "2026-12-14T20:55:00.001Z" }, { fetcher, now });
    expect(asked).toBe(1);
  });
});

describe("the answer read back", () => {
  it("is one entry per line, with what the line did not say left empty", () => {
    const body = [
      '{"_time":"2026-12-14T21:05:24.876607Z","_msg":"structured failure","service":"demo","stream":"stdout","level":"error"}',
      "",
      "not json",
      '{"_time":"2026-12-14T21:05:24.876511Z","_msg":"run 42 started","service":"demo","stream":"stdout","component":"etl"}',
    ].join("\n");
    expect(entriesFromLines(body)).toEqual([
      {
        time: "2026-12-14T21:05:24.876607Z",
        service: "demo",
        stream: "stdout",
        component: null,
        level: "error",
        message: "structured failure",
      },
      {
        time: "2026-12-14T21:05:24.876511Z",
        service: "demo",
        stream: "stdout",
        component: "etl",
        level: null,
        message: "run 42 started",
      },
    ]);
  });
});

describe("reading the store", () => {
  it("says there is no store when none is configured", async () => {
    expect(await readLogs({ window: "1h" })).toEqual({ ok: false, reason: NO_LOGS_STORE });
    expect(await readLogServices("1h")).toEqual({ ok: false, reason: NO_LOGS_STORE });
  });

  it("asks the built question at the store's query path", async () => {
    process.env.LOGS_STORE_URL = "http://logs:9428/";
    let asked = "";
    const r = await readLogs(
      { window: "1h", service: "docgen", search: "fail" },
      {
        fetcher: (async (url: string) => {
          asked = url;
          return new Response(
            '{"_time":"2026-12-14T21:05:24Z","_msg":"render failed","service":"docgen","stream":"stderr"}\n',
          );
        }) as typeof fetch,
      },
    );
    const u = new URL(asked);
    expect(u.origin + u.pathname).toBe("http://logs:9428/select/logsql/query");
    expect(u.searchParams.get("query")).toBe(
      logsQuery({ window: "1h", service: "docgen", search: "fail" }),
    );
    expect(r).toEqual({
      ok: true,
      entries: [
        {
          time: "2026-12-14T21:05:24Z",
          service: "docgen",
          stream: "stderr",
          component: null,
          level: null,
          message: "render failed",
        },
      ],
    });
  });

  it("lists the services that wrote in the window, busiest first", async () => {
    process.env.LOGS_STORE_URL = "http://logs:9428";
    let asked = "";
    const r = await readLogServices("6h", {
      fetcher: (async (url: string) => {
        asked = url;
        return new Response(
          JSON.stringify({
            values: [
              { value: "docgen", hits: 4 },
              { value: "", hits: 90 },
              { value: "agentswarms", hits: 120 },
            ],
          }),
        );
      }) as typeof fetch,
    });
    const u = new URL(asked);
    expect(u.pathname).toBe("/select/logsql/field_values");
    expect(u.searchParams.get("query")).toBe(`_time:${METRIC_WINDOWS["6h"].seconds}s`);
    expect(u.searchParams.get("field")).toBe("service");
    expect(r).toEqual({ ok: true, services: ["agentswarms", "docgen"] });
  });

  it("counts each service's lines for the overview, from the same question", async () => {
    // Every line, not "errors": most services here write no level, and some
    // write every line to standard error (measured on 8080: 6 lines with a
    // level in a day, and half of all lines on standard error).
    process.env.LOGS_STORE_URL = "http://logs:9428";
    const r = await readLogVolume("1h", {
      fetcher: (async () =>
        new Response(
          JSON.stringify({
            values: [
              { value: "docgen", hits: 282 },
              { value: "", hits: 9 },
              { value: "minio", hits: 492 },
              { value: "metrics" },
            ],
          }),
        )) as unknown as typeof fetch,
    });
    expect(r).toEqual({
      ok: true,
      services: [
        { service: "minio", lines: 492 },
        { service: "docgen", lines: 282 },
        { service: "metrics", lines: 0 },
      ],
    });
  });

  it("says in words when the store is down, slow or refuses", async () => {
    process.env.LOGS_STORE_URL = "http://logs:9428";
    const down = await readLogs(
      { window: "1h" },
      {
        fetcher: (async () => {
          throw new TypeError("fetch failed");
        }) as typeof fetch,
      },
    );
    expect(down).toEqual({
      ok: false,
      reason: "The log store could not be reached (fetch failed). Is its container running?",
    });
    const slow = await readLogs(
      { window: "1h" },
      {
        fetcher: (async () => {
          throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
        }) as typeof fetch,
      },
    );
    expect(slow).toEqual({ ok: false, reason: "The log store did not answer within 10 s." });
    const refused = await readLogs(
      { window: "1h" },
      {
        fetcher: (async () => new Response("cannot parse", { status: 400 })) as typeof fetch,
      },
    );
    expect(refused).toEqual({
      ok: false,
      reason: "The log store refused the question (400: cannot parse).",
    });
  });
});

describe("the server functions behind it", () => {
  const src = readFileSync("src/utils/monitoring.functions.ts", "utf8");
  const logs = src.slice(
    src.indexOf("export const serviceLogs"),
    src.indexOf("export const logVolume"),
  );
  const volume = src.slice(
    src.indexOf("export const logVolume"),
    src.indexOf("export const logServices"),
  );
  const services = src.slice(src.indexOf("export const logServices"));

  it("are for superadmins, like the rest of the page", () => {
    for (const [fn, reads] of [
      [logs, "readLogs("],
      [volume, "readLogVolume("],
      [services, "readLogServices("],
    ] as const) {
      expect(fn).toContain("const guard = await requireSuperadmin(data.access_token);");
      expect(fn.indexOf("requireSuperadmin")).toBeLessThan(fn.indexOf(reads));
    }
  });

  it("take the page's own ranges and never pass the token on to the store", () => {
    const windows = /const LOG_WINDOWS = \[([^\]]*)\] as const;/.exec(src)?.[1] ?? "";
    expect(JSON.parse(`[${windows}]`).sort()).toEqual(Object.keys(METRIC_WINDOWS).sort());
    expect(logs).toContain("const { access_token: _token, ...filters } = data;");
    expect(logs).toContain("return readLogs(filters);");
    expect(logs).not.toMatch(/query: z\./);
  });
});

describe("the page names services as the rest of Monitoring does", () => {
  it("calls the two new services by their catalogue names", () => {
    expect(serviceLabel("logs")).toBe("Log store");
    expect(serviceLabel("log-shipper")).toBe("Log shipper");
  });
});

describe("how the list reads", () => {
  it("shows the day only for a line from another day", () => {
    const now = new Date("2026-12-14T12:00:30Z");
    expect(logClock("2026-12-14T12:00:00Z", now).day).toBeNull();
    const earlier = logClock("2026-12-11T12:00:00Z", now);
    expect(earlier.day).toBeTruthy();
    expect(earlier.time).toMatch(/\d{2}.\d{2}.\d{2}/);
    expect(logClock("not a time", now)).toEqual({ day: null, time: "not a time" });
  });

  it("says what was asked for when nothing came back", () => {
    expect(noLinesText({ window: "1 hour" })).toBe("No lines in the last 1 hour.");
    expect(
      noLinesText({
        service: "Application server",
        stream: "stderr",
        search: "catal",
        window: "15 minutes",
      }),
    ).toBe('No error lines from Application server matching "catal" in the last 15 minutes.');
    expect(noLinesText({ stream: "stdout", window: "7 days" })).toBe(
      "No output lines in the last 7 days.",
    );
  });

  it("lists the services in name order, and says what an empty list was asked for", () => {
    const src = readFileSync("src/components/monitoring/ServiceLogs.tsx", "utf8");
    expect(src).toMatch(/\.sort\(\(a, b\) => a\.label\.localeCompare\(b\.label\)\)/);
    expect(src).toContain("noLinesText(asked)");
    expect(src).toContain("Try again");
  });
});
