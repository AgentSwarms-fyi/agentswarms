// R565: Monitoring tells a slow service from a stopped one, and either from an
// app outside the Compose network.
//
// MEASURED on the 8080 stack (the app in Compose): the notebook gateway,
// paused, read "Down" at http://127.0.0.1:8090 (the app container's own
// loopback) with "docker compose up -d starts it"; the egress proxy, stopped,
// read "Can't check from here: this app is running outside the Compose
// network". Both came from one rule: any timeout or lookup failure on a
// Compose name meant "this app is outside the network".
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createServer as createTcpServer } from "node:net";
import type { AddressInfo } from "node:net";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import { BacktickText } from "@/components/BacktickText";

import { SERVICE_CATALOGUE, type ServiceProbe } from "@/lib/serviceHealth";
import {
  failureKind,
  insideNetwork,
  lookupNames,
  probeService,
  realProbeDeps,
  type Attempt,
  type NameState,
  type ProbeDeps,
} from "@/utils/serviceProbe.server";

const entry = (id: string) => {
  const e = SERVICE_CATALOGUE.find((s) => s.id === id);
  if (!e) throw new Error(`no catalogue entry ${id}`);
  return e;
};

type Outcome = "up" | "timeout" | "refused" | "no-name" | "other";

/**
 * A network: which names resolve (default: every Compose name does, so the
 * app is inside), and what each address does when asked.
 */
function world(
  opts: {
    resolves?: Record<string, NameState>;
    everyName?: NameState;
    answers?: Record<string, Outcome>;
  } = {},
) {
  const tried: string[] = [];
  const deps: ProbeDeps = {
    // `in`, not `??`: a lookup that could not say (null) is a state of its own.
    lookup: async (host) =>
      opts.resolves && host in opts.resolves
        ? opts.resolves[host]
        : opts.everyName === undefined
          ? true
          : opts.everyName,
    attempt: async (e, c): Promise<Attempt> => {
      tried.push(c);
      const o = opts.answers?.[c] ?? "refused";
      if (o === "up") {
        const probe: ServiceProbe = {
          id: e.id,
          label: e.label,
          purpose: e.purpose,
          status: "up",
          latencyMs: 3,
          endpoint: c,
        };
        return { kind: "answered", probe };
      }
      return { kind: "failed", why: o, detail: `simulated ${o}` };
    },
  };
  const run = async (id: string) =>
    probeService(entry(id), await lookupNames(SERVICE_CATALOGUE, deps.lookup), deps);
  return { deps, tried, run };
}

