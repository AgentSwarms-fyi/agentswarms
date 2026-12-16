// What a notebook cell shows, in order, and what the gateway passes on.
//
// FOUND ON 8080, 2026-12-16. The gateway sent the page only a display's
// text/plain, so a matplotlib figure read "<Figure size 640x480 with 1 Axes>",
// an altair chart its repr and a DataFrame its text. It now forwards the
// representations the page draws, within size caps, and the page keeps a
// cell's outputs in the order the cell produced them.
import { describe, expect, it } from "vitest";

import {
  CELL_MAX_BYTES,
  DISPLAY_MIMES,
  OUTPUT_MAX_BYTES,
  displayBundle,
} from "../../services/notebook-gateway/output.mjs";
import {
  RENDERED_MIMES,
  applyOutputMessage,
  displayText,
  emptyOutput,
  errorText,
  pickMime,
  streamText,
  tableData,
  type OutputMessage,
  type OutputState,
} from "@/lib/notebookOutput";

function fold(messages: OutputMessage[]): OutputState {
  return messages.reduce(applyOutputMessage, emptyOutput());
}

describe("a cell's outputs, in order", () => {
  it("joins printed lines in a row, and keeps displays and errors where they came", () => {
    const s = fold([
      { type: "stream", text: "loading\n" },
      { type: "stream", text: "done\n" },
      { type: "display", bundle: { "image/png": "iVBOR", "text/plain": "<Figure>" } },
      { type: "stream", text: "after\n" },
      { type: "error", text: "ValueError: bad" },
    ]);
    expect(s.items.map((i) => i.kind)).toEqual(["stream", "display", "stream", "error"]);
    expect(streamText(s.items)).toBe("loading\ndone\nafter\n");
    expect(displayText(s.items)).toBe("<Figure>");
    expect(errorText(s.items)).toBe("ValueError: bad");
  });

  it("clears at once, or on the next output when asked to wait", () => {
    const now = fold([{ type: "stream", text: "a" }, { type: "clear" }]);
    expect(now.items).toEqual([]);
    const waiting = fold([
      { type: "stream", text: "10%" },
      { type: "clear", wait: true },
    ]);
    // Still shown until something replaces it: no flicker.
    expect(streamText(waiting.items)).toBe("10%");
    const replaced = applyOutputMessage(waiting, { type: "stream", text: "20%" });
    expect(streamText(replaced.items)).toBe("20%");
    expect(replaced.clearOnNext).toBe(false);
  });

  it("redraws a display in place by its id, and ignores a redraw of nothing", () => {
    const s = fold([
      { type: "display", bundle: { "text/plain": "v1" }, displayId: "d1" },
      { type: "stream", text: "x" },
      { type: "display", bundle: { "text/plain": "v2" }, displayId: "d1", update: true },
      { type: "display", bundle: { "text/plain": "orphan" }, displayId: "nope", update: true },
    ]);
    expect(s.items).toHaveLength(2);
    expect(displayText(s.items)).toBe("v2");
  });

  it("still reads the old gateway's text-only results", () => {
    const s = fold([{ type: "result", text: "42" }]);
    expect(displayText(s.items)).toBe("42");
  });

  it("never changes the state it was given", () => {
    const before = fold([{ type: "stream", text: "a" }]);
    const copy = JSON.parse(JSON.stringify(before));
    applyOutputMessage(before, { type: "stream", text: "b" });
    applyOutputMessage(before, { type: "clear" });
    expect(before).toEqual(copy);
  });
});

describe("which representation the page draws", () => {
  it("takes the richest one it can draw", () => {
    const bundle = {
      "text/plain": "df",
      "text/html": "<table>",
      "application/vnd.agentswarms.table+json": { columns: [], rows: [], total: 0 },
    };
    expect(pickMime(bundle)).toBe("application/vnd.agentswarms.table+json");
    expect(pickMime({ "text/plain": "x", "image/png": "abc" })).toBe("image/png");
    expect(pickMime({ "application/vnd.vegalite.v6+json": {}, "text/plain": "x" })).toBe(
      "application/vnd.vegalite.v6+json",
    );
  });

  it("falls back when a renderer failed, and has nothing for what it cannot draw", () => {
    const bundle = { "application/vnd.plotly.v1+json": {}, "text/plain": "Figure(...)" };
    expect(pickMime(bundle, new Set(["application/vnd.plotly.v1+json"]))).toBe("text/plain");
    expect(pickMime({ "application/javascript": "alert(1)" })).toBeNull();
  });

  it("draws only what the gateway passes on", () => {
    for (const mime of RENDERED_MIMES) expect(DISPLAY_MIMES).toContain(mime);
  });
});

describe("table data from the kernel", () => {
  it("reads the shape agentswarms_display.py sends", () => {
    const t = tableData({
      columns: [
        { name: "region", type: "string" },
        { name: "sales", type: "number" },
      ],
      rows: [
        ["EMEA", 1.5],
        ["APJ", null],
      ],
      total: 3000,
      index: null,
    });
    expect(t?.total).toBe(3000);
    expect(t?.rows).toHaveLength(2);
  });

  it("refuses data it cannot trust, so the frame's text is shown instead", () => {
    expect(tableData(null)).toBeNull();
    expect(tableData({ columns: "x", rows: [] })).toBeNull();
    expect(tableData({ columns: [{ type: "number" }], rows: [] })).toBeNull();
  });
});

describe("the gateway's bundle", () => {
  it("passes only what the page draws, without terminal codes in the text", () => {
    const shown = displayBundle({
      data: {
        "text/plain": "\u001b[31mred\u001b[39m",
        "application/javascript": "fetch('//evil')",
        "application/vnd.jupyter.widget-view+json": { model_id: "x" },
        "image/png": "iVBOR",
      },
      metadata: { "image/png": { width: 320, height: 240 }, "application/javascript": { x: 1 } },
      transient: { display_id: "fig-1" },
    });
    expect(Object.keys(shown!.bundle).sort()).toEqual(["image/png", "text/plain"]);
    expect(shown!.bundle["text/plain"]).toBe("red");
    expect(shown!.metadata).toEqual({ "image/png": { width: 320, height: 240 } });
    expect(shown!.displayId).toBe("fig-1");
    expect(shown!.trimmed).toBeNull();
  });

  it("leaves out a representation over the cap and says so, keeping the text", () => {
    const big = "A".repeat(OUTPUT_MAX_BYTES + 1);
    const shown = displayBundle({ data: { "image/png": big, "text/plain": "<Figure>" } });
    expect(shown!.bundle).toEqual({ "text/plain": "<Figure>" });
    expect(shown!.trimmed).toMatch(/image\/png \(4\.0 MB\)/);
  });

  it("keeps a cell within its budget", () => {
    const png = "B".repeat(1000);
    const shown = displayBundle({ data: { "image/png": png, "text/plain": "fig" } }, 500);
    expect(shown!.bundle).toEqual({ "text/plain": "fig" });
    expect(shown!.bytes).toBe(3);
    expect(CELL_MAX_BYTES).toBeGreaterThan(OUTPUT_MAX_BYTES);
  });

  it("shortens a huge text and has nothing to send for an empty display", () => {
    const shown = displayBundle({ data: { "text/plain": "x".repeat(70_000) } });
    expect(String(shown!.bundle["text/plain"]).endsWith("… (trimmed)")).toBe(true);
    expect(displayBundle({ data: {} })).toBeNull();
    expect(displayBundle(undefined)).toBeNull();
  });
});
