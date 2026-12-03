// The in-app handbook has to describe the product that shipped.
//
// MEASURED, which is why this exists. Three features shipped and their REPO
// docs were updated while the IN-APP docs were not, so the two doc sets
// disagreed and nothing noticed:
//
//   · The BI export row still read "PDF for the page, Excel/CSV for the data"
//     after PowerPoint export shipped with its own dialog.
//   · Governed dashboard generation was undocumented, and the page still told
//     readers to "read the generated query" — advice that is specifically
//     wrong on the path where a compiler writes the SQL.
//   · The price-resolution table listed four layers and was missing the new
//     top one, provider-reported cost, which outranks all of them.
//
// A stale handbook is not a cosmetic problem. It is the product making false
// statements to the person who went looking for the truth, and it is the
// failure mode this whole adversarial pass exists to catch.
//
// WHAT THIS DOES AND DOES NOT PROVE. Each case ties a capability that exists
// in code to a phrase that must appear in the page documenting it. It catches
// "shipped it, forgot the handbook" for these specific capabilities. It cannot
// prove the handbook is complete, correct or well written — no test can — so
// adding a feature still means adding a case here by hand.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { docsFamily } from "./docsPages";

const root = resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");
// A guide that was split into sub-pages is read whole: a capability may be
// documented on any of them, and the guard is that it is documented at all.
const readDoc = (doc: string) => {
  const m = doc.match(/^src\/routes\/docs\.([a-z-]+)\.tsx \(and its sub-pages\)$/);
  return m ? docsFamily(m[1]) : read(doc);
};
const has = (rel: string) => existsSync(resolve(root, rel));

/** Every docs page slug on disk, excluding the index and the layout. */
const docPageSlugs = (): string[] =>
  readdirSync(resolve(root, "src/routes"))
    .filter((f) => /^docs\..+\.tsx$/.test(f) && f !== "docs.index.tsx")
    // docs.ml_.training.tsx is the sibling route /docs/ml/training.
    .map((f) =>
      f
        .replace(/^docs\./, "")
        .replace(/\.tsx$/, "")
        .replace(/_\./g, "/"),
    );

type Currency = {
  /** What shipped. */
  capability: string;
  /** A file whose existence means the capability is in the product. */
  code: string;
  /** An export or literal that must be present in that file, so a renamed or
   *  gutted module does not keep vouching for a feature that left. */
  codeContains: string;
  /** The in-app page that must describe it. */
  doc: string;
  /** Phrases the page must contain, one per distinct claim. */
  docMentions: RegExp[];
};

