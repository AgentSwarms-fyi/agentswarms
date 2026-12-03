// One data connector's field table, in the shape the Data Catalog guide uses
// for all of them. A component of its own so the guide's pages can share it;
// scripts/build-docs-text.mjs reads <Connector> by name, as a section with
// its heading, its fields and its note.
import { H3, P, Table } from "@/components/docs/DocsShell";

/** Renders one connector's field table with a consistent shape. */
export function Connector({
  id,
  title,
  where,
  rows,
  note,
}: {
  id: string;
  title: string;
  where?: React.ReactNode;
  rows: React.ReactNode[][];
  note?: React.ReactNode;
}) {
  return (
    <>
      <H3 id={id}>{title}</H3>
      {where && <P>{where}</P>}
      <Table headers={["Field", "Required", "Example / notes"]} rows={rows} />
      {note}
    </>
  );
}
