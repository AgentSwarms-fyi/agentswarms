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

export const Route = createFileRoute("/docs/sheets")({
  head: () => ({
    meta: [
      { title: "Sheets — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Spreadsheets with Excel formulas over lakehouse-scale data: grid sheets computed in the browser, table sheets computed by the lakehouse, calculated columns, pivots, formulas over tables, saving to the lakehouse and the data catalog, sharing, and an AI assistant.",
      },
      { property: "og:title", content: "Sheets — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "The Excel you know, on tables the size of the lakehouse.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/sheets" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/sheets" }],
  }),
  component: SheetsDocsPage,
});

function SheetsDocsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Sheets"
        description="Spreadsheets with the Excel formulas people already know, over data far larger than a browser could hold: the lakehouse computes the big tables, the browser only shows the rows on screen."
      />

      <Shot
        src="/docs-shots/sheets/start.png"
        alt="The Sheets page: Import and New workbook, a Blank workbook and a From an Excel or CSV file start, three sample workbooks (Sales performance 2026, Project tracker, Budget and cash flow), and the workbook search"
        width={784}
        height={618}
        caption="Analysis → Sheets. Start blank, from a file or from a sample; a sample you already have opens your copy."
      />

      <H2 id="what">Two kinds of sheet</H2>
      <P>
        Find workbooks under <strong>Analysis → Sheets</strong>. A workbook holds grid sheets and
        table sheets side by side, and formulas reach across both.
      </P>
      <Table
        headers={["Sheet", "Data lives in", "Size", "Computed by"]}
        rows={[
          [
            "Grid sheet",
            "The workbook (cells, formats, styles)",
            <>
              Up to <C>SHEETS_MAX_CELLS</C> non-empty cells (200,000)
            </>,
            "The browser",
          ],
          [
            "Table sheet",
            "A lakehouse table; the sheet keeps only its view",
            "As large as the lakehouse holds",
            "The lakehouse",
          ],
        ]}
      />

      <H2 id="sheets-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>A grid sheet needs nothing else: a blank workbook is ready for formulas.</>,
          <>
            For a table sheet, the <DocLink to="/docs/lakehouse">lakehouse</DocLink>. A table
            brought in from the catalog, a connection or a CSV is copied into a schema of yours
            there first.
          </>,
          <>To share a workbook, the email the other person signs in with, or an IAM group.</>,
        ]}
      />

      <H2 id="first-workbook">Create a workbook</H2>
      <Steps
        items={[
          {
            title: "Start one",
            body: (
              <>
                In <strong>Analysis → Sheets</strong>, select <strong>New workbook</strong>. Give it
                a name (up to 200 characters) and, if you like, a description, then{" "}
                <strong>Create</strong>. It opens with one empty grid sheet. To start from a file
                instead, select <strong>Import</strong>.
              </>
            ),
          },
          {
            title: "Bring in a table",
            body: (
              <>
                Select <strong>+</strong> beside the sheet tabs, then{" "}
                <strong>Table sheet (lakehouse, catalog, import)…</strong>, and pick from{" "}
                <strong>Lakehouse</strong>, <strong>Lakehouse query</strong>,{" "}
                <strong>Data catalog</strong>, <strong>Connection</strong> or{" "}
                <strong>Upload file</strong>. The steps below assume a sheet named <C>Orders</C>{" "}
                with <C>region</C>, <C>price</C>, <C>qty</C> and <C>amount</C> columns.
              </>
            ),
          },
          {
            title: "Add a column",
            body: (
              <>
                On the table sheet, <strong>+ Column</strong> with <C>=[@price] * [@qty]</C>. The
                lakehouse computes it for every row.
              </>
            ),
          },
          {
            title: "Total it in a grid",
            body: (
              <>
                On the grid sheet, type a region in A2 and{" "}
                <C>=SUMIFS(Orders[amount], Orders[region], A2)</C> in B2. The cell shows{" "}
                <C>#BUSY!</C> while the lakehouse adds up every row, then the total.
              </>
            ),
          },
          {
            title: "Share it",
            body: (
              <>
                <strong>Share</strong>, beside File, to view or to edit. See{" "}
                <DocLink to="/docs/sheets" hash="sharing">
                  Sharing
                </DocLink>
                .
              </>
            ),
          },
        ]}
      />

      <H2 id="total-a-table">Tutorial: total a lakehouse table from a grid</H2>
      <P>
        A grid sheet is the spreadsheet you know; a table sheet is a window on a lakehouse table
        that never comes into the browser. This tutorial joins the two: a summary on the grid whose
        totals the lakehouse computes, over the four orders the{" "}
        <DocLink to="/docs/lakehouse" hash="first-table">
          Lakehouse tutorial
        </DocLink>{" "}
        left in <C>tutorial.orders</C>. You will see where each number is computed, and what a
        change to the table does to the sheet.
      </P>
      <Prereqs
        items={[
          <>
            The table <C>tutorial.orders</C> from the Lakehouse tutorial: four orders, Acme twice
            (120.50 and 40), Globex once (95 after that tutorial&apos;s update) and Initech once
            (310).
          </>,
        ]}
      />
      <Steps
        items={[
          {
            title: "Create the workbook",
            body: (
              <>
                In <strong>Analysis → Sheets</strong>, select <strong>New workbook</strong>, name it{" "}
                <C>Orders by customer</C> and press <strong>Create</strong>. It opens on one empty
                grid sheet.
              </>
            ),
          },
          {
            title: "Add the table",
            body: (
              <>
                Select <strong>+</strong> beside the sheet tabs at the bottom, then{" "}
                <strong>Table sheet (lakehouse, catalog, import)…</strong>. In{" "}
                <strong>Add a table sheet</strong>, on the <strong>Lakehouse</strong> tab, type{" "}
                <C>tutorial</C> in the search box and pick <C>tutorial.orders</C> (4 columns). The{" "}
                <strong>Sheet name (used in formulas)</strong> fills in as <C>Orders</C>, and the
                line under it says formulas refer to it as <C>Orders[column]</C>. Press{" "}
                <strong>Open table</strong>.
                <p className="mt-3">
                  The new <C>Orders</C> sheet heads its rows with <em>tutorial.orders 4 rows</em>{" "}
                  and how long the read took (about a second on the test install). Nothing was
                  copied: the sheet asks the lakehouse for a page of rows as you scroll. The amounts
                  read <C>120.5</C>, not the <C>120.5000</C> the Lakehouse grid printed; the column
                  is the same <C>decimal(18,4)</C>, shown as a number.
                </p>
              </>
            ),
          },
          {
            title: "Give each row a calculated column",
            body: (
              <>
                On the <C>Orders</C> sheet, select <strong>+ Column</strong>. Name it{" "}
                <C>with_vat</C>. The <strong>Formula</strong> box starts with <C>=</C>; type{" "}
                <C>[@amount] * 1.2</C> after it. The line under the box, <em>Write a formula</em>{" "}
                until then, now reads <em>Gives a number for each row.</em>: the dialog has checked
                the formula against the table&apos;s columns before anything is saved. Press{" "}
                <strong>Add column</strong>.
                <p className="mt-3">
                  <C>with_vat</C> appears marked Σ, with <C>144.6</C>, <C>114</C>, <C>48</C> and{" "}
                  <C>372</C>. The lakehouse computed them, the same way however many rows the table
                  holds. The column lives in the workbook; the table itself is unchanged.
                </p>
              </>
            ),
          },
          {
            title: "Total it on the grid",
            body: (
              <>
                Open <C>Sheet1</C> from the tabs. Type <C>customer</C> in A1, press Tab, type{" "}
                <C>total</C> and press Enter (Enter after Tabs goes back to column A), then{" "}
                <C>Acme</C>, <C>Globex</C> and <C>Initech</C> down A2 to A4. In B2 type
                <Code lang="B2">{`=SUMIFS(Orders[amount], Orders[customer], A2)`}</Code>
                <p className="mt-3">
                  and press Enter. The cell shows <C>#BUSY!</C> for a moment (under two seconds on
                  the test install) while the lakehouse adds up Acme&apos;s rows, then <C>160.5</C>.
                  Click B2, Shift+click B4 and press <strong>Ctrl+D</strong> to fill the formula
                  down: B3 and B4 show <C>#BUSY!</C>, then <C>95</C> and <C>310</C>. In B5,{" "}
                  <C>=SUM(B2:B4)</C> gives <C>565.5</C>. That one the browser computes, from the
                  three cells above it; only formulas that name a table go to the lakehouse.
                </p>
              </>
            ),
          },
          {
            title: "Change the table while the workbook is open",
            body: (
              <>
                Open the Lakehouse in a second browser tab, so the workbook stays open, and run{" "}
                <C>UPDATE tutorial.orders SET amount = 75 WHERE id = 2</C> to put Globex back (Count
                1). Back in the workbook, B3 still says <C>95</C>. The grid asked about Globex once
                and keeps the answer; nothing has told it the table changed.
                <p className="mt-3">
                  Now open the <C>Orders</C> sheet. A table sheet reads the table each time it is
                  shown, so Globex is <C>75</C> there and its <C>with_vat</C> <C>90</C>, and the row
                  is now listed last: an UPDATE writes the changed row anew, and a table sheet shows
                  rows in the order the lakehouse holds them until you sort (
                  <strong>Sort smallest to largest</strong> in the <C>id</C> column&apos;s menu).
                  The table says 75 and the grid says 95.
                </p>
              </>
            ),
          },
          {
            title: "Ask again",
            body: (
              <>
                Go back to <C>Sheet1</C> and press <strong>F9</strong>, or{" "}
                <strong>Data → Recalculate</strong>. B2 to B4 show <C>#BUSY!</C>, then <C>160.5</C>,{" "}
                <C>75</C> and <C>310</C>, and B5 follows with <C>545.5</C>. Recalculate asks every
                table formula on the grid again. The <C>Orders</C> sheet&apos;s{" "}
                <strong>Refresh</strong> does the same for the formulas that read that one table,
                and reopening the workbook asks everything afresh.
              </>
            ),
          },
        ]}
      />

      <H2 id="page">The Sheets page</H2>
      <P>
        Your workbooks, most recently edited first (any change to a sheet counts). Each shows the
        corner of its first grid sheet as it reads, its sheets and the charts on it. Press <C>/</C>{" "}
        to search names, descriptions and sheet names; sort by last edited, name or date created;
        switch between cards and a list.
      </P>
      <P>
        <strong>Samples to explore</strong> opens a sample workbook as your own: Sales performance
        2026 (XLOOKUP, SUMIFS by month, a self-sorting leaderboard, four charts), a Project tracker
        (late tasks in red, dropdowns, pie and radar charts) and Budget and cash flow (a scenario
        that drives a 12-month model, with combo, area and scatter charts). They are real .xlsx
        files, so they open in Excel too.
      </P>

      <H2 id="grid">Grid sheets</H2>
      <P>
        Type <C>=</C> and a formula. More than 400 of Excel&apos;s 510 functions follow its rules:
        SUMIFS and COUNTIFS criteria, XLOOKUP, VLOOKUP and LOOKUP, SUBTOTAL (which leaves out
        filtered rows), LET, OFFSET and INDIRECT, dynamic arrays that spill (UNIQUE, FILTER, SORT,
        SEQUENCE, TAKE, VSTACK, TEXTSPLIT, with <C>#SPILL!</C> when a cell is in the way, and{" "}
        <C>A2#</C> for the whole of what A2 spills), array formulas such as{" "}
        <C>SUMPRODUCT(--ISNUMBER(SEARCH(&quot;x&quot;,A2:A9)))</C>, TEXT and date arithmetic,
        whole-column and cross-sheet references, and Excel&apos;s precedence (<C>-2^2</C> is 4).
        Statistics skip blank cells and text in a range, as Excel&apos;s do, and working days count
        backwards as Excel counts them, as do DAYS360 and WEEKDAY&apos;s return types 11 to 17.
        Dates follow Excel&apos;s 1900 system, its 29 February 1900 included, so the year of a blank
        cell is 1900, as in Excel. A cell with an error explains it on hover. A number joined into
        text keeps 15 significant digits, and ROUND, TRUNC, a number format and TEXT() all round
        those digits (<C>=TEXT(2.675,&quot;0.00&quot;)</C> is 2.68, and TEXT of a blank is TEXT of
        0). PROPER capitalises words in any alphabet (<C>=PROPER(&quot;ÉCOLE&quot;)</C> is École).
        FLOOR and CEILING read the quotient at 15 digits, so they land on a decimal step (
        <C>=FLOOR(4.35,0.05)</C> is 4.35) and still see a tenth of a billionth (
        <C>=CEILING(0.0000000001,1)</C> is 1). A format past 15 digits shows zeros after the 15th,
        as Excel does. Loan sheets have CUMIPMT and CUMPRINC, as in Excel.
      </P>
      <UL>
        <li>
          <strong>Typing formulas.</strong> Function names and the workbook&apos;s names are
          suggested as you type (Tab inserts one), a hint shows the arguments, and clicking cells
          inserts their reference.
        </li>
        <li>
          <strong>Freeze panes.</strong> View → Freeze keeps the rows above and the columns left of
          the active cell in view (or just the top row or first column) while the rest scrolls; an
          Excel file&apos;s frozen panes come in with it.
        </li>
        <li>
          <strong>Find and replace.</strong> Ctrl+F finds and Ctrl+H replaces, in the sheet or the
          whole workbook, in what cells show or what was typed, with Excel&apos;s <C>*</C> and{" "}
          <C>?</C>. Find all lists every match; Replace all is one Ctrl+Z to take back, and leaves
          alone a formula the change would break.
        </li>
        <li>
          <strong>Sheet tabs.</strong> A tab&apos;s menu renames, duplicates, moves, hides and
          deletes the sheet. A hidden sheet&apos;s cells still count in formulas, and Unhide shows
          it again; one sheet always stays showing. An Excel file&apos;s hidden and very hidden
          sheets come in hidden and go back out hidden. Hiding does not keep a sheet from anyone the
          workbook is shared with.
        </li>
        <li>
          <strong>Paste special.</strong> Ctrl+Alt+V pastes all, formulas, values, formats or notes
          of cells copied in the workbook; adds, subtracts, multiplies or divides them into the
          cells they land on; skips blanks; or transposes rows and columns.
        </li>
        <li>
          <strong>Remove duplicates.</strong> Data → Remove duplicates… takes out the rows of a list
          that repeat an earlier one in the columns you check, comparing cells as they are shown and
          ignoring case, as Excel does. The rows below move up; nothing outside the list moves.
        </li>
        <li>
          <strong>Notes.</strong> Shift+F2 (or New note… on a cell&apos;s menu) writes a note on the
          cell. A red corner marks it, and it shows on hover. Notes move with their rows in a sort,
          come with a paste, and can be searched with Find (Look in: Notes). An Excel file&apos;s
          notes come in, and go back out in a download.
        </li>
        <li>
          <strong>Named ranges.</strong> Select cells and type a new name in the Name box to name
          them; type a name there to go to its cells. Data → Names lists, adds, edits, renames and
          deletes names, each with what it comes to now. Formulas use them as in Excel (
          <C>=SUM(Revenue)*TaxRate</C>). A renamed name is renamed in every formula that uses it,
          and names move with inserted rows, shifted cells and renamed sheets.
        </li>
        <li>
          <strong>Keyboard.</strong> Enter/Tab commit and move, and Enter after a run of Tabs
          returns to the row&apos;s first column. Ctrl+arrows jump across data, Shift extends, F2
          edits, Ctrl+D/R fill, Ctrl+Z/Y undo and redo, including row and column inserts, and F9
          asks every formula over a table again.
        </li>
        <li>
          <strong>Fill and clipboard.</strong> The fill handle continues number series, dates (by
          the day, or by the month when they fall on the same day), times (by the hour), months and
          days of the week, quarters and &quot;Item 1&quot; runs, and shifts formulas. Typing a time
          (<C>9:00 AM</C>) or a date with its month&apos;s name (<C>15-Mar-2023</C>) makes a number,
          as in Excel. Pasting inside the workbook shifts formulas; pasting from Excel or Google
          Sheets brings values, recognising percentages, currency and dates.
        </li>
        <li>
          <strong>Insert and delete cells.</strong> A cell&apos;s menu shifts neighbouring cells
          right or down (insert) or left or up (delete), as Excel does; formulas pointing at the
          moved cells follow them, validation lists and conditional formats included.
        </li>
        <li>
          <strong>Version history.</strong> File → Version history keeps the workbook as it stood
          (automatically as you edit, and by name); open a version as a copy, or restore it (what is
          there now is kept first, so a restore can be undone).
        </li>
        <li>
          <strong>Rows and columns.</strong> Inserting or deleting them moves every formula that
          pointed at them, workbook-wide, and merged cells and row heights with them. New rows are
          formatted like the row above and new columns like the one to the left, as Excel&apos;s
          are; renaming a sheet rewrites the formulas that name it, in cells and in rules. A
          header&apos;s right-click menu hides and unhides, sets a row height in points or a column
          width in characters, and fits them to the data. With whole columns or rows selected (their
          headers, Ctrl+Space or Shift+Space, or Select All), dragging one header&apos;s edge
          resizes all of them, and double-clicking it fits all of them.
        </li>
        <li>
          <strong>Formatting.</strong> The ribbon&apos;s Home tab sets fonts and sizes, bold,
          italic, underline and strikethrough, font and fill colors, borders, alignment, indent,
          wrapping, merged cells (Merge &amp; center, Merge across) and number formats, with a
          format painter and Clear. Rows grow for wrapped text and larger fonts. A format code such
          as <C>#,##0;[Red]-#,##0</C> paints negatives red. Excel&apos;s durations (<C>[h]:mm</C>),
          currency tags (<C>[$€-2]</C>), fractions (<C># ?/?</C>), conditions (<C>[&lt;10]</C>),
          spacing (<C>_)</C>) and date codes in capitals work as in Excel. A formula typed into an
          unformatted cell takes the format of what it reads: <C>=A1+30</C> over a date is a date,{" "}
          <C>=SUM()</C> over dollars is dollars.
        </li>
        <li>
          <strong>Conditional formatting.</strong> Home → Conditional highlights by value, text,
          date, top or bottom N, average or duplicates, draws data bars, color scales and icon sets,
          or applies a formula rule such as <C>=$C2&lt;0</C>. Manage rules sets their order. Field
          by field in{" "}
          <DocLink to="/docs/sheets#conditional-formatting">Conditional formatting</DocLink> below.
        </li>
        <li>
          <strong>Data validation.</strong> Data → Data validation limits cells to a list (with a
          dropdown), numbers, dates, times, text lengths or a formula, with an input message and a
          Stop, Warning or Information alert for a value that fails. Field by field in{" "}
          <DocLink to="/docs/sheets#data-validation">Data validation</DocLink> below.
        </li>
        <li>
          <strong>Filter and sort.</strong> Data → Filter (Ctrl+Shift+L) adds header buttons that
          sort, keep ticked values or keep rows meeting a condition; Sort A to Z sorts the data
          around the active cell, formulas moving with their rows. Data → Sort… sorts by several
          columns in turn, each A to Z or Z to A. Text sorts as Excel sorts it (A10 before A2), the
          order <C>=SORT()</C> and an approximate lookup use. A range with merged cells is not
          sorted. Data → Text to columns… splits one column&apos;s text at commas, spaces or any
          character into the cells to its right, asking before it writes over anything.
        </li>
        <li>
          <strong>Charts.</strong> Insert → Chart draws column, bar, line, area, pie, doughnut,
          scatter, column-and-line and radar charts of a range, previewed as you choose, with
          titles, legends, labels and stacking. A chart floats over the grid, redraws as its cells
          change, and moves, resizes and undoes like everything else.
          <p className="mt-2">
            The dialog reads the range as Excel does and shows what it read, under{" "}
            <strong>Data range</strong>. <strong>First row is a header</strong> is ticked when a
            cell of the first row over the numbers is text, or when the top-left cell is blank; that
            row then names the series. <strong>First column is labels</strong> is ticked when the
            first column holds text or dates, and those become the categories (a pie&apos;s slices).
            So <C>A1:B4</C> with <C>customer</C> and <C>total</C> on top gives three slices named by
            column A and a series called <C>total</C>, and <C>A2:B4</C>, the same rows without their
            header, still gives three slices. Untick or tick either box to decide for yourself; the
            chart keeps your choice, and <strong>Read from the cells instead</strong> goes back to
            the reading. To have numbers such as years head the columns, leave the top-left cell
            empty, as in Excel.
          </p>
        </li>
        <li>
          <strong>Links and zoom.</strong> Ctrl+K links a cell to a web address, an email or a place
          in the workbook (<C>#Summary!B6</C>); Ctrl+click follows it. <C>javascript:</C> and other
          schemes are refused. The zoom (Ctrl+wheel, or the status bar) is kept per sheet.
        </li>
        <li>
          <strong>Saving.</strong> Automatic, per sheet and versioned. A save from an older copy is
          refused rather than written over the newer one: <strong>Reload theirs</strong> or{" "}
          <strong>Keep mine</strong>.
        </li>
      </UL>

      <H3 id="conditional-formatting">Conditional formatting</H3>
      <P>
        Select the cells, then <strong>Home</strong>, <strong>Conditional</strong>. A rule applies
        to the selection as it is when you add it, and a new rule goes to the top of the list, so it
        wins over older ones where two set the same thing.
      </P>
      <Table
        headers={["In the menu", "What it adds"]}
        rows={[
          [
            "Highlight cells rules",
            "Greater than, Less than, Between, Equal to, Text that contains, A date occurring, Duplicate values: each opens a dialog for its value and look",
          ],
          [
            "Top/bottom rules",
            "Top 10 items, Top 10%, Bottom 10 items, Bottom 10% (a dialog for the number); Above average and Below average are added at once",
          ],
          ["Data bars", "Blue, Green, Red, Orange, Light blue or Purple, added at once"],
          [
            "Color scales",
            "Green – Yellow – Red, Red – Yellow – Green, Green – White, White – Red or Blue – White – Red, from the lowest value to the highest",
          ],
          [
            "Icon sets",
            "3 arrows, 3 traffic lights, 3 symbols, 3 flags, 3 stars, 4 arrows or 5 arrows",
          ],
          [
            "New rule with a formula…",
            <>
              A formula that is TRUE for the cells to format, such as <C key="f">=$C2&lt;0</C>
            </>,
          ],
          ["Clear rules", "From selected cells, or From the entire sheet"],
          ["Manage rules…", "Every rule on the sheet, to reorder, re-aim or delete"],
        ]}
      />
      <P>A rule&apos;s dialog is titled by what it checks and says which cells it applies to.</P>
      <FieldList
        items={[
          {
            name: "Value",
            body: (
              <>
                For Greater than, Less than and Equal to: a number, text, or a formula such as{" "}
                <C>=$B$1</C> to compare with another cell. Between adds <strong>and</strong> for the
                upper end.
              </>
            ),
            required: true,
          },
          {
            name: "Text",
            body: "For Text that contains: the text to look for in each cell.",
            required: true,
          },
          {
            name: "Dates occurring",
            body: "Yesterday, Today, Tomorrow, In the last 7 days, Last week, This week, Next week, Last month, This month or Next month, counted from today.",
            default: "In the last 7 days",
          },
          {
            name: "Format cells that contain",
            body: "For Duplicate values: Duplicate values, or Unique values (those that appear once).",
            default: "Duplicate values",
          },
          {
            name: "Number of cells, Percent of cells",
            body: "For a top or bottom rule: how many cells, or what share of them, to format.",
            default: "10",
            limits: "A whole number from 1 to 1000; a percentage from 1 to 100",
          },
          {
            name: "Formula",
            body: (
              <>
                Written for the first cell of the range; it moves with each cell as a copied formula
                would, and <C>$</C> keeps a part fixed. The <C>=</C> is added if you leave it out.
              </>
            ),
            required: true,
          },
          {
            name: "Format with",
            body: "Light red fill with dark red text, Yellow fill with dark yellow text, Green fill with dark green text, Light red fill, Red text or Red bold text. A sample under the list shows it.",
            default: "Light red fill with dark red text",
          },
        ]}
      />
      <P>
        <strong>Manage rules…</strong> opens <em>Conditional formatting rules</em>: every rule on
        the sheet in priority order, each with the cells it applies to. Move one up or down to
        change which wins, change its <strong>Applies to</strong> (A1 ranges, several separated by
        commas, such as <C>B2:B40, D2:D40</C>), or delete it. Nothing changes until{" "}
        <strong>Save rules</strong>, which refuses a range it cannot read:{" "}
        <em>&ldquo;B2:B&rdquo; is not a range such as B2:B40</em>.
      </P>

      <H3 id="data-validation">Data validation</H3>
      <P>
        Select the cells, then <strong>Data</strong>, <strong>Data validation…</strong>. The dialog
        says which cells it is for, and a value is checked when it is typed: one that fails gets the
        alert set on the third tab. On cells that already have a rule, it opens on that rule, and{" "}
        <strong>Clear all</strong> removes it.
      </P>
      <FieldList
        items={[
          {
            name: "Allow",
            default: "List",
            body: "Any value (applying it removes the rule), List, Whole number, Decimal, Date, Time, Text length, or Custom (a formula).",
          },
          {
            name: "Source",
            required: true,
            example: (
              <>
                <C>Open, In progress, Done</C> or <C>=$F$2:$F$9</C>
              </>
            ),
            body: "For a list: the choices separated by commas, or a range that starts with = and holds them. A choice cannot itself contain a comma; put such choices in cells and give their range.",
          },
          {
            name: "In-cell dropdown",
            default: "On",
            body: "For a list: an arrow on the cell offers the choices.",
          },
          {
            name: "Formula",
            required: true,
            example: <C>=COUNTIF($A:$A,A2)=1</C>,
            body: "For Custom: TRUE for a valid value, written for the first cell of the range. The = is added if you leave it out.",
          },
          {
            name: "Data",
            default: "between",
            body: "For numbers, dates, times and text lengths: between, not between, equal to, not equal to, greater than, less than, greater than or equal to, or less than or equal to.",
          },
          {
            name: "Value, Minimum, Maximum",
            required: true,
            body: "The limit, or both limits for between and not between: a value, a date such as 2024-01-01, or a formula such as =B1. A text length counts characters.",
          },
          {
            name: "Ignore blank",
            default: "On",
            body: "An empty cell passes. Off, clearing a cell gets the alert: This cell cannot be left blank.",
          },
        ]}
      />
      <P>
        <strong>Input message</strong> sets a <strong>Title</strong> and a{" "}
        <strong>Message shown when the cell is selected</strong>; with no message, nothing shows.{" "}
        <strong>Error alert</strong> sets what a failing value gets:
      </P>
      <Table
        headers={["Style", "What happens to the value"]}
        rows={[
          ["Stop", "It is refused. Retry goes back to the cell; Cancel drops the value"],
          [
            "Warning",
            "It asks Keep this value? Yes, keep it keeps it; No, edit it goes back to the cell; Cancel drops it",
          ],
          ["Information", "It says so. OK keeps it; Cancel drops it"],
        ]}
      />
      <P>
        Its <strong>Title</strong> and <strong>Error message</strong> are what the alert says. Left
        empty, the title is <em>Not allowed here</em>, <em>Check this value</em> or <em>Note</em>,
        and the message says what the rule allows.
      </P>

      <H2 id="tables">Table sheets</H2>
      <P>
        <strong>+</strong> beside the sheet tabs → <strong>Table sheet</strong> opens a lakehouse
        table, a table from the <DocLink to="/docs/data">data catalog</DocLink>, a table or query
        from a database connection, or an uploaded file. Anything not already in the{" "}
        <DocLink to="/docs/lakehouse">lakehouse</DocLink> is copied into a new table there first, in
        a schema you own. An import never replaces a table; one from a connection can later be{" "}
        <strong>refreshed from source</strong>.
      </P>
      <H3 id="add-table-sheet">Add a table sheet</H3>
      <P>
        Select <strong>+</strong> beside the sheet tabs, then{" "}
        <strong>Table sheet (lakehouse, catalog, import)…</strong>. The dialog,{" "}
        <em>Add a table sheet</em>, has a tab for each place the rows can come from. Whichever you
        pick, the sheet reads its rows from the lakehouse: a table already there is read in place,
        anything else is copied into a new lakehouse table first. Every tab ends with{" "}
        <strong>Sheet name (used in formulas)</strong>, filled in from what you picked; the tabs
        that copy data also ask where it lands.
      </P>
      <Table
        headers={["Tab", "What you pick", "What the sheet reads", "Button"]}
        rows={[
          [
            "Lakehouse",
            "A table you can read, listed as schema.table with its number of columns. Search tables narrows the list.",
            "The table itself. Nothing is copied.",
            "Open table",
          ],
          [
            "Lakehouse query",
            "One SELECT or WITH statement over the lakehouse, up to 20,000 characters. Preview shows its first rows, read as you.",
            "The query, run each time the sheet is read, by whoever reads it, with their own grants.",
            "Add query sheet",
          ],
          [
            "Data catalog",
            "A catalog table you can see (the first 500 by name; Search the catalog matches the full name). The note on the right says lakehouse, import from the source's name, or not a table: files in object storage are greyed out and reach the lakehouse through an ETL pipeline.",
            "A lakehouse table in place. A table in a connected database is imported first, as on the Connection tab.",
            "Open table, or Import and open",
          ],
          [
            "Connection",
            "A database connection, then one of its tables or a read-only query.",
            "A new lakehouse table holding what the read returned.",
            "Import and open",
          ],
          [
            "Upload file",
            "A file of up to 1 GB.",
            "A new lakehouse table. See Upload a file into a table sheet below.",
            "Import and open",
          ],
        ]}
      />
      <P>
        Anyone who can edit the workbook can open a lakehouse table or add a query sheet. Copying
        data in is the workbook owner&apos;s: the <strong>Connection</strong> and{" "}
        <strong>Upload file</strong> tabs appear only for them, and a catalog table that needs an
        import says{" "}
        <em>
          Only the workbook&apos;s owner can import data into it; open a lakehouse table instead
        </em>
        .
      </P>
      <FieldList
        items={[
          {
            name: "Connection",
            required: true,
            body: (
              <>
                The database connections you can use that are switched on, as name (kind). With
                none, the tab says to add one under <strong>Integrations → Data sources</strong>.
              </>
            ),
          },
          {
            name: "Table",
            body: "The connection's tables, as schema.name: the first 300 that match the search box, of up to 5,000 the connection lists. Picking one imports all of its rows and columns.",
          },
          {
            name: "…or a query (read-only)",
            limits: "Up to 20,000 characters",
            body: "A query in the database's own SQL, sent as written. It takes the place of the table picked. The connection refuses anything that writes.",
          },
          {
            name: "Sheet name (used in formulas)",
            required: true,
            body: "What formulas call the table, as Orders[amount]: letters, digits, _ and ., starting with a letter, and new in this workbook.",
          },
          {
            name: "Lands in the lakehouse as",
            required: true,
            body: "A schema you own (not one shared with you, and not a read-only mount) and a new table's name: lower-case letters, digits and _, starting with a letter or _, up to 63 characters. An import never replaces a table.",
          },
        ]}
      />
      <Callout title="An import from a connection holds up to 5,000 rows">
        The rows come through the app, so a read that returns more than{" "}
        <C>WAREHOUSE_ABS_MAX_ROWS</C> rows (5,000 by default) is refused rather than cut short: a
        sheet of the first 5,000 rows would look like a small table, and every total on it would be
        wrong. Narrow the query, or land the table with an{" "}
        <DocLink to="/docs/etl">ETL pipeline</DocLink> and open it on the <strong>Lakehouse</strong>{" "}
        tab, where a sheet has no row limit. A read that returns no rows is refused too. The same
        limit applies to a catalog table imported from a connection.
      </Callout>
      <P>
        A sheet imported from a connection says <em>from</em> and the connection&apos;s name above
        its rows. For the workbook&apos;s owner it also has <strong>Refresh from source</strong>,
        which asks first, then runs the same read again and replaces the rows of the table it
        imported into. Anything else reading that table sees the new rows.
      </P>

      <H3 id="upload-file">Upload a file into a table sheet</H3>
      <P>
        A file of up to 1 GB becomes a new lakehouse table and a table sheet over it, with no limit
        on its rows: the table holds as many as the lakehouse does. The file goes to the server as
        it is on disk, so the browser never reads it; the engine then reads every row to type each
        column. The rows keep the file&apos;s order. Measured on the test install, a 712 MB CSV of
        10 million rows took about 20 seconds to send and a minute and a half to load. Only the
        workbook&apos;s owner can upload into it.
      </P>
      <Steps
        items={[
          {
            title: "Open the dialog",
            body: (
              <>
                Select <strong>+</strong> beside the sheet tabs, then{" "}
                <strong>Table sheet (lakehouse, catalog, import)…</strong>, and the{" "}
                <strong>Upload file</strong> tab.
              </>
            ),
          },
          {
            title: "Choose the file",
            body: (
              <>
                The line under the picker gives the file&apos;s size, or the limit before one is
                chosen. A file over the limit, or of a kind the lakehouse does not read, is refused
                there, before anything is sent.
              </>
            ),
          },
          {
            title: "Name the sheet and the table",
            body: (
              <>
                Both are filled in from the file&apos;s name. Change either, then{" "}
                <strong>Import and open</strong>. A bar shows the bytes sent, then{" "}
                <em>Loading into the lakehouse…</em> with the seconds it has taken. While the file
                is still sending, <strong>Stop upload</strong> cancels it and nothing is saved.
              </>
            ),
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "File",
            required: true,
            limits: "Up to LAKEHOUSE_UPLOAD_MAX_MB (1 GB by default)",
            body: "CSV, TSV, Excel (.xlsx or .xlsm), Parquet or JSON (an array, or one object a line). The first row names the columns. Text in an encoding other than UTF-8 (Excel on Windows saves CSV as Windows-1252, its Unicode Text as UTF-16) is read in that encoding, and a note says which.",
          },
          {
            name: "Sheet",
            body: "An Excel file with more than one sheet: the one to bring in, read from the file's own index without reading the file. One sheet per upload. Excel stops a sheet at 1,048,576 rows; for more rows, upload CSV or Parquet.",
          },
          {
            name: "Sheet name (used in formulas)",
            required: true,
            body: "What formulas call the table, as Orders[amount]: letters, digits, _ and ., starting with a letter, and new in this workbook.",
          },
          {
            name: "Lands in the lakehouse as",
            required: true,
            body: "A schema you own and a new table's name: lower-case letters, digits and _, starting with a letter or _, up to 63 characters. An upload never replaces a table.",
          },
        ]}
      />
      <P>
        An Excel column takes the type of its first row only when every value in it fits: a column
        of numbers with text further down comes in as text, and a whole-number column as whole
        numbers. A column that was text in Excel stays text, so <C>00123</C> keeps its zeros. A
        blank row in the middle of a sheet does not end it.
      </P>

      <UL>
        <li>
          <strong>Query sheets.</strong> A table sheet&apos;s rows can be a SELECT over the
          lakehouse (<strong>Lakehouse query</strong>). Nothing is copied: the query runs whenever
          the sheet is read, as whoever reads it, with their own grants and policies.{" "}
          <strong>Refresh</strong> runs it again; <strong>Edit query</strong> changes it and keeps
          the sheet&apos;s calculated columns, sort and filters. <C>{"{{Region}}"}</C> in the query
          is the value of the workbook name Region, bound as a value (never SQL): change the cell
          and the sheet, and the formulas over it, follow.
        </li>
        <li>
          <strong>Sort and filter.</strong> The engine sorts and filters every row. A column&apos;s
          value list shows counts across the whole table.
        </li>
        <li>
          <strong>Paging.</strong> Rows arrive <C>SHEETS_PAGE_ROWS</C> at a time (500) as they
          scroll into view, from a table of any size. A sheet with no sort and no calculated column
          reads each page in the table&apos;s own order, which skips straight to it: on a table of
          10 million rows a page took 0.06 s, its last page included. A sort reads the whole table
          for each page. Past about a million rows the scrollbar stands for the whole table, so
          dragging it reaches any row, while the wheel still moves row by row;{" "}
          <strong>Ctrl+↓</strong> (or <strong>Ctrl+End</strong>) goes to the last row,{" "}
          <strong>Ctrl+↑</strong> to the first, and <strong>Page Down</strong> a screen at a time.
        </li>
        <li>
          <strong>Pivots.</strong> Group by some columns and total others. The pivot is itself a
          table sheet you can sort, filter, extend and save.
        </li>
      </UL>

      <H3 id="calculated-columns">Calculated columns</H3>
      <P>
        <strong>+ Column</strong> adds a column computed by an Excel formula for each row, compiled
        into the query the lakehouse runs:
      </P>
      <Code lang="text">{`=[@price] * [@qty]
=[@amount] / SUM([amount])
=SUMIFS([amount], [customer], [@customer])
=XLOOKUP([@customer_id], Customers[id], Customers[name], "unknown")
=TEXT([@order_date], "yyyy-mm")`}</Code>
      <P>
        Excel&apos;s meaning is kept where SQL&apos;s differs: blanks count as 0 in arithmetic and
        as &quot;&quot; in text, MIN, MAX and AVERAGE of a row&apos;s values skip a blank, text
        compares without case, MOD follows the divisor&apos;s sign, ROUND, TRUNC and TEXT round the
        15 digits Excel keeps (<C>ROUND(1.005,2)</C> is 1.01), a number in text has 15 digits,
        PROPER starts a word after anything that is not a letter, and VLOOKUP defaults to an
        approximate match, so a calculated column answers as the same formula in a grid sheet does.
        A number with no value (a negative to a fractional power) shows #NUM!. Otherwise a table
        column has no error values: a division by zero or a failed conversion leaves that row blank,
        and IFERROR fills it. A formula that fails on some row is shown empty with the engine&apos;s
        reason while the rest of the table still shows.
      </P>

      <H2 id="formulas-over-tables">Formulas over tables in grid sheets</H2>
      <P>
        A grid cell can total or look up a table sheet of any size. The lakehouse computes the
        answer with the same compiler, and the cell shows <C>#BUSY!</C> meanwhile:
      </P>
      <Code lang="text">{`=SUMIFS(Orders[amount], Orders[region], A2)
=XLOOKUP("APAC", RevenueByRegion[region], RevenueByRegion[sum_revenue])`}</Code>
      <P>
        SUM, AVERAGE, COUNT(A), MIN, MAX, MEDIAN, SUMPRODUCT, the IF(S) family, XLOOKUP, VLOOKUP,
        INDEX/MATCH, RANK and ROWS are computed this way. Like a structured reference in Excel,
        these formulas see every row of the table, not the sheet&apos;s filtered view.
      </P>
      <P>
        An answer is kept until the table changes in the workbook: its source, its columns or a
        calculated column (a pivot&apos;s settings are its source), or its <strong>Refresh</strong>.
        A filter on the table sheet changes no answer, since these formulas read every row. A change
        made elsewhere, by a pipeline or an <C>UPDATE</C> in the Lakehouse, reaches the grid when
        something asks again: the table sheet&apos;s Refresh, or <strong>Data → Recalculate</strong>{" "}
        (F9), which asks every table formula on the grid at once.
      </P>

      <H2 id="files">Excel and CSV files</H2>
      <P>
        <strong>Import</strong> (or the <strong>From an Excel or CSV file</strong> tile) on the
        Sheets page starts a workbook from a file, and <strong>File → Import sheets</strong> adds a
        file&apos;s sheets to an open one. An .xlsx brings its formulas (array formulas and newer
        functions such as XLOOKUP included), number formats, fonts, fills, borders, alignment,
        merged cells, links, notes, widths, heights and hidden rows and columns, and its named
        ranges (the import names any it leaves out). A formula using a function Sheets does not
        compute yet shows the value Excel last saved, marked, and goes back to Excel as written. A
        formula from older Excel is read as Excel 365 reads it: where it expects one value and meets
        a range, it takes the one in its own row, and shows the <C>@</C> Excel 365 shows. A
        file&apos;s text stays text, even one that reads like a number (<C>£1,234.50</C>, <C>1e5</C>
        ). A CSV&apos;s delimiter is detected, and text that looks like a formula stays text. A CSV
        saved in Windows-1252 (what Excel on Windows calls CSV) or UTF-16 is read in that encoding,
        and the import says so; an é or a £ used to arrive as a question mark.
      </P>
      <P>
        A grid sheet holds at most <C>SHEETS_MAX_CELLS</C> cells (200,000). A file over 25 MB, or a
        Parquet or JSON file, comes in as a <strong>table sheet</strong> instead: the dialog asks
        where its rows land in the lakehouse and what the sheet is called, and uploads the file as{" "}
        <DocLink to="/docs/sheets" hash="upload-file">
          Upload a file into a table sheet
        </DocLink>{" "}
        does. A smaller file that still has more cells than a grid sheet holds offers{" "}
        <strong>Bring it in as a table sheet instead</strong>, so no row is left out.
      </P>
      <P>
        <strong>File → Download as Excel</strong> writes every sheet: grid sheets with their
        formulas and current values, table sheets as Excel tables named like the sheet (so{" "}
        <C>Orders[amount]</C> keeps working), up to <C>SHEETS_EXPORT_MAX_ROWS</C> rows each and read
        with your own grants, and the workbook&apos;s names. A formula that spills, or that works
        over a range where older Excel took one value, goes out as Excel 365&apos;s dynamic array
        formula, so Excel computes it as Sheets does. <strong>Download this sheet as CSV</strong>{" "}
        writes what the sheet shows. Conditional formatting, data validation, the filter&apos;s
        range and charts go both ways: a chart arrives in Excel as an Excel chart over the same
        cells.
      </P>

      <H2 id="save">Saving to the lakehouse and the catalog</H2>
      <P>
        <strong>Save to lakehouse</strong> writes a new table: what a table sheet shows, or a grid
        range whose first row names the columns (types detected, both editable). With{" "}
        <strong>Add it to the data catalog</strong> the table is registered at once with its
        columns, owner, description, tags, certification if you ask for it, and lineage to the
        tables it came from. It is ready for others to find and query.
      </P>
      <Steps
        items={[
          {
            title: "Choose what to save",
            body: (
              <>
                On a table sheet, <strong>Save to lakehouse</strong> in its toolbar saves what the
                sheet shows: calculated columns, filters and sort applied, hidden columns left out.
                On a grid sheet, select the range with its header row first, then{" "}
                <strong>Data</strong>, <strong>Save to lakehouse</strong>, or right-click it and
                choose <strong>Save range to the lakehouse…</strong>. With a single cell selected
                the whole sheet is saved, from A1 to its last used cell. The values saved are what
                the sheet computed.
              </>
            ),
          },
          {
            title: "Name the new table",
            body: "Pick the schema and type the table's name. Saving never replaces a table: a name already taken is refused, so pick another.",
          },
          {
            title: "Check the columns (a grid range)",
            body: "Each column's name and type, read from the header row and the values, with the number of rows that will be written. A name the table cannot take is outlined in red.",
          },
          {
            title: "Save table",
            body: (
              <>
                The dialog says <em>Saved schema.table — N rows</em>. From there,{" "}
                <strong>Open it as a table sheet</strong> adds a sheet that reads it,{" "}
                <strong>Open the Lakehouse</strong> shows it, and, once it is in the catalog,{" "}
                <strong>Open the Data Catalog</strong>.
              </>
            ),
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "Schema",
            required: true,
            default: "The first schema you can write to",
            body: "Only schemas you can write to are listed. With none, the dialog says to create one on the Lakehouse page.",
          },
          {
            name: "Table name",
            required: true,
            default: "The sheet's name, in lower case with _ for anything else",
            limits:
              "Lower-case letters, digits and _, not starting with a digit, up to 63 characters",
            example: <C>monthly_revenue</C>,
            body: "The new table's name. A name already taken in the schema is refused.",
          },
          {
            name: "Column name",
            limits:
              "Lower-case letters, digits and _, starting with a letter or _, up to 63 characters; no two the same",
            body: "For a grid range, each column's name, from its header cell.",
          },
          {
            name: "Column type",
            body: "VARCHAR, DOUBLE, BIGINT, BOOLEAN, DATE or TIMESTAMP, detected from the values below the header.",
          },
          {
            name: "Add it to the data catalog, ready for others to find and use",
            default: "On",
            body: "Registers the table at once with its columns, owner and lineage to what it came from. Off, the table is saved to the lakehouse only.",
          },
          {
            name: "Description",
            body: "What the table holds and how it was made, shown in the catalog.",
          },
          {
            name: "Tags",
            example: "finance, monthly",
            body: (
              <>
                Comma-separated. The table is also tagged <C>sheets</C>.
              </>
            ),
          },
          {
            name: "Mark it certified, ready for others to rely on",
            default: "On",
            body: "Certified in the catalog; off, it is a draft.",
          },
        ]}
      />
      <P>
        If the table saves but the catalog step fails, the dialog says so with the reason, and{" "}
        <strong>Try adding it to the catalog again</strong> repeats only that step.
      </P>

      <H2 id="sharing">Sharing</H2>
      <P>
        <strong>Share</strong>, beside File, gives a workbook to a person (by the email they sign in
        with) or an IAM group, to view or to edit. Only the owner can import files, share or delete.
        A share to view can leave sheets out and keep only some rows of a sheet: what is left out
        never reaches the viewer&apos;s browser, and everything built on it (totals, lookups,
        pivots, downloads) is computed without it. Table sheets read the lakehouse as whoever opens
        them, with their own grants. <strong>View as</strong> shows the owner exactly what a share
        sees. Shares are audited as <C>sheet.share</C> and <C>sheet.unshare</C>.
      </P>

      <H2 id="ai">AI in a workbook</H2>
      <P>
        <strong>Ask AI</strong> opens an assistant beside the grid. Ask in plain words (&quot;total
        units for West&quot;, &quot;a summary sheet by region with a chart&quot;, &quot;why is H2
        #N/A?&quot;). It reads the workbook as you see it, computes every number it states with a
        formula (each step is listed under the answer), and proposes changes: a formula filled down,
        values, a number format, a highlight, a chart or a new sheet.{" "}
        <strong>Nothing changes until you apply a proposal</strong>, and each one undoes with
        Ctrl+Z. Before they are shown, proposals are checked against the workbook; one that cannot
        be carried out, changes nothing, or holds a formula that would show an error by itself goes
        back to the model once with the reason. So does one it wrote in a form the workbook cannot
        read; if the second try cannot be read either, the panel names that part and why, and the
        others can still be applied.
      </P>
      <P>
        <strong>Fill with AI</strong> applies an instruction to every value of a selected column
        (classify, extract, clean up, translate) and writes the answers into another column. Answers
        already typed there are used as examples; <strong>Try on 5 rows</strong> shows the first
        five, and <strong>Fill</strong> writes them as shown and asks for the rest. A cell that
        holds anything is left as it is, and a column of formulas is refused, with a free column
        offered instead.
      </P>
      <UL>
        <li>
          Viewers can ask; applying and Fill with AI need edit. Sheets and rows a share leaves out
          are not there for the assistant either.
        </li>
        <li>
          The panel&apos;s Model row picks the model from your connected providers (IAM model rules
          applied), with the admin&apos;s assistant model (Admin → Developer runtime → Sheets), or
          the platform&apos;s default model when that is empty, as the default. The pick is
          remembered in the browser and used by Fill with AI too, and each answer names its model.
          Calls go through the chat channel, so IAM model rules, budgets, traces and cost apply.{" "}
          <C>SHEETS_ASSIST_PER_MINUTE</C> (30) and <C>SHEETS_AI_FILL_MAX_ROWS</C> (2,000) bound
          them.
        </li>
      </UL>

      <H2 id="governance">Governance</H2>
      <UL>
        <li>
          <strong>Same rules as a query.</strong> A table sheet reads through the path the Query
          editor uses, with the same schema grants, row and column policies, and audit. The SQL is
          built on the server from the sheet&apos;s settings, with every name quoted and every value
          a literal.
        </li>
        <li>
          <strong>Audit.</strong> Imports and saves are audited as <C>lakehouse.import</C>;
          workbooks and sheets as row changes.
        </li>
        <li>
          <strong>Limits.</strong> <C>SHEETS_MAX_CELLS</C> (200,000), <C>SHEETS_PAGE_ROWS</C> (500),{" "}
          <C>LAKEHOUSE_UPLOAD_MAX_MB</C> (1024), <C>SHEETS_IMPORT_MAX_SHEETS</C> (100),{" "}
          <C>SHEETS_EXPORT_MAX_ROWS</C> (100,000), <C>SHEETS_VERSION_INTERVAL_MINUTES</C> (30) and{" "}
          <C>SHEETS_VERSIONS_MAX</C> (50) are editable under Admin → Developer runtime. A download
          holds at most 100,000 rows of a table sheet, whatever the setting, and says when it
          stopped short. A direct import from a connection is also bounded by{" "}
          <C>WAREHOUSE_ABS_MAX_ROWS</C>; a larger result is refused, never truncated.
        </li>
      </UL>

      <Callout title="What it covers">
        Spreadsheet formulas on warehouse-sized tables. The tables are the platform&apos;s own
        governed lakehouse, a saved result lands in the catalog with lineage, and the same formulas
        work in a grid and in a table&apos;s columns.
      </Callout>

      <NextPrev current="/docs/sheets" />
    </>
  );
}
