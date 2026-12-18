// R578: a dashboard refresh reads the lake at one moment.
//
// Rows land in the lake all the time. A refresh used to read each widget's
// table when that widget's query ran, so a row count and a total by region
// on one dashboard could disagree with each other. Now every lake-backed
// widget of one refresh reads the snapshot that was current when the first
// of them asked: on the server through one shared moment, in the editor's
// Refresh all through a pin the server signs for the browser.
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  LAKE_PIN_TTL_MS,
  lakeMoment,
  lakePinFor,
  readLakePin,
  signLakePin,
} from "@/utils/lakehouse/lakeMoment.server";
import { runWarehouseQuery, type LakePin } from "@/lib/warehouseClient";

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  vi.stubEnv("INTERNAL_RUN_SECRET", "pin-test-" + "q".repeat(24));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("one moment of the lake", () => {
  it("is read once, when first asked, and shared", async () => {
    let reads = 0;
    const moment = lakeMoment(async () => {
      reads++;
      return String(40 + reads);
    });
    expect(reads).toBe(0);
    const [a, b] = await Promise.all([moment.snapshot(), moment.snapshot()]);
    expect(await moment.snapshot()).toBe("41");
    expect([a, b]).toEqual(["41", "41"]);
    expect(reads).toBe(1);
  });

  it("is none when the lake cannot say, and reads as it is", async () => {
    const failing = lakeMoment(async () => {
      throw new Error("engine down");
    });
    expect(await failing.snapshot()).toBeNull();
    expect(await lakeMoment(async () => null).snapshot()).toBeNull();
  });

  it("is a moment of its own for each refresh", async () => {
    let n = 0;
    const read = async () => String(++n);
    expect(await lakeMoment(read).snapshot()).toBe("1");
    expect(await lakeMoment(read).snapshot()).toBe("2");
  });
});

