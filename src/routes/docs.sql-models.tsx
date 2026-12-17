import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  FieldList,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/sql-models")({
  head: () => ({
    meta: [
      { title: "SQL Models — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "A transformation layer over the lakehouse: models that reference each other with ref(), built in dependency order, with tests that stop a broken model reaching everything downstream.",
      },
      { property: "og:title", content: "SQL Models — AgentSwarms Documentation" },
      {
        property: "og:description",
        content:
          "Models that name each other, built in order, with tests that stop the damage spreading.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/sql-models" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/sql-models" }],
  }),
  component: SqlModelsDocsPage,
});

function SqlModelsDocsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="SQL Models"
        description="A model is one SELECT that becomes a lakehouse table. ref('other') names another model, which both declares the dependency and resolves to its table. A build walks the graph in dependency order, so a staging table is always rebuilt before the fact that reads it."
      />

      <Shot
        src="/docs-shots/sql-models/list.png"
        alt="The SQL Models page: Build all and New model, the Models, Build order and Builds tabs, a search box, and a table of nine models with each one's kind (table, history, incremental or view), its last build — a coloured dot, built, edited or never built, and when — and its row count"
        width={732}
        height={728}
        caption="Data engineering → SQL Models. The dot is the state of each model's last build; edited means the model changed after it was built."
      />

      <H2 id="what">What it is</H2>
      <P>
        The vocabulary is dbt&apos;s on purpose: if you have written a dbt project you already know
        what a model, a ref, a materialization and a <C>not_null</C> test are. What is deliberately
        absent is Jinja, macros, seeds and packages. The gap this closes is{" "}
        <strong>ordered transformation</strong>, not a templating language.
      </P>
      <P>
        Find it under <strong>Data engineering → SQL Models</strong>.
      </P>

      <H2 id="why">Why this and not a materialized view</H2>
      <P>
        A <DocLink to="/docs/lakehouse">materialized view</DocLink> already turns one query into one
        table on a schedule. What it cannot do is the thing every warehouse team actually has: a set
        of tables that depend on each other. Two behaviours follow from the graph, and neither is
        available without it.
      </P>
      <UL>
        <li>
          <strong>Order.</strong> A model is built only after everything it refs. A fact rebuilt on
          one schedule while its staging table is rebuilt on another leaves the two disagreeing for
          however long the gap is.
        </li>
        <li>
          <strong>Propagation.</strong> When a model fails — or an <C>error</C> test on it fails —
          everything downstream is <strong>skipped</strong>, not built. A fact silently rebuilt from
          a staging table you already know is broken is the failure mode this exists to prevent.
        </li>
      </UL>
      <P>
        A model and a materialized view cannot claim the same <C>schema.table</C>. Saving a model
        over an existing view&apos;s target is refused by name.
      </P>

      <H2 id="model-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A lakehouse schema you can write to. <strong>New model</strong> stays disabled until
            there is one; see <DocLink to="/docs/lakehouse">Lakehouse</DocLink>.
          </>,
          <>The tables the model reads, in the lakehouse or as other models.</>,
        ]}
      />

      <H2 id="create-model">Create a model</H2>
      <Steps
        items={[
          {
            title: "Start one",
            body: (
              <>
                In <strong>Data engineering → SQL Models</strong>, select <strong>New model</strong>
                .
              </>
            ),
          },
          {
            title: "Name it and write its SELECT",
            body: (
              <>
                Fill in the fields below. Refer to another model as <C>{"ref('name')"}</C>, which
                also tells the build to make that one first.
              </>
            ),
          },
          {
            title: "Preview it",
            body: (
              <>
                Select <strong>Preview</strong> to run the SELECT and see its first rows before
                anything is written.
              </>
            ),
          },
          {
            title: "Create it, then build",
            body: (
              <>
                Select <strong>Create</strong> (or <strong>Save</strong> for an existing model).
                Building writes the table: <strong>Build this and what it reads</strong> builds it
                with the models it reads, and <strong>Build all</strong> builds every active model
                in order. See{" "}
                <DocLink to="/docs/sql-models" hash="building">
                  Building
                </DocLink>
                .
              </>
            ),
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "Name",
            required: true,
            example: <C>stg_orders</C>,
            body: "The table it becomes, and how other models refer to it with ref().",
          },
          {
            name: "Schema",
            required: true,
            default: "the first lakehouse schema you can write to",
            body: "Where the table is written. Only schemas you can write to are offered.",
          },
          {
            name: "Stored as",
            required: false,
            default: "Table",
            limits:
              "Table (rows written at build time), View (the query runs on every read), Incremental (adds or updates only the new rows) or History (keeps every version of each row).",
            body: "See How a model is stored below for when each is right.",
          },
          {
            name: "Unique key",
            required: false,
            limits: "Incremental and History only; up to 8 columns, separated by commas.",
            body: "The columns that identify a row. An incremental model merges on it (a row already there is replaced by a newer version of itself); a history model needs it to know which rows are versions of one another.",
          },
          {
            name: "Updated-at column",
            required: false,
            limits: "Incremental and History only; a DATE, TIMESTAMP or TIMESTAMPTZ column.",
            body: "When a row last changed. An incremental model reads only rows past the newest one it holds; a history model starts each version there (without it, at the build's time).",
          },
          {
            name: "Lookback (hours)",
            required: false,
            default: "0",
            limits: "Incremental only; 0 to 8,760. Needs a unique key and an updated-at column.",
            body: "How far behind the newest loaded row each build reads again, so rows that arrive late are still taken.",
          },
          {
            name: "SQL",
            required: true,
            body: "One SELECT. No Jinja or macros: the only templating is ref().",
          },
          {
            name: "Rebuild",
            required: false,
            default: "manual",
            limits: "only when asked, hourly, daily, weekly, cron, or keep fresh.",
            body: (
              <>
                How often it rebuilds on its own. With <em>cron</em>, a <strong>Cron</strong>{" "}
                expression (for example <C>0 6 * * *</C>) and a <strong>Timezone</strong> (default
                UTC). With <em>keep fresh</em>, <strong>Check every (minutes)</strong>, 5 to 1,440:
                see <a href="#keep-fresh">Keep a model fresh</a>.
              </>
            ),
          },
          {
            name: "Description",
            required: false,
            body: "One line on what the model is for.",
          },
          {
            name: "Tests",
            required: false,
            body: (
              <>
                Checks on its columns that run after each build; see{" "}
                <DocLink to="/docs/sql-models" hash="tests">
                  Tests
                </DocLink>
                .
              </>
            ),
          },
        ]}
      />

      <H2 id="writing">Writing a model</H2>
      <Code>{`select
  order_id,
  customer_id,
  cast(created_at as date) as order_date,
  amount
from analytics.raw_orders
where amount is not null`}</Code>
      <P>
        Saved as <C>stg_orders</C> into a schema you own, that becomes the table{" "}
        <C>&lt;schema&gt;.stg_orders</C> — the model&apos;s name <strong>is</strong> its table name,
        so there is one way to refer to it and no chance of the ref name and the physical name
        drifting apart. Then a model that reads it:
      </P>
      <Code>{`select
  order_date,
  count(*) as orders,
  sum(amount) as revenue
from ref('stg_orders')
group by 1`}</Code>
      <UL>
        <li>
          <C>ref(&apos;stg_orders&apos;)</C> is replaced with the quoted table before the query
          runs, and the dependency is recorded. Nothing else is templated.
        </li>
        <li>
          <strong>A ref inside a comment is not a dependency.</strong> A commented-out ref that
          still imposed a build order would refuse projects that are actually fine.
        </li>
        <li>
          <strong>A cycle is refused when you save</strong>, by name, with the loop spelled out —
          while the project still builds, rather than at the next scheduled build when nothing runs.
        </li>
        <li>
          Names are lower case letters, digits and underscores, starting with a letter or
          underscore.
        </li>
      </UL>

      <H3 id="materialization">How a model is stored</H3>
      <Table
        headers={["Stored as", "What a build does", "Use it when"]}
        rows={[
          [
            "Table",
            "Writes all the rows again (CREATE OR REPLACE).",
            "The default. Reads are fast and repeatable.",
          ],
          [
            "View",
            "Saves the query; it runs on every read.",
            "The model is cheap and you want it always current.",
          ],
          [
            "Incremental",
            "The first build writes every row; later builds add or update only the rows that may be new.",
            "The source is large and grows: events, orders, logs.",
          ],
          [
            "History",
            "Keeps every version of each row, with when it began and ended (SCD type 2).",
            "You need to know what a row said on a past date: a customer's tier, a price.",
          ],
        ]}
      />
      <P>
        A build lands as one DuckLake commit, so readers see the previous table or the new one and
        never a half-built one. A <strong>failed</strong> build leaves the previous table in place:
        stale data someone can see and diagnose beats no data at all.
      </P>
      <P>
        A build replaces only what that model built: each build marks its table or view with a
        comment DuckLake keeps. If a table imported, uploaded or created in SQL after the model was
        saved stands at its target, the build fails and names it, a scheduled build included. Rename
        the model, or rename or drop that table.
      </P>
      <P>
        A build&apos;s status and row count describe the definition that was built. Change a
        model&apos;s SQL, target, materialization, tests, unique key, updated-at column or lookback
        and it is marked <strong>edited</strong> until its next build: the previous build&apos;s
        figures are still shown, named as the previous definition&apos;s, and the table in the
        lakehouse is still that build&apos;s. Changing the description, tags or schedule changes
        nothing about what was built, and does not mark it.
      </P>

      <H3 id="incremental">Add only the new rows (Incremental)</H3>
      <P>
        An incremental model keeps its table between builds. Its first build writes every row of its
        SELECT, as a table does; each build after that reads only the rows that may be new and
        writes those:
      </P>
      <UL>
        <li>
          With an <strong>updated-at column</strong>, it reads the rows whose value is past the
          newest one already in the table, less the <strong>lookback</strong>: a lookback of 72
          takes rows that arrive up to three days late.
        </li>
        <li>
          With a <strong>unique key</strong>, it merges those rows on the key: a row already in the
          table is replaced only by a newer version of itself (an older copy that arrives late never
          wins), and a new key is added. When the SELECT returns a key twice, the newest copy is the
          one written.
        </li>
        <li>
          With an updated-at column and no key, it appends. That is why an append model has no
          lookback: rows read again would be added twice.
        </li>
      </UL>
      <Code lang="An incremental model: unique key order_id, updated-at column updated_at, lookback 72">{`select order_id, customer, status, amount, updated_at
from ref('stg_orders')`}</Code>
      <P>
        When the SELECT&apos;s columns change (one added, removed or retyped), the next build fails
        and names them: the table was made with the old shape. <strong>Rebuild in full</strong> next
        to <strong>Build this and what it reads</strong> drops the table and builds it again from
        the whole SELECT, after asking. The old table stays readable in its snapshots for as long as
        retention keeps them.
      </P>

      <H3 id="history">Keep every version (History)</H3>
      <P>
        A history model keeps one row per version of each key, with three columns it adds itself:{" "}
        <C>valid_from</C>, <C>valid_to</C> (empty while current) and <C>is_current</C>. Each build,
        in one transaction:
      </P>
      <Steps
        items={[
          {
            title: "Closes what changed",
            body: "The current version of every key whose columns changed gets a valid_to and stops being current. Columns are compared as values, NULL included; the key and the updated-at column are not compared, so a new timestamp alone is not a new version.",
          },
          {
            title: "Closes what left",
            body: "The current version of a key the SELECT no longer returns is closed at the build's time.",
          },
          {
            title: "Adds the new versions",
            body: "Every key without a current version gets one: new keys, and the ones just closed. valid_from is the updated-at column, or the build's time without one.",
          },
        ]}
      />
      <Code lang="What customers_history says on a past date">{`select code, tier
from analytics.customers_history
where valid_from <= timestamptz '2026-11-01 00:00:00+00'
  and (valid_to is null or valid_to > timestamptz '2026-11-01 00:00:00+00')`}</Code>
      <P>
        A history model needs a unique key, and its SELECT must return each key once: a build over a
        SELECT that repeats a key fails and names one. Its SELECT may not have columns named{" "}
        <C>valid_from</C>, <C>valid_to</C> or <C>is_current</C>. A model switched to History from
        Table needs <strong>Rebuild in full</strong> once to start its history; a full rebuild of a
        history model starts it again from today, and says so before it does.
      </P>

      <H2 id="tests">Tests</H2>
      <P>Tests run after a model builds, against the table it just wrote.</P>
      <Table
        headers={["Test", "Asserts"]}
        rows={[
          ["not_null", "A column is never null."],
          ["unique", "A column has no repeated value."],
          ["accepted_values", "A column is one of a list."],
          ["range", "A numeric column sits between two bounds."],
          ["row_count_min", "The table has at least N rows."],
        ]}
      />
      <UL>
        <li>
          <strong>error</strong> — the model is marked failed and everything downstream is skipped.
          Use it for anything that would make a dependant wrong.
        </li>
        <li>
          <strong>warn</strong> — the failure is recorded on the build and the build carries on.
        </li>
      </UL>
      <Callout title="A test that cannot run is not a pass">
        A misspelled column is recorded as an error, not a pass. A misspelling that read as a clean
        assertion for ever would be worse than having no test at all. And a model with no tests
        always counts as built, however wrong the rows are.
      </Callout>

      <H2 id="building">Building</H2>
      <UL>
        <li>
          <strong>Build all</strong> builds every active model, in order.
        </li>
        <li>
          <strong>Build this and what it reads</strong> builds one model with its ancestors —
          dbt&apos;s <C>+model</C>. Rebuilding a fact without the staging table it reads would leave
          the two disagreeing.
        </li>
        <li>
          <strong>A schedule on a model</strong> (hourly, daily, weekly, or a cron expression with a
          timezone) does the same thing on its own. Several due models for one owner become{" "}
          <strong>one</strong> build over the union of their ancestors, so a shared staging table is
          built once per sweep rather than once per dependant.
        </li>
        <li>
          <strong>Keep fresh</strong> checks every few minutes and builds only when it must: see
          below.
        </li>
        <li>
          <strong>Rebuild in full</strong> (incremental and history models) drops the table and
          builds it from the whole SELECT, after asking. The Builds list marks that model{" "}
          <em>rebuilt in full</em>, so a row count that dropped reads as the rebuild it was.
        </li>
        <li>
          <strong>Pausing</strong> a model stops it being rebuilt, not being read: its table stays
          on disk and <C>ref()</C> still resolves to it.
        </li>
        <li>
          <strong>Deleting</strong> a model deletes the definition. The table stays, because a
          dashboard or an agent may still be reading it — drop it from the Lakehouse page if you
          want it gone. Models that still ref a deleted one are named when you delete it.
        </li>
      </UL>
      <P>
        Scheduled builds ride the same sweep as every other schedule on the platform, with the same
        compare-and-set claim, so every replica behind a load balancer can run it without building
        twice.
      </P>

      <H3 id="keep-fresh">Keep a model fresh</H3>
      <P>
        <strong>Rebuild</strong> → <em>keep fresh</em> keeps a model close behind what it reads
        without rebuilding it for nothing. Every <strong>Check every (minutes)</strong> (5 to
        1,440), the scheduler asks whether any table the model reads, a lakehouse table or another
        model&apos;s, has a newer snapshot than the one its last successful build read. Only then
        does it build, with its ancestors as any scheduled build does; otherwise the check was the
        whole of its turn. So the model is never more than about that many minutes, plus a build,
        behind its sources, and a quiet source costs nothing. A check that cannot be made builds the
        model anyway: a stale table is what this schedule is for avoiding.
      </P>

      <H2 id="metrics">After it builds: naming what the columns mean</H2>
      <P>
        A model produces a <strong>table</strong>. It does not say that <C>net_usd</C> summed is
        &ldquo;revenue&rdquo;, that only completed orders count, or that nobody outside Finance may
        see the margin. That is the <DocLink to="/docs/semantics">semantic layer</DocLink>, and the
        two are meant to be used together.
      </P>
      <UL>
        <li>
          Build the model. It writes <C>analytics.fct_orders</C>.
        </li>
        <li>
          Press <strong>Define metrics on this</strong> on the model, or on the table in the
          Lakehouse page.
        </li>
        <li>The semantic editor opens on that table. Name the metrics and dimensions once.</li>
        <li>
          Dashboards, the AI Analyst, agents through the <C>metric_query</C> tool and the{" "}
          <C>/api/v1/metrics</C> HTTP API then all compute them the same way.
        </li>
      </UL>
      <P>
        The lakehouse is reached as a warehouse connection whose provider is the built-in lakehouse,
        so this needs one connection row the first time. The button offers to create it, and asks
        only for a name.
      </P>
      <Callout title="Keep the division clean and both layers stay small">
        Shape belongs in the model: joins, filters, casts, deduplication, incremental history, done
        once at build time. Meaning belongs in the semantic layer: aggregations, ratios, fiscal
        calendars, row filters per role, resolved at query time.
      </Callout>

      <H2 id="governance">Governance</H2>
      <P>
        Everything a model does, it does <strong>as its owner</strong>. A schedule has no session
        behind it, so the owner&apos;s grants are the only correct authority.
      </P>
      <UL>
        <li>
          <strong>Where it can write.</strong> Only a lakehouse schema the owner owns. A mounted
          data lake is read-only and is refused, at save and again at every build.
        </li>
        <li>
          <strong>What it can read.</strong> Re-checked on every build against the owner&apos;s
          current grants, not against what they had when the model was saved.
        </li>
        <li>
          <strong>What it can be.</strong> A model must be a <C>SELECT</C>. A definition edited into
          a write is refused by the same classifier the SQL workbench uses.
        </li>
        <li>
          <strong>Audit.</strong> <C>sql_model.build</C> for every build with the trigger and each
          model&apos;s outcome, <C>sql_model.pause</C> and <C>sql_model.resume</C>, and the
          table&apos;s own row trigger for every change to a definition, its schedule or its tests.
        </li>
        <li>
          <strong>Lineage.</strong> Model-to-model edges are written on every build and appear in
          the <DocLink to="/docs/data">Data Catalog</DocLink> lineage panel beside crawled and ETL
          edges. They are replaced wholesale each build: a stale edge is worse than a missing one,
          because a stale graph is believed.
        </li>
      </UL>

      <H3 id="troubleshooting">Troubleshooting</H3>
      <Table
        headers={["Symptom", "Cause and fix"]}
        rows={[
          [
            "ref('x') names a model that does not exist",
            "The model was renamed or deleted. The editor flags an unknown ref before you save; the Build order tab lists every one.",
          ],
          [
            "These models depend on each other in a circle",
            "The loop is named in the message. Break it by inlining one side or splitting a model.",
          ],
          [
            "A model says skipped",
            "Something it reads failed. The build log names which one; fix that model and rebuild.",
          ],
          [
            "A model can only be built into a schema you own",
            "The target schema is shared with you, or is a data-lake mount. Mounts are read-only; create your own schema.",
          ],
          [
            "... is already a materialized view",
            "That schema.table is claimed. Delete the view on the Lakehouse page, or give the model another name.",
          ],
          [
            "A build wrote nothing and says error",
            "The whole plan was refused before anything ran — a cycle, or the lakehouse is not configured on this instance.",
          ],
        ]}
      />

      <NextPrev current="/docs/sql-models" />
    </>
  );
}
