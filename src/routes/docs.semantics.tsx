import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  DocLink,
  DocsHeader,
  GuideMap,
  H2,
  NextPrev,
  P,
  Shot,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/semantics")({
  head: () => ({
    meta: [
      { title: "Semantic Layer — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Define metrics and dimensions once so every dashboard, agent and query returns the same number for the same question.",
      },
      { property: "og:title", content: "Semantic Layer — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Governed metrics — one definition of revenue, everywhere.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/semantics" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/semantics" }],
  }),
  component: SemanticsPage,
});

function SemanticsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Semantic Layer"
        description="A metric defined once and reused everywhere. It exists so that two people asking the same question of the same data cannot get two different answers."
      />

      <P>
        Open <strong>Analysis → Semantic Layer</strong>. You define <strong>metrics</strong>{" "}
        (numbers) and <strong>dimensions</strong> (ways to slice them) over your tables; the
        platform compiles a request for them into SQL and runs it.
      </P>

      <Callout kind="why">
        Without this layer, "revenue" is whatever SQL the last person wrote. One analyst excludes
        refunds, another includes tax, an agent invents a third variation — and all three are
        defended in a meeting. A metric definition makes the choice once, in the open, and every
        consumer inherits it.
      </Callout>

      <Shot
        src="/docs-shots/semantics/models.png"
        alt="The Semantic Layer on its Models tab: Import from dbt and New model, the Models and Metrics tabs, a search box, and a table of six semantic models with each one's name and description, the table it is built on, its status and when it was updated"
        width={732}
        height={628}
        caption="Analysis → Semantic Layer. Each model sits on one table or view and defines the metrics and dimensions that dashboards and agents share."
      />

      <H2 id="tabs">Models and Metrics</H2>
      <P>
        The page has two tabs. <strong>Models</strong> lists the semantic models you own and the
        ones shared with you: each row gives the table it is built on, how many dimensions and
        metrics it defines, whether it is certified, draft or deprecated, and when it last changed.
        Select a model&apos;s name to open it full width; <strong>All models</strong> goes back, and
        asks first if the model has unsaved changes.
      </P>
      <P>
        <strong>Metrics</strong> is the catalog everyone else browses: every metric of every model
        you can read, searchable by its name, label, description and synonyms. Each row says what
        decides whether to trust it — whether its model is certified, when the data behind it last
        loaded, and which dashboards already use it. Usage is evidence of use, never proof of
        disuse: when the scan of dashboards could not read them all, the row says so instead of
        claiming the metric is unused. A link to a metric, from search or an older bookmark, opens
        this tab with that metric&apos;s name in the search.
      </P>

      <H2 id="guide">What you can do here</H2>
      <GuideMap
        groups={[
          {
            title: "Build a model",
            body: "A table, the metrics measured on it, and the dimensions people slice by.",
            links: [
              {
                to: "/docs/semantics/modelling",
                hash: "model",
                label: "Know the pieces and their fields",
              },
              {
                to: "/docs/semantics/modelling",
                hash: "source",
                label: "Choose where its table comes from",
              },
              { to: "/docs/semantics/modelling", hash: "define", label: "Define a metric" },
              {
                to: "/docs/semantics/modelling",
                hash: "joins",
                label: "Join across a star schema",
              },
              { to: "/docs/semantics/example", hash: "worked", label: "Follow a worked example" },
            ],
          },
          {
            title: "Make its numbers trustworthy",
            body: "Checks that fail loudly, and time handled once for everyone.",
            links: [
              { to: "/docs/semantics/trust", hash: "trust", label: "Check grain and measurement" },
              {
                to: "/docs/semantics/trust",
                hash: "period-filters",
                label: "Filter a time dimension to a period",
              },
              { to: "/docs/semantics/trust", hash: "fiscal", label: "Use a fiscal calendar" },
              {
                to: "/docs/semantics/trust",
                hash: "compare",
                label: "Compare with the previous period",
              },
              { to: "/docs/semantics/trust", hash: "rollups", label: "Answer from a rollup" },
            ],
          },
          {
            title: "Put it to use",
            body: "Dashboards, agents and code all asking for the same metric.",
            links: [
              { to: "/docs/semantics", hash: "consumers", label: "See who uses it" },
              {
                to: "/docs/semantics",
                hash: "metric-vs-sql",
                label: "Decide between a metric and plain SQL",
              },
              {
                to: "/docs/semantics/trust",
                hash: "agent-catalog",
                label: "See what an agent is shown",
              },
              {
                to: "/docs/semantics/practice",
                hash: "access",
                label: "Share it with row-level security",
              },
              {
                to: "/docs/semantics/practice",
                hash: "certification",
                label: "Certify it and track its history",
              },
            ],
          },
        ]}
      />

      <H2 id="consumers">Who uses it</H2>
      <Table
        headers={["Consumer", "How"]}
        rows={[
          [
            <DocLink key="bi" to="/docs/bi">
              Dashboards
            </DocLink>,
            "Two doors to the same tile. From the runner here, Add to dashboard. Or from the builder's Data source picker, choose Governed metrics (Semantic Layer): pick a model, tick metrics and group-bys (time dimensions take a grain), preview — a rollup-answered preview says so, and a restricted share marks the numbers as your scoped view — and insert, no SQL involved. Either way the tile inherits the definition and updates if it changes, including its display format, so a currency metric charts as currency, not a bare number. The Add to dashboard dialog fills its title, chart and project when it opens, and keeps what you type or pick from then on.",
          ],
          [
            "Agents",
            <>
              Enable the <C key="m">metric_query</C> tool. The agent asks for a metric by name with
              dimensions and filters — it never re-derives the number.
            </>,
          ],
          [
            <DocLink key="gw" to="/docs/gateway">
              Any application
            </DocLink>,
            <>
              A gateway key with the <C key="s">metrics</C> scope lists models at{" "}
              <C key="l">GET /api/v1/metrics</C> and queries them at{" "}
              <C key="q">POST /api/v1/metrics/query</C> — the same definitions, share policies and
              audit row, reached from a spreadsheet, a notebook or another product.
            </>,
          ],
          [
            <DocLink key="p" to="/docs/playground">
              Agent Chat
            </DocLink>,
            "Answers about governed numbers come back consistent with the dashboards showing the same metric.",
          ],
          [
            <DocLink key="ai" to="/docs/bi">
              BI AI analyst
            </DocLink>,
            "When it writes SQL for a chart or an AI-generated dashboard, the governed definitions for the tables in play are injected into its context with an instruction to compute those metrics with exactly the defined expression — so ad-hoc BI agrees with the metric tiles instead of improvising a different formula.",
          ],
        ]}
      />
      <Callout kind="info">
        When an agent answers from a metric, the source shown under the answer names the metric and
        marks it as coming from the semantic layer — so a reader can tell a governed number from an
        ad-hoc query at a glance.
      </Callout>

      <H2 id="metric-vs-sql">Metric or plain SQL?</H2>
      <Table
        headers={["Use a metric when", "Use SQL when"]}
        rows={[
          ["The number appears in more than one place", "It's a one-off investigation"],
          ["People would argue about its definition", "The shape is exploratory and changing"],
          ["An agent might be asked for it", "You need a join or window the layer doesn't model"],
          [
            "It must stay consistent as the data model changes",
            "You're prototyping and will discard it",
          ],
        ]}
      />

      <NextPrev current="/docs/semantics" />
    </>
  );
}
