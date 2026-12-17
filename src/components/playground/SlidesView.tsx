// A deck drawn slide after slide, from the file itself (lib/docPreview/pptx).
//
// Each slide is a box of the deck's proportions whose contents are placed in
// percentages of the slide and sized in container units (cqw), so a slide
// reads the same at any width the dialog gives it.
import type { CSSProperties } from "react";

import type {
  Box,
  Cell,
  DeckModel,
  Fill,
  Line,
  SlideElement,
  TextBody,
} from "@/lib/docPreview/pptx";

function pct(v: number, of: number): string {
  return `${(v / of) * 100}%`;
}

function fillStyle(fill: Fill): CSSProperties {
  if (!fill) return {};
  if (fill.kind === "solid") return { background: fill.color };
  if (fill.kind === "gradient") return { background: fill.css };
  return {
    backgroundImage: `url("${fill.src}")`,
    backgroundSize: "cover",
    backgroundPosition: "center",
  };
}

function lineStyle(line: Line, unit: (pt: number) => string): CSSProperties {
  if (!line) return {};
  return { border: `${unit(line.width)} ${line.dash ? "dashed" : "solid"} ${line.color}` };
}

function boxStyle(box: Box, deck: DeckModel): CSSProperties {
  const t: string[] = [];
  if (box.rot) t.push(`rotate(${box.rot}deg)`);
  if (box.flipH || box.flipV) t.push(`scale(${box.flipH ? -1 : 1}, ${box.flipV ? -1 : 1})`);
  return {
    position: "absolute",
    left: pct(box.x, deck.width),
    top: pct(box.y, deck.height),
    width: pct(box.w, deck.width),
    height: pct(box.h, deck.height),
    ...(t.length ? { transform: t.join(" ") } : {}),
  };
}

function Text({ body, unit }: { body: TextBody; unit: (pt: number) => string }) {
  const [l, t, r, b] = body.insets;
  return (
    <div
      className="absolute inset-0 flex flex-col overflow-hidden"
      style={{
        padding: `${unit(t)} ${unit(r)} ${unit(b)} ${unit(l)}`,
        justifyContent:
          body.anchor === "middle"
            ? "center"
            : body.anchor === "bottom"
              ? "flex-end"
              : "flex-start",
        whiteSpace: body.wrap ? "pre-wrap" : "pre",
        overflowWrap: "anywhere",
      }}
    >
      {body.paras.map((p, i) => {
        const first = p.runs.find((rn) => !rn.br) ?? p.runs[0];
        const size = (first?.size ?? 18) * body.fontScale;
        return (
          <p
            key={i}
            style={{
              margin: 0,
              textAlign: p.align ?? "left",
              paddingLeft: p.marginLeft ? unit(p.marginLeft) : undefined,
              textIndent: p.indent ? unit(p.indent) : undefined,
              marginTop: p.spaceBefore ? unit(p.spaceBefore) : undefined,
              marginBottom: p.spaceAfter ? unit(p.spaceAfter) : undefined,
              lineHeight: p.lineSpacing ? 1.2 * p.lineSpacing : 1.2,
              fontSize: unit(size),
              minHeight: unit(size * 1.2),
            }}
          >
            {p.bullet && (
              <span style={{ color: first?.color, fontSize: unit(size) }}>{`${p.bullet} `}</span>
            )}
            {p.runs.map((rn, j) =>
              rn.br ? (
                <br key={j} />
              ) : (
                <span
                  key={j}
                  style={{
                    fontSize: unit((rn.size ?? 18) * body.fontScale),
                    fontWeight: rn.bold ? 700 : undefined,
                    fontStyle: rn.italic ? "italic" : undefined,
                    textDecoration: rn.underline ? "underline" : undefined,
                    color: rn.color,
                    fontFamily: rn.font ? `"${rn.font}", Calibri, Arial, sans-serif` : undefined,
                  }}
                >
                  {rn.text}
                </span>
              ),
            )}
          </p>
        );
      })}
    </div>
  );
}