describe("inside the Compose network (R565)", () => {
  it("a paused gateway, its name resolving and nothing answering: slow at its own name, not down at loopback", async () => {
    const w = world({ answers: { "http://notebook-gateway:8090": "timeout" } });
    const p = await w.run("notebook-gateway");
    expect(p.status).toBe("degraded");
    expect(p.endpoint).toBe("http://notebook-gateway:8090");
    expect(p.message).toMatch(/^No answer within 2\.5 s\. Its name resolves on this network/);
    expect(p.message).toContain("`docker compose restart notebook-gateway`");
    expect(w.tried).toEqual(["http://notebook-gateway:8090"]);
  });

  it("a stopped egress proxy, its names gone: down, not 'can't check from here'", async () => {
    const w = world({
      resolves: { "notebook-egress": false, "agentswarms-notebook-egress": false },
    });
    const p = await w.run("notebook-egress");
    expect(p.status).toBe("down");
    expect(p.endpoint).toBe("http://notebook-egress:3128");
    expect(p.message).toMatch(/^Not running: its name is not on this app's network/);
    expect(p.message).toContain("`docker compose up -d notebook-egress`");
    // Nothing was asked: neither missing name, nor this container's own loopback.
    expect(w.tried).toEqual([]);
  });

  it("a stopped service with a host port is not looked for on this container's loopback either", async () => {
    const w = world({
      resolves: { "notebook-gateway": false },
      answers: { "http://127.0.0.1:8090": "up" },
    });
    const p = await w.run("notebook-gateway");
    expect(p.status).toBe("down");
    expect(w.tried).toEqual([]);
  });

  it("a name that refuses: down at that name, with what to run", async () => {
    const w = world({ answers: { "http://notebook-gateway:8090": "refused" } });
    const p = await w.run("notebook-gateway");
    expect(p.status).toBe("down");
    expect(p.endpoint).toBe("http://notebook-gateway:8090");
    expect(p.message).toMatch(/^Refused the connection/);
  });

  it("another failure on a name that resolves is said as it is", async () => {
    const w = world({ answers: { "http://docgen:8099": "other" } });
    const p = await w.run("docgen");
    expect(p.status).toBe("down");
    expect(p.message).toBe(
      "Could not be checked: simulated other. `docker compose logs docgen` may say why.",
    );
  });

  it("the second name answers when the first is missing", async () => {
    const w = world({
      resolves: { "notebook-egress": false },
      answers: { "http://agentswarms-notebook-egress:3128": "up" },
    });
    const p = await w.run("notebook-egress");
    expect(p.status).toBe("up");
    expect(p.endpoint).toBe("http://agentswarms-notebook-egress:3128");
  });

  it("a slow catalog database (TCP) is slow too, not down", async () => {
    const w = world({ answers: { "tcp://lakehouse-catalog:5432": "timeout" } });
    const p = await w.run("lakehouse-catalog");
    expect(p.status).toBe("degraded");
    expect(p.endpoint).toBe("tcp://lakehouse-catalog:5432");
  });

  it("a lookup that could not say lets the request decide: a refusal proves the name", async () => {
    const w = world({
      resolves: { "notebook-gateway": null },
      answers: { "http://notebook-gateway:8090": "refused" },
    });
    const p = await w.run("notebook-gateway");
    expect(p.status).toBe("down");
    expect(p.message).toMatch(/^Refused/);
  });

  it("…but its timeout proves nothing, so it is not called slow", async () => {
    const w = world({
      resolves: { "notebook-gateway": null },
      answers: { "http://notebook-gateway:8090": "timeout" },
    });
    const p = await w.run("notebook-gateway");
    expect(p.status).toBe("down");
    expect(p.message).toMatch(/^Not running/);
  });

  it("a service that answers is up, whatever else is true", async () => {
    const w = world({ answers: { "http://docgen:8099": "up" } });
    expect((await w.run("docgen")).status).toBe("up");
  });
});

describe("outside the Compose network, as before", () => {
  it("a published port answers for its service", async () => {
    const w = world({ everyName: false, answers: { "http://127.0.0.1:8090": "up" } });
    const p = await w.run("notebook-gateway");
    expect(p.status).toBe("up");
    expect(p.endpoint).toBe("http://127.0.0.1:8090");
  });

  it("a published port that refuses: down there", async () => {
    const w = world({ everyName: false });
    const p = await w.run("notebook-gateway");
    expect(p.status).toBe("down");
    expect(p.endpoint).toBe("http://127.0.0.1:8090");
    expect(p.message).toMatch(/^Not answering\. `docker compose up -d` starts it/);
  });

  it("no host port: can't check from here", async () => {
    const w = world({ everyName: false });
    const p = await w.run("notebook-egress");
    expect(p.status).toBe("unreachable");
    expect(p.message).toMatch(/running outside the Compose network/);
  });
});

describe("which side of the network the app is on", () => {
  it("is inside when any service's name resolves", () => {
    expect(
      insideNetwork(
        new Map([
          ["docgen", true],
          ["qdrant", false],
        ]),
      ),
    ).toBe(true);
    expect(
      insideNetwork(
        new Map([
          ["docgen", null],
          ["qdrant", false],
        ]),
      ),
    ).toBe(false);
    expect(insideNetwork(new Map())).toBe(false);
  });

  it("looks up every in-network name once, none of the loopback ones, and a failed lookup says nothing", async () => {
    const asked: string[] = [];
    const names = await lookupNames(SERVICE_CATALOGUE, async (h) => {
      asked.push(h);
      if (h === "qdrant") throw new Error("boom");
      return true;
    });
    expect(asked).toContain("notebook-egress");
    expect(asked).toContain("agentswarms-notebook-egress");
    expect(asked.some((h) => /^127\./.test(h) || h === "localhost")).toBe(false);
    expect(new Set(asked).size).toBe(asked.length);
    expect(names.get("qdrant")).toBeNull();
  });

  it("reads each runtime's wording of a failure", () => {
    expect(failureKind("TypeError fetch failed getaddrinfo ENOTFOUND notebook-egress")).toBe(
      "no-name",
    );
    expect(failureKind("EAI_AGAIN")).toBe("no-name");
    expect(
      failureKind("TypeError fetch failed ECONNREFUSED connect ECONNREFUSED 172.19.0.2:8090"),
    ).toBe("refused");
    expect(failureKind("TimeoutError The operation was aborted due to timeout")).toBe("timeout");
    expect(failureKind("timeout")).toBe("timeout");
    expect(failureKind("EHOSTUNREACH")).toBe("other");
  });
});

describe("the real lookup and request", () => {
  const servers: Array<Server | ReturnType<typeof createTcpServer>> = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(() => r(null)))));
  });
  const listen = async (s: Server | ReturnType<typeof createTcpServer>) => {
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
    return (s.address() as AddressInfo).port;
  };
  const gateway = entry("notebook-gateway");

  it("localhost resolves; a name that cannot exist does not", async () => {
    expect(await realProbeDeps.lookup("localhost")).toBe(true);
    expect(await realProbeDeps.lookup("no-such-service.invalid")).not.toBe(true);
  });

  it("an answer is up, a closed port refused, a silent one a timeout", async () => {
    const ok = await listen(createServer((_q, res) => res.end("hi")));
    const up = await realProbeDeps.attempt(gateway, `http://127.0.0.1:${ok}`);
    expect(up.kind === "answered" && up.probe.status).toBe("up");

    const closed = await listen(createServer());
    await new Promise((r) => servers.pop()!.close(() => r(null)));
    const refused = await realProbeDeps.attempt(gateway, `http://127.0.0.1:${closed}`);
    expect(refused.kind === "failed" && refused.why).toBe("refused");

    const silent = await listen(createServer(() => {}));
    const slow = await realProbeDeps.attempt(gateway, `http://127.0.0.1:${silent}`);
    expect(slow.kind === "failed" && slow.why).toBe("timeout");
  }, 15_000);

  it("a TCP service that accepts is up", async () => {
    const port = await listen(createTcpServer((s) => s.end()));
    const a = await realProbeDeps.attempt(entry("lakehouse-catalog"), `tcp://127.0.0.1:${port}`);
    expect(a.kind === "answered" && a.probe.status).toBe("up");
  });
});

