// The document preview in Agent Chat reads the file itself.
//
// The user, 2026-12-17: "if we click on the generated document it should open
// a preview ... if its powerpoint/pdf we should be able to scroll through it,
// if its excel we should be able to take a look into all sheets by clicking".
// A deck is built here with the same library the app builds decks with, and
// read back by the preview's reader; a workbook goes through the reader
// Sheets imports with.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { chartFromXml, readPptx, resolvePart } from "@/lib/docPreview/pptx";
import { safeHref, safeImgSrc } from "@/lib/docPreview/sanitize";
import { decodeEntities, parseXml, path, textContent } from "@/lib/docPreview/xml";

const PNG_1PX =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function deck(): Promise<Uint8Array> {
  const PptxGen = (await import("pptxgenjs")).default;
  const pptx = new PptxGen();
  pptx.layout = "LAYOUT_WIDE";
  pptx.defineSlideMaster({
    title: "BODY",
    background: { color: "F8FAFC" },
    objects: [{ rect: { x: 0, y: 7.3, w: 13.33, h: 0.2, fill: { color: "0B8A9C" } } }],
  });
  const s1 = pptx.addSlide({ masterName: "BODY" });
  s1.addText("Revenue by region", {
    x: 0.6,
    y: 0.4,
    w: 8,
    h: 0.8,
    fontSize: 32,
    bold: true,
    color: "0F172A",
  });
  s1.addText(
    [
      { text: "APAC leads", options: { bullet: true } },
      { text: "EMEA is flat", options: { bullet: true } },
    ],
    { x: 0.6, y: 1.4, w: 6, h: 2, fontSize: 18, color: "334155" },
  );
  s1.addShape("roundRect", {
    x: 7,
    y: 1.4,
    w: 5,
    h: 3,
    fill: { color: "E0F2F1" },
    rectRadius: 0.2,
  });
  s1.addImage({ data: `image/png;base64,${PNG_1PX}`, x: 7.2, y: 1.6, w: 1, h: 1 });
  const s2 = pptx.addSlide();
  s2.addTable(
    [
      [
        { text: "Region", options: { bold: true, fill: { color: "0B8A9C" }, color: "FFFFFF" } },
        { text: "Revenue", options: { bold: true, fill: { color: "0B8A9C" }, color: "FFFFFF" } },
      ],
      ["APAC", "123,376"],
      ["EMEA", "110,282"],
    ],
    { x: 0.6, y: 0.6, w: 8, colW: [4, 4], fontSize: 14 },
  );
  s2.addChart(
    pptx.ChartType.bar,
    [{ name: "Revenue", labels: ["APAC", "AMER", "EMEA"], values: [123.4, 119.1, 110.3] }],
    { x: 0.6, y: 3, w: 6, h: 3.5, barDir: "col" },
  );
  const out = (await pptx.write({ outputType: "uint8array" })) as Uint8Array;
  return out;
}

describe("the XML reader", () => {
  it("reads elements, attributes, text and entities, without prefixes on names", () => {
    const root = parseXml(
      '<?xml version="1.0"?><p:sld xmlns:p="x"><a:t>Fish &amp; chips &#x2014; &#8364;5</a:t><p:sldId id="256" r:id="rId2"/></p:sld>',
    );
    expect(root.name).toBe("sld");
    expect(textContent(path(root, "t"))).toBe("Fish & chips — €5");
    const id = path(root, "sldId")!;
    expect(id.attrs.id).toBe("256");
    expect(id.attrs["r:id"]).toBe("rId2");
  });

  it("expands no entity a document declares", () => {
    expect(decodeEntities("&lol;&amp;")).toBe("&lol;&");
    const root = parseXml('<!DOCTYPE x [<!ENTITY a "boom">]><x>&a;</x>');
    expect(textContent(root)).toBe("&a;");
  });

  it("resolves a relationship's target against the part that names it", () => {
    expect(resolvePart("ppt/slides/slide1.xml", "../media/image1.png")).toBe(
      "ppt/media/image1.png",
    );
    expect(resolvePart("ppt/presentation.xml", "slides/slide2.xml")).toBe("ppt/slides/slide2.xml");
    expect(resolvePart("ppt/slides/slide1.xml", "/ppt/charts/chart1.xml")).toBe(
      "ppt/charts/chart1.xml",
    );
  });
});