function TableEl({
  el,
  unit,
}: {
  el: Extract<SlideElement, { kind: "table" }>;
  unit: (pt: number) => string;
}) {
  const total = el.cols.reduce((a, b) => a + b, 0) || 1;
  const edge = (line: Line) =>
    line ? `${unit(line.width)} ${line.dash ? "dashed" : "solid"} ${line.color}` : undefined;
  return (
    <table className="h-full w-full border-collapse" style={{ tableLayout: "fixed" }}>
      <colgroup>
        {el.cols.map((w, i) => (
          <col key={i} style={{ width: `${(w / total) * 100}%` }} />
        ))}
      </colgroup>
      <tbody>
        {el.rows.map((row, ri) => (
          <tr key={ri} style={{ height: unit(row.h) }}>
            {row.cells.map((cell: Cell, ci) =>
              cell.merged ? null : (
                <td
                  key={ci}
                  colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                  rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
                  className="relative p-0 align-top"
                  style={{
                    ...fillStyle(cell.fill),
                    borderLeft: edge(cell.borders.l),
                    borderRight: edge(cell.borders.r),
                    borderTop: edge(cell.borders.t),
                    borderBottom: edge(cell.borders.b),
                  }}
                >
                  {cell.text && (
                    <div className="relative" style={{ minHeight: unit(row.h) }}>
                      <Text body={cell.text} unit={unit} />
                    </div>
                  )}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Element({ el, deck }: { el: SlideElement; deck: DeckModel }) {
  const unit = (pt: number) => `${(pt / deck.width) * 100}cqw`;
  const style = boxStyle(el.box, deck);
  if (el.kind === "picture") {
    return <img src={el.src} alt="" style={{ ...style, objectFit: "fill" }} draggable={false} />;
  }
  if (el.kind === "chart") {
    return (
      <img
        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(el.svg)}`}
        alt=""
        style={{ ...style, objectFit: "contain" }}
        draggable={false}
      />
    );
  }
  if (el.kind === "table") {
    return (
      <div style={style}>
        <TableEl el={el} unit={unit} />
      </div>
    );
  }
  if (el.geom === "line") {
    const w = el.line?.width ?? 1;
    return (
      <svg
        style={{ ...style, overflow: "visible" }}
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden
      >
        <line
          x1="0"
          y1="0"
          x2="100"
          y2="100"
          stroke={el.line?.color ?? "#64748b"}
          strokeDasharray={el.line?.dash ? "4 3" : undefined}
          vectorEffect="non-scaling-stroke"
          style={{ strokeWidth: unit(w) }}
        />
      </svg>
    );
  }
  return (
    <div
      style={{
        ...style,
        ...fillStyle(el.fill),
        ...lineStyle(el.line, unit),
        borderRadius: el.geom === "ellipse" ? "50%" : el.radius ? unit(el.radius) : undefined,
        boxSizing: "border-box",
      }}
    >
      {el.text && <Text body={el.text} unit={unit} />}
    </div>
  );
}

export function SlidesView({ deck }: { deck: DeckModel }) {
  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-6 px-4 py-6 sm:px-8">
      {deck.slides.map((s, i) => (
        <figure key={i} className="m-0">
          <div
            className="relative w-full overflow-hidden rounded-md shadow-md ring-1 ring-black/10"
            style={{
              aspectRatio: `${deck.width} / ${deck.height}`,
              containerType: "inline-size",
              background: "#ffffff",
              color: "#111827",
              fontFamily: "Calibri, Arial, sans-serif",
              ...fillStyle(s.background),
            }}
          >
            {s.elements.map((el, j) => (
              <Element key={j} el={el} deck={deck} />
            ))}
          </div>
          <figcaption className="mt-2 text-center text-xs text-muted-foreground">
            {i + 1} / {deck.slides.length}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}
