// The catalog's crawled assets change on a schedule, and also when the
// Workbench's Upload data registers a new lakehouse table (R690). The
// Catalog pane stays mounted behind the Workbench and re-read only local
// datasets on the way back in, so FOUND IN THE UI TEST: a table the dialog
// said was "in the data catalog" was missing from it until the page was
// reloaded. Whoever changes the catalog says so; the Catalog re-reads it.
export const CATALOG_CHANGED_EVENT = "agentswarms:catalog-changed";

export function catalogChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CATALOG_CHANGED_EVENT));
}
