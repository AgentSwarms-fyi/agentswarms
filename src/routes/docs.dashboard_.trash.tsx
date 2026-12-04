import { createFileRoute } from "@tanstack/react-router";
import {
  DocLink,
  DocsHeader,
  H2,
  NextPrev,
  Note,
  P,
  Shot,
  Table,
} from "@/components/docs/DocsShell";
import { TRASH_RETENTION_DAYS } from "@/lib/trash";

export const Route = createFileRoute("/docs/dashboard_/trash")({
  head: () => ({
    meta: [
      { title: "Dashboard · Trash — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "What happens when you delete something: what goes with it, how long it waits, how to restore it whole, and how to delete it for good.",
      },
      { property: "og:title", content: "Dashboard · Trash — AgentSwarms Documentation" },
      { property: "og:description", content: "Delete, restore, and delete for good." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/dashboard/trash" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/dashboard/trash" }],
  }),
  component: DashboardTrashDoc,
});

function DashboardTrashDoc() {
  return (
    <>
      <DocsHeader
        eyebrow="Getting started"
        title="Dashboard · Trash"
        description="What happens when you delete something: what goes with it, how long it waits, how to restore it whole, and how to delete it for good."
      />
      <P>
        Part of the <DocLink to="/docs/dashboard">Dashboard</DocLink> guide.
      </P>

      <H2 id="trash">Deleting and restoring</H2>
      <P>
        Deleting an agent, swarm, dashboard, report, workbook, notebook, workflow, prompt, skill,
        evaluation set, semantic model, SQL model, data monitor, AI analyst or embed moves it to{" "}
        <strong>Overview → Trash</strong>, with everything that belonged to it: its versions, its
        schedules, its run history, its shares. Nothing else changes while it is there; a trashed
        workflow does not run and a trashed embed does not serve. The message that says it was moved
        has an <em>Undo</em>, and the Trash page restores it for {TRASH_RETENTION_DAYS} days, with
        the same address, so links to it work again.
      </P>
      <Shot
        src="/docs-shots/dashboard/trash.png"
        alt="The Trash page: filters for All, Agents, Dashboards and Workflows, and three deleted items, each saying when it was deleted and when it will be deleted for good, with Restore and a delete-for-good button"
        width={784}
        height={364}
        caption="Overview → Trash. Each item says when it goes for good; Restore brings it back with everything that belonged to it."
      />
      <Table
        headers={["On the Trash page", "What it does"]}
        rows={[
          [
            "Restore",
            "Puts it back as it was. Something that belonged to it and pointed at something deleted since (a promotion to a dashboard that is gone) stays out, and the message says how many.",
          ],
          ["Delete for good", "Deletes that one now. It asks first, and it cannot be undone."],
          ["Empty trash", "Deletes everything in your trash now. It asks first."],
        ]}
      />
      <P>
        After {TRASH_RETENTION_DAYS} days an entry is deleted for good by itself. If something with
        the same unique name or link has been made since, Restore says so and leaves the entry in
        the trash until that one is renamed or removed.
      </P>
      <Note>
        Datasets, knowledge bases, ML models, MCP projects and connections, ETL pipelines and
        lakehouse tables are deleted for good at once and do not come here: deleting each also
        removes something outside the database (stored files, search vectors, a running service, a
        replication slot on the source), which a copy of its rows could not bring back. Each of
        those asks first and says what goes.
      </Note>
      <P>
        Only you see your trash and only you can restore from it. What it keeps is a copy of the
        rows, held where no page can read it; the Trash page shows names and dates and nothing more.
        Something you shared goes out of sight for the people you shared it with while it is in the
        trash, and comes back to them when you restore it.
      </P>

      <NextPrev current="/docs/dashboard/trash" />
    </>
  );
}
