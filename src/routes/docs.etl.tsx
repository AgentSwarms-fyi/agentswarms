import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  GuideMap,
  H2,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Steps,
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

      <Shot
        src="/docs-shots/etl/pipelines.png"
        alt="The ETL Pipelines page: one strip of figures for pipelines, scheduled, running now, runs, success rate, rows loaded and runtime over seven days; a Start row with Blank pipeline and five patterns, each drawn for what it does — Incremental load with watermark, Medallion branch-out, SCD Type 2 dimension history, Orders ↔ payments reconciliation and Fuzzy contact dedupe; then the Pipelines and Recent runs tabs and a search box"
        width={732}
        height={688}
        caption="Data engineering → ETL Pipelines. Start from a blank pipeline or a pattern; New pipeline offers every pattern, a sixth (clickstream sessionization) among them."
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
              {
                to: "/docs/etl",
                hash: "first-pipeline",
                label: "Tutorial: load only what changed",
              },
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
                to: "/docs/etl/cdc",
                label: "Keep a copy in step, deletes included (change data capture)",
              },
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

      <H2 id="first-pipeline">Tutorial: load only what changed</H2>
      <P>
        A pipeline that copies a whole source on every run fills an append target with the same rows
        again and again. An incremental load copies only the rows that changed since the last run,
        and to know what &ldquo;since the last run&rdquo; means it keeps one value between runs: the{" "}
        <em>watermark</em>, here the newest <C>updated_at</C> it has loaded. You will run the{" "}
        <strong>Incremental load with watermark</strong> sample until it has nothing left to load,
        give it a new order, then a late one it will never load, and see why. What follows is what
        one run on 5 December 2026 showed.
      </P>
      <Prereqs
        items={[
          <>
            A storage source for the output, added under <strong>Data Catalog → Sources</strong>: an
            S3 bucket or an S3-compatible store such as MinIO. The sample writes its rows there, and
            keeps its watermark there too.
          </>,
          <>
            Nothing else. The sample reads <C>orders.csv</C> from your own install (under{" "}
            <C>/etl-samples/</C>): 308 rows of 300 orders, since 8 rows appear twice, updated
            between 1 and 27 August 2026.
          </>,
        ]}
      />
      <Steps
        items={[
          {
            title: "Create the pipeline from the sample",
            body: (
              <>
                In <strong>Data engineering → ETL Pipelines</strong>, select{" "}
                <strong>New pipeline</strong>. Choose the tile{" "}
                <strong>Incremental load with watermark</strong> and type a name,{" "}
                <C>orders_incremental</C>; <strong>Create</strong> stays unavailable until the name
                is there. Press <strong>Create</strong> (or Enter). The editor opens on the{" "}
                <strong>Build</strong> tab with the sample&apos;s Python. Read <C>entrypoint</C>: it
                reads the watermark, keeps the rows whose <C>updated_at</C> is greater than it,
                appends them, and only then writes the new watermark.
              </>
            ),
          },
          {
            title: "Point it at a bucket",
            body: (
              <>
                Open <strong>Settings</strong> and set{" "}
                <strong>Default destination (storage source)</strong> to your bucket (here{" "}
                <C>MinIO local etl demo</C>), then <strong>Save</strong>. A code pipeline is handed
                that bucket as environment variables when it runs; the sample needs it, because the
                watermark lives in the bucket as a small file, <C>_state/orders_watermark.json</C>,
                next to the data it describes.
              </>
            ),
          },
          {
            title: "Run it",
            body: (
              <>
                Select <strong>Run now</strong>. The <strong>Runs</strong> tab shows the run{" "}
                <C>Queued</C>, then <C>Running</C>, then <C>Succeeded</C> after{" "}
                <strong>1m 58s</strong> with <strong>308 rows</strong>. Most of that time is the
                first run&apos;s cold start and the install of the sample&apos;s five packages.
                Press <strong>Logs</strong>:
                <Code lang="Run 1">{`[etl] installing 5 package(s)
[etl] {"rows_loaded": 308, "previous_watermark": "1970-01-01T00:00:00Z", "new_watermark": "2026-08-27T22:34:00Z", "source_rows_seen": 308}`}</Code>
                <p className="mt-3">
                  With no watermark file yet, the sample starts from 1970, so every row is newer.
                  The new watermark is the newest <C>updated_at</C> among the rows it loaded. All
                  308 rows went in, the 8 repeated ones too: an incremental load copies what
                  changed, and removing duplicates is a separate step.
                </p>
              </>
            ),
          },
          {
            title: "Run it again",
            body: (
              <>
                Select <strong>Run now</strong> again. It succeeds in <strong>35s</strong> with{" "}
                <strong>0 rows</strong>:
                <Code lang="Run 2">{`[etl] {"rows_loaded": 0, "previous_watermark": "2026-08-27T22:34:00Z", "new_watermark": "2026-08-27T22:34:00Z", "source_rows_seen": 308}`}</Code>
                <p className="mt-3">
                  It read all 308 rows and kept none. The watermark decides what is loaded, not what
                  is read: a file can only be read whole. A source that can filter, a database or an
                  API with a <C>since</C> parameter, should be asked for the newer rows alone, with
                  the same watermark in its query.
                </p>
              </>
            ),
          },
          {
            title: "Give it a new order",
            body: (
              <>
                The sample file never changes, so make the source move. On the{" "}
                <strong>Build</strong> tab, add two lines after{" "}
                <C>df = _fetch_csv(&apos;orders.csv&apos;)</C>, indented like it:
                <Code lang="python">{`    new = {'order_id': 'ORD-1300', 'customer_id': 'C001', 'order_date': '2026-12-05', 'updated_at': '2026-12-05T10:00:00Z', 'amount': 120.0, 'currency': 'USD', 'status': 'completed', 'country': 'DE'}
    df = pd.concat([df, pd.DataFrame([new])], ignore_index=True)`}</Code>
                <p className="mt-3">
                  Select <strong>Run now</strong>; with unsaved changes it saves them first. It
                  succeeds with <strong>1 row</strong>:
                </p>
                <Code lang="Run 3">{`[etl] {"rows_loaded": 1, "previous_watermark": "2026-08-27T22:34:00Z", "new_watermark": "2026-12-05T10:00:00Z", "source_rows_seen": 309}`}</Code>
                <p className="mt-3">
                  The source now has 309 rows, and only the new order is newer than the watermark,
                  which moves up to that order&apos;s time. Run once more and it loads 0 again: the
                  new order is now behind the watermark too.
                </p>
              </>
            ),
          },
          {
            title: "Send it a late order",
            body: (
              <>
                Change the added order to <C>ORD-1301</C> with an <C>updated_at</C> of{" "}
                <C>2026-11-30T00:00:00Z</C>, as if a system that was offline for a week sent it now,
                and run. <strong>0 rows</strong>:
                <Code lang="Late order">{`[etl] {"rows_loaded": 0, "previous_watermark": "2026-12-05T10:00:00Z", "new_watermark": "2026-12-05T10:00:00Z", "source_rows_seen": 309}`}</Code>
                <p className="mt-3">
                  The run saw the order (309 rows) and kept nothing: it is older than the watermark,
                  so this pipeline will never load it. That is the price of a watermark on a time
                  the source sets. Rows must arrive in that order, and a strict &ldquo;greater
                  than&rdquo; also skips a row that arrives later with the very same time as the
                  watermark.
                </p>
              </>
            ),
          },
          {
            title: "Clean up",
            body: (
              <>
                Remove the two lines you added and <strong>Save</strong>. To keep nothing, use{" "}
                <strong>Settings → Delete pipeline</strong>; the files it wrote stay in the bucket.
              </>
            ),
          },
        ]}
      />
      <Callout kind="info" title="What to take from it">
        <UL>
          <li>
            <strong>The watermark is written after the data.</strong> A run that fails between the
            two leaves the old watermark, so the next run loads those rows again. Rows can be loaded
            twice, never skipped; an append target therefore wants a key to deduplicate on.
          </li>
          <li>
            <strong>
              Comparing times as text works here only because every value has one form
            </strong>
            , <C>2026-08-01T07:13:00Z</C>. A source that mixes forms or time zones needs its column
            turned into real timestamps first, with <C>pd.to_datetime(…, utc=True)</C>.
          </li>
          <li>
            <strong>Late rows need a margin.</strong> Read from a little before the watermark (an
            hour, a day) and load with a merge on the order&apos;s key instead of an append, so the
            overlap updates rows instead of repeating them. Or take the position from the
            source&apos;s own change log, which change data capture does.
          </li>
          <li>
            <strong>Starting over</strong> means deleting the watermark file. The next run then
            loads every row again, appended to the ones already there, so clear the output with it.
          </li>
          <li>
            On the canvas you do not write any of this: a database or storage source takes an{" "}
            <DocLink to="/docs/etl/running" hash="incremental">
              incremental cursor column
            </DocLink>
            , and the platform keeps the watermark for you.
          </li>
        </UL>
      </Callout>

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
