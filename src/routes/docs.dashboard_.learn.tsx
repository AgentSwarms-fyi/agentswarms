import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  Note,
  P,
  Shot,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/dashboard_/learn")({
  head: () => ({
    meta: [
      { title: "Dashboard · Learn and templates — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Runnable tutorials on the sample data, what is new in each release, and the template gallery: ready-made starting points that save nothing until you do.",
      },
      {
        property: "og:title",
        content: "Dashboard · Learn and templates — AgentSwarms Documentation",
      },
      { property: "og:description", content: "Tutorials, what is new, and the template gallery." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/dashboard/learn" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/dashboard/learn" }],
  }),
  component: DashboardLearnDoc,
});

function DashboardLearnDoc() {
  return (
    <>
      <DocsHeader
        eyebrow="Getting started"
        title="Dashboard · Learn and templates"
        description="Runnable tutorials on the sample data, what is new in each release, and the template gallery: ready-made starting points that save nothing until you do."
      />
      <P>
        Part of the <DocLink to="/docs/dashboard">Dashboard</DocLink> guide. Three ways to learn the
        platform by doing: a tutorial, the release notes, and a template to start from.
      </P>

      <H2 id="learn">Learn: tutorials, and what is new</H2>
      <P>
        <strong>Overview → Learn</strong> has short tutorials done in the app itself, on the sample
        data every workspace has. Starting one opens the page its first step is done on, and from
        then on a guide sits in the corner of every page: the next step, in the words that page
        uses, and a button that goes there. A step ticks when what it asks for exists, worked out
        from what you made since you started the tutorial: an analyst that reads the sample sales, a
        check on a lakehouse table, a swarm run whose question you answered. Nothing can be ticked
        by hand, so the list is never ahead of you, and what you make is yours to keep.
      </P>
      <Shot
        src="/docs-shots/dashboard/learn.png"
        alt="The Learn page: tutorial cards for Ask your data a question and Build a dashboard that comes to you, each with its area, its length, its three steps and a Start or Resume button; the second, already started, shows Resume, Start again and 0 of 3 done"
        width={784}
        height={552}
        caption="Overview → Learn. A tutorial shows its steps; a step ticks when what it asks for exists."
      />
      <Table
        headers={["Tutorial", "What you have at the end", "Needs"]}
        rows={[
          [
            "Ask your data a question",
            "An analyst on the sample sales, an answer it checked, and the question asked again every week.",
            "A model",
          ],
          [
            "Build a dashboard that comes to you",
            "A dashboard on the sample sales with a KPI and a chart, emailed to you as a PDF every week.",
            "Nothing",
          ],
          [
            "Bring in data from an API",
            "An Any REST API source from the GitHub template, a dataset of its releases refreshed every day, and a chart of them.",
            "Nothing",
          ],
          [
            "Watch a table for problems",
            "The sample shipments as a lakehouse table, a data monitor on it, and its first result.",
            "The lakehouse",
          ],
          [
            "Forecast next quarter's orders",
            "A weekly forecast of order value from the sample shipments, its best version in production.",
            "The lakehouse",
          ],
          [
            "Run a swarm that asks before it acts",
            "Your own Support Copilot, a run of it, and its drafted reply approved or rejected by you.",
            "A model",
          ],
        ]}
      />
      <P>
        The guide looks again when you change page, when you come back to the window, and every half
        minute while the tab is showing. Fold it to a small pill, or close it: closing puts the
        tutorial away, and <em>Resume</em> on Learn brings it back where it was.{" "}
        <em>Start again</em> measures from that moment, so what you made before stops counting; it
        stays yours. A tutorial that needs a model says whether one was found for you (your own key,
        one shared with you, or the server's), and one that needs the lakehouse cannot be started
        where the lakehouse is not switched on. Only you see which tutorials you started.
      </P>
      <H3 id="whats-new">What&rsquo;s new</H3>
      <P>
        Below the tutorials, What&rsquo;s new lists what changed in the app, newest first, each with
        a link to where it is and, when there is one, the tutorial that walks through it. A dot
        beside <strong>Learn</strong> in the menu means something was added since the page was last
        opened in this browser.
      </P>
      <Note>
        Tutorials need migration <C>20261126000000</C> on the database. Until it is applied, Learn
        says so and nothing else changes.
      </Note>

      <H2 id="templates">Templates</H2>
      <P>
        <strong>Overview → Templates</strong> lists every ready-made starting point in the app, of
        every kind, with a search and a filter by kind. The same list is at the foot of the{" "}
        <strong>New</strong> menu. Each card says what the template is for, what it needs, and what
        pressing <em>Use template</em> does. The template opens on its own page, and nothing is made
        until you say so there: a draft to save, a dialog to press <em>Create</em> in, or a question
        to answer first.
      </P>
      <Table
        headers={["Kind", "Where it opens", "What Use does"]}
        rows={[
          ["Swarms", "Agent Swarms", "Opens on the canvas as a draft; saved when you save it."],
          [
            "Agents",
            "Agent Builder",
            "Asks first, then makes the agent and its knowledge base and opens it to chat. A template used before opens the agent it made, as you left it.",
          ],
          ["MCP servers", "MCP Builder", "Opens New MCP server with it chosen."],
          ["Skills", "Skill Library", "Shows its skill.md; Duplicate makes your own copy."],
          ["Pipelines", "ETL Pipelines", "Opens New pipeline with it chosen."],
          [
            "API connectors",
            "Integrations → Apps",
            "Opens Any REST API with it chosen; saved when you connect.",
          ],
          ["Workbooks", "Sheets", "Opens the import; the workbook is made when you import it."],
          [
            "Ontology",
            "Enterprise Ontology",
            "Asks first, then makes six lakehouse tables and an ontology bound to them.",
          ],
          ["Notebooks", "Developer workspace", "Opens to read; Fork makes a copy you can run."],
        ]}
      />
      <P>
        A template that needs a model says whether one was found for you, and one that needs the
        lakehouse cannot be used where it is not switched on. Templates are written beside the page
        that uses them, so one added to a page appears here too. A link of the form{" "}
        <C>?new=1&amp;template=&lt;id&gt;</C> on any of these pages starts that template, the way
        the gallery does.
      </P>

      <NextPrev current="/docs/dashboard/learn" />
    </>
  );
}
