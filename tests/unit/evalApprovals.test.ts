// A batch evaluation never leaves an approval behind (R640).
//
// The New eval run dialog had an "Auto-reject approval nodes" switch. Off, a
// case whose swarm reached an approval step still ended as an error ("Run
// suspended at an approval node"), and its swarm run was left parked with a
// request in Pending approvals. Deciding that request finished a run the
// evaluation had already given up on, so the switch did nothing but fill the
// inbox, one request per case. The guide said such a case "parks as suspended
// and waits for a person".
//
// Found in the same pass: each result's "Copy trace id" said to find the run
// under Swarm Traces, which has no search; and a CSV of more than 500 rows was
// cut to 500 with a toast that only said "Imported 500 cases".
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const server = readFileSync("src/utils/evals.functions.ts", "utf8");
const page = readFileSync("src/routes/_authenticated/evaluations.tsx", "utf8");
const flat = (s: string) => s.replace(/\s+/g, " ");

const between = (src: string, start: string, end: string) => {
  const i = src.indexOf(start);
  expect(i, `missing anchor: ${start}`).toBeGreaterThan(-1);
  const j = src.indexOf(end, i);
  expect(j, `missing anchor: ${end}`).toBeGreaterThan(-1);
  return src.slice(i, j);
};

describe("a case always stops at an approval step", () => {
  it("every case runs with approvals rejected, a run stored with them off included", () => {
    const call = between(server, "const result = await executeSwarmServer({", "});");
    expect(call).toContain("rejectApprovals: true,");
    expect(call).not.toContain("run.reject_approvals");
    expect(call).toContain('source: "evaluation",');
  });

  it("a run no longer takes the setting, and records it as on", () => {
    const start = between(server, "export const startEvalRun", "export const cancelEvalRun");
    expect(start).not.toContain("rejectApprovals");
    expect(start).toContain("reject_approvals: true,");
  });

  it("no message sends anyone to a switch that is gone", () => {
    expect(server).not.toMatch(/enable .auto-reject approvals./);
  });
});

describe("the New eval run dialog", () => {
  it("has no approval switch, and says what happens instead", () => {
    expect(page).not.toMatch(
      /aria-label="Auto-reject approval nodes"|>Auto-reject approval nodes</,
    );
    expect(page).not.toMatch(/rejectApprovals|<Switch/);
    expect(flat(page)).toContain(
      "A case that reaches an approval step ends as an error: a batch has nobody to approve it.",
    );
  });
});

describe("a result's trace", () => {
  it("opens the run's page rather than copying an id to look for", () => {
    const link = between(page, "{r.swarm_run_id && !goneRuns.has(r.swarm_run_id) && (", "</Link>");
    expect(link).toContain('to="/analytics/observability/$runId"');
    expect(link).toContain("params={{ runId: r.swarm_run_id }}");
    expect(link).toContain("Open trace");
    expect(page).not.toContain("find it under Swarm Traces");
  });
});

describe("a CSV import", () => {
  const importer = between(page, "const importCsv = async", "const deleteCase = async");

  it("takes CSV_IMPORT_MAX rows, the most one addEvalCases call accepts", () => {
    expect(page).toContain("const CSV_IMPORT_MAX = 500;");
    expect(importer).toContain("parsed.rows.slice(0, CSV_IMPORT_MAX)");
    expect(server).toContain("cases: z.array(z.object(caseFields)).min(1).max(500),");
  });

  it("says how many rows it left out", () => {
    expect(importer).toContain("const left = parsed.rows.length - rows.length;");
    expect(importer).toContain(
      "toast.warning(`Imported the first ${rows.length} of ${parsed.rows.length} rows`",
    );
  });
});
