import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  DocLink,
  DocsHeader,
  GuideMap,
  H2,
  NextPrev,
  P,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/etl")({
  head: () => ({
    meta: [
      { title: "ETL Pipelines — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Move data from APIs, databases, warehouses and files into destinations your catalog, BI and agents can query — on a visual canvas, in Python, or generated with AI.",
      },
      { property: "og:title", content: "ETL Pipelines — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Extract, transform and load — sandboxed, scheduled, and catalogued.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/etl" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/etl" }],
  }),
  component: EtlDocsPage,
});

function EtlDocsPage() {
  return (
    <>
      <DocsHeader
        title="ETL Pipelines"
        description="Move data from APIs, databases, warehouses and files into destinations the Data Catalog, BI, the AI Analyst and agents can query. Build on a visual canvas, write Python, or generate it with AI — every run executes in the same sandboxed runtime with full logs and audit."
      />

      <H2 id="guide">What you can do here</H2>
      <GuideMap
        groups={[
          {
            title: "Build a pipeline",
            body: "On a canvas, in code, or drafted by AI from a description.",
            links: [
              {
                to: "/docs/etl",
                hash: "when-to-use",
                label: "Decide whether a pipeline is the right tool",
              },
              { to: "/docs/etl", hash: "samples", label: "Start from a sample" },
              { to: "/docs/etl/building", hash: "canvas", label: "Build one on the canvas" },
              { to: "/docs/etl/building", hash: "code", label: "Write one in code" },
              { to: "/docs/etl/building", hash: "ai", label: "Draft one with AI" },
            ],
          },
          {
            title: "Connect it",
            body: "The systems it reads and writes, and the secrets it uses.",
            links: [
              {
                to: "/docs/etl/building",
                hash: "connections",
                label: "See which systems it connects to",
              },
              {
                to: "/docs/etl/building",
                hash: "credentials",
                label: "Keep credentials as secrets",
              },
            ],
          },
          {
            title: "Run and schedule it",
            body: "Where a run executes, on what engine, and when.",
            links: [
              { to: "/docs/etl/running", hash: "how-it-runs", label: "Know how a run executes" },
              {
                to: "/docs/etl/running",
                hash: "engines",
                label: "Choose the sandbox or a Spark cluster",
              },
              {
                to: "/docs/etl/running",
                hash: "scheduling",
                label: "Schedule, trigger and chain runs",
              },
              { to: "/docs/etl/running", hash: "incremental", label: "Load only what changed" },
              {
                to: "/docs/etl/running",
                hash: "retries",
                label: "Retry, and stop runs overlapping",
              },
            ],
          },
          {
            title: "Deliver and operate",
            body: "Send results on, watch runs, and size the machines.",
            links: [
              {
                to: "/docs/etl/delivering",
                hash: "reverse-etl-saas",
                label: "Write back into a SaaS tool",
              },
              {
                to: "/docs/etl/delivering",
                hash: "ecosystem",
                label: "See where the data goes next",
              },
              {
                to: "/docs/etl/operating",
                hash: "observability",
                label: "Read logs, audit and access",
              },
              { to: "/docs/etl/operating", hash: "sizing", label: "Size it for your data" },
              { to: "/docs/etl", hash: "limits", label: "Know its limits" },
            ],
          },
        ]}
      />

      <H2 id="when-to-use">When a pipeline is the right tool</H2>
      <P>
        AgentSwarms has three ways to reshape data, and they are deliberately not the same feature.{" "}
        <DocLink to="/docs/data-prep">Data preparation</DocLink> transforms tables the platform can
        already query, in place. The <DocLink to="/docs/semantics">Semantic Layer</DocLink> defines
        governed metrics over warehouse tables. An{" "}
        <strong>ETL pipeline moves data between systems</strong>: it exists for the work the other
        two cannot express — calling an external API, converting raw bucket files, reading one
        database and writing another, or any transform that wants a real programming language.
      </P>
      <Table
        headers={["You want to…", "Use"]}
        rows={[
          [
            "Join and clean tables already in the platform",
            <DocLink key="a" to="/docs/data-prep">
              Data preparation
            </DocLink>,
          ],
          [
            "Define a governed metric over warehouse tables",
            <DocLink key="b" to="/docs/semantics">
              Semantic Layer
            </DocLink>,
          ],
          ["Pull an external API into analysable tables", "ETL pipeline"],
          ["Convert raw bucket files into queryable tables", "ETL pipeline"],
          ["Copy between databases, or database → storage", "ETL pipeline"],
          ["Transforms needing custom logic or libraries", "ETL pipeline"],
        ]}
      />

      <H2 id="samples">Sample pipelines</H2>
      <P>
        The New pipeline dialog offers six worked scenarios, each solving a classically hard ETL
        problem against messy demo datasets bundled with the app (under <C>/etl-samples/</C> on your
        own deployment — the runs fetch them from your instance&apos;s origin, so they work
        offline). Pick your destination bucket under Settings and run.
      </P>
      <P>
        Enter in the dialog&apos;s name field creates the pipeline, like Create. A second Enter
        while the first is saving is ignored, so a quick double press makes one pipeline and no
        &ldquo;duplicate key&rdquo; error. Pipeline names are unique per user.
      </P>
      <Table
        headers={["Sample", "The hard part it solves"]}
        rows={[
          [
            "Medallion branch-out",
            "One messy source fans to silver rows, gold KPIs and a quarantine of rejects with reasons — branching and multiple targets.",
          ],
          [
            "Orders ↔ payments reconciliation",
            "Full outer join plus per-row classification: missing, duplicate, mismatched and orphan payments land in an exception report.",
          ],
          [
            "SCD Type 2 dimension history",
            "Changed dimension rows close out with validity ranges instead of being overwritten — the pipeline reads its own destination back to compute the delta.",
          ],
          [
            "Incremental load with watermark",
            "Only rows newer than the last run, with the watermark persisted in the destination bucket. Run twice; the second load is empty.",
          ],
          [
            "Fuzzy contact dedupe",
            "Two CRM exports with clashing name/phone/email formats become one golden table via canonical match keys and survivorship rules.",
          ],
          [
            "Clickstream sessionization",
            "Shuffled events become per-user sessions under a 30-minute inactivity rule — stateful windowing after restoring time order.",
          ],
        ]}
      />

      <H2 id="limits">Limits, stated plainly</H2>
      <UL>
        <li>
          Database connectivity covers the three wire families in the table above; the rest stage
          through object storage. The refusal happens at save time, with the message telling you so.
        </li>
        <li>
          One run = one container: data is processed in memory on a single machine. Size guidance
          and the scale-out story live in the two sections above.
        </li>
        <li>
          The first run pays a cold start plus a package install — a couple of minutes for the full
          stack. Later runs on a warm image are much faster.
        </li>
        <li>
          Three runs may execute concurrently per account; the trigger endpoint answers 409 when the
          pipeline has no capacity to start.
        </li>
      </UL>

      <NextPrev current="/docs/etl" />
    </>
  );
}
