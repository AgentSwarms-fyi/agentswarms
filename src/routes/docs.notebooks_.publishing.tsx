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

export const Route = createFileRoute("/docs/notebooks_/publishing")({
  head: () => ({
    meta: [
      { title: "Developer workspace · Publishing and version control — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Publishing a notebook as an API that your own systems call, and keeping notebooks in Git: committing, and opening notebooks from your repository.",
      },
      {
        property: "og:title",
        content: "Developer workspace · Publishing and version control — AgentSwarms Documentation",
      },
      { property: "og:description", content: "A notebook as an API, and notebooks in Git." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/notebooks/publishing" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/notebooks/publishing" }],
  }),
  component: NotebooksPublishingPage,
});

function NotebooksPublishingPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Developer workspace · Publishing and version control"
        description="Publishing a notebook as an API that your own systems call, and keeping notebooks in Git: committing, and opening notebooks from your repository."
      />
      <P>
        Part of the <DocLink to="/docs/notebooks">Developer workspace</DocLink> guide. Two ways a
        notebook outlives the session it was written in.
      </P>

      <H2 id="publishing-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A notebook of your own that runs: the runtime on (see{" "}
            <DocLink to="/docs/notebooks/running" hash="runtimes">
              Running code
            </DocLink>
            ), and its cells run cleanly top to bottom.
          </>,
          <>
            For an entrypoint, a function in any cell that takes the posted inputs and returns
            something JSON can carry (the example below).
          </>,
          <>
            For Git, a repository and a token that may push to it, saved under{" "}
            <DocLink to="/docs/secrets">Secrets</DocLink>.
          </>,
        ]}
      />

      <H2 id="publish">Publishing a notebook as an API</H2>
      <P>
        A notebook can be called by your own systems: anything that can send an HTTP request can run
        it with a key.
      </P>
      <Steps
        items={[
          {
            title: "Open the dialog",
            body: (
              <>
                Open the notebook and press <strong>Publish</strong>. The dialog,{" "}
                <strong>Publish as an API</strong>, lists the keys already made.
              </>
            ),
          },
          {
            title: "Make a key",
            body: (
              <>
                Fill in the fields below and press <strong>Create key</strong>. Mint one per caller,
                so you can revoke one integration without breaking the others.
              </>
            ),
          },
          {
            title: "Copy it",
            body: "The key is shown once, above the form; it is stored hashed. The dialog's How to call it gives the request to paste.",
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "Key name",
            required: true,
            limits: "1–80 characters",
            example: "Nightly summariser",
            body: "How you recognise the key in the list, and which caller a run came from.",
          },
          {
            name: "Entrypoint function",
            required: false,
            default: <C>entrypoint</C>,
            limits: "At most 120 characters",
            body: "The function called with the request body; what it returns is the answer's result. Leave it empty to run the notebook top to bottom for what it does: the result is then null. The dialog warns when the notebook defines no function by the name typed, and a call with such a key is refused (422).",
          },
        ]}
      />
      <P>
        Define the entrypoint in any cell. It receives the JSON you post under <C>inputs</C> and its
        return value becomes the response:
      </P>
      <Code lang="python">{`async def entrypoint(inputs):
    date = inputs.get("date")
    hits = await agentswarms.kb_search(f"incidents on {date}", top_k=5)
    summary = await agentswarms.chat(
        f"Summarise these incidents:\\n{agentswarms.format_context(hits)}"
    )
    return {"date": date, "summary": summary}`}</Code>
      <Code lang="bash">{`curl -X POST https://your-instance/api/notebook/run \\
  -H "Authorization: Bearer nbk_…" \\
  -H "Content-Type: application/json" \\
  -d '{"inputs": {"date": "2026-07-28"}}'`}</Code>
      <Table
        headers={["Field", "Type", "Meaning"]}
        rows={[
          [<C key="a">inputs</C>, "object", "Passed to the entrypoint. Optional — omit for none."],
          [
            <C key="b">async</C>,
            "boolean",
            "true returns 202 with a runId immediately instead of waiting",
          ],
        ]}
      />
      <P>
        A synchronous call waits up to <strong>110 seconds</strong>. If the run is still going it
        returns <C>202</C> with a <C>runId</C> rather than holding the connection open — poll it the
        same way an <C>async</C> run is polled. Every answer is JSON:
      </P>
      <Table
        headers={["Code", "When", "Body"]}
        rows={[
          ["200", "The run finished (sync)", "result (the entrypoint's return value), runId"],
          [
            "202",
            "async: true, or a sync run still going after 110 seconds",
            "accepted, runId; the second also carries a note saying to poll",
          ],
          ["401", "No key, an unknown, disabled or revoked key, or an expired one", "error"],
          [
            "403",
            <>
              The server runtime is off (<C key="a">runtime_disabled</C>), or the notebook&apos;s
              owner has no access to it (<C key="b">not_permitted</C>)
            </>,
            "error (the code), message",
          ],
          [
            "422",
            <>
              The notebook defines no function by the key&apos;s entrypoint name (
              <C key="a">entrypoint_missing</C>); nothing is started
            </>,
            "error (the code), message",
          ],
          [
            "429",
            <>
              The owner already has their limit of live sessions (<C key="a">user_limit</C>), or the
              runtime is full (<C key="b">at_capacity</C>)
            </>,
            "error (the code), message",
          ],
          ["502", "The run failed (sync)", "error, runId"],
          ["503", "The sandbox could not be started", "error"],
        ]}
      />
      <P>
        A published run is a batch session of the notebook&apos;s owner, so it counts against the
        same limits as one started in the Developer workspace: <strong>Max sessions / user</strong>{" "}
        (3 by default) and <strong>Max sessions (total)</strong> (50), under Admin → Developer
        runtime → Sandboxes. A call over either is refused with <C>429</C> before anything starts,
        so a caller that retries in a loop cannot start more sandboxes than the limit. Retry when a
        run finishes.
      </P>
      <Code lang="bash">{`curl -X POST https://your-instance/api/notebook/run/status \\
  -H "Authorization: Bearer nbk_…" \\
  -H "Content-Type: application/json" \\
  -d '{"runId": "…"}'`}</Code>
      <P>
        Status is <C>queued</C>, <C>running</C>, <C>succeeded</C> (with <C>result</C>) or{" "}
        <C>error</C> (with <C>error</C>). Use the same key that started the run: a key sees only its
        own runs. The status call answers <C>400</C> for a body that is not JSON or has no{" "}
        <C>runId</C> (<em>runId is required</em>), <C>401</C> like the run call, and <C>404</C>{" "}
        <em>Run not found</em> for a run this key did not start.
      </P>
      <Callout kind="why">
        The endpoint runs the notebook on the same governed batch kernel a manual run uses — the
        same sandbox, egress allow-list, IAM model rules, budgets and traces. Publishing changes who
        can trigger a notebook, not what it is allowed to do.
      </Callout>
      <Callout kind="warn" title="The key is shown once">
        Keys are stored as a SHA-256 hash, so the plaintext cannot be recovered — copy it when the
        dialog shows it. Lost one? Mint a replacement and revoke the old key. Revoking keeps the row
        (and its last-used timestamp and run count) as an audit trail rather than deleting it, and
        every run is attributed to the key that started it.
      </Callout>

      <H2 id="versioning">Version control (Git)</H2>
      <P>
        Click <strong>Version</strong> in a notebook to commit it to your GitHub or GitLab
        repository. It is written as a plain Python file in the widely used percent format — the
        same <C>{`# %%`}</C> cell markers Jupytext, VS Code and PyCharm understand:
      </P>
      <Code lang="python">{`# %% [markdown]
# ## Load yesterday's incidents

# %%
hits = await agentswarms.kb_search("incidents", top_k=5)`}</Code>
      <UL>
        <li>
          <strong>Commit</strong> writes the notebook plus a small <C>.json</C> manifest recording
          how it is published — the entrypoint and the key prefixes, never a key itself.
        </li>
        <li>
          <strong>History</strong> lists every commit with a link to it, and the header says{" "}
          <em>Uncommitted changes</em> or <em>Up to date</em> so you can tell at a glance whether
          the repo matches what is running.
        </li>
        <li>
          <strong>Restore</strong> reads the file back at that commit and replaces the notebook's
          cells. Anything not committed is lost, so it asks first.
        </li>
        <li>
          <strong>Update from repo</strong> reads the notebook's file at the head of the branch,
          where a teammate may have changed it, and says what would change (how many cells, how many
          of them differ). <strong>Update this notebook</strong> applies exactly that commit, and
          asks first when there are edits here that were never committed.
        </li>
      </UL>
      <H3 id="import-from-repo">Notebooks from your repository</H3>
      <P>
        <strong>Import from repo</strong> on the Developer workspace lists the notebooks in a folder
        of the repository (the notebooks folder at first, or any folder you name). Both kinds of
        file are read:
      </P>

      <Shot
        src="/docs-shots/notebooks/import-from-repo.png"
        alt="The Import from repo dialog: a note that notebooks are read as .py files with # %% cells or as Jupyter .ipynb and stay linked to their file, a Folder box holding agentswarms/notebooks with a Look button, and a red line saying Connect a Git repository first, under Integrations → Git repository"
        width={512}
        height={314}
        caption="Import from repo on an install with no repository connected: the dialog says where to connect one. With a repository, Look lists the notebooks in the folder."
      />
      <UL>
        <li>
          A <C>.py</C> with <C>{`# %%`}</C> cells, as written here or by other editors (cell titles
          and <C>[md]</C> included). A plain script with no markers becomes one code cell.
        </li>
        <li>
          A Jupyter <C>.ipynb</C> (format 4). Its outputs are not read.
        </li>
      </UL>
      <P>
        An imported notebook stays linked to its file. <strong>Commit</strong> writes it back to
        that same file in that same format, so an <C>.ipynb</C> stays an <C>.ipynb</C> and the pull
        request shows changed cells, not a changed format. It is written without outputs, because an
        output can hold the data the cell ran on. A file already imported shows{" "}
        <strong>Open yours</strong> instead of Import.
      </P>
      <Callout kind="why">
        A JSON blob of cells is technically versionable and practically useless — a one-word edit
        rewrites the whole line and no reviewer can read the diff. Committing real Python means a
        pull request on a published notebook looks like a pull request on any other code, which is
        the only reason to put it in git in the first place.
      </Callout>
      <Callout kind="info">
        The repository is the same per-user connection <DocLink to="/docs/bi">BI</DocLink> uses for
        dashboards and semantic models — connect it from either place. Published notebooks are also
        included in the bulk <strong>Export now</strong> sync there. The token is stored encrypted
        and never read back.
      </Callout>

      <NextPrev current="/docs/notebooks/publishing" />
    </>
  );
}
