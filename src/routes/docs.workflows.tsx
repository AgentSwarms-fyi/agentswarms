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

export const Route = createFileRoute("/docs/workflows")({
  head: () => ({
    meta: [
      { title: "Workflows — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "One graph over pipelines, models, retrains, notebooks and swarms: branching, retries, approvals, parameters, cron and an API trigger.",
      },
      { property: "og:title", content: "Workflows — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Orchestrate every kind of work on one clock.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/workflows" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/workflows" }],
  }),
  component: WorkflowsDocs,
});

function WorkflowsDocs() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Workflows"
        description="One graph over the pipelines, model builds, retrains, notebooks and swarms you already have — with the branching, retries, approvals and API trigger an orchestrator is expected to have."
      />

      <P>
        Open <strong>Data engineering → Workflows</strong>. A workflow is a graph: each step is
        something the platform can already run, and each arrow means <em>after</em>. A step starts
        when its parents have finished the way its trigger rule requires, steps that nothing orders
        run at the same time, and a step whose branch was not taken is not run at all.
      </P>

      <Callout kind="why" title="Why a chain was not enough">
        A pipeline could already name SQL models and ML schedules to start when it succeeds. But a
        chain is a <em>line</em>. It cannot fan out to three things at once, and — the part that
        actually bites — it cannot fan <em>in</em>. &ldquo;Retrain only after both the orders
        pipeline and the customers model have finished&rdquo; is not expressible as a chain, so the
        workaround is to stagger cron times and hope the first is done before the second starts.
      </Callout>

      <H2 id="workflow-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            The work the graph will run, already set up and yours: an{" "}
            <DocLink to="/docs/etl">ETL pipeline</DocLink>,{" "}
            <DocLink to="/docs/sql-models">SQL models</DocLink>, an ML schedule, a notebook, a
            swarm, a dashboard or a data monitor. A step can only point at something you own.
          </>,
          <>
            For a scheduled run, the platform scheduler. It runs inside the app unless{" "}
            <C>DISABLE_INPROCESS_SCHEDULER</C> is set on every replica; see{" "}
            <DocLink to="/docs/self-hosting">Self-hosting</DocLink>.
          </>,
          <>
            For an HTTP step that signs its request, the token saved under{" "}
            <DocLink to="/docs/secrets">Secrets</DocLink>. For a Kubeflow step, a connection under{" "}
            <strong>Integrations → Kubeflow</strong>.
          </>,
          <>
            For an Approval step, someone to answer it in the approvals inbox, and a timeout on the
            step if the run should not wait for them indefinitely.
          </>,
        ]}
      />

      <H2 id="steps">The eighteen kinds of step</H2>
      <P>
        Eleven start work the platform already does. Three reach outside it. Four are control flow,
        which an orchestrator has to own itself because it is about the graph rather than about any
        one system.
      </P>

      <H3 id="work-steps">Work</H3>
      <FieldList
        items={[
          {
            name: "ETL pipeline",
            body: "Runs one of your pipelines, exactly as its own schedule would. Its overlap guard and concurrency cap still apply, and the run's parameters are handed on to it.",
          },
          {
            name: "SQL models",
            body: "Builds models. Naming them builds those and their ancestors; leaving it blank builds every active model.",
          },
          {
            name: "SQL statement",
            body: "One statement against the lakehouse, under the same rules as the Query tab: schema-qualified writes, into schemas you can already write to, and the same time limits (Longest read and Longest write under Admin → Developer runtime → Data platform), so a scheduled MERGE over a large table runs as long as it would from the editor. A write that reads changes(feed => …) moves the feed on. CALL name(values) runs one of your procedures: several statements, all or nothing; the run records the procedure and what each statement did. A read records the rows it returned (row_count), a write the rows it wrote (rows_written). A statement calling remote functions records the requests it made and the values it sent (remote_calls, remote_values).",
          },
          {
            name: "Data prep flow",
            body: "Refreshes a prep flow's output table.",
          },
          {
            name: "ML schedule",
            body: "Runs a retrain or a batch prediction you have already defined, including its promote-if-better rule.",
          },
          {
            name: "Promote model",
            body: "Puts the model's newest trained version into production, by default only when it beats production on the model's main score (otherwise production is kept and the step still succeeds). On a model with approvers it asks them and waits until the version is production.",
          },
          {
            name: "Deploy model",
            body: "Serves production on the model's endpoint, starting it or moving it to the production version, or tries the newest version beside production: a canary that answers 1% to 50% of requests, or a shadow that answers none.",
          },
          {
            name: "Notebook",
            body: "Runs a notebook in a batch sandbox, with the run's parameters in its inputs. The sandbox counts against the owner's session limits under Admin → Developer runtime: when the owner already has as many live sessions as Max sessions / user allows, or the instance is at Max sessions (total), the step fails and says which.",
          },
          {
            name: "Swarm",
            body: (
              <>
                Runs the swarm&apos;s published graph, not the draft on the canvas; a swarm never
                published runs its last saved graph. It runs as a deployed run does, so the node
                gets no memory and only the tools that can run with nobody signed in. A swarm that
                stops at an approval fails the step — an unattended run has nobody to ask.{" "}
                <strong>Input</strong> is what the run starts with, and <C>{"{{ params.name }}"}</C>{" "}
                works in it; left empty, the swarm is sent <em>Run this swarm.</em> The step keeps
                the run&apos;s id and the first 500 characters of its answer; the whole run is on
                Swarm traces, named after the swarm with <C>(workflow)</C>.
              </>
            ),
          },
          {
            name: "Refresh dashboard",
            body: "Re-queries a dashboard's widget snapshots. A per-widget failure is reported without failing the step; the dashboard did update.",
          },
          {
            name: "Data monitor",
            body: "Runs a standing check. An ALERT fails the step on purpose — putting a monitor in a graph is how you stop what comes after it when the data is wrong.",
          },
        ]}
      />

      <H3 id="outside-steps">Reaching outside</H3>
      <FieldList
        items={[
          {
            name: "HTTP request",
            body: (
              <>
                One request through the platform&apos;s SSRF guard. Headers are edited a row at a
                time, and a row&apos;s value can be one of your secrets picked <em>by name</em> —
                resolved server-side, never reaching the browser. Any 2xx is success unless you name
                the statuses that count.
              </>
            ),
          },
          {
            name: "Notify",
            body: "An in-app notification, mirrored to whatever notification integrations are connected.",
          },
          {
            name: "Kubeflow pipeline",
            body: "Runs a pipeline on your Kubeflow Pipelines server, connected under Integrations → Kubeflow, and waits for it. Pick a version or take the newest when the step starts; each of that version's inputs gets a value, typed the way the pipeline declared it, and {{params.x}} works in them. A run that fails names the step that failed; its log in Kubeflow says why. The run's page opens from the run view. A workflow that gives up on the step leaves the run going on Kubeflow.",
          },
        ]}
      />

      <H3 id="control-steps">Control flow</H3>
      <FieldList
        items={[
          {
            name: "Condition",
            body: "Evaluates one comparison and takes the true or false arrow.",
          },
          { name: "Wait", body: "Pauses for a fixed number of seconds, up to a day." },
          {
            name: "Approval",
            body: "Raises a request in the approvals inbox and waits for a person. Give it a timeout if it should not wait forever.",
          },
          { name: "Sub-workflow", body: "Runs another workflow whole, and waits for it." },
        ]}
      />

      <H2 id="building">Building a graph</H2>
      <P>
        <strong>Workflows</strong> opens on the list of your workflows: what starts each one (a
        schedule, a feed, an alert, or you), its last run and whether the workflow changed since,
        its next run, and when it was last edited. The builder opens when you create a workflow or
        select one&apos;s name; <strong>All workflows</strong> goes back to the list, and asks first
        if the graph has unsaved changes.
      </P>
      <Steps
        items={[
          { title: "New workflow", body: "Name it for what it produces, not for when it runs." },
          {
            title: "Pick steps from the palette",
            body: "Down the left, grouped by what a family of steps is for. Each kind has its own colour, and the canvas uses the same one.",
          },
          {
            title: "Join them",
            body: "Drag from a step's right edge to another step's left edge. Double-click an arrow to remove it. Two arrows into one step means it waits for both, unless you change its trigger rule.",
          },
          {
            title: "Configure each step",
            body: "The panel on the right has two halves: what the step runs, and how the run treats it — trigger rule, retries, timeout.",
          },
          {
            title: "Set the schedule and parameters",
            body: "Under Settings: manual, hourly, daily, weekly or a cron expression with a timezone.",
          },
          { title: "Save, then Run now", body: "The run view updates while it works." },
        ]}
      />
      <P>
        A loop is refused the moment you draw the arrow that would create one. Nothing else about
        the graph blocks an arrow — you can join two steps before either is configured, which is the
        order people actually build in.
      </P>

      <H3 id="step-fields">How the run treats a step — every field</H3>
      <P>
        The lower half of a step&apos;s panel, the same for all eighteen kinds. What the step runs
        is the upper half, described with each kind above.
      </P>
      <FieldList
        items={[
          {
            name: "Label",
            body: "The name on the canvas, in the run view and in notifications.",
            default: "The kind's own name, such as ETL pipeline",
            limits: "Up to 120 characters.",
          },
          {
            name: "Start this step",
            body: "Its trigger rule: how its parents must have finished. Shown only on a step that has a parent.",
            default: "after every parent succeeds",
            limits:
              "after every parent succeeds, after every parent finishes however it finished, or as soon as any one parent succeeds. See Trigger rules.",
          },
          {
            name: "Retries",
            body: "Attempts after the first. A retry reuses the step's row, so it stays one line in the run view with its attempt count.",
            default: "0, one try",
            limits: "0 to 10.",
          },
          {
            name: "First wait (s)",
            body: "How long before the first retry. Each later wait doubles.",
            default: "60",
            limits: "1 to 3,600 seconds; a doubled wait stops at an hour.",
            example:
              "3 retries with a first wait of 60: tries again after 60, 120 and 240 seconds.",
          },
          {
            name: "Give up after (minutes)",
            body: "How long the step may stay running before it is marked failed. Its retries then apply. The work it started keeps running.",
            default: (
              <>
                <C>WORKFLOW_STEP_TIMEOUT_MINUTES</C>, 240 unless set
              </>
            ),
            limits: "1 to 10,080 minutes (7 days).",
          },
          {
            name: "Carry on if this step fails",
            body: "Its children run anyway, and its failure does not fail the run.",
            default: "Off: a failure skips everything downstream and fails the run",
          },
        ]}
      />

      <P>
        In a window narrower than 1024 pixels the builder&apos;s three columns stack and the page
        scrolls: the palette first, then the graph at most of the window&apos;s height, then the
        step and run panel.
      </P>

      <H2 id="settings">Workflow settings — every field</H2>
      <P>
        Open a workflow and select <strong>Settings</strong>. A change takes effect when you save
        the workflow.
      </P>
      <FieldList
        items={[
          {
            name: "Name",
            required: true,
            body: "Set when you create the workflow. Name it for what it produces.",
            limits: "Up to 120 characters, unique among your workflows.",
          },
          {
            name: "Schedule",
            body: (
              <>
                When it starts by itself. Hourly, daily and weekly count from the save that set the
                schedule, then from each start, so a daily workflow saved at 14:20 first runs at
                14:20 the next day and can drift later by up to a minute a day. For a time of day,
                use a cron expression. Changing the schedule, expression or timezone resets the
                clock; saving anything else leaves it alone.
              </>
            ),
            default: "Manual",
            limits: "Manual, Hourly, Daily, Weekly or Cron expression.",
          },
          {
            name: "Active",
            body: (
              <>
                Off pauses it: the schedule and model alerts start nothing, and the trigger API
                answers <C>409</C>.
              </>
            ),
            default: "On",
          },
          {
            name: "Expression",
            required: true,
            body: (
              <>
                Cron only. Five fields: minute, hour, day of month, month, day of week. Each takes{" "}
                <C>*</C>, a number, a range, a list or a step; day of week 0 and 7 are both Sunday.
                Names such as <C>MON</C> are refused with the number to use.
              </>
            ),
            limits: "Up to 120 characters.",
            example: <C>0 7 * * 1-5</C>,
          },
          {
            name: "Timezone",
            body: "Cron only: the clock the expression is read on, as an IANA name, so 0 7 * * * stays at 07:00 local time when the clocks change.",
            default: "UTC",
            limits: "Up to 64 characters.",
            example: "Europe/London",
          },
          {
            name: "If the last run is still going when it is due",
            body: (
              <>
                Scheduled workflows only. <strong>Skip that start</strong> drops it, and the next
                start comes at its usual time. <strong>Start it once the run finishes</strong>{" "}
                waits: the workflow stays due and starts within a minute of the run ending, and
                starts that come due meanwhile are folded into that one, so a long run is followed
                by one run rather than a backlog. Two runs of one workflow never overlap either way,
                and Run now on a workflow that is running is refused. In a workflow file this is{" "}
                <C>overlap</C>: <C>skip</C> or <C>queue</C>.
              </>
            ),
            default: "Skip that start",
          },
          {
            name: "Also start when a change feed has new rows",
            body: (
              <>
                One of your change feeds and how often to look. See{" "}
                <DocLink to="/docs/workflows" hash="on-changes">
                  Starting when a change feed has new rows
                </DocLink>
                .
              </>
            ),
            default: "Off",
          },
          {
            name: "Also start when a model alerts",
            body: (
              <>
                The models and alerts that start it. See{" "}
                <DocLink to="/docs/workflows" hash="on-alert">
                  Starting when a model alerts
                </DocLink>
                .
              </>
            ),
            default: "Off",
          },
          {
            name: "Notify me",
            body: "An in-app notification when a run ends, copied to any connected notification integration.",
            default: "When a run fails",
            limits: "Never, When a run fails, or Every run.",
          },
          {
            name: "Give up after (minutes)",
            body: "The whole run's limit. A run still open after it is closed as failed with the reason The run exceeded its time limit.",
            default: "720",
            limits: "1 to 10,080 minutes (7 days).",
          },
          {
            name: "Parameters",
            body: (
              <>
                Values a run takes, each with a default. Use one as <C>{"{{ params.name }}"}</C>.
                See{" "}
                <DocLink to="/docs/workflows" hash="parameters">
                  Parameters
                </DocLink>
                .
              </>
            ),
            limits:
              "Up to 30. A name is letters, digits and underscores, not starting with a digit; a default is up to 2,000 characters.",
          },
          {
            name: "Start it from outside",
            body: (
              <>
                Mints the bearer token for <C>POST /api/workflows/run</C>, shown once. See{" "}
                <DocLink to="/docs/workflows" hash="api">
                  Starting a run from outside
                </DocLink>
                .
              </>
            ),
          },
        ]}
      />

      <H2 id="workflow-example">Worked example — load, build, check, retrain</H2>
      <P>
        A nightly graph for a churn model: load the day&apos;s orders, rebuild the models that read
        them, stop if the data looks wrong, retrain, and promote only a better model. Whatever
        happens, the team hears about it.
      </P>
      <Steps
        items={[
          {
            title: "Create it",
            body: (
              <>
                <strong>New workflow</strong>, named <C>churn model nightly</C>.
              </>
            ),
          },
          {
            title: "Load",
            body: (
              <>
                An <strong>ETL pipeline</strong> step on the orders pipeline. Retries 2, first wait
                300: a source that is briefly down gets two more tries, five and ten minutes later.
              </>
            ),
          },
          {
            title: "Build",
            body: (
              <>
                A <strong>SQL models</strong> step after it, with the customer models ticked. Their
                ancestors build too. A partial build fails the step, so nothing trains on stale
                tables.
              </>
            ),
          },
          {
            title: "Check",
            body: (
              <>
                A <strong>Data monitor</strong> step after the build, on the monitor that watches
                the customer table&apos;s row count and nulls. An alert fails the step on purpose,
                and everything below it is skipped.
              </>
            ),
          },
          {
            title: "Retrain and promote",
            body: (
              <>
                An <strong>ML schedule</strong> step on the churn retrain, then a{" "}
                <strong>Promote model</strong> step on the churn model with only-if-better left on.
                A version that scores worse leaves production as it is, and the step still succeeds.
              </>
            ),
          },
          {
            title: "Always report",
            body: (
              <>
                A <strong>Notify</strong> step joined from the promote step and from the monitor
                step, with <strong>Start this step</strong> set to{" "}
                <em>after every parent finishes, however it finished</em>, and the message{" "}
                <C>{"Churn model nightly for {{ params.day }} has finished."}</C>
              </>
            ),
          },
          {
            title: "Schedule it",
            body: (
              <>
                In <strong>Settings</strong>: Schedule <strong>Cron expression</strong>,{" "}
                <C>0 2 * * *</C> in <C>Europe/London</C>, a parameter <C>day</C> with a default, and
                Notify me <strong>When a run fails</strong>. Save, then <strong>Run now</strong> to
                watch the first one.
              </>
            ),
          },
        ]}
      />
      <P>
        When the monitor alerts, the run view shows the monitor step failed, the retrain and promote
        steps skipped, and the Notify step succeeded. Once the data is fixed,{" "}
        <strong>From failed</strong> on that run starts again at the monitor without reloading the
        orders. It keeps every step that succeeded, the Notify step among them, so that run sends no
        second message; the run&apos;s own notification still arrives if it fails.
      </P>

      <Shot
        src="/docs-shots/workflows/churn-nightly.png"
        alt="The churn model nightly workflow: six steps in two rows joined by dashed arrows"
        width={784}
        height={390}
        caption="The worked example in the editor. Load orders, Build the models, Check the data, Retrain and Promote if better run in a line; Tell the team has two arrows in, from the check and from the promote step, so it waits for both."
      />

      <H2 id="trigger-rules">Trigger rules</H2>
      <P>
        Airflow&apos;s names, deliberately: somebody who knows one orchestrator should not have to
        learn a second vocabulary for the same three ideas.
      </P>
      <Table
        headers={["Rule", "The step starts", "Use it for"]}
        rows={[
          ["all_success (default)", "after every parent succeeds", "the ordinary case"],
          [
            "all_done",
            "after every parent finishes, however it finished",
            "a cleanup or a notification that must run whatever happened",
          ],
          [
            "one_success",
            "as soon as any one parent succeeds",
            "a step below both sides of a branch",
          ],
        ]}
      />
      <P>
        An <C>all_done</C> step is never skipped for an upstream failure — waiting for everything to
        finish is the whole point of it. A <C>one_success</C> step is skipped only once{" "}
        <em>every</em> parent has finished without one succeeding.
      </P>

      <H2 id="branching">Branching</H2>
      <P>
        A <strong>Condition</strong> step evaluates one comparison and takes one arrow out of it.
        The first arrow you draw from it is the <C>true</C> branch and the second the <C>false</C>{" "}
        one; the canvas colours them green and red and labels them. Everything on the branch that
        was not taken is marked <strong>skipped</strong>, transitively.
      </P>
      <P>
        You do not write the comparison. The step editor gives you three controls — <em>this</em>, a
        test, <em>that</em> — where each side is one of the workflow&apos;s declared parameters or a
        value you type, and the test is said in words: <em>is</em>, <em>is not</em>,{" "}
        <em>is more than</em>, <em>is at least</em>. There is no syntax to get right.
      </P>
      <Callout kind="why" title="Why the comparison is this small">
        Six comparisons and a bare flag, and that is all. An orchestrator that lets a branch run
        arbitrary code has handed the graph the ability to do anything, and the point of a condition
        step is that you can read it and know what it will do. Anything more complicated belongs in
        a SQL step or a notebook, where it is visible as work.
      </Callout>

      <H2 id="no-notation">Nothing in the editor asks for a notation</H2>
      <P>
        A step is configured by making choices. Three things used to be small languages, and each is
        now a control that can only produce something valid: a condition is assembled from pickers,
        headers are a row each rather than <C>Name: value</C> lines, and the models a build step
        covers are ticked from the ones that exist rather than typed as a comma-separated list.
      </P>
      <P>
        The header value is where this matters most. Instead of typing <C>{"{{secret:NAME}}"}</C>{" "}
        from memory, the row&apos;s value is <strong>Text</strong> or a <strong>Secret</strong>: a
        scheme such as Bearer, if any, and a secret picked <strong>by name</strong> from those you
        can use, or created in place with <strong>New secret</strong>. Only names reach the browser;
        the value is resolved on the server at run time.
      </P>
      <P>
        What stays free text is text that really is text — a SQL statement, a notification, a
        question for a person, a header set to Text. Even there, a <strong>Parameter</strong> button
        inserts <C>{"{{ params.name }}"}</C> at the cursor so the spelling is never something to
        remember.
      </P>
      <Callout kind="warn" title="A model that no longer exists is shown, not dropped">
        If a SQL model is deleted after a step selected it, the step still lists it, ticked and
        flagged. Silently removing it would turn a build step into one that builds nothing and calls
        that success.
      </Callout>

      <H2 id="parameters">Parameters</H2>
      <P>
        A workflow declares parameters with defaults under <strong>Settings</strong>; a run may
        override any of them. The resolved set is <strong>pinned onto the run</strong>, so what it
        used stays readable after the defaults change.
      </P>
      <P>
        <C>{"{{ params.name }}"}</C> is filled into a SQL statement, an HTTP URL, header or body, a
        condition, a notification and a swarm&apos;s input, and the whole set is handed to an ETL
        pipeline step so a pipeline that takes a date window gets the run&apos;s window.
      </P>
      <Callout kind="warn" title="An unknown parameter is left as written">
        Not replaced with an empty string. A SQL statement that silently loses its date filter and
        scans all history is worse than one that fails with the placeholder still visible in the
        error. The editor also warns about a name used but not declared.
      </Callout>

      <H2 id="retries">Retries, timeouts and failure</H2>
      <P>
        Each step carries <strong>retries</strong> (attempts after the first, up to 10) and a{" "}
        <strong>first wait</strong> that doubles each attempt and stops at an hour. A retry reuses
        the same row, incrementing its attempt count, so a step stays one line in the run view
        however many times it was tried.
      </P>
      <Table
        headers={["Ceiling", "Default", "What it catches"]}
        rows={[
          [
            "A step's own timeout",
            "WORKFLOW_STEP_TIMEOUT_MINUTES (240)",
            "A sandbox that vanished, or a long job whose process died without reporting",
          ],
          [
            "The workflow's timeout",
            "720 minutes",
            "A graph somehow still open with nothing moving",
          ],
          ["The subsystem's own limit", "its own", "The work itself running long"],
        ]}
      />
      <Table
        headers={["State", "What it means"]}
        rows={[
          ["waiting", "Not started. Something it depends on is still running."],
          ["running", "Its work has been started and has not reported back yet."],
          ["succeeded", "Its work finished and reported success."],
          ["failed", "Its work reported a failure, or never reported at all."],
          [
            "skipped",
            "It never ran, because something it depends on did not succeed or its branch was not taken. Not a failure of its own.",
          ],
        ]}
      />
      <P>
        <strong>Skipped is deliberately not a failure.</strong> A step that never ran tells you
        nothing about itself, and folding the two together makes a run report say four things broke
        when one did.
      </P>
      <P>
        <strong>Carry on if this step fails</strong> reverses that for one step: its children run
        anyway, and its failure does not redden the run — the failure was declared acceptable in
        advance. Use it for the step that refreshes a dashboard, not the one that loads the data.
      </P>
      <Callout kind="warn" title="A partial model build counts as a failure">
        A SQL model build reports <C>partial</C> when some models failed and everything downstream
        of them was skipped. The workflow treats that as a failed step, because the tables the next
        step is about to train on are stale.
      </Callout>

      <H2 id="runs">Runs</H2>
      <UL>
        <li>
          <strong>One at a time.</strong> A workflow will not start a second run while one is in
          flight — two runs of the same graph would start the same pipeline twice and race each
          other&apos;s tables.
        </li>
        <li>
          <strong>The graph and the parameters are pinned.</strong> Editing the workflow never
          rewrites the history of what ran. The status beside a workflow in the list is about the
          graph its last run pinned: when the steps have changed since, the list says{" "}
          <strong>changed since this run</strong> under the name. Moving or renaming a step does not
          count; what a step runs, its retries, the arrows and the parameters&apos; defaults do.
        </li>
        <li>
          <strong>Re-run</strong> repeats a finished run with its own parameters.{" "}
          <strong>From failed</strong> keeps every step that succeeded and starts at the ones that
          did not — the point of a re-run is usually the step that broke, not the four-hour load
          above it.
        </li>
        <li>
          <strong>Cancel</strong> stops anything that has not started. Work already in flight keeps
          its own life: the pipeline or training job it started is not killed.
        </li>
        <li>
          <strong>Notifications</strong> are per workflow: never, on failure (the default), or every
          run.
        </li>
      </UL>
      <P>
        Steps are advanced by the platform scheduler, which sweeps once a minute, and again whenever
        you open a live run — so a manual run visibly moves while you watch it.
      </P>

      <H2 id="api">Starting a run from outside</H2>
      <P>
        Under <strong>Settings → Start it from outside</strong>, mint a bearer token. It is shown
        once and stored as a hash, so a lost token is rotated rather than recovered.
      </P>
      <Code lang="bash">{`curl -X POST "$APP_ORIGIN/api/workflows/run" \\
  -H "Authorization: Bearer wfk_…" \\
  -H "Content-Type: application/json" \\
  -d '{"workflow_id":"…","params":{"day":"2026-01-01"}}'`}</Code>
      <P>
        &ldquo;No such workflow&rdquo;, &ldquo;no token minted&rdquo; and &ldquo;wrong token&rdquo;
        all answer one undifferentiated <C>404</C>, so a caller holding a valid token for one
        workflow cannot enumerate the ids of the others. A paused workflow answers <C>409</C>.
        Accepted calls are rate limited by <C>WORKFLOW_TRIGGER_PER_MIN</C> (default 6), globally
        rather than per process so the ceiling holds across replicas.
      </P>

      <H3 id="deploy-from-repo">Deploying from your repository</H3>
      <P>
        A workflow kept as a file in the repository connected under{" "}
        <strong>Integrations → Git repository</strong> (ML pipelines → Repository → Save to repo)
        can be deployed by CI. <C>sync: true</C> makes the file at <C>ref</C> the definition before
        anything runs; <C>run: false</C> deploys without running, and works while the workflow is
        paused.
      </P>
      <Code lang="json">{`{ "workflow_id": "…", "sync": true, "ref": "<commit sha>", "run": false }`}</Code>
      <UL>
        <li>
          <C>ref</C> must be a commit on the connected branch (its head or its history), or that
          branch&apos;s name. Another branch answers <C>409</C>, so only reviewed work is deployed.
        </li>
        <li>
          The file is written through the same function as the editor&apos;s Save, so it meets the
          same rules. A file that fails answers <C>422</C> and changes nothing.
        </li>
        <li>
          A run answers <C>202</C> with <C>deployed</C>, <C>commit</C> and a one-line <C>changes</C>
          ; a deploy alone answers <C>200</C>. Each is audited as <C>workflow.repo.deploy</C>.
        </li>
      </UL>

      <H2 id="on-alert">Starting when a model alerts</H2>
      <P>
        A model raises two alerts by itself: <strong>drift</strong>, when the rows it scores no
        longer look like the rows it learned from, and <strong>scoring worse than training</strong>,
        measured against real outcomes. Under{" "}
        <strong>Settings → Also start when a model alerts</strong>, a workflow names the models and
        the alerts it answers, so a retrain, promote and deploy pipeline starts without anyone
        reading the notification first. The notification then says what it started.
      </P>
      <UL>
        <li>
          <strong>The owner&apos;s own runs only.</strong> A prediction run by someone the model is
          shared with still notifies the owner, and starts none of the owner&apos;s workflows.
        </li>
        <li>
          <strong>The version in production only.</strong> An alert about a version since replaced
          starts nothing: retraining again would answer a problem already answered.
        </li>
        <li>
          <strong>Once per alert</strong>, however often the same run is measured.
        </li>
        <li>
          <strong>A wait between alert starts</strong>, 24 hours unless set (1 hour to 30 days),
          claimed atomically, so two alerts landing together start one run and a pipeline whose own
          scoring drifts cannot loop.
        </li>
        <li>
          <strong>Paused means paused.</strong> A workflow already running is not started again, and
          the wait is given back.
        </li>
      </UL>
      <P>
        The settings show the last alert and what came of it, and the model&apos;s{" "}
        <strong>Automation</strong> tab lists the workflows that act on its alerts. A run an alert
        started is audited as <C>workflow.run</C> with <C>trigger: &quot;alert&quot;</C>. In a
        repository file the trigger is <C>onAlert</C>, each model with its name. It needs migration{" "}
        <C>20261206000000</C>.
      </P>

      <H2 id="on-changes">Starting when a change feed has new rows</H2>
      <P>
        A change feed remembers how far into a lakehouse table&apos;s changes you have read (see{" "}
        <DocLink to="/docs/lakehouse/tables" hash="change-feeds">
          Keep your place with a change feed
        </DocLink>
        ). A workflow can start whenever one of yours has changes waiting, so the work that takes
        them runs when there is something to take, and not otherwise.
      </P>
      <Steps
        items={[
          {
            title: "Give the workflow a step that consumes the feed",
            body: (
              <>
                A <strong>SQL statement</strong> step whose write reads the feed, for example{" "}
                <C>
                  MERGE INTO sales.orders_copy … USING changes(feed =&gt; &apos;orders_feed&apos;)
                </C>
                . The write moves the feed on in the same transaction, so each change is taken once.
              </>
            ),
          },
          {
            title: "Switch the trigger on",
            body: (
              <>
                In <strong>Settings</strong>, switch on{" "}
                <strong>Also start when a change feed has new rows</strong>, pick the feed, and set{" "}
                <strong>Check every (minutes)</strong>, 1 to 1,440. Save.
              </>
            ),
          },
          {
            title: "Watch it start",
            body: (
              <>
                Every check, if the feed has changes waiting, a run starts with trigger{" "}
                <C>change_feed</C>; if not, nothing starts. The settings show the last look:{" "}
                <em>12 changes waiting, so it started a run</em>, or{" "}
                <em>Nothing new in the feed</em>.
              </>
            ),
          },
        ]}
      />
      <P>
        The feed is only ever moved by a statement that reads it. A workflow whose steps never
        consume the feed finds the same changes waiting at every check and runs every time, as a
        schedule would. The trigger can sit beside a schedule and an alert trigger. A run it started
        is listed under the workflow&apos;s <strong>Runs</strong> as{" "}
        <em>On new rows in a change feed</em>, and audited as <C>workflow.run</C> with{" "}
        <C>trigger: &quot;change_feed&quot;</C> and the feed&apos;s name. It needs migration{" "}
        <C>20261226000000</C>.
      </P>

      <H3 id="limits">Knobs</H3>
      <Table
        headers={["Setting", "Default", "What it does"]}
        rows={[
          [
            "WORKFLOW_STEP_TIMEOUT_MINUTES",
            "240",
            "How long a step may stay running before the workflow gives up on it, unless the step names its own.",
          ],
          [
            "WORKFLOW_RUNS_PER_SWEEP",
            "20",
            "How many due workflows are started, and how many live runs advanced, per sweep.",
          ],
          [
            "WORKFLOW_TRIGGER_PER_MIN",
            "6",
            "External trigger calls accepted per workflow per minute, across every replica.",
          ],
        ]}
      />

      <H2 id="governance">Who may run it, and what gets recorded</H2>
      <P>
        A workflow belongs to the account that created it. Every server function resolves the caller
        from their access token and scopes the query by owner, and there is no workflow grant type
        in IAM — orchestration is not shared, the same way an ETL pipeline is not.
      </P>
      <Callout kind="why" title="Why a step is checked twice">
        A step can only point at something you own, and that is verified when the workflow is
        <strong> saved</strong> and again when it <strong>runs</strong>. A pipeline can be deleted
        or transferred in between, and a graph that keeps executing against something no longer
        yours is exactly the failure worth preventing. A graph that could start work its viewer
        cannot see would be a way around every grant the platform has.
      </Callout>

      <H3 id="audit">The audit trail</H3>
      <P>
        Two writers, and the split is deliberate. The <strong>database</strong> records the row
        changes through a trigger, so creating, deleting or reshaping a workflow is recorded even by
        a write that never went through the app. The <strong>app</strong> records what a row change
        cannot show: that a run started, how it was triggered, and that somebody was refused.
      </P>
      <Table
        headers={["Action", "Written by", "Written when"]}
        rows={[
          ["workflow.create", "trigger", "A workflow row is inserted"],
          [
            "workflow.update",
            "trigger",
            "Its name, graph, schedule, active flag, cron expression or timezone changes",
          ],
          ["workflow.delete", "trigger", "The row is deleted"],
          [
            "workflow.run",
            "app",
            "A run starts — with how it was triggered, its parameter names and its parent run",
          ],
          ["workflow.run.finished", "app", "A run closes, with its outcome"],
          ["workflow.run.cancel", "app", "Somebody cancels a live run"],
          ["workflow.trigger_token.rotate", "app", "A bearer token is minted"],
          ["workflow.trigger_token.revoke", "app", "One is revoked"],
          [
            "workflow.trigger.denied",
            "app",
            "A bearer token was refused against a workflow that exists",
          ],
        ]}
      />
      <Callout kind="why" title="Why the cron expression is on that list">
        The trigger used to watch <C>schedule</C> but not <C>cron_expr</C>, so moving a workflow
        from &ldquo;07:00 on weekdays&rdquo; to &ldquo;every minute&rdquo; left no audit row at all
        — <C>schedule</C> read <C>cron</C> on both sides. Changing when work runs is exactly the
        kind of change a review asks about.
      </Callout>
      <P>
        The run event is written in one place inside the runner rather than at each caller, so a run
        started by the scheduler, by the API or by a parent workflow is recorded on exactly the same
        terms as one somebody clicked. <C>trigger</C> is the column that tells them apart, and{" "}
        <C>api</C> means a bearer token was accepted.
      </P>
      <Callout kind="warn" title="A refused trigger reaches the owner, not the caller">
        A bad token presented against a workflow that exists is audited to that workflow&apos;s
        owner — the same class of signal as an embed or swarm API-key denial. Nothing is written
        when the workflow does not exist: there is nobody to tell, and the caller learns nothing
        either way because the answer is the same undifferentiated <C>404</C>. The token itself is
        never recorded, only whether it was wrong or never minted.
      </Callout>

      <H3 id="step-logs">Getting from a step to its logs</H3>
      <P>
        A step is a remote control, not the machine: when a model build fails, the reason is in the
        build&apos;s own log. Each step in the run view carries a link to where its work keeps its
        logs, with the first characters of the run id beside it to correlate against. A swarm step
        links to its own trace; the rest link to the page that owns the run, because only a swarm
        run has a page of its own today and a link to a <C>404</C> is worse than no link. Detached
        work — a SQL statement, a prep flow, a dashboard refresh, a monitor — never had a run row to
        point at, so those steps show their output inline instead.
      </P>

      <P>
        The one-hop chain a pipeline can carry is still there and still works — see{" "}
        <DocLink to="/docs/etl">ETL Pipelines</DocLink>. Reach for a workflow when the shape is a
        graph rather than a line.
      </P>

      <NextPrev current="/docs/workflows" />
    </>
  );
}
