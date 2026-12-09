// R669: what reaches a connected Slack, Teams, Discord or webhook channel.
//
// The Integrations guide promised channels "scheduled-refresh errors", while
// the scheduled syncs of knowledge-base sources, SaaS sources and Data
// Catalog crawls wrote the in-app row only. They now go through notifyUser
// like every other alert, and the guide names what arrives by the code that
// sends it. It also described the webhook field as a typed URL "never shown
// again"; it is a secret picker, saved by Send test & save.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const flat = (p: string) => readFileSync(p, "utf8").replace(/\s+/g, " ");
const GUIDE = flat("src/routes/docs.integrations.tsx");
const TAB = flat("src/routes/_authenticated/integrations.tsx");

describe("the guide's notification channels", () => {
  it("names each alert it promises by a sender that posts to channels", () => {
    expect(GUIDE).toContain(
      "Every alert that reaches your notification bell is also posted to each channel you have switched on",
    );
    // Each kind of alert the guide lists, and a file that raises it with notifyUser.
    const senders: Record<string, string> = {
      "failing credential health checks": "src/utils/integrations/health.server.ts",
      dashboards: "src/utils/bi/refresh.server.ts",
      "knowledge-base sources": "src/utils/kb/schedule.server.ts",
      "SaaS sources": "src/utils/saas/schedule.server.ts",
      "Data Catalog crawls": "src/utils/catalog/schedule.server.ts",
      "data monitor incidents": "src/utils/dataMonitors/run.server.ts",
      "pipeline and model runs": "src/utils/etl/service.server.ts",
    };
    for (const [claim, file] of Object.entries(senders)) {
      expect(GUIDE, claim).toContain(claim);
      expect(readFileSync(file, "utf8"), file).toContain("notifyUser(");
    }
    expect(readFileSync("src/utils/ml/train.server.ts", "utf8")).toContain("notifyUser(");
  });

  it("describes the field and the button the tab has", () => {
    expect(GUIDE).toContain(
      "Each card&apos;s <strong>Webhook URL</strong> field picks a secret that holds the URL",
    );
    expect(GUIDE).toContain("<strong>Send test &amp; save</strong> posts a visible test message");
    expect(GUIDE).not.toContain("encrypted at rest and never shown again");
    expect(TAB).toContain(">Webhook URL</Label>");
    expect(TAB).toContain('"Send test & save"');
    // A failed test saves the channel switched off.
    expect(TAB).toMatch(/config: \{ webhook_url: url \}, is_active: result\.ok,/);
  });
});

describe("the guide's note on outbound requests", () => {
  it("states the guard's default: private allowed, link-local never", () => {
    const guard = flat("src/utils/ssrfGuard.server.ts");
    expect(guard).toContain("Allowed by default; refused only under BLOCK_PRIVATE_NETWORK_FETCH.");
    expect(GUIDE).toContain(
      'Private and loopback addresses are allowed, because a database on your own network is the normal case, unless the operator sets{" "} <C>BLOCK_PRIVATE_NETWORK_FETCH</C>.',
    );
    expect(GUIDE).toContain("is always refused, at every redirect.");
    expect(GUIDE).not.toContain("are refused unless the deployment explicitly allows them");
  });

  it("does not say the apps are missing", () => {
    expect(GUIDE).not.toContain("SaaS tools (Google Drive, Jira, GitHub, CRMs…) connect through");
    expect(GUIDE).toContain("connects through the generic REST API app");
  });
});