describe("a deck, read back for its preview", () => {
  it("has every slide, at the deck's size", async () => {
    const media: string[] = [];
    const model = readPptx(await deck(), (part) => {
      media.push(part);
      return `blob:${part}`;
    });
    expect(model.slides).toHaveLength(2);
    // LAYOUT_WIDE: 13.333 x 7.5 inches.
    expect(model.width).toBeCloseTo(960, 0);
    expect(model.height).toBeCloseTo(540, 0);
    expect(media.some((m) => m.startsWith("ppt/media/"))).toBe(true);
  });

  it("keeps each slide's text, sizes, colours, bullets, shapes and pictures", async () => {
    const model = readPptx(await deck(), (part) => `blob:${part}`);
    const [first] = model.slides;
    expect(first.background).toEqual({ kind: "solid", color: "#f8fafc" });
    const texts = first.elements.filter((e) => e.kind === "shape" && e.text);
    const title = texts
      .flatMap((e) => (e.kind === "shape" ? (e.text?.paras ?? []) : []))
      .flatMap((p) => p.runs)
      .find((r) => r.text === "Revenue by region");
    expect(title).toMatchObject({ size: 32, bold: true, color: "#0f172a" });
    const bullets = texts
      .flatMap((e) => (e.kind === "shape" ? (e.text?.paras ?? []) : []))
      .filter((p) => p.bullet);
    expect(bullets.map((p) => p.runs.map((r) => r.text).join(""))).toEqual([
      "APAC leads",
      "EMEA is flat",
    ]);
    expect(
      first.elements.some((e) => e.kind === "shape" && e.geom === "roundRect" && e.radius),
    ).toBe(true);
    expect(first.elements.some((e) => e.kind === "picture")).toBe(true);
    // The master's band along the bottom is drawn under the slide.
    const band = first.elements.find(
      (e) => e.kind === "shape" && e.fill?.kind === "solid" && e.fill.color === "#0b8a9c",
    );
    expect(band?.box.y).toBeCloseTo(7.3 * 72, 0);
  });

  it("keeps a table's cells and fills, and draws a native chart", async () => {
    const model = readPptx(await deck(), (part) => `blob:${part}`);
    const table = model.slides[1].elements.find((e) => e.kind === "table");
    expect(table?.kind).toBe("table");
    if (table?.kind !== "table") return;
    expect(table.rows).toHaveLength(3);
    const header = table.rows[0].cells[0];
    expect(header.fill).toEqual({ kind: "solid", color: "#0b8a9c" });
    expect(header.text?.paras[0].runs[0]).toMatchObject({ text: "Region", bold: true });
    const chart = model.slides[1].elements.find((e) => e.kind === "chart");
    expect(chart?.kind).toBe("chart");
    if (chart?.kind === "chart") {
      expect(chart.svg).toContain("<svg");
      expect(chart.svg).toContain("APAC");
    }
  });

  it("reads a chart's categories and series from its cache", () => {
    const xml = `<c:chartSpace><c:chart><c:plotArea><c:barChart><c:barDir val="bar"/>
      <c:ser><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>Revenue</c:v></c:pt></c:strCache></c:strRef></c:tx>
      <c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>APAC</c:v></c:pt><c:pt idx="1"><c:v>EMEA</c:v></c:pt></c:strCache></c:strRef></c:cat>
      <c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>3</c:v></c:pt><c:pt idx="1"><c:v>2</c:v></c:pt></c:numCache></c:numRef></c:val>
      </c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`;
    expect(chartFromXml(parseXml(xml))).toEqual({
      type: "bar",
      categories: ["APAC", "EMEA"],
      series: [{ name: "Revenue", values: [3, 2] }],
    });
  });
});

describe("a Word report's links and pictures", () => {
  it("keeps web, mail and in-page links, and embedded pictures only", () => {
    expect(safeHref("https://example.com")).toBe(true);
    expect(safeHref("mailto:a@b.c")).toBe(true);
    expect(safeHref("#section-2")).toBe(true);
    expect(safeHref("javascript:alert(1)")).toBe(false);
    expect(safeHref(" JavaScript:alert(1)")).toBe(false);
    expect(safeImgSrc("data:image/png;base64,AAAA")).toBe(true);
    expect(safeImgSrc("data:image/svg+xml;base64,AAAA")).toBe(false);
    expect(safeImgSrc("https://tracker.example/pixel.gif")).toBe(false);
  });
});

describe("Agent Chat's document card", () => {
  const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");

  it("opens the preview when the document is clicked, for every format", () => {
    expect(page).toContain("<DocPreviewDialog");
    expect(page).toMatch(/aria-label=\{`Preview \$\{doc\.filename\}`\}/);
  });

  it("previews the same file Download saves", () => {
    expect(page).toContain("const fetchDocBlob = async");
    expect(page).toMatch(/load=\{fetchDocBlob\}/);
  });
});
