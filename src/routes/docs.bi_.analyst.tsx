import { createFileRoute } from "@tanstack/react-router";
import {
  C,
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
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/bi_/analyst")({
  head: () => ({
    meta: [
      { title: "Asking the AI Analyst — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "The AI Analyst: governed steps, predictions, what-if scenarios, verified answers and the self-check, charts and pinning, concurrency and schedules, sharing, provenance and export.",
      },
      { property: "og:title", content: "Asking the AI Analyst — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "The analyst, its checks, scenarios, sharing and export.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/bi/analyst" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/bi/analyst" }],
  }),
  component: BiAnalystPage,
});

function BiAnalystPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Asking the AI Analyst"
        description="The AI Analyst: governed steps, predictions, what-if scenarios, verified answers and the self-check, charts and pinning, concurrency and schedules, sharing, provenance and export."
      />
      <P>
        Part of the <DocLink to="/docs/bi">BI Workspace</DocLink> guide. A question in plain words,
        answered as a plan of checked steps.
      </P>

      <Shot
        src="/docs-shots/bi/analyst.png"
        alt="The AI Analyst: analysts on the left, each with its data; on the right the end of an answer, with its bar chart, its result table, Check passed, findings that say they rest on an assumption, Mark verified and Flag as wrong, and three questions to ask next"
        width={736}
        height={762}
        caption="Analysis → AI Analyst. Findings say when they rest on an assumption, and every step carries the result of its own check."
      />

      <H2 id="analyst-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A model provider connected under{" "}
            <DocLink to="/docs/models">Models &amp; providers</DocLink>. A reasoning model works
            best, such as o3, GPT-5, Claude Opus, DeepSeek-R1 or Gemini 2.5 Pro; any chat model
            runs.
          </>,
          <>
            Data to ask about: a dataset or upload in the{" "}
            <DocLink to="/docs/data">Data Catalog</DocLink>, or a warehouse connection that is
            switched on under Integrations → Warehouses. The built-in lakehouse is one of those
            cards and needs no credentials.
          </>,
          <>
            Optional: a trained model with a production version under{" "}
            <DocLink to="/docs/ml">ML Models</DocLink>, so steps can be scored or forecast.
          </>,
          <>To share an analyst: IAM groups, which a superadmin creates under Admin → IAM.</>,
        ]}
      />

      <H2 id="create-analyst">Create an analyst</H2>
      <Steps
        items={[
          {
            title: "Open AI Analyst and select New analyst",
            body: "AI Analyst is under Analysis in the sidebar.",
          },
          {
            title: "Pick a reasoning model",
            body: "An amber note appears when the model does not look like a reasoning model. It still works; multi-step analysis is usually sharper with one.",
          },
          {
            title: "Choose the data it analyses",
            body: "Every dataset and upload, one of them, or one warehouse connection.",
          },
          {
            title: "Choose the predictive models it may use",
            body: "Keep Any model it can use, or choose Only these and tick the models.",
          },
          {
            title: "Select Create analyst",
            body: (
              <>
                It is named after its data, such as <C>saas_sales analyst</C>, and opens ready for a
                question. To rename it, select the name above the analysis, type, and click away.
              </>
            ),
          },
        ]}
      />
      <H3 id="analyst-fields">Every field</H3>
      <FieldList
        items={[
          {
            name: "Reasoning model",
            required: true,
            body: "Any model from your connected providers. It plans the steps, writes the SQL, checks it and writes up the findings.",
            example: "o3",
          },
          {
            name: "Data",
            required: true,
            body: (
              <>
                <strong>All local datasets &amp; uploads</strong> (offered once you have one) reads
                every dataset and upload; shared, it reads the reader&apos;s own. A dataset by name
                reads that one. A warehouse connection, listed as its name and kind, reads that
                connection&apos;s tables; only connections that are switched on are listed. With
                nothing to offer, the box says to upload a file or connect a warehouse.
              </>
            ),
          },
          {
            name: "Predictive models",
            body: (
              <>
                Trained models from ML Models with a production version. <strong>Only these</strong>{" "}
                lists them with their task and target, and marks one with a drift or decay alert
                with ⚠. Ticking none means no step is ever scored. A model outside the choice is
                refused even when a plan names it.
              </>
            ),
            default: "Any model it can use",
          },
        ]}
      />
      <P>
        The pencil on the analyst&apos;s card opens the same fields as <strong>Edit analyst</strong>
        ; <strong>Save changes</strong> applies to your next question. A name you typed stays; a
        name it was given follows the new data.
      </P>

      <H2 id="ask-analyst">Ask a question</H2>
      <Steps
        items={[
          {
            title: "Select the analyst on the left",
            body: "A new analyst offers starter questions written from its own data.",
          },
          {
            title: "Type into Ask the analyst… and press Enter",
            body: "The box says what it is doing: Planning the analysis, Running the steps, Checking its own work, Writing up the findings. If the question needs something it cannot know, such as a time range, it asks instead and offers the assumption it would make.",
          },
          {
            title: "Read the steps, then the findings",
            body: "Each step shows its SQL, its rows, a chart and the check's verdict. Every number in the findings names the step it came from.",
          },
          {
            title: "Record a verdict",
            body: "Mark verified asks for an optional note; Flag as wrong asks what is wrong, and needs an answer.",
          },
          {
            title: "Carry on",
            body: "Pick one of the Ask next questions, or type your own; follow-ups see the earlier answers. New analysis starts a fresh thread, and Past analyses reopens an earlier one.",
          },
        ]}
      />
      <Table
        headers={["Control", "Where", "What it does"]}
        rows={[
          [
            "Add this result to a dashboard",
            "On a step",
            "Pins the step's SQL and chart as a widget that re-runs on refresh.",
          ],
          [
            "Re-run this step under a different assumption",
            "On a step a semantic model compiled",
            "A what-if: changes one declared parameter or filter value, shown beside the measured result.",
          ],
          [
            "Edit this step's SQL and re-run it",
            "On a step",
            "Runs your SQL instead. The step loses its check verdict and the findings are marked as written before a step was re-run.",
          ],
          ["Schedule", "Toolbar", "Re-runs this analysis's saved queries on a cadence."],
          ["Export data", "Toolbar", "An Excel workbook: an overview sheet and one per step."],
          ["Save as PDF", "Toolbar", "The whole analysis as a report."],
        ]}
      />

      <H2 id="ai-analyst">AI Analyst — conversational analysis</H2>
      <P>
        <strong>AI Analyst</strong> (under Analysis) is the dedicated ask-anything surface. An
        analyst is three choices: a <strong>reasoning model</strong> from your connected providers
        (the dialog suggests reasoning families and nudges you when a pick doesn&apos;t look like
        one), <strong>the data</strong> it analyses — local datasets and uploads, one table, or a
        warehouse connection — and the <strong>predictive models</strong> it may score or forecast
        with: any model it can use, or exactly the ones you tick. It chooses among them by the
        question, and a model outside the list is refused even when a plan names it. All three stay{" "}
        <strong>editable</strong> from the pencil on the analyst&apos;s card, and an edit applies to
        your next question: earlier analyses are not re-run and each keeps a record of the model
        that produced it, so an exported report never attributes old numbers to a newly-chosen
        model. Reasoning models are also given a longer request deadline than chat models, because
        their time goes on thinking rather than output — sized for chat models, the analyst&apos;s
        required model class was the one that timed out. One question runs at a time: a second Enter
        while the first is starting is ignored, so it never runs twice or saves two threads.
      </P>
      <H3 id="analyst-governed">Governed steps</H3>
      <P>
        <strong>Governed steps are compiled, not described.</strong> When a step&apos;s numbers come
        from a governed semantic model, the plan names the model, its metrics and its dimensions,
        and the <strong>semantic compiler</strong> writes the SQL — with the fan-out refusals,
        rollup routing, row filters and column masks a hand-written SELECT cannot honour. Every name
        is checked against the catalog, and a block naming anything the model does not have is
        dropped whole: compiling the half that matched would answer a different question under a
        governance badge. A dropped block is not a refusal — the step falls back to written SQL and
        appears <em>without</em> the badge. A step whose SQL is later corrected by the self-check
        loses the badge too, because the correction is the analyst&apos;s SQL, not the
        compiler&apos;s. Where a rollup answered instead of the fact table, or a row filter narrowed
        the result, the step says so in words. Past analyses are all reachable from the picker
        beside <strong>New analysis</strong>.
      </P>
      <P>
        <strong>An analyst plans with the models over its own data.</strong> A model counts when it
        is built over a table the analyst reads, on the same source: a local model over one of the
        analyst&apos;s datasets, a warehouse model over a table of the analyst&apos;s connection. A
        model over another dataset, or over a table of the same name somewhere else, is not offered,
        so a step never answers from data outside the analyst&apos;s scope. An analyst over a
        warehouse or the built-in lakehouse plans with the models over its tables there.
      </P>
      <H3 id="analyst-predictions">Predictions from trained models</H3>
      <P>
        <strong>Scored steps predict; the analyst never estimates.</strong> When a question asks
        what <em>will</em> happen, which rows are <em>likely</em> something, or for a predicted
        value, and a trained model from ML Models is in scope, the plan may add{" "}
        <C>{'"score": { "model": "<name>" }'}</C> to a step. The step&apos;s SQL selects the
        entities — the model&apos;s key column(s) when it is bound to a feature view, so the
        features are read from the view, or its feature columns otherwise — and the model supplies
        the prediction columns, joined onto the step&apos;s rows (at most fifty, the agent
        tool&apos;s cap). The step carries a <strong>scored</strong> badge naming the model, and
        under its table says how many rows were scored, the model&apos;s version and headline
        metric, where the features came from and which keys were not found. Every name is checked
        against the models the analyst actually loaded; a step naming anything else is simply not
        scored. A scoring that fails leaves the rows unscored and says so in the self-check note.
        The write-up is told which steps were scored and must report predictions as what the model
        estimates, naming it, never as something observed. A step whose SQL the self-check corrects
        is scored again on the corrected rows, and its note says so; a step re-run by hand loses its
        predictions with the badge — they belonged to the old rows — until the question is asked
        again. A prediction column that collides with one the SQL already returned is kept under a{" "}
        <C>predicted_</C> prefix, so the model&apos;s numbers are the ones on the table the badge
        vouches for. The SQL writer is told, in the step&apos;s own goal, that the rows will be
        scored afterwards and what they must carry — the model&apos;s key column(s) from the source
        table, at most fifty rows, no stored predictions table and no prediction of its own. And a
        write-up that comes back as data rather than prose (an object of rows under <C>answer</C>,
        with <C>caveats</C>) is rendered as a table with its caveats, not reported as &quot;no
        write-up&quot;. The self-check is told which columns the model added and that they exist in
        no table — it judges the SQL by the rows it was asked to return, and a correction it writes
        never selects the model&apos;s columns (live, one did, and died on a binder error); and the
        contribution and trend arithmetic the check and the write-up are handed reads only the
        observed columns, never the estimates (live, a table of <C>order_id</C>, <C>prediction</C>,{" "}
        <C>probability</C> was read as a two-period breakdown by prediction, and the write-up listed
        the resulting &quot;total change&quot; as a caveat beside the real one). The model&apos;s{" "}
        <strong>health</strong> rides along: the planner sees each scorable model&apos;s latest
        drift reading or evaluation verdict, and a scored step&apos;s badge and disclosure say it —{" "}
        {'"open drift alert (PSI 3.291 on 2026-09-14)"'} — so the write-up can warn beside the
        numbers it cites.
      </P>
      <P>
        <strong>Forecasts, rankings and what a model can say.</strong> A trained{" "}
        <strong>forecast</strong> model in scope is offered to the planner as a forecast step (
        <C>{'"forecast": { "model": "<name>", "horizon": N }'}</C>): no SQL — the step&apos;s rows
        are the model&apos;s projected periods with their interval, the badge says{" "}
        <strong>forecast by</strong>, and the write-up is told the rows are a projection. A
        regression model is never a forecast: the planner is told so, and the write-up is told a
        scored regression step gives one estimate per row and is not a series. The{" "}
        <strong>most, least or top-N by a model&apos;s output</strong> — most anomalous, most likely
        enterprise, highest predicted value — is decided by the platform on the scored rows (
        <C>{'"rank": { "by": "<output column>", "desc": true, "limit": N }'}</C> inside <C>score</C>
        ), never in SQL, where the column does not exist; the disclosure says &quot;ranked by
        anomaly_score (highest first), top 10 of the 50 scored&quot;. A step whose goal names a
        model in scope is scored by it even when the planner forgot the block, because naming the
        model is the request. The tool&apos;s <strong>model notes</strong> — what each class means,
        each group&apos;s size and typical row, the trainer&apos;s warnings — travel with the scored
        step (a collapsible under the disclosure) and into the write-up, so it can describe a group
        rather than say it was not told. And the analyst refuses rather than improvises: a question
        naming a model nobody has (&quot;the churn model&quot;) stops and asks, naming the models
        that exist, instead of scoring with another; rows missing most of a model&apos;s feature
        columns are not scored, and the missing ones are named; a self-review correction that reads
        a model&apos;s column is refused in code and the original result stands; a correction that
        fails says so, and the write-up is told the step did not fail. A scored step&apos;s rows are
        quoted to the write-up in full (up to the fifty the model scored) — summarised, fifteen
        scored orders became &quot;order_id total=22104&quot; and a findings table built from it —
        and an identifier column is never totalled in the facts at all. Nor is an average, a rate
        such as order lines&apos; discounts of 0 to 0.8, a rating such as an engagement score out of
        10, or a column the step&apos;s own query computes with AVG, MEDIAN, MIN, MAX or a distinct
        count, whatever it is called: the facts give its average instead. A level counted at each
        date, such as headcount by month, is given as its latest date&apos;s total and its average,
        never its dates added together.
      </P>
      <H3 id="analyst-what-if">What-if scenarios</H3>
      <P>
        <strong>What-if scenarios</strong> ride the same compiler. A compiled step offers the two
        things that can honestly vary — the model&apos;s <strong>declared parameters</strong> and
        the values of filters the step already has — and recompiles the <em>same</em> query with one
        thing changed, so the difference between the numbers is that change and nothing else. The
        result is labelled with exactly what was assumed, shown beside the measured result rather
        than replacing it, and never folded into the findings. Where both sides are a single row the
        delta is computed in code; where they are grouped the comparison is refused rather than
        matching rows by position. A scenario that varies nothing is refused too — re-running an
        identical query under a &ldquo;scenario&rdquo; heading invites the reader to conclude a
        change was tested and made no difference.
      </P>
      <H3 id="analyst-verified">Verified answers and the self-check</H3>
      <P>
        <strong>Verified answers.</strong> Mark a finished analysis verified, or flag it wrong with
        a reason — a flag without one leaves the next reader where they started. The verdict records
        who and when, and is pinned to a fingerprint of the steps it judged: each step&apos;s SQL
        and the governed model that compiled it. Edit a step, or let the self-check rewrite one, and
        the verdict <strong>voids</strong> — shown as void rather than dropped, because the reader
        needs to know a check existed and no longer covers these queries. Results and prose sit
        outside the fingerprint: the same SQL over refreshed data is the same checked work. Ask a
        question someone has already judged and the verdict is <em>offered, not applied</em> —
        asking re-runs the queries against today&apos;s data, and only still-valid verdicts are
        offered. Every question runs a transparent loop: plan the steps, write and run the SQL (the
        same generator and governed metric definitions the BI analyst uses, SELECT-only),{" "}
        <em>check its own work</em> — a wrong step re-runs with corrected SQL, a doubtful one is
        presented flagged — then write up findings where every number cites the step it came from.
        Analyses persist per analyst, follow-up questions see the earlier answers, and the whole
        trace exports as a <strong>PDF</strong>.
      </P>
      <P>
        <strong>A correction answers its own step.</strong> When the self-check proposes, as a
        step&apos;s correction, the query another step already runs, or the step&apos;s own query
        unchanged, the step keeps its result and is shown flagged, with the concern and the step it
        would have copied. A total whose figure disagrees with a breakdown is not fixed by turning
        it into the breakdown: the disagreement is the finding, and it stays in view.
      </P>
      <P>
        <strong>Sums are checked, not judged.</strong> When one step&apos;s rows add up exactly to
        another step&apos;s single figure (readings by site to the total), the platform works that
        out from the rows and tells the self-check and the write-up. A concern that those figures
        disagree is overruled, and the step&apos;s note says what its rows add up to. Only an exact
        sum counts: a breakdown of averages, or a step with its own filter, need not add up to
        anything, so a sum that misses is left to the self-check.
      </P>
      <P>
        <strong>&ldquo;Check passed&rdquo; means a verdict was given.</strong> The self-check
        answers each step by its number. A step its reply leaves out, or answers with no verdict, is
        shown flagged as <em>not self-checked</em>, as a step you edited by hand is, never as
        passed; a note it wrote without a verdict is not repeated, so the write-up never carries an
        unjudged concern as a caveat. Nor can it call a step empty that holds rows: the step stays
        flagged and says how many it holds.
      </P>
      <H3 id="analyst-charts">Charts, pinning and computed reasoning</H3>
      <P>
        <strong>Every step that has something to show gets its own chart</strong>, so a three-query
        answer arrives as three visuals rather than one headline picture, each chosen from{" "}
        <DocLink to="/docs/bi/building#generate-every-visual">
          every visual the builder offers
        </DocLink>
        ; ask for one by name (&ldquo;as a pareto&rdquo;) and it is used when the columns support
        it. Any step can be <strong>pinned to a dashboard</strong> — the widget keeps that
        step&apos;s SQL and chart, and re-runs it on refresh — or <strong>edited and re-run</strong>{" "}
        with your own SQL. When you edit one, the findings above are marked{" "}
        <em>written before a step was re-run</em> until you rewrite them, and the step drops the
        check verdict that judged the previous query: a green &ldquo;Check passed&rdquo; must never
        vouch for SQL the analyst never saw. After each answer it offers{" "}
        <strong>follow-up questions</strong>, and a brand-new analyst offers{" "}
        <strong>starter questions</strong> written from its own schema.
      </P>
      <P>
        Three kinds of reasoning are <strong>computed in code, not narrated</strong>, because a
        plausible number reads exactly as confident as a correct one. A step returning two periods
        side by side gets <strong>contribution analysis</strong> — each member&apos;s change and its
        share of the total change, with drivers separated from the <em>offsets</em> a headline
        hides, and shares left above 100% when winners and losers cancel. A time-series step gets
        its <strong>trend and outliers</strong> (median-based, so the spike does not hide inside the
        statistic judging it) and, with at least eight periods, a{" "}
        <strong>projection labelled as an estimate</strong> carrying its method and fit error — with
        less history it refuses to extrapolate at all. And when a question genuinely cannot be
        answered without knowing something — an unstated time range, a word your schema defines two
        ways — it <strong>asks before querying</strong>, offering the assumption it would otherwise
        make so accepting takes one click. An answer given on that assumption{" "}
        <strong>says so</strong>: the findings carry &quot;Answered on an assumption&quot; on the
        page, in an embedded analyst, in the PDF report and in the Excel export. The self-check and
        the write-up are told the assumption too, and to name each figure by what the data measured:
        going ahead on &quot;departments are segments&quot; for a headcount by department over sales
        data counts customers by segment, and they are called customers, not headcount.
      </P>
      <H3 id="analyst-runs">Concurrency and schedules</H3>
      <P>
        <strong>An analysis goes on while you look elsewhere in the app.</strong> Open another page
        and come back: the question and the steps done so far are there, or the finished answer in
        its analysis. It is worked out in your browser tab, so closing or reloading the tab ends it.
        The browser asks before that happens, and the question is kept with{" "}
        <strong>Ask again</strong> beside it when you return in the same tab. An analysis on a
        schedule needs no tab.
      </P>
      <P>
        <strong>Steps run concurrently</strong> — a three-query analysis issues its queries at once,
        bounded so one question cannot become everyone&apos;s rate limit. That is safe because no
        step consumes another&apos;s output: each writes its SQL from its own goal, and results are
        read only once every step has finished. Results are matched back to steps by index, never by
        completion order, so the trace still reads top to bottom; you just see steps finish out of
        order. Identical SQL inside one analysis runs <em>once</em> — the cache holds the in-flight
        query, so two steps asking the same thing at the same moment share one round-trip. It is
        never carried across questions, because between two questions the data can move and a cached
        row served later is a number that is no longer true.
      </P>
      <P>
        <strong>One answer, one moment of the lake.</strong> An analyst over the built-in lakehouse
        reads it at one moment per answer: every step, the self-check&apos;s corrections and a
        governed step over the lakehouse read the snapshot that was current when the first of them
        asked. A total and the breakdown beside it agree while rows keep landing, as on{" "}
        <DocLink to="/docs/bi/sharing#keep-current">a dashboard&apos;s refresh</DocLink>. An
        embedded analyst does the same. A scheduled run and <strong>Run now</strong> take one moment
        per run, so what moved since last time compares two moments, not a mixture. Re-running one
        edited step reads the lake as it is then. Other databases keep no snapshots and are read
        step by step, as is a query that names the lake&apos;s catalog (<C>lake.sales.orders</C>).
      </P>
      <P>
        <strong>Schedule</strong> re-runs an analysis hourly, daily or weekly — and it re-runs{" "}
        <em>the saved queries</em>, it does not ask the question again. Re-planning would let the
        SQL differ between runs, so the number you watch over time would have a definition that
        moves underneath you. The steps are pinned instead, no model is called, and the findings are
        marked <em>written before a step was re-run</em> until you rewrite them. A human verdict
        survives (the SQL it judged did not change); a what-if is dropped, because one computed
        against last week is not a what-if against this week. The digest reports what moved —
        precisely for a single-row result, as a row count where results are grouped, since matching
        rows between runs would invent findings — and says so plainly when nothing changed.{" "}
        <strong>Run now</strong> takes the identical path.
      </P>
      <H3 id="schedule-fields">Schedule fields</H3>
      <P>
        Open an analysis and select <strong>Schedule</strong>. The dialog schedules the
        thread&apos;s latest analysis, and refuses, saying why, when there is none yet, when it
        stopped to ask you something, or when it ran no queries.
      </P>
      <FieldList
        items={[
          {
            name: "How often",
            body: "Hourly runs on the hour. Daily and weekly run at the hour below.",
            default: "Daily",
            limits: "Hourly, Daily or Weekly",
          },
          {
            name: "At (UTC)",
            body: "The hour of a daily or weekly run, in UTC. Not shown for hourly.",
            default: "06:00",
            limits: "00:00 to 23:00, on the hour",
          },
          {
            name: "On",
            body: "The day of a weekly run. Shown for weekly only.",
            default: "Monday",
          },
          {
            name: "Also email me the digest",
            body: "Sends each run's digest to your account's address as well as the in-app notification.",
            default: "Off",
          },
        ]}
      />
      <P>
        The line under the fields says the schedule in words, such as &ldquo;Every day at 06:00
        UTC&rdquo;. <strong>Schedule</strong> saves it, and its first run is the first time it
        names, not the moment you save: a weekly schedule saved midweek waits for its day.{" "}
        <strong>Update</strong> moves the next run to the new time, and <strong>Resume</strong>{" "}
        counts from the moment you resume, so a paused schedule does not run the moment it comes
        back. To refresh straight away, use <strong>Run now</strong>; it says how many things
        changed, or that nothing measurable did. Once saved, the dialog shows whether the schedule
        is active, its next run in your local time, and the last run with its outcome.{" "}
        <strong>Pause</strong> keeps the settings; <strong>Remove</strong> asks first and keeps
        nothing. A schedule&apos;s queries run as you, the person who made it, and only you are
        notified.
      </P>
      <P>
        An analysis is stored encrypted under your own key, with nothing to set up: its questions,
        SQL, write-up and result samples, and its title (
        <DocLink to="/docs/keys">Keys &amp; encryption</DocLink>). A schedule opens and reseals it
        on the server. If your key cannot be had, the run fails with the reason and stores nothing,
        and an analysis that cannot be read says why; what you ask next starts a new one. The
        notification a schedule leaves, and its email, carry the title and what moved, and are not
        under your key.
      </P>
      <H3 id="analyst-sharing">Sharing an analyst</H3>
      <P>
        <strong>Sharing an analyst shares the analyst, not your data access.</strong> Grant it to
        IAM groups and recipients can open it and ask their own questions — but every query they run
        is authorised as <em>them</em>, with their dataset grants, their warehouse credentials and
        their row filters. A shared analyst can therefore return different numbers to different
        people, which the share dialog states before you grant, blocking problems first. The groups
        you tick hold until you save, even across a session refresh. An analyst scoped to{" "}
        <em>all local datasets</em> resolves per reader, so shared it points at the recipient&apos;s
        data rather than yours. <strong>Your saved analyses stay yours</strong> — they hold rows
        fetched under your access — and renaming, editing and deleting remain owner-only. A grant is
        refused outright if the recipients&apos; IAM model rules do not allow the analyst&apos;s
        model.
      </P>
      <P>
        To share, select the people icon on the analyst&apos;s card (<em>Share this analyst</em>).
        The dialog lists what recipients should know first, problems that block sharing marked in
        amber, then <strong>Share with groups</strong>: a box for each IAM group. Tick the groups
        and select <strong>Save group access</strong>; unticking a group and saving removes its
        access. With no groups yet, the dialog says a superadmin can create them under Admin → IAM,
        which is also where access for one person is granted.
      </P>
      <H3 id="analyst-provenance">Provenance and export</H3>
      <P>
        Every step that ran a query carries a <strong>Where these numbers came from</strong>{" "}
        disclosure. The tables it names come from <em>the SQL that actually ran</em>, never from the
        model definition — models get edited, and a panel built from today&apos;s definition would
        misdescribe a query that ran against yesterday&apos;s. So a step answered by a rollup names
        the rollup and says the fact table was not read, and a step whose SQL you edited says no
        governed definition vouches for it. Under each table, where the evidence exists, sits what a{" "}
        <strong>prep flow</strong> combined to build it and what the warehouse&apos;s own lineage
        records upstream — loaded only when you open the disclosure. A lookup that fails says so,
        rather than reporting &ldquo;nothing upstream&rdquo;.
      </P>
      <P>
        <strong>Export data</strong> gives you the analysis as a <strong>workbook</strong> rather
        than a document: an overview sheet with the questions, findings and — per step — its
        governed model, check verdict, human verdict and whether it was edited by hand, then one
        sheet per step result. A spreadsheet gets mailed around and outlives the query behind it, so
        the qualifiers travel in the cells: the file is stamped with its export date, and{" "}
        <strong>what-if rows get their own sheet with the assumption in the first column</strong> —
        an unlabelled hypothetical becomes a measurement the moment someone copies it. Steps that
        returned no rows are skipped rather than exported as empty sheets.
      </P>

      <NextPrev current="/docs/bi/analyst" />
    </>
  );
}
