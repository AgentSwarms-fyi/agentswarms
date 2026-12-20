import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The front page's pictures of the app (2026-12-20).
const page = readFileSync("src/routes/index.tsx", "utf8");

/** Width and height from a PNG's header. */
const sizeOf = (file: string) => {
  const b = readFileSync(file);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

describe("the front page's screenshots", () => {
  const shots = [...page.matchAll(/src: "(\/landing\/[^"]+)",\s*width: (\d+),\s*height: (\d+)/g)];

  it("give each picture's real size, so the page does not jump as they load", () => {
    expect(shots.length).toBeGreaterThanOrEqual(3);
    for (const [, src, w, h] of shots) expect(sizeOf(`public${src}`), src).toEqual([+w, +h]);
  });

  it("stand without a drawn browser bar", () => {
    const shot = page.slice(page.indexOf("function Shot("), page.indexOf("function Walk("));
    expect(shot).toContain("<img");
    expect(shot).not.toContain("figcaption");
    expect(page).not.toMatch(/path: "\/(bi|swarms|lakehouse)/);
  });
});

describe("the Input and Output nodes in those pictures", () => {
  it("have no box of the diagram library's behind their own card", () => {
    // SEEN IN A SCREENSHOT FOR THIS PAGE: the library styles any node whose type
    // is "input" or "output" with a 150 px bordered box, and it showed.
    const canvas = readFileSync("src/routes/_authenticated/swarms.tsx", "utf8");
    const css = readFileSync("src/styles.css", "utf8");
    for (const type of ["input", "output"]) {
      expect(canvas).toMatch(new RegExp(`\\n {2}${type}: \\(p: NodeProps`));
      expect(css).toContain(`.react-flow .react-flow__node-${type}`);
    }
    const rule = css.slice(css.indexOf(".react-flow .react-flow__node-input"));
    for (const line of ["width: auto", "padding: 0", "border: 0", "background: none"])
      expect(rule.slice(0, rule.indexOf("}"))).toContain(line);
  });
});
