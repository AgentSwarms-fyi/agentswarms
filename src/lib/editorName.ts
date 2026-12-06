import { EditorView } from "@codemirror/view";

/**
 * The name a code editor's text area is read by (R619).
 *
 * CodeMirror draws its own text area, so the app's labels never reach it: a
 * screen reader met each pipeline, notebook cell and MCP server editor as a
 * nameless "edit text". Every <CodeMirror> passes one of these in its
 * extensions (tests/unit/formControlNames.test.ts checks).
 */
export function editorName(name: string) {
  return EditorView.contentAttributes.of({ "aria-label": name });
}