describe("the page's handler uses it", () => {
  it("looks every name up once and probes each service with them", () => {
    const fn = readFileSync("src/utils/monitoring.functions.ts", "utf8");
    expect(fn).toContain("const names = lookupNames(SERVICE_CATALOGUE, realProbeDeps.lookup);");
    expect(fn).toMatch(/probeService\(entry, await names, realProbeDeps\)/);
    expect(fn).not.toContain("probeOne");
  });
});

// SEEN ON THE 8080 STACK: the page printed these hints with their backticks,
// "`docker compose logs notebook-gateway` says why", as plain amber text.
describe("the page shows a hint's commands as commands", () => {
  const html = (text: string) => renderToStaticMarkup(createElement(BacktickText, { text }));

  it("a backticked span is inline code, without its backticks", () => {
    const out = html("Not running. `docker compose up -d notebook-egress` starts it.");
    expect(out).toContain(">docker compose up -d notebook-egress</code>");
    expect(out).not.toContain("`");
    expect(out).toContain("Not running. ");
    expect(out).toContain(" starts it.");
  });

  it("every span in a message, and nothing else, is code", () => {
    const out = html("`a` then `b c` then d");
    expect(out.match(/<code/g)).toHaveLength(2);
    expect(out).toContain(">b c</code>");
    expect(out).toContain("then d");
  });

  it("a lone backtick or an empty pair stays as typed", () => {
    expect(html("it`s")).toBe("<span>it`s</span>");
    expect(html("an empty `` pair")).not.toContain("<code");
    // The whole text a lone backtick or an empty pair: no span to take, so no code.
    expect(html("`")).toBe("<span>`</span>");
    expect(html("``")).toBe("<span>``</span>");
  });

  it("the Monitoring page renders every probe message through it", () => {
    const page = readFileSync("src/routes/_authenticated/monitoring.tsx", "utf8");
    expect(page).toContain("<BacktickText text={s.message} />");
    expect(page).not.toMatch(/>\{s\.message\}</);
  });
});
