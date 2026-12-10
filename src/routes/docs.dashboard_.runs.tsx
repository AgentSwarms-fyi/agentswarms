import { createFileRoute } from "@tanstack/react-router";
import {
  Callout,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/dashboard_/runs")({
  head: () => ({
    meta: [
      { title: "Dashboard · Runs — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Everything that ran for you in one list: pipelines, workflows, swarms, scheduled emails, training, notebooks, monitors and evaluations, and the fixes the platform can make for what keeps failing.",
      },
      { property: "og:title", content: "Dashboard · Runs — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "One list of everything that ran, and fixes for what keeps failing.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/dashboard/runs" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/dashboard/runs" }],
  }),
  component: DashboardRunsDoc,
});

function DashboardRunsDoc() {
  return (
    <>
      <DocsHeader
        eyebrow="Getting started"
        title="Dashboard · Runs"
        description="Everything that ran for you in one list: pipelines, workflows, swarms, scheduled emails, training, notebooks, monitors and evaluations, and the fixes the platform can make for what keeps failing."
      />
      <P>
        Part of the <DocLink to="/docs/dashboard">Dashboard</DocLink> guide. Runs is the page to
        open when you want to know what happened: what ran, how it was started, whether it worked,
        and what to do about what did not.
      </P>

      <H2 id="runs-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            Something that has run for you. A new account&apos;s list is empty until a pipeline,
            workflow, swarm, scheduled email, training run, notebook, SQL model, data monitor check
            or evaluation runs.
          </>,
          <>
            For <strong>Ask about this</strong>, a model the assistant can use (
            <DocLink to="/docs/dashboard/assistant">Assistant</DocLink>).{" "}
            <strong>Suggest a fix</strong> reads your runs and the table a check reads, and calls no
            model.
          </>,
          <>
            For a fix the scheduler offers, the approvals inbox: <strong>Pending approvals</strong>{" "}
            in the top bar.
          </>,
        ]}
      />

      <H2 id="runs">Everything that ran, in one list</H2>
      <P>
        <strong>Overview → Runs</strong> (<strong>G</strong> then <strong>R</strong>) lists
        everything that ran for you, newest first and grouped by day: pipeline runs, workflow runs,
        swarm runs, scheduled emails of reports and dashboards, model training and batch
        predictions, notebook runs, SQL model runs, data monitor checks and evaluations. Each says
        what ran, how it was started (by hand, on a schedule, from the API, or by another run),
        when, how long it took, what it cost where that is known, and, when it failed, why in one
        line. Its name opens the thing that ran.
      </P>
      <Shot
        src="/docs-shots/dashboard/runs.png"
        alt="The Runs page: All, Needs a look and Not finished counts, a time range, chips for each kind of run with its count, and today's runs, one of them a data monitor check that alerted, with Suggest a fix and Ask about this beside it"
        width={784}
        height={710}
        caption="Overview → Runs. A run that needs a look carries its reason in one line, and the two actions that help with it."
      />
      <Table
        headers={["On the page", "What it does"]}
        rows={[
          [
            "All · Needs a look · Not finished",
            "Needs a look is what failed, partly failed or raised an alert; Not finished is what is queued, running, or waiting for someone to approve a step. While anything has not finished the list looks again every half minute.",
          ],
          [
            "The kinds",
            "Show only some kinds of run; each says how many there are. With none picked, every kind is listed.",
          ],
          ["In the last", "24 hours, 7, 14, 30 or 90 days. The page opens on 14 days."],
          [
            "Ask about this",
            "On a run that needs a look: opens the assistant with the run's kind, name and error, to find what usually causes it and what to check.",
          ],
          [
            "Suggest a fix",
            "On a data monitor check or a pipeline run that needs a look: says why it failed and, when the platform knows the exact change that fixes it, offers to make it (below).",
          ],
          [
            "The line at the foot",
            "Not read just now: a kind that could not be read this time, listed without it. Only the newest 100 are listed for: a kind with more runs in the window than the page reads, so its oldest are left out; a shorter window shows them.",
          ],
        ]}
      />

      <H3 id="run-status">What a run&apos;s status says</H3>
      <P>
        Each kind of run has its own words for how it went: a pipeline run succeeded, a monitor was
        ok, a report was sent, an evaluation is done. The page says them all in the same words, so
        &quot;what failed this week&quot; has one answer. A status the page does not know is shown
        as Failed, so an unknown state is the one you look at rather than the one that hides.
      </P>
      <Table
        headers={["Status", "What it means", "Counted under"]}
        rows={[
          ["Queued", "Waiting to start.", "Not finished"],
          ["Running", "Started and not done yet, including a retry.", "Not finished"],
          [
            "Waiting for approval",
            "A step is waiting for someone to approve or reject it in the approvals inbox.",
            "Not finished",
          ],
          [
            "Succeeded",
            "Finished: the pipeline wrote, the check passed, the email went out.",
            "All",
          ],
          [
            "Partly done",
            "Some of it worked: for example a scheduled email that reached some of its recipients, or whose report had a part that could not be refreshed. The run's line says what.",
            "Needs a look",
          ],
          [
            "Alerted",
            "A data monitor check found what it watches for. That is the check working.",
            "Needs a look",
          ],
          [
            "Skipped",
            "It ran and, on purpose, did nothing: for example a scheduled email whose every query came back empty, when its schedule skips empty reports.",
            "All",
          ],
          ["Failed", "It stopped with an error; the line says why.", "Needs a look"],
          ["Cancelled", "It was stopped before it finished.", "All"],
        ]}
      />

      <H3 id="fixes">Fixes for what keeps failing</H3>
      <P>
        <strong>Suggest a fix</strong> reads the recent runs of the check or pipeline, and the
        columns of the table a check reads, and says why it failed. Two changes can be offered:
      </P>
      <Table
        headers={["When", "The change"]}
        rows={[
          [
            "A freshness check reads a column whose values are not dates or times",
            "Check the table's date or time column instead, preferring the one that says when a row last changed (updated, then loaded, then created). When the table has none, pause the check.",
          ],
          [
            "A check or pipeline failed the same way at least three runs in a row",
            "Pause its schedule. Running it again will not change the outcome; turn it back on once its cause is fixed.",
          ],
        ]}
      />
      <P>
        Nothing is offered for a failure caused by something unreachable or busy (the lakehouse
        catalog, a connection, the sandbox), because it recovers by itself, nor for a check that
        alerted on the data, because that is the check working. Those say so, and{" "}
        <strong>Ask the assistant</strong> explains the error. A change is made only when you press
        it, and the server checks again that the check or pipeline is yours and, for a column, that
        it is still a date or time column of that table. Every change is audited.
      </P>
      <Callout title="Asked in your approvals">
        A few times a day the scheduler looks at the checks and pipelines whose latest run failed.
        When one has a fix, you get it in the approvals inbox and a notification, with what it rests
        on: &quot;The last 12 runs failed the same way.&quot; Approving makes the change, once;
        rejecting leaves it as it is, and you are not asked about that change again.
      </Callout>
      <P>
        Some scheduled work keeps only its latest result, not a history: data-prep refreshes,
        scheduled analyses and dashboard refreshes. Their latest result is listed, marked{" "}
        <em>Only its latest run is kept</em>. Each kind is read as you, so the page lists your own
        runs and nobody else&apos;s, and a kind that cannot be read just then is named at the foot
        instead of the page failing.
      </P>

      <NextPrev current="/docs/dashboard/runs" />
    </>
  );
}
