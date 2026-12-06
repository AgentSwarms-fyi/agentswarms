// A report parameter's Default box shows no label of its own (the card names
// the parameter), so its control was read out as an unnamed combobox, and a
// text or date parameter's Default box took the same id as the parameter's
// box above the page. Found on 8080 checking R623.
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReportParamsEditor, ReportRunBar } from "@/components/bi/ReportDesignerParts";
import type { BiParamConfig } from "@/lib/biParams";

const region = {
  id: "p1",
  name: "region",
  label: "Region",
  control: "dropdown",
  options: [
    { value: "EMEA", label: "Europe, Middle East and Africa" },
    { value: "AMER", label: "Americas" },
  ],
  default: "EMEA",
} as BiParamConfig;
const note = {
  id: "p2",
  name: "note",
  label: "",
  control: "text",
  default: "Draft",
} as BiParamConfig;
const until = { id: "p3", name: "until", label: "Until", control: "date", default: "2026-12-06" };

const page = (params: BiParamConfig[]) =>
  renderToStaticMarkup(
    createElement(
      Fragment,
      null,
      createElement(ReportRunBar, {
        params,
        values: {},
        onValue: () => {},
        onRun: () => {},
        running: false,
        stale: false,
        ranOnce: false,
        queries: 1,
      }),
      createElement(ReportParamsEditor, { params, onChange: () => {} }),
    ),
  );

describe("a report parameter's Default box", () => {
  const html = page([region, note, until as BiParamConfig]);

  it("is named after its parameter, or the parameter's name when it has no label", () => {
    expect(html).toContain('aria-label="Default for Region"');
    expect(html).toContain('aria-label="Default for note"');
    expect(html).toContain('aria-label="Default for Until"');
  });

  it("keeps the plain name for the box above the page, or the parameter's name without a label", () => {
    expect(html).toContain('aria-label="Region"');
    expect(html).toContain('aria-label="Until"');
    expect(html).toContain('aria-label="note"');
    expect(html).not.toContain('aria-label=""');
  });

  it("never shares an id with the parameter's box above the page", () => {
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    const repeated = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect(repeated).toEqual([]);
    expect(ids).toContain("param-p3");
    expect(ids).toContain("param-p3-default");
  });
});
