// R643: an API caller never gets an approval's draft as an answer.
//
// FOUND reading the API guide against POST /api/swarm/run. A run parked at an
// approval step returns its pending text as `output`; the synchronous path
// answered 200 { output: <draft>, runId }, stored it as the completed result
// for retries, and the async path sent it in the callback under
// "swarm.run.completed". The guide said a synchronous call would time out.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  PARKED_MESSAGE,
  RUN_EVENT,
  callbackFor,
  replayStatus,
  syncReply,
  type RunOutcome,
} from "@/utils/swarmApiReply";

const DRAFT = "Refund approved: £240 back to the card ending 4242. Reply to the customer now.";
const parked: RunOutcome = { status: "suspended", output: DRAFT, error: null, runId: "run-1" };
const done: RunOutcome = { status: "success", output: "All done.", error: null, runId: "run-2" };
const failed: RunOutcome = { status: "error", output: "", error: "Node failed", runId: "run-3" };

const read = (p: string) => readFileSync(p, "utf8");
const flat = (s: string) =>
  s
    .replace(/\{" "\}/g, " ")
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ");

describe("the synchronous answer", () => {
  it("a finished run answers 200 with its output", () => {
    expect(syncReply(done)).toEqual({
      status: 200,
      body: { output: "All done.", runId: "run-2" },
      record: "completed",
    });
  });

  it("a failed run answers 400 and may be retried", () => {
    expect(syncReply(failed)).toEqual({
      status: 400,
      body: { error: "Node failed", runId: "run-3" },
      record: "failed",
    });
  });

  it("a parked run answers 202 suspended, without the draft", () => {
    const r = syncReply(parked);
    expect(r.status).toBe(202);
    expect(r.body).toEqual({ status: "suspended", runId: "run-1", error: PARKED_MESSAGE });
    expect(JSON.stringify(r.body)).not.toContain("Refund approved");
    expect(r.body).not.toHaveProperty("output");
    // Answered, so a retry with the same Idempotency-Key is told the same thing.
    expect(r.record).toBe("completed");
  });

  it("a replayed parked reply keeps its 202", () => {
    expect(replayStatus(syncReply(parked).body)).toBe(202);
    expect(replayStatus(callbackFor(parked, "s").payload)).toBe(202);
    expect(replayStatus(syncReply(done).body)).toBe(200);
    expect(replayStatus(null)).toBe(200);
    expect(replayStatus("suspended")).toBe(200);
  });
});

describe("the callback", () => {
  it("a parked run is announced as suspended, with no output", () => {
    const { event, payload } = callbackFor(parked, "swarm-1");
    expect(event).toBe(RUN_EVENT.suspended);
    expect(payload).toEqual({
      runId: "run-1",
      status: "suspended",
      output: "",
      error: PARKED_MESSAGE,
      swarmId: "swarm-1",
    });
  });

  it("finished and failed runs keep the completed event and their fields", () => {
    expect(callbackFor(done, "swarm-1")).toEqual({
      event: RUN_EVENT.completed,
      payload: {
        runId: "run-2",
        status: "success",
        output: "All done.",
        error: null,
        swarmId: "swarm-1",
      },
    });
    expect(callbackFor(failed, "swarm-1").event).toBe(RUN_EVENT.completed);
    expect(callbackFor(failed, "swarm-1").payload.error).toBe("Node failed");
  });

  it("the parked message promises nothing that is not sent", () => {
    expect(PARKED_MESSAGE).toMatch(/not sent to this caller/);
    expect(PARKED_MESSAGE).toMatch(/Swarm Traces/);
    expect(PARKED_MESSAGE).toMatch(/Reject approvals/);
  });
});

describe("the endpoint", () => {
  const route = read("src/routes/api/swarm.run.ts");
  const webhook = read("src/utils/swarmWebhook.server.ts");

  it("answers through syncReply and callbackFor, never with a raw result", () => {
    expect(route).toContain("const reply = syncReply(await runSwarm());");
    expect(route).toContain("return json(reply.body, reply.status);");
    expect(route).toContain("callbackFor(result, swarm.id)");
    expect(route).not.toMatch(/output: result\.output/);
  });

  it("replays a stored reply with the status it was first given", () => {
    expect(route).toContain("return json(stored, replayStatus(stored));");
  });

  it("sends the callback under the event for how the run ended", () => {
    expect(route).toMatch(/deliverRunCallback\(\{[^}]*\bevent,/s);
    expect(webhook).toContain('"X-AgentSwarms-Event": opts.event ?? "swarm.run.completed"');
    expect(webhook).not.toContain(
      "a second callback follows when someone decides and the run completes",
    );
  });
});

describe("the guides", () => {
  const api = flat(read("src/routes/docs.api.tsx"));
  const budgets = flat(read("src/routes/docs.budgets.tsx"));

  it("say what a parked run answers, and that the decision is not sent", () => {
    expect(api).not.toMatch(/outcome collected from the webhook/);
    expect(api).not.toMatch(/that request simply times out/);
    expect(api).toContain("swarm.run.suspended");
    expect(api).toContain("Nothing is sent when the parked run is decided.");
    expect(api).toContain('"status": "suspended"');
  });

  it("list every status the endpoint answers with", () => {
    for (const code of [
      "200",
      "202",
      "400",
      "401",
      "402",
      "403",
      "404",
      "409",
      "422",
      "429",
      "503",
    ]) {
      expect(api).toContain(`"${code}"`);
    }
    expect(api).toContain("The key has expired, or may not run swarms");
    expect(api).toContain("too many runs at once");
  });

  it("do not claim what nothing does", () => {
    expect(api).not.toMatch(/attributed to the key/);
    expect(api).toContain("opens no endpoint yet");
    expect(api).toContain("the Deploy dialog has no field for one");
    expect(budgets).not.toMatch(/Enforced when present/);
    expect(budgets).toContain("a cap stored for one never trips");
  });

  it("show the real message a run stopped at an approval answers with", () => {
    expect(api).toContain("this run has nobody to approve it. That is the safe default.");
  });
});
