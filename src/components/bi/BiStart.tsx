// The BI Workspace's Start row (2026-12-17): the three things the workspace
// makes, as the Sheets gallery opens with "Blank workbook" and "From a file".
import { BlankArt, FlowArt, PageArt, StartRow } from "@/components/list/StartRow";

export function BiStart({
  onDashboard,
  onReport,
  onPrep,
}: {
  onDashboard: () => void;
  onReport: () => void;
  onPrep: () => void;
}) {
  return (
    <StartRow
      items={[
        {
          id: "dashboard",
          title: "Blank dashboard",
          detail: "Charts from your datasets and warehouses, or drafted by AI",
          art: <BlankArt />,
          onClick: onDashboard,
        },
        {
          id: "report",
          title: "Paginated report",
          detail: "Pages to print or send on a schedule",
          art: <PageArt />,
          onClick: onReport,
        },
        {
          id: "prep",
          title: "Prepare data",
          detail: "Clean, join and shape a dataset before charting it",
          art: <FlowArt />,
          onClick: onPrep,
        },
      ]}
    />
  );
}
