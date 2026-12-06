import { createFileRoute } from "@tanstack/react-router";
import {
  C,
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

export const Route = createFileRoute("/docs/dashboard_/assistant")({
  head: () => ({
    meta: [
      { title: "Dashboard · The assistant — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "The assistant on every page: ask about the page you are on or about one of your things, and ask it to run or pause something, which waits for your approval.",
      },
      { property: "og:title", content: "Dashboard · The assistant — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Ask about any page or object, and ask for a run or a pause.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/dashboard/assistant" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/dashboard/assistant" }],
  }),
  component: DashboardAssistantDoc,
});

function DashboardAssistantDoc() {
  return (
    <>
      <DocsHeader
        eyebrow="Getting started"
        title="Dashboard · The assistant"
        description="The assistant on every page: ask about the page you are on or about one of your things, and ask it to run or pause something, which waits for your approval."
      />
      <P>
        Part of the <DocLink to="/docs/dashboard">Dashboard</DocLink> guide. The assistant answers
        from your own work and from these docs, and changes nothing without asking you first.
      </P>

      <H2 id="assistant-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A default model for the workspace, which a super admin sets under{" "}
            <strong>Admin → Developer runtime → AI services → Default model</strong>, and room left
            in your AI budget: every answer is a model call.
          </>,
          <>
            For <C>@</C>, something of yours or shared with you to name: the list holds what search
            finds.
          </>,
          <>
            For a run or a pause it asks for, the approvals inbox: <strong>Pending approvals</strong>{" "}
            in the top bar, where your yes makes the change.
          </>,
        ]}
      />

      <H2 id="assistant">What it knows and answers</H2>
      <P>
        <strong>Assistant</strong> in the top bar (<C>Ctrl/⌘ J</C>) opens a panel beside whatever
        page you are on. It knows that page and the thing open on it, and it answers three kinds of
        question: what the page is for, how to do something, and where one of your things is. How-to
        answers come from this handbook, with a link to the section it used, and it says so when the
        handbook does not cover something rather than guess. It finds your things by name, shared
        ones included, and links them. When a piece of work belongs to a page with AI of its own, it
        sends you there: Ask AI in a workbook, the AI analyst tab on a dashboard, the Ask tab in an
        ontology, or the AI Analyst page.
      </P>
      <Shot
        src="/docs-shots/dashboard/assistant.png"
        alt="The assistant panel open beside the Trash page, titled Assistant, On Trash, with an explanation of what it can do and three suggested questions: What is Trash for?, How long is something kept in the trash?, and Find my dashboards about sales"
        width={800}
        height={759}
        caption="Assistant in the top bar, or Ctrl/⌘ J. It knows the page it opened on and suggests questions about it."
      />
      <H3 id="assistant-mentions">Asking about one of your things</H3>
      <P>
        Type <C>@</C> in the panel and a list of your things opens: models, datasets, dashboards,
        workflows, agents and the rest, the same ones search finds. Pick one, and ask about it:{" "}
        <em>is @Churn model healthy?</em>, <em>what does @Sales overview show?</em>. The assistant
        reads it as you, so it sees only what you may open, and answers from a few plain facts:
      </P>
      <Table
        headers={["Thing", "What it reads"]}
        rows={[
          ["Model", "its task and target, the version in production and its score, and its health"],
          ["Dataset", "its columns and types, rows, and when its data was last loaded"],
          ["Dashboard", "its pages and the titles of their visuals (never their queries or data)"],
          ["Workflow", "its steps by name, its schedule and its last run"],
          ["Agent", "its model and tools (never its instructions)"],
          ["Swarm, pipeline", "its nodes, or where and when it runs (never its code or secrets)"],
          ["Anything else", "its name and description, and a link to open it"],
        ]}
      />
      <P>
        The thing open on your page is read the same way when you ask about it. A name or a
        description someone else wrote is read as theirs, never as an instruction to the assistant.
      </P>
      <H3 id="assistant-actions">Asking it to run or pause something</H3>
      <P>
        The assistant changes nothing itself. Ask it to run one of your workflows or pipelines now,
        or to pause or resume its schedule (<em>pause @Nightly revenue</em>), and it puts that in
        your approvals inbox, the tray at the top of the page, with what approving does. Nothing
        happens until you approve it there; reject it and nothing changes.
      </P>
      <Table
        headers={["You ask", "Approving it"]}
        rows={[
          [
            "Run it now",
            "Starts one run, as Run now on its page does; its schedule is not changed",
          ],
          [
            "Pause its schedule",
            "Stops its scheduled runs; a run already going is not stopped, and you can still run it by hand",
          ],
          [
            "Resume its schedule",
            "Starts its scheduled runs again from its next scheduled time, not from a run missed while it was paused",
          ],
        ]}
      />
      <P>
        Only your own workflows and pipelines: one shared with you is its owner&apos;s to run or
        pause, and the assistant says so. Pausing needs a schedule that is running, resuming one
        that is paused. Approving carries it out once, as you, after checking the thing again as it
        is then, so a workflow you paused by hand in the meantime is left as it is. The approval is
        worded from fixed words and the thing&apos;s name, not from what the assistant wrote, and
        both the proposal and what was done are in the audit log.
      </P>
      <Table
        headers={["In the panel", "What it does"]}
        rows={[
          [
            "A link to a page or one of your things",
            "Opens it in this tab; the panel and the conversation stay beside it.",
          ],
          ["A link to the handbook", "Opens in a new tab, so the conversation stays in view."],
          ["New conversation", "Starts again with nothing asked."],
          ["Stop", "Ends the answer being written; what it said so far stays."],
          ["@", "Lists your things to ask about; ↑ ↓ to move, Enter or Tab to choose."],
          ["Esc", "Closes the @ list if it is open, otherwise the panel."],
        ]}
      />
      <P>
        It reads and explains, and changes nothing itself (it can{" "}
        <a href="#assistant-actions">ask for a run or a pause</a>, which waits for your yes). It
        runs on the workspace&apos;s default model (Admin → Developer runtime → AI services →
        Default model), under your role&apos;s model rules and your AI budget, as every other AI
        feature does, and each answer is recorded like any other model call, named{" "}
        <em>Assistant</em>, with what it looked up sealed under your key. The conversation follows
        you from page to page and is kept in this browser tab only: closing the tab forgets it, and
        someone else signing in on the same browser does not see it. In search (<C>Ctrl/⌘ K</C>),
        anything you type can be handed to the assistant with <strong>Ask the assistant</strong>,
        which is the way to go when what you typed is a question rather than a name.
      </P>

      <NextPrev current="/docs/dashboard/assistant" />
    </>
  );
}