const CASES: Currency[] = [
  {
    capability:
      "Enterprise Ontology compiles object sets, metrics and rules from one model, refuses fan-out totals and applies share masks and row filters",
    code: "src/lib/ontology/compile.ts",
    codeContains: "export function compileMetric(",
    doc: "src/routes/docs.ontology.tsx",
    docMentions: [
      /search around/i,
      /double count/i,
      /row filter/i,
      /trust envelope/i,
      /Apache Ossie/,
    ],
  },
  {
    capability:
      "Data monitors judge volume against a learned baseline and open one incident per monitor",
    code: "src/utils/dataMonitors/run.server.ts",
    codeContains: "baselineOf(",
    doc: "src/routes/docs.data-monitors.tsx",
    docMentions: [/baseline/i, /incident/i, /five/],
  },
  {
    capability:
      "SQL statements call ai_* scalar functions that run through the model channel under a per-statement cap",
    code: "src/utils/aiSql/run.server.ts",
    codeContains: "registerScalarFunction(",
    doc: "src/routes/docs.ai-sql.tsx",
    docMentions: [/ai_classify/, /cache/i, /per statement/i],
  },
  {
    capability: "Scanned PDFs and images are read with a vision model on knowledge-base upload",
    code: "src/utils/documents/vision.server.ts",
    codeContains: 'agentName: "Document OCR"',
    doc: "src/routes/docs.knowledge.tsx (and its sub-pages)",
    docMentions: [/vision model/i, /scanned/i, /Pages per document/],
  },
  {
    capability:
      "ETL pipelines read Kafka, Kinesis and Pub/Sub in micro-batches with engine-managed positions",
    code: "src/utils/etl/streaming.ts",
    codeContains: "export function streamSourcePython(",
    doc: "src/routes/docs.etl.tsx (and its sub-pages)",
    docMentions: [/Kafka/, /Kinesis/, /Pub\/Sub/, /at-least-once/],
  },
  {
    capability:
      "Iceberg REST catalogs mount as governed schemas and lakehouse tables publish as Iceberg tables",
    code: "src/utils/lakehouse/iceberg.server.ts",
    codeContains: 'action: "lakehouse.iceberg.publish"',
    doc: "src/routes/docs.lakehouse.tsx (and its sub-pages)",
    docMentions: [/Iceberg REST catalog/, /Publish to Iceberg/, /nothing is copied/i],
  },
  {
    capability: "Agents can report table health from the monitors",
    code: "src/utils/tools/registry.server.ts",
    codeContains: 'name: "data_health"',
    doc: "src/routes/docs.data-monitors.tsx",
    docMentions: [/Data health/],
  },
  {
    capability:
      "An OpenAI-compatible endpoint fronts agents and models with a per-key fallback chain",
    code: "src/utils/gateway/api.server.ts",
    codeContains: "fallbackCandidates(",
    doc: "src/routes/docs.gateway.tsx",
    docMentions: [/chat\/completions/, /fallback/i, /agent:<name or id>/],
  },
  {
    capability:
      "Gateway spend is attributed to the key that made the call, so its budget is measured",
    code: "src/routes/api/chat.ts",
    codeContains: "cost_scope_type: trace.costScope?.type ?? null",
    doc: "src/routes/docs.gateway.tsx",
    docMentions: [/budget/i, /insufficient_quota/],
  },
  {
    capability:
      "The semantic layer answers over HTTP through gateway keys, as the key's owner, audited like the agent tool",
    code: "src/utils/gateway/metrics.server.ts",
    codeContains: "runSemanticQuery(",
    doc: "src/routes/docs.gateway.tsx",
    docMentions: [/metrics\/query/, /metric\.query/, /access_note/],
  },
  {
    capability: "Models train in a sandbox and explain themselves by permutation importance",
    code: "src/utils/ml/pyTrain.ts",
    codeContains: "permutation_importance(",
    doc: "src/routes/docs.ml.tsx (and its sub-pages)",
    docMentions: [/permutation importance/i],
  },
  {
    capability: "A prediction is audited as a data read with a digest",
    code: "src/utils/ml/predict.server.ts",
    codeContains: "ml.predict_query",
    doc: "src/routes/docs.ml.tsx (and its sub-pages)",
    docMentions: [/ml\.predict_query/],
  },
  {
    capability: "Clustering, anomaly detection and recommendation are trained by the same program",
    code: "src/utils/ml/pyTrain.ts",
    codeContains: "def _train_recommendation(",
    doc: "src/routes/docs.ml.tsx (and its sub-pages)",
    docMentions: [/item-item cosine similarity/i, /isolation forest/i, /silhouette/i],
  },
  {
    capability: "A model can be published as an API with per-key scopes",
    code: "src/utils/ml/api.server.ts",
    codeContains: "export async function authenticateMlApiKey(",
    doc: "src/routes/docs.ml.tsx (and its sub-pages)",
    docMentions: [/\/api\/ml\/predict/, /ml\.api_key\.denied/],
  },
  {
    capability: "A prep flow can read lakehouse tables in place and write a lakehouse table",
    code: "src/utils/dataPrep.functions.ts",
    codeContains: "export const prepRunToLakehouse",
    doc: "src/routes/docs.data-prep.tsx",
    docMentions: [/materialized view/i, /statement guard/i],
  },
  {
    capability: "Models retrain and score on a schedule, on the platform's one clock",
    code: "src/utils/ml/schedule.server.ts",
    codeContains: "export async function processDueMlSchedules(",
    doc: "src/routes/docs.ml.tsx (and its sub-pages)",
    docMentions: [/promote when better/i, /ml\.schedule\.run/],
  },
  {
    capability: "Every batch prediction measures drift against the training distribution",
    code: "src/utils/ml/predict.server.ts",
    codeContains: 'action: "ml.drift.alert"',
    doc: "src/routes/docs.ml.tsx (and its sub-pages)",
    docMentions: [/population stability index/i, /ML_DRIFT_ALERT_PSI/],
  },
  {
    capability: "One forecaster for charts, the Analyst and alerts",
    code: "src/lib/mlForecast.ts",
    codeContains: "export function forecastValues",
    doc: "src/routes/docs.ml.tsx (and its sub-pages)",
    docMentions: [/cannot\s+disagree/],
  },
  {
    capability: "Export a BI dashboard as a PowerPoint deck",
    code: "src/lib/biDeck.ts",
    codeContains: "export function buildDeckPlan",
    doc: "src/routes/docs.bi.tsx (and its sub-pages)",
    docMentions: [/PowerPoint/],
  },
  {
    capability: "The deck's prose may quote figures but never compute them",
    code: "src/lib/biDeckNarrative.ts",
    codeContains: "export function stripInventedNumbers",
    doc: "src/routes/docs.bi.tsx (and its sub-pages)",
    // BOTH halves, as separate entries. Written first as one alternation
    // (/prohibition|enforcement/) it survived a mutation that deleted the
    // prohibition, because the other branch still matched — an assertion that
    // passes when half its subject is gone is not asserting the claim.
    docMentions: [
      /not allowed to calculat|may not calculat|never calculat/i,
      /stripped|removed before it/i,
    ],
  },
  {
    capability: "Generate a whole dashboard from a governed semantic model",
    code: "src/lib/biGenerateSemantic.ts",
    codeContains: "export function validatePlan",
    doc: "src/routes/docs.bi.tsx (and its sub-pages)",
    docMentions: [/semantic model/i, /refused|reject/i],
  },
  {
    capability: "Provider-reported cost outranks every price table",
    code: "src/utils/observability/providerCost.ts",
    codeContains: "export function providerReportedCost",
    doc: "src/routes/docs.budgets.tsx",
    docMentions: [/provider-reported/i],
  },
  {
    capability: "A spend total says when it is a floor rather than the answer",
    code: "src/lib/spendCompleteness.ts",
    codeContains: "export function spendCaveat",
    doc: "src/routes/docs.budgets.tsx",
    docMentions: [/floor/i],
  },
];

