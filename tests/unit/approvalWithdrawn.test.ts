// A request whose run stopped waiting is withdrawn (R632).
//
// FOUND IN R632, writing the approval node's docs. A canvas run waits for its
// approval in the tab that started it, polling every two seconds. When the
// wait ended with nobody having decided (the node's timeout ran out, or the
// run was stopped), the run ended and its request stayed pending in every
// approver's Pending approvals. A yes given there afterwards was recorded,
// the inbox's resume found no checkpoint and said nothing, and nothing ran.
//
// The run's own close is driven for real in swarmRunWriteLockdown.test.ts;
// the runtime, the server function and the inbox are pinned by reading them,
// since the runtime drives model calls and the inbox is a page.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const runtime = readFileSync("src/lib/swarmRuntime.ts", "utf8");
const inbox = readFileSync("src/utils/inbox.functions.ts", "utf8");
const reads = readFileSync("src/lib/inboxReads.ts", "utf8");
const page = readFileSync("src/components/ApprovalInbox.tsx", "utf8");

describe("the canvas run, when its wait ends with no decision", () => {
  const wait = runtime.slice(runtime.indexOf('let decision: "approved" | "rejected";'));

  it("withdraws its request before it ends", () => {
    expect(wait).toMatch(
      /try \{\s*decision = await waitForApproval\(created\.id, signal, node\.data\.approvalTimeoutMs\);\s*\} catch \(e\) \{[^]*?const late = await withdrawApproval\(created\.id\)/,
    );
  });

  it("keeps a decision that landed as the timeout ran out, but not on a stopped run", () => {
    expect(wait).toMatch(
      /if \(!signal\?\.aborted && \(late\.status === "approved" \|\| late\.status === "rejected"\)\) \{\s*decision = late\.status;\s*\} else \{\s*throw e;\s*\}/,
    );
  });

  it("still ends a rejected run", () => {
    expect(wait).toMatch(
      /if \(decision === "rejected"\) \{\s*throw new Error\("Approval rejected"\);/,
    );
  });
});

describe("withdrawSwarmApproval", () => {
  const fn = inbox.slice(inbox.indexOf("export const withdrawSwarmApproval"));

  it("closes only the caller's own swarm step, and only while it is pending", () => {
    expect(fn).toMatch(
      /\.update\(\{ status: "cancelled", decided_at: new Date\(\)\.toISOString\(\) \}\)\s*\.eq\("id", data\.approval_id\)\s*\.eq\("user_id", user\)\s*\.eq\("action_type", "swarm_step"\)\s*\.eq\("status", "pending"\);/,
    );
  });

  it("answers with the status the request ended with", () => {
    expect(fn).toMatch(/return \{ ok: true, status: row\.status \};/);
    expect(reads).toMatch(
      /withdrawSwarmApproval\(\{ data: \{ access_token: t, approval_id: id \} \}\)/,
    );
  });
});

describe("the inbox, deciding a request that is no longer waiting", () => {
  it("names a withdrawal as well as an earlier decision, without reading the row", () => {
    expect(page).toContain("toast.info(`No longer waiting: ");
    expect(page).toContain(
      "Someone decided it first, or its run ended before anyone did. Your decision was not recorded.",
    );
    expect(page).not.toContain("It was decided elsewhere first.");
  });
});
