import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/semantics_/example")({
  head: () => ({
    meta: [
      { title: "A semantic model, start to finish — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "One semantic model built step by step: a fact table and a metric, dimensions, a join, the grain stated, a derived metric, what the agent sees, and certifying and sharing it.",
      },
      {
        property: "og:title",
        content: "A semantic model, start to finish — AgentSwarms Documentation",
      },
      { property: "og:description", content: "One model, built in seven steps." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/semantics/example" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/semantics/example" }],
  }),
  component: SemanticsExamplePage,
});

function SemanticsExamplePage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="A semantic model, start to finish"
        description="One semantic model built step by step: a fact table and a metric, dimensions, a join, the grain stated, a derived metric, what the agent sees, and certifying and sharing it."
      />
      <P>
        Part of the <DocLink to="/docs/semantics">Semantic Layer</DocLink> guide. Seven steps from a
        fact table to a certified, shared model.
      </P>

      <H2 id="example-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            Two tables to model: one row per thing you count (here <C>orders</C>) and a table that
            describes it (<C>customers</C>), as a dataset, in a connected warehouse or in your
            lakehouse (
            <DocLink to="/docs/semantics/modelling" hash="source">
              Where a model&apos;s table comes from
            </DocLink>
            ).
          </>,
          <>
            <strong>Analysis → Semantic Layer → New model</strong> opens the editor every step below
            uses: <strong>Source &amp; joins</strong>, <strong>Fields</strong>,{" "}
            <strong>Query</strong> and <strong>History &amp; usage</strong>.
          </>,
          <>
            For step 6, <strong>AI Analyst</strong> (also under Analysis) with a reasoning model you
            can use. For step 7, a super admin to share the model under <strong>Admin → IAM</strong>
            .
          </>,
        ]}
      />

      <H2 id="worked">Worked example — one model, start to finish</H2>
      <P>
        Every piece above in one place, built in the order you would actually build it. The
        situation: an <C>orders</C> table, a <C>customers</C> table, and a finance team that has
        been arguing about what "revenue" means because three dashboards compute it three ways.
      </P>

      <H3 id="worked-1">1. Start from the fact table and one metric</H3>
      <P>
        Resist modelling everything. One metric that replaces a disputed number is worth more than
        twenty nobody asked for, and it is how you find out whether the grain is what you assumed.
      </P>
      <Code lang="Model">{`source table:  orders
grain:         one row per order

metric  net_revenue
  agg      sum
  sql      amount
  filters  status = 'settled', is_refund = false
  format   currency
  label    Net revenue`}</Code>
      <P>
        The filters are the whole point. "Revenue" was ambiguous because each dashboard remembered a
        different subset of them; written here once, every consumer inherits the same definition.
      </P>

      <H3 id="worked-2">2. Add the dimensions people slice by</H3>
      <Code lang="Dimensions">{`dimension  order_month   type time    sql date_trunc('month', created_at)
dimension  region        type string  sql region
dimension  segment       type string  sql customers.segment   -- needs the join below`}</Code>
      <P>
        Add dimensions that answer questions people ask, not every column that exists. Each one is
        something the agent may group by, and a catalogue full of noise makes it choose worse — the
        selected model's catalogue goes into the prompt on every call.
      </P>

      <H3 id="worked-3">3. Join the dimension table</H3>
      <Code lang="Join">{`join  customers
  type  LEFT
  on    orders.customer_id = customers.id
  card  many_to_one`}</Code>
      <Callout kind="warn" title="The cardinality is a promise, and it is checked">
        Declaring <C>many_to_one</C> asserts that each order matches at most one customer. If it is
        wrong — a customers table with duplicate ids — the join multiplies order rows and{" "}
        <C>net_revenue</C> silently doubles. That is the fan-out this layer refuses rather than
        computes, which is exactly why the declaration exists instead of being inferred.
      </Callout>

      <H3 id="worked-4">4. State the grain, so a wrong join fails loudly</H3>
      <Code lang="Trust checks">{`grain assertion:  order_id is unique
measurement:      net_revenue is additive over time and region`}</Code>
      <P>
        These are what turn a modelling mistake into an error message instead of a number that is
        merely wrong. Without the grain assertion, the duplicated-customer case above produces a
        confident, doubled figure and nothing to notice.
      </P>

      <H3 id="worked-5">5. Add the derived metric that caused the argument</H3>
      <Code lang="Derived metric">{`metric  average_order_value
  agg      derived
  sql      {net_revenue} / NULLIF({order_count}, 0)
  format   currency

metric  order_count
  agg      count`}</Code>
      <Callout kind="why" title="Why a derived metric rather than one SQL expression">
        Written as <C>SUM(amount) / COUNT(*)</C> it is a new definition of revenue that nobody
        reviewed — and one that quietly disagrees with <C>net_revenue</C>, because it forgot the
        settled-and-not-refunded filters. Referencing <C>{"{net_revenue}"}</C> means there is one
        definition of revenue in the system, and average order value cannot drift from it. The{" "}
        <C>NULLIF</C> is not decoration: a month with no orders divides by zero otherwise.
      </Callout>

      <H3 id="worked-6">6. Check what the agent will see</H3>
      <P>
        An agent reads each field&apos;s name with its label, description and synonyms. On the{" "}
        <strong>Fields</strong> tab, the pencil at the end of a row (<strong>Agent details</strong>)
        opens them. They should read like a menu a human could use: clear labels, and synonyms for
        the words your team actually says (<em>"turnover"</em>, <em>"sales"</em>).
      </P>

      <Shot
        src="/docs-shots/semantics/agent-details.png"
        alt="The region dimension of the SaaS Sales model with its agent details open under the row: a Label box reading Region, an empty Synonyms box, an empty description box, and Sampled values (measured by Validate): AMER, APJ, EMEA"
        width={752}
        height={215}
        caption="The pencil on the region row opens what an agent reads about it: the label, synonyms, a description, and the values Validate sampled (AMER, APJ, EMEA here). Synonyms and the description start empty; fill them in the words your team uses."
      />
      <P>
        Then ask <strong>AI Analyst</strong> something the model covers and open the step. A step
        the model compiled carries a badge with a shield and the model&apos;s name, and its SQL
        holds the filters and the join. A step without the badge fell back to SQL the analyst wrote
        (
        <DocLink to="/docs/bi/analyst" hash="analyst-governed">
          Governed steps
        </DocLink>
        ): usually a field it asked for that the model does not have.
      </P>

      <H3 id="worked-7">7. Certify it, then share it</H3>
      <P>
        Once someone who owns the numbers has checked them, set the status in the model&apos;s
        header (it appears once the model is saved) from <strong>Draft</strong> to{" "}
        <strong>Certify</strong>. That re-runs every validation check against the live source and
        refuses if one fails; editing the definition later drops it back to draft. Then share it
        under <strong>Admin → IAM</strong>, with a row filter if different readers should see
        different slices. For a semantic model the filter names a dimension, so one grant on{" "}
        <C>region</C> filtered by <C>{"{{user.region}}"}</C> scopes every member of a group to their
        own region. See{" "}
        <DocLink to="/docs/iam" hash="attributes">
          user attributes
        </DocLink>
        .
      </P>
      <Callout kind="info" title="What you have now">
        One place where revenue is defined, a join whose shape is asserted rather than hoped for, a
        derived metric that cannot drift from its parent, and an agent that answers with the finance
        team's definition instead of inventing a plausible one per question. The dashboards that
        disagreed can now be pointed at the same metric — which is the argument ending, not a report
        about it.
      </Callout>

      <NextPrev current="/docs/semantics/example" />
    </>
  );
}
