import { createFileRoute } from "@tanstack/react-router";
import { DocLink, DocsHeader, H2, H3, NextPrev, P, Shot, Table } from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/dashboard_/finding-work")({
  head: () => ({
    meta: [
      { title: "Dashboard · Finding your work — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Search across everything you own or were given, start something new, find a page in the menu, and keep favourites, recents and what was shared with you in one place.",
      },
      {
        property: "og:title",
        content: "Dashboard · Finding your work — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "Search, the New menu, the menu by job, and My work.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/dashboard/finding-work" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/dashboard/finding-work" }],
  }),
  component: DashboardFindingDoc,
});

function DashboardFindingDoc() {
  return (
    <>
      <DocsHeader
        eyebrow="Getting started"
        title="Dashboard · Finding your work"
        description="Search across everything you own or were given, start something new, find a page in the menu, and keep favourites, recents and what was shared with you in one place."
      />
      <P>
        Part of the <DocLink to="/docs/dashboard">Dashboard</DocLink> guide. Four ways in, from the
        fastest to the broadest: search, the New menu, the menu on the left, and My work.
      </P>

      <H2 id="search">Finding your work, and starting something new</H2>
      <P>
        The search box in the middle of the top bar is on every page; <strong>Ctrl K</strong> (
        <strong>⌘ K</strong> on a Mac) opens it from the keyboard. Type part of a name and it lists
        your own work first — agents, swarms, knowledge bases, datasets, lakehouse tables,
        pipelines, semantic models and their metrics, dashboards, reports, workbooks, notebooks, ML
        models, workflows, analysts and their saved analyses, and the rest — then the things you
        could start, then the pages. Choosing a result opens that object, not just the page it lives
        on.
      </P>
      <P>
        On the right of the top bar: <strong>Assistant</strong>, your approvals, your notifications,
        and the theme. The theme button opens <em>System</em> (follows your computer),{" "}
        <em>AgentSwarms Native</em> (dark chrome, light workspace), <em>Dark</em> and <em>Light</em>
        ; the choice is kept in this browser. Settings → Appearance has the same choice, with the
        accent colour.
      </P>
      <P>
        Words match where a name is split: <em>sales</em> finds <code>saas_sales</code>,{" "}
        <code>SalesByRegion</code> and &ldquo;Q3 sales review&rdquo;. Every word typed has to be
        found, in the name or failing that in the description; a name that is the query comes first,
        then names that start with it, and among equals whatever changed most recently. Search reads
        names and descriptions only, never what is inside an object, and it lists exactly what each
        page would show you: your own work, what was shared with you (marked{" "}
        <em>Shared with you</em>) and the bundled samples. Lakehouse tables are listed by their own
        engine and can arrive a moment after everything else, longer just after a restart; until
        they do, search says it is still reading them instead of saying nothing matches.
      </P>
      <P>
        <em>See all results</em> opens the search page at <DocLink to="/search">/search</DocLink>,
        which groups matches by kind, filters to one kind, and can be bookmarked or sent to a
        colleague. With nothing typed it is an overview of everything you have, one tile per kind.
      </P>
      <Shot
        src="/docs-shots/dashboard/search.png"
        alt="Search open with the word revenue: a metric, a semantic model, ML models, dashboards and a report whose names contain it, each with its kind and when it last changed, and the keys to move, open and close"
        width={580}
        height={551}
        caption="Ctrl/⌘ K, then a word. Your own work first, each result with its kind; See all results opens the full page."
      />
      <P>
        <strong>New</strong>, beside the search box, lists everything that can be started — an
        agent, a dataset, a dashboard, a report, a pipeline, a workflow and so on — grouped by what
        it is for. The same list is in search: type <em>new report</em> and press Enter.
      </P>

      <H2 id="menu">The menu, grouped by job</H2>
      <P>
        The menu on the left has one group for each kind of work, so the page you want is in the
        group named for what you came to do. Inside a group the pages are in the order the work
        goes: under Data engineering you find a table, move it, store it, shape it, run it on a
        schedule and watch it.
      </P>
      <Table
        headers={["Group", "What it is for", "Pages"]}
        rows={[
          [
            "Overview",
            "Where things stand, your work, and where to start",
            "Dashboard, My work, Runs, Trash, Learn, Templates, Documentation",
          ],
          [
            "Build",
            "Make agents and what they work with",
            "Agent Builder, Knowledge Base, Agent Chat, Agent Swarms, MCP Builder",
          ],
          ["Library", "Prompts and skills to reuse", "Prompt Library, Skill Library"],
          [
            "Experiment",
            "Try prompts and models, and score the answers",
            "Prompt Compare, Evaluations, Image Playground",
          ],
          [
            "Data engineering",
            "Bring data in, shape it, run it on a schedule, watch it",
            "Data Catalog, Schema Registry, ETL Pipelines, Lakehouse, SQL Models, Workflows, Data monitors, Query history",
          ],
          [
            "Analysis",
            "Say what the data means, then ask it questions",
            "Semantic Layer, Enterprise Ontology, Sheets, AI Analyst, BI Workspace",
          ],
          [
            "Data science",
            "Develop, deploy and monitor models on your data",
            "Developer workspace, Feature views, Experiments, ML Models, ML pipelines, Model serving, ML operations",
          ],
          [
            "Integrations",
            "Connect models, tools and other systems",
            "Integrations, MCP Servers, AI Model Catalog, Secrets, Web Embedding",
          ],
          [
            "Observability",
            "See what ran, what it cost and who did what",
            "Analytics, Monitoring, AI Budgets",
          ],
          [
            "Admin (superadmins only)",
            "People, access and the machines this runs on",
            "IAM, Developer runtime, Licence",
          ],
        ]}
      />
      <P>
        <strong>Monitoring</strong> is one page with a tab for each question. It opens on Overview,
        what needs attention and a figure per tab; Overview, Traces, Swarm traces and Audit log are
        for everyone, and Health, Usage, Service logs and Stored data, which report on the machines,
        for superadmins. Searching for a tab by name (&ldquo;traces&rdquo;, &ldquo;audit log&rdquo;)
        opens it.
      </P>
      <P>
        A group opens and closes when you press its name, and this browser remembers which ones you
        left open. A closed group shows how many pages it holds, and pointing at it says what it is
        for. The group holding the page you are on opens by itself and that page is scrolled into
        view, however you got there; once you scroll the menu yourself it stays where you put it.
        Each page prints the name of its group above its title.
      </P>
      <P>
        In search, a page named in full goes first, so typing <em>Lakehouse</em> and pressing Enter
        opens the Lakehouse page even when some of your work mentions a lakehouse. Something of
        yours with that exact name still comes before the page. A page that has been renamed is
        still found, and opened the same way, by its old name: the AI Model Catalog, the list of
        models other people host, was called the Model Registry.
      </P>

      <H2 id="my-work">My work: recent, favourites and shared with you</H2>
      <P>
        <strong>Overview → My work</strong> lists your things from every page in one place. An
        agent, a dataset, a dashboard and a notebook live on four different pages; here they are one
        list, and a row opens the thing itself.
      </P>
      <Table
        headers={["Tab", "What it lists"]}
        rows={[
          [
            "Recent",
            "What you opened, newest first, with when. Your own work that you have not opened yet is listed among it by when it last changed, and says so: opened two hours ago, or changed three days ago. The fifty most recent.",
          ],
          ["Favourites", "Everything you starred, the most recently starred first."],
          [
            "Shared with me",
            "What other people shared with you, whichever page it lives on. Bundled samples are not listed: nobody shared those.",
          ],
        ]}
      />
      <P>
        Each tab counts what it holds, and the chips under the tabs narrow it to one kind. A link to
        a tab can be kept or sent: the address carries the tab and the kind. Pressing G and then M
        opens the page from anywhere.
      </P>
      <H3 id="favourites">Favourites</H3>
      <P>
        Press the star beside a name to keep it at hand, and press it again to take it off. The star
        is on My work, in search results, on the rows and cards of the list pages, and beside the
        title of an open dashboard, report, workbook, model, notebook, ontology or MCP project. It
        is the same star everywhere: something starred on its own page is a favourite here.
      </P>
      <P>
        Once something on a page of cards or a table is starred, that page shows a{" "}
        <em>Favourites</em> chip with how many there are. Pressing it narrows the list to them;
        pressing it again shows everything. Pages that keep their list in a narrow side rail, such
        as Knowledge Base, SQL Models and Workflows, have the star and no chip. Favourites are yours
        alone. Starring something changes nothing for the people it is shared with, and they do not
        see your star.
      </P>
      <H3 id="where-you-were">Search opens on where you were</H3>
      <P>
        Before you type anything, search (Ctrl K, or ⌘ K) lists up to five favourites and then the
        five things you opened last, so going back to yesterday's dashboard is two keys. Once you
        type, a favourite goes ahead of another result that matches just as well. It never goes
        ahead of a better match: a star settles a tie and nothing more.
      </P>
      <H3 id="what-is-kept">What is kept, and who can read it</H3>
      <P>
        To draw these lists the app keeps, for each thing you starred or opened, which thing it was
        and when. It keeps no names. A name is looked up when the list is drawn, among what you may
        see at that moment, so a favourite that was deleted, or is no longer shared with you, stops
        being listed without anyone tidying up.
      </P>
      <P>
        No page shows what you opened to anyone else, and the database returns each person their own
        rows only. <em>Clear what I opened</em>, under the Recent tab, forgets all of it. Your
        favourites stay, and your own work is listed by when it last changed again.
      </P>

      <H2 id="keyboard">Working from the keyboard</H2>
      <P>
        Lists keep their rows quiet: a row&apos;s own buttons, such as delete, edit, copy or a
        schema&apos;s <strong>New table</strong>, wait out of sight until they are wanted. The
        pointer over a row brings them up, and so does the keyboard. Tab onto a row and its buttons
        appear; Tab again to move through them, and they stay while focus is anywhere in the row.
        Each one is named for what it acts on (&ldquo;Delete notebook Q3 churn&rdquo;, not just
        &ldquo;Delete&rdquo;), so a screen reader can tell the rows apart. On a touch screen, which
        has no pointer to hover with, they are always shown.
      </P>
      <P>
        A click does not keep them up: the buttons follow the pointer away, and appear for focus
        only when it came from the keyboard. Menus that open on hover, like <strong>More</strong> on
        the home page, open when Tab reaches them too.
      </P>

      <H3 id="field-names">Every field says what it is</H3>
      <P>
        Each text box, list, switch, checkbox and slider carries a name, so a screen reader says{" "}
        <em>Heading text, edit text</em> where it would otherwise say only <em>edit text</em>. Where
        words are printed beside a field, they are its name: the report designer&apos;s{" "}
        <strong>Margin (pt)</strong>, a pipeline step&apos;s <strong>Files per run</strong>. Where
        nothing is printed, because the field sits in a sentence or a table, it is named for what it
        sets. A field repeated on every row names its row as well, so five <em>Label</em> boxes in a
        list of columns read as five different fields: <em>Type (row 3)</em>, or{" "}
        <em>Type for supply_shipments.Carrier</em> where the row has a name of its own. Code editors
        are named too: a notebook&apos;s cells read as <em>Cell 1 code</em>, <em>Cell 2 code</em>,
        and a pipeline&apos;s editor as <em>Pipeline code</em>.
      </P>
      <P>
        Buttons and links drawn once per row name their row in the same way. A list of API keys does
        not read <em>Revoke, Revoke, Revoke</em>: each is <em>Revoke</em> followed by its key&apos;s
        name, a version list reads <em>Restore version 3</em>, a notebook&apos;s cell buttons{" "}
        <em>Move cell 2 up</em>, and the approvals inbox <em>Approve</em> followed by what is asked.
        An icon with no words, such as a row&apos;s delete button, is named the same way (
        <em>Delete report Quarterly pack</em>), and so is the <strong>⋯</strong> or{" "}
        <strong>More</strong> button that opens a row&apos;s menu. The items inside that menu say
        only what they do, because only that row&apos;s menu is open.
      </P>
      <H3 id="chosen-says-so">A choice says which is chosen</H3>
      <P>
        Where buttons offer a choice, the chosen one says so as well as looking filled in. In
        IAM&apos;s <strong>Add user</strong> a screen reader reads <em>Invite by email, pressed</em>{" "}
        and <em>Set a password, not pressed</em>; the same holds for a dashboard picture&apos;s{" "}
        <strong>From URL</strong> and <strong>Upload</strong>, a masked column&apos;s{" "}
        <strong>Blank</strong> and <strong>Scramble</strong>, and on/off filters such as
        Catalog&apos;s personal-data and certified filters. A button that shows or hides a panel,
        like Agent Chat&apos;s inspector, says whether the panel is open.
      </P>
      <P>
        Lists work the same way. The row you have picked in a list that opens its details beside it
        (an agent&apos;s versions, ML experiments, an evaluation&apos;s datasets and runs, an
        ontology&apos;s types and links, SQL models) is read as pressed, and so is the source you
        filtered the Catalog to. A wizard&apos;s steps say which one you are on, a shared
        dashboard&apos;s page tabs say which page is open, and a chart&apos;s drill-down trail says
        which level you are looking at. The Data Catalog&apos;s <strong>Catalog</strong> and{" "}
        <strong>Workbench</strong> switch says which view is showing. In an ontology&apos;s problem
        list a screen reader reads each row starting with <em>Problem</em> or <em>Suggestion</em>,
        which only its colour used to show.
      </P>
      <P>
        Small chips you press are buttons too, so Tab reaches them and Enter or Space presses them:
        the AI Model Catalog&apos;s kind and provider filters, the suggested models under an
        agent&apos;s <strong>Model</strong> box, the <strong>Metrics</strong> and{" "}
        <strong>Dimensions</strong> chips of a semantic model&apos;s query runner, and a saved
        metric&apos;s name on the Data Catalog&apos;s <strong>BI agent</strong> tab, which asks its
        question. A button that shows only a picture says what it does; the copy buttons beside a
        new key, an endpoint or a single sign-on setting say what they copy, then <em>copied</em>.
      </P>
      <P>
        Speech control relies on the same names. Saying <em>click Files per run</em> moves to the
        box under those words, because the name is the words on the screen and not a different
        description of them. On a row the words on the button come first, so <em>click Revoke</em>{" "}
        still finds the Revoke buttons; a speech tool that finds several asks which one you mean.
      </P>

      <NextPrev current="/docs/dashboard/finding-work" />
    </>
  );
}