describe("the in-app handbook describes what shipped", () => {
  for (const c of CASES) {
    describe(c.capability, () => {
      it("still exists in the code this case vouches for", () => {
        // Guards the test itself: if the module is renamed or its entry point
        // removed, this fails loudly rather than passing on a stale premise.
        expect(has(c.code), `${c.code} is missing — update or remove this case`).toBe(true);
        expect(read(c.code)).toContain(c.codeContains);
      });

      it(`is documented in ${c.doc.split("/").pop()}`, () => {
        const page = readDoc(c.doc);
        for (const phrase of c.docMentions) {
          expect(
            page,
            `${c.doc} does not mention ${phrase} — "${c.capability}" shipped without reaching the handbook`,
          ).toMatch(phrase);
        }
      });
    });
  }
});

describe("every handbook page is reachable", () => {
  // An unlinked page is a page nobody finds, which is the same outcome as not
  // having written it.
  //
  // Reachability is decided by the SIDEBAR (docsNav.ts), not by the index
  // page's card grid — checking the index instead flags `account` and
  // `dashboard`, which are in the sidebar on every docs page and perfectly
  // findable. The nav a reader actually uses is the one worth asserting on.
  it("links every docs.*.tsx route from the docs sidebar", () => {
    const shell = read("src/components/docs/docsNav.ts");
    const missing = docPageSlugs().filter((slug) => !shell.includes(`/docs/${slug}`));
    expect(missing, `not linked from the docs sidebar: ${missing.join(", ")}`).toEqual([]);
  });

  it("every sidebar link points at a page that exists", () => {
    // The other direction: a nav entry for a deleted page is a 404 wearing a
    // menu item.
    const shell = read("src/components/docs/docsNav.ts");
    const linked = [...shell.matchAll(/"\/docs\/([a-z/-]+)"/g)].map((m) => m[1]);
    const slugs = new Set(docPageSlugs());
    const dangling = [...new Set(linked)].filter((s) => !slugs.has(s));
    expect(dangling, `sidebar links with no page: ${dangling.join(", ")}`).toEqual([]);
  });
});