describe("the pin the editor's Refresh all carries", () => {
  it("reads back the snapshot it was signed for", () => {
    const pin = signLakePin("42", ALICE, NOW);
    expect(pin).toMatch(/^42\.\d{13}\.[A-Za-z0-9_-]{43}$/);
    expect(readLakePin(pin, ALICE, NOW + 1000)).toEqual({ ok: true, snapshot: "42" });
  });

  it("is refused for anyone it was not signed for", () => {
    const pin = signLakePin("42", ALICE, NOW)!;
    expect(readLakePin(pin, BOB, NOW)).toEqual({ ok: false, reason: "invalid" });
  });

  it("is refused when any part of it is changed", () => {
    const pin = signLakePin("42", ALICE, NOW)!;
    const [snap, at, sig] = pin.split(".");
    // An older snapshot, the way into the past the signature closes.
    expect(readLakePin(`1.${at}.${sig}`, ALICE, NOW).ok).toBe(false);
    expect(readLakePin(`${snap}.${Number(at) + 1}.${sig}`, ALICE, NOW).ok).toBe(false);
    const flipped = sig[0] === "A" ? "B" + sig.slice(1) : "A" + sig.slice(1);
    expect(readLakePin(`${snap}.${at}.${flipped}`, ALICE, NOW).ok).toBe(false);
  });

  it("stands for half an hour", () => {
    const pin = signLakePin("42", ALICE, NOW)!;
    expect(readLakePin(pin, ALICE, NOW + LAKE_PIN_TTL_MS).ok).toBe(true);
    expect(readLakePin(pin, ALICE, NOW + LAKE_PIN_TTL_MS + 1)).toEqual({
      ok: false,
      reason: "expired",
    });
    expect(LAKE_PIN_TTL_MS).toBe(30 * 60_000);
  });

  it("is refused from the future, beyond a minute's clock drift", () => {
    expect(readLakePin(signLakePin("42", ALICE, NOW + 60_000), ALICE, NOW).ok).toBe(true);
    expect(readLakePin(signLakePin("42", ALICE, NOW + 60_001), ALICE, NOW)).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("is refused when it is not a pin at all", () => {
    for (const junk of [
      undefined,
      null,
      42,
      "",
      "new",
      "42",
      "42.1.abc",
      `x.${NOW}.${"a".repeat(43)}`,
    ]) {
      expect(readLakePin(junk, ALICE, NOW)).toEqual({ ok: false, reason: "invalid" });
    }
  });

  it("is signed only for a snapshot id", () => {
    expect(signLakePin("4 2", ALICE, NOW)).toBeNull();
    expect(signLakePin("nosnap-1", ALICE, NOW)).toBeNull();
  });

  it("is not issued, nor read, without a secret to sign it with", () => {
    const pin = signLakePin("42", ALICE, NOW)!;
    vi.stubEnv("INTERNAL_RUN_SECRET", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(signLakePin("42", ALICE, NOW)).toBeNull();
    expect(readLakePin(pin, ALICE, NOW)).toEqual({ ok: false, reason: "invalid" });
  });

  it("is signed under a key of its own, not the shared secret itself", () => {
    const src = fs.readFileSync("src/utils/lakehouse/lakeMoment.server.ts", "utf8");
    expect(src).toContain('const PIN_LABEL = "agentswarms/lake-pin/v1";');
    expect(src).toMatch(/createHmac\("sha256", secret\)\.update\(PIN_LABEL\)/);
  });
});

describe("a query of the editor's Refresh all", () => {
  const counting = (snapshot: string | null) => {
    const read = vi.fn(async () => snapshot);
    return read;
  };

  it("asks for a moment first and is answered at it, with a pin", async () => {
    const read = counting("42");
    const got = await lakePinFor("new", "lakehouse", ALICE, read, NOW);
    expect(got.asOfSnapshot).toBe("42");
    expect(readLakePin(got.pin, ALICE, NOW)).toEqual({ ok: true, snapshot: "42" });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("then reads the pin's moment, without asking the lake again", async () => {
    const pin = signLakePin("42", ALICE, NOW)!;
    const read = counting("57");
    expect(await lakePinFor(pin, "lakehouse", ALICE, read, NOW + 5000)).toEqual({
      asOfSnapshot: "42",
      pin,
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("moves to a new moment when the pin is older than a refresh takes", async () => {
    const pin = signLakePin("42", ALICE, NOW)!;
    const later = NOW + LAKE_PIN_TTL_MS + 1;
    const got = await lakePinFor(pin, "lakehouse", ALICE, counting("57"), later);
    expect(got.asOfSnapshot).toBe("57");
    expect(readLakePin(got.pin, ALICE, later)).toEqual({ ok: true, snapshot: "57" });
  });

  it("is refused with a pin signed for someone else", async () => {
    const pin = signLakePin("1", BOB, NOW)!;
    const read = counting("57");
    await expect(lakePinFor(pin, "lakehouse", ALICE, read, NOW)).rejects.toThrow(
      "This refresh's moment of the lake could not be read back. Refresh again.",
    );
    expect(read).not.toHaveBeenCalled();
  });

  it("reads as it is, with no pin, from any other database", async () => {
    const read = counting("42");
    for (const provider of ["postgres", "snowflake", "bigquery"]) {
      expect(await lakePinFor("new", provider, ALICE, read, NOW)).toEqual({});
    }
    // Even a forged pin is no question for a database without snapshots.
    expect(await lakePinFor("1.2.3", "postgres", ALICE, read, NOW)).toEqual({});
    expect(read).not.toHaveBeenCalled();
  });

  it("reads as it is when nothing is asked, or the lake cannot say", async () => {
    expect(await lakePinFor(undefined, "lakehouse", ALICE, counting("42"), NOW)).toEqual({});
    expect(await lakePinFor(null, "lakehouse", ALICE, counting("42"), NOW)).toEqual({});
    expect(await lakePinFor("new", "lakehouse", ALICE, counting(null), NOW)).toEqual({});
  });

  it("reads as it is when there is no secret to sign a pin with", async () => {
    vi.stubEnv("INTERNAL_RUN_SECRET", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(await lakePinFor("new", "lakehouse", ALICE, counting("42"), NOW)).toEqual({});
  });
});

describe("the browser's warehouse query", () => {
  function answering(...bodies: Record<string, unknown>[]) {
    const sent: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      const body = bodies[sent.length - 1] ?? {};
      return { ok: true, json: async () => ({ columns: [], rows: [], ...body }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    return sent;
  }

  it("asks for a moment, keeps the pin it is given, and sends it back", async () => {
    const sent = answering({ lake_pin: "42.1796149844999.sig" }, {});
    const lake: LakePin = { pin: null };
    await runWarehouseQuery("token", "conn-1", "SELECT 1", lake);
    expect(sent[0].lake_pin).toBe("new");
    expect(lake.pin).toBe("42.1796149844999.sig");
    await runWarehouseQuery("token", "conn-2", "SELECT 2", lake);
    expect(sent[1].lake_pin).toBe("42.1796149844999.sig");
    // An answer without a pin leaves the refresh's moment as it was.
    expect(lake.pin).toBe("42.1796149844999.sig");
  });

  it("keeps asking until a lake query answers", async () => {
    const sent = answering({}, { lake_pin: "7.1796149844999.sig" });
    const lake: LakePin = { pin: null };
    await runWarehouseQuery("token", "postgres-conn", "SELECT 1", lake);
    expect(lake.pin).toBeNull();
    await runWarehouseQuery("token", "lake-conn", "SELECT 1", lake);
    expect(sent.map((s) => s.lake_pin)).toEqual(["new", "new"]);
    expect(lake.pin).toBe("7.1796149844999.sig");
  });

  it("sends nothing about a moment outside a refresh", async () => {
    const sent = answering({ lake_pin: "42.1796149844999.sig" });
    await runWarehouseQuery("token", "conn-1", "SELECT 1");
    expect("lake_pin" in sent[0]).toBe(false);
  });
});

describe("the editor's Refresh all", () => {
  const src = fs.readFileSync("src/routes/_authenticated/bi_.$dashboardId.tsx", "utf8");

  it("carries one moment through every widget it refreshes", () => {
    const body = src.slice(src.indexOf("async function refreshAll("));
    const loop = body.indexOf("for (const w of chartWidgets)");
    const pin = body.indexOf("const lake: LakePin = { pin: null };");
    expect(pin).toBeGreaterThan(0);
    // Before the loop: one moment for the refresh, not one per widget.
    expect(pin).toBeLessThan(loop);
    expect(body).toContain('await runSql(w.source ?? { kind: "local" }, w.sql!, lake, w.id);');
  });

  it("hands the moment to a warehouse query", () => {
    expect(src).toMatch(/source: BiWidgetSource,\s*rawSql: string,\s*lake\?: LakePin,/);
    expect(src).toContain(
      "return runWarehouseQuery(token, source.connection_id, sql, lake, forWidget);",
    );
  });
});
