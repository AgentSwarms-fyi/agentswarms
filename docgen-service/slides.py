"""
Pictures of a deck's slides, drawn here with Pillow (MIT-CMU licence).

It replaced LibreOffice (MPL-2.0), which turned the deck into a PDF to be
rasterised. The pictures serve the deck's thumbnail and Deep mode's slide
review, where a vision model looks for text that overflows its box, visuals
that did not render and slides that crowd. So the drawing is faithful where
that review looks, and plain elsewhere:

  - Text is measured with real font metrics and wrapped as PowerPoint wraps
    it. A shrink-to-fit box is fitted the way PowerPoint fits it on open, and
    the scale found is also what `fit_text_frames` writes into the deck, so
    PowerPoint opens it already fitted. Text in any other box that does not
    fit is drawn past the box, not cut off: that is what the review must see.
  - Shapes (rectangles, rounded rectangles, ovals), their fills, transparency
    and outlines; pictures; tables; and the chart types the renderer writes
    (clustered column and bar, line with markers, area, pie, doughnut), drawn
    from the chart's own data and colours.
  - Everything is drawn at twice the size and scaled down, for smooth edges.

What it does not draw: effects (shadows, glow), gradients beyond their first
colour, rotated shapes (drawn upright), master and layout graphics other than
the background, and chart types the renderer never writes.
"""
from __future__ import annotations

import io
import math
import os
from dataclasses import dataclass, field
from typing import Iterable

from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from pptx.enum.chart import XL_CHART_TYPE
from pptx.oxml.ns import qn
from pptx.util import Emu

EMU_PER_IN = 914400
SUPERSAMPLE = 2

# ── Fonts ─────────────────────────────────────────────────────────────────────
# The decks ask for Segoe UI, which no Linux image may ship. Liberation Sans has
# Arial's metrics, close to Segoe UI's, and is what the diagrams are drawn with
# (raster.py). DejaVu Sans covers what Liberation lacks.
_FONT_FILES = {
    False: [
        "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ],
    True: [
        "/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ],
}
_font_cache: dict[tuple[bool, int], ImageFont.FreeTypeFont] = {}


def _font(bold: bool, px: int) -> ImageFont.FreeTypeFont:
    px = max(1, int(round(px)))
    key = (bold, px)
    f = _font_cache.get(key)
    if f is None:
        for path in _FONT_FILES[bold]:
            if os.path.exists(path):
                f = ImageFont.truetype(path, px)
                break
        else:
            f = ImageFont.load_default(px)
        _font_cache[key] = f
    return f


# ── Colours ───────────────────────────────────────────────────────────────────
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"

# Office's default scheme, for a deck whose theme cannot be read.
_DEFAULT_SCHEME = {
    "dk1": "000000", "lt1": "FFFFFF", "dk2": "44546A", "lt2": "E7E6E6",
    "accent1": "4472C4", "accent2": "ED7D31", "accent3": "A5A5A5",
    "accent4": "FFC000", "accent5": "5B9BD5", "accent6": "70AD47",
    "hlink": "0563C1", "folHlink": "954F72",
}
_SCHEME_ALIAS = {"tx1": "dk1", "bg1": "lt1", "tx2": "dk2", "bg2": "lt2"}


def _hex_rgb(h: str) -> tuple[int, int, int]:
    h = (h or "000000").strip().lstrip("#")
    if len(h) != 6:
        h = "000000"
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


@dataclass
class Colour:
    rgb: tuple[int, int, int]
    alpha: float = 1.0  # 0..1

    def rgba(self, extra_alpha: float = 1.0) -> tuple[int, int, int, int]:
        return (*self.rgb, int(round(255 * max(0.0, min(1.0, self.alpha * extra_alpha)))))


def _mods(el, rgb: tuple[int, int, int]) -> tuple[tuple[int, int, int], float]:
    """Apply a colour element's lumMod/lumOff/shade/tint children, and read alpha."""
    r, g, b = rgb
    alpha = 1.0
    for m in el:
        tag = m.tag.replace(A, "")
        v = int(m.get("val", "100000")) / 100000
        if tag == "alpha":
            alpha = v
        elif tag == "shade":
            r, g, b = (int(c * v) for c in (r, g, b))
        elif tag == "tint":
            r, g, b = (int(c + (255 - c) * (1 - v)) for c in (r, g, b))
        elif tag == "lumMod":
            r, g, b = (int(c * v) for c in (r, g, b))
        elif tag == "lumOff":
            r, g, b = (int(min(255, c + 255 * v)) for c in (r, g, b))
    return (r, g, b), alpha


class Theme:
    def __init__(self, prs):
        self.scheme = dict(_DEFAULT_SCHEME)
        try:
            master = prs.slide_masters[0]
            for rel in master.part.rels.values():
                if rel.reltype.endswith("/theme"):
                    from lxml import etree

                    root = etree.fromstring(rel.target_part.blob)
                    cs = root.find(f".//{A}clrScheme")
                    if cs is not None:
                        for slot in cs:
                            name = slot.tag.replace(A, "")
                            c = slot[0] if len(slot) else None
                            if c is None:
                                continue
                            val = c.get("val") if c.tag == f"{A}srgbClr" else c.get("lastClr")
                            if val:
                                self.scheme[name] = val
        except Exception:
            pass

    def colour(self, holder) -> Colour | None:
        """The colour in a solidFill (or any element holding one colour)."""
        if holder is None:
            return None
        for c in holder:
            tag = c.tag.replace(A, "")
            if tag == "srgbClr":
                rgb, alpha = _mods(c, _hex_rgb(c.get("val")))
                return Colour(rgb, alpha)
            if tag == "schemeClr":
                name = _SCHEME_ALIAS.get(c.get("val"), c.get("val"))
                rgb, alpha = _mods(c, _hex_rgb(self.scheme.get(name, "000000")))
                return Colour(rgb, alpha)
            if tag == "sysClr":
                rgb, alpha = _mods(c, _hex_rgb(c.get("lastClr", "000000")))
                return Colour(rgb, alpha)
            if tag == "prstClr":
                return Colour({"black": (0, 0, 0), "white": (255, 255, 255)}.get(c.get("val"), (0, 0, 0)))
        return None


# ── Geometry ──────────────────────────────────────────────────────────────────
@dataclass
class Box:
    x: float
    y: float
    w: float
    h: float


class Canvas:
    """A slide being drawn: pixels per EMU, and one RGBA image."""

    def __init__(self, width_emu: int, height_emu: int, px_per_in: float):
        self.k = px_per_in * SUPERSAMPLE / EMU_PER_IN
        self.img = Image.new("RGBA", (max(1, round(width_emu * self.k)), max(1, round(height_emu * self.k))), (255, 255, 255, 255))

    def px(self, emu: float) -> float:
        return emu * self.k

    def box(self, b: Box) -> tuple[float, float, float, float]:
        return self.px(b.x), self.px(b.y), self.px(b.x + b.w), self.px(b.y + b.h)

    def layer(self, translucent: bool = True):
        """Where to draw: straight onto the slide when every colour is opaque,
        else a transparent layer that `merge` composites (Pillow's shapes
        replace pixels rather than blend them)."""
        if not translucent:
            return None, ImageDraw.Draw(self.img)
        lay = Image.new("RGBA", self.img.size, (0, 0, 0, 0))
        return lay, ImageDraw.Draw(lay)

    def merge(self, lay: Image.Image | None) -> None:
        if lay is not None:
            self.img.alpha_composite(lay)


# ── Text ──────────────────────────────────────────────────────────────────────
# PowerPoint spaces single lines by the requested font's own metrics
# (ascent + descent), not by the font drawn here: Segoe UI's lines are 1.33 em,
# Arial's and Liberation's 1.12. Measured with each font's files (2026-12-15).
# The glyphs drawn are Liberation's; the line pitch is the requested font's, so
# a fit worked out here holds in PowerPoint.
_LINE_EM = {
    "segoe ui": 1.331,
    "segoe ui semibold": 1.331,
    "segoe ui light": 1.331,
    "arial": 1.15,
    "liberation sans": 1.15,
    "helvetica": 1.15,
    "calibri": 1.22,
    "aptos": 1.26,
    "inter": 1.21,
}
_DEFAULT_LINE_EM = 1.2


@dataclass
class Run:
    text: str
    pt: float
    bold: bool
    colour: Colour
    spacing_pt: float = 0.0
    line_em: float = _DEFAULT_LINE_EM


@dataclass
class Para:
    runs: list[Run]
    align: str = "l"
    mar_l: int = 0
    indent: int = 0
    bullet: str | None = None
    bullet_colour: Colour | None = None
    space_before_pt: float = 0.0
    space_after_pt: float = 0.0
    line_pct: float = 1.0
    line_pts: float | None = None
    default_pt: float = 18.0


@dataclass
class Frame:
    paras: list[Para]
    l_ins: int = 91440
    t_ins: int = 45720
    r_ins: int = 91440
    b_ins: int = 45720
    anchor: str = "t"
    wrap: bool = True
    fit: str = "none"  # none | shrink | grow
    font_scale: float | None = None
    line_reduction: float = 0.0


def _attr_int(el, name: str, default: int) -> int:
    v = el.get(name) if el is not None else None
    try:
        return int(v) if v is not None else default
    except ValueError:
        return default


def _read_frame(txBody, theme: Theme, default_colour: Colour, default_pt: float = 18.0) -> Frame:
    bp = txBody.find(f"{A}bodyPr")
    fr = Frame(paras=[])
    if bp is not None:
        fr.l_ins = _attr_int(bp, "lIns", fr.l_ins)
        fr.t_ins = _attr_int(bp, "tIns", fr.t_ins)
        fr.r_ins = _attr_int(bp, "rIns", fr.r_ins)
        fr.b_ins = _attr_int(bp, "bIns", fr.b_ins)
        fr.anchor = bp.get("anchor", "t")
        fr.wrap = bp.get("wrap", "square") != "none"
        na = bp.find(f"{A}normAutofit")
        if na is not None:
            fr.fit = "shrink"
            if na.get("fontScale"):
                fr.font_scale = int(na.get("fontScale")) / 100000
            if na.get("lnSpcReduction"):
                fr.line_reduction = int(na.get("lnSpcReduction")) / 100000
        elif bp.find(f"{A}spAutoFit") is not None:
            fr.fit = "grow"
    for p in txBody.findall(f"{A}p"):
        ppr = p.find(f"{A}pPr")
        para = Para(runs=[], default_pt=default_pt)
        if ppr is not None:
            para.align = ppr.get("algn", "l")
            para.mar_l = _attr_int(ppr, "marL", 0)
            para.indent = _attr_int(ppr, "indent", 0)
            bu = ppr.find(f"{A}buChar")
            if bu is not None:
                para.bullet = bu.get("char", "•")
                para.bullet_colour = theme.colour(ppr.find(f"{A}buClr"))
            ln = ppr.find(f"{A}lnSpc")
            if ln is not None:
                pct = ln.find(f"{A}spcPct")
                pts = ln.find(f"{A}spcPts")
                if pct is not None:
                    para.line_pct = _attr_int(pct, "val", 100000) / 100000
                elif pts is not None:
                    para.line_pts = _attr_int(pts, "val", 0) / 100
            for tag, attr in (("spcBef", "space_before_pt"), ("spcAft", "space_after_pt")):
                sp = ppr.find(f"{A}{tag}")
                if sp is not None and sp.find(f"{A}spcPts") is not None:
                    setattr(para, attr, _attr_int(sp.find(f"{A}spcPts"), "val", 0) / 100)
        end = p.find(f"{A}endParaRPr")
        if end is not None and end.get("sz"):
            para.default_pt = int(end.get("sz")) / 100
        for r in p:
            tag = r.tag.replace(A, "")
            if tag not in ("r", "br", "fld"):
                continue
            rpr = r.find(f"{A}rPr")
            pt = _attr_int(rpr, "sz", int(para.default_pt * 100)) / 100
            bold = rpr is not None and rpr.get("b") in ("1", "true")
            colour = theme.colour(rpr.find(f"{A}solidFill")) if rpr is not None else None
            spc = _attr_int(rpr, "spc", 0) / 100
            latin = rpr.find(f"{A}latin") if rpr is not None else None
            face = (latin.get("typeface") if latin is not None else "") or ""
            line_em = _LINE_EM.get(face.lower(), _DEFAULT_LINE_EM)
            text = "\n" if tag == "br" else "".join(t.text or "" for t in r.findall(f"{A}t"))
            para.runs.append(Run(text, pt, bold, colour or default_colour, spc, line_em))
        fr.paras.append(para)
    return fr


@dataclass
class Line:
    pieces: list[tuple[str, Run]] = field(default_factory=list)
    width: float = 0.0
    height: float = 0.0
    ascent: float = 0.0


def _run_font(run: Run, k_pt: float, scale: float) -> ImageFont.FreeTypeFont:
    return _font(run.bold, run.pt * scale * k_pt)


def _width(text: str, run: Run, k_pt: float, scale: float) -> float:
    w = _run_font(run, k_pt, scale).getlength(text)
    if run.spacing_pt:
        w += len(text) * run.spacing_pt * scale * k_pt
    return w


def _tokens(text: str) -> list[str]:
    """Words with their trailing spaces kept, so widths add up."""
    out, cur = [], ""
    for ch in text:
        cur += ch
        if ch == " ":
            out.append(cur)
            cur = ""
    if cur:
        out.append(cur)
    return out


def _layout_para(para: Para, width: float, k_pt: float, scale: float, line_scale: float) -> list[Line]:
    """Wrap one paragraph into lines no wider than `width` pixels."""
    lines: list[Line] = [Line()]
    for run in para.runs or [Run("", para.default_pt, False, Colour((0, 0, 0)))]:
        for tok in _tokens(run.text) if run.text != "\n" else ["\n"]:
            if tok == "\n":
                lines.append(Line())
                continue
            tw = _width(tok, run, k_pt, scale)
            cur = lines[-1]
            if cur.pieces and cur.width + _width(tok.rstrip(" "), run, k_pt, scale) > width:
                cur = Line()
                lines.append(cur)
            if not cur.pieces and tw > width:
                # A word longer than the line: break it where it must break.
                buf = ""
                for ch in tok:
                    if buf and _width(buf + ch, run, k_pt, scale) > width:
                        cur.pieces.append((buf, run))
                        cur.width += _width(buf, run, k_pt, scale)
                        cur = Line()
                        lines.append(cur)
                        buf = ""
                    buf += ch
                tok, tw = buf, _width(buf, run, k_pt, scale)
            cur.pieces.append((tok, run))
            cur.width += tw
    for ln in lines:
        runs = [r for _, r in ln.pieces] or para.runs[:1]
        pt = max((r.pt for r in runs), default=para.default_pt) * scale
        em = max((r.line_em for r in runs), default=_DEFAULT_LINE_EM)
        if para.line_pts:
            ln.height = para.line_pts * scale * k_pt * line_scale
        else:
            ln.height = pt * em * k_pt * para.line_pct * line_scale
        ln.ascent = pt * 0.95 * k_pt
        ln.width = sum(_width(t.rstrip(" ") if i == len(ln.pieces) - 1 else t, r, k_pt, scale)
                       for i, (t, r) in enumerate(ln.pieces))
    return lines


def _measure(fr: Frame, width: float, k_pt: float, k_emu: float, scale: float, line_scale: float):
    """Lay the frame out; returns [(para, lines, left_px)] and the total height."""
    out = []
    total = 0.0
    for i, para in enumerate(fr.paras):
        left = para.mar_l * k_emu
        lines = _layout_para(para, max(1.0, width - left), k_pt, scale, line_scale)
        h = sum(ln.height for ln in lines)
        before = para.space_before_pt * scale * k_pt if i else 0.0
        after = para.space_after_pt * scale * k_pt if i < len(fr.paras) - 1 else 0.0
        total += before + h + after
        out.append((para, lines, left, before, after))
    return out, total


def fit_scale(fr: Frame, box_w_emu: int, box_h_emu: int) -> tuple[float, float]:
    """PowerPoint's shrink-on-overflow: the font scale (and line-spacing
    reduction) at which the text fits the box, in its steps. (1, 0) if it fits."""
    k_pt = 1 / 72 * 96  # measure at 96 px per inch
    k_emu = 96 / EMU_PER_IN
    width = (box_w_emu - fr.l_ins - fr.r_ins) * k_emu
    height = (box_h_emu - fr.t_ins - fr.b_ins) * k_emu
    if not fr.wrap:
        width = 10**9
    for reduction in (0.0, 0.1, 0.2):
        _, h = _measure(fr, width, k_pt, k_emu, 1.0, 1 - reduction)
        if h <= height:
            return 1.0, reduction
    scale = 1.0
    while scale > 0.25:
        scale = round(scale - 0.025, 3)
        _, h = _measure(fr, width, k_pt, k_emu, scale, 0.8)
        if h <= height:
            return scale, 0.2
    return 0.25, 0.2


def _draw_frame(cv: Canvas, fr: Frame, b: Box) -> None:
    k_pt = cv.k * EMU_PER_IN / 72
    k_emu = cv.k
    width = cv.px(b.w - fr.l_ins - fr.r_ins)
    if not fr.wrap:
        width = 10**9
    scale, line_scale = 1.0, 1.0
    if fr.fit == "shrink":
        if fr.font_scale is not None:
            scale, line_scale = fr.font_scale, 1 - fr.line_reduction
        else:
            s, red = fit_scale(fr, int(b.w), int(b.h))
            scale, line_scale = s, 1 - red
    laid, total = _measure(fr, width, k_pt, k_emu, scale, line_scale)
    inner_top = cv.px(b.y + fr.t_ins)
    inner_h = cv.px(b.h - fr.t_ins - fr.b_ins)
    if fr.anchor == "ctr":
        y = inner_top + (inner_h - total) / 2
    elif fr.anchor == "b":
        y = inner_top + inner_h - total
    else:
        y = inner_top
    if fr.fit != "grow" and fr.anchor != "t" and total > inner_h:
        y = inner_top  # PowerPoint overflows downward once text is taller than the box
    x0 = cv.px(b.x + fr.l_ins)
    lay, d = cv.layer(any(r.colour.alpha < 1 for p in fr.paras for r in p.runs))
    for para, lines, left, before, after in laid:
        y += before
        for li, ln in enumerate(lines):
            if ln.pieces or li == 0:
                avail = width - left
                if para.align == "ctr":
                    x = x0 + left + (avail - ln.width) / 2
                elif para.align == "r":
                    x = x0 + left + avail - ln.width
                else:
                    x = x0 + left
                # The glyphs sit in the line as in their own font: the
                # requested font's taller pitch adds space above them.
                base = y + ln.height - (ln.ascent / 0.95) * 0.25 if ln.pieces else y
                if li == 0 and para.bullet and para.runs:
                    run = para.runs[0]
                    bx = x0 + left + para.indent * k_emu
                    size = run.pt * scale * k_pt
                    col = (para.bullet_colour or run.colour)
                    # Drawn, not typed: the square bullet is not in every font.
                    s = size * 0.32
                    cy = base - size * 0.33
                    d.rectangle([bx, cy - s / 2, bx + s, cy + s / 2], fill=col.rgba())
                for text, run in ln.pieces:
                    f = _run_font(run, k_pt, scale)
                    if run.spacing_pt:
                        for ch in text:
                            d.text((x, base), ch, font=f, fill=run.colour.rgba(), anchor="ls")
                            x += f.getlength(ch) + run.spacing_pt * scale * k_pt
                    else:
                        d.text((x, base), text, font=f, fill=run.colour.rgba(), anchor="ls")
                        x += f.getlength(text)
            y += ln.height
        y += after
    cv.merge(lay)


# ── Shapes ────────────────────────────────────────────────────────────────────
P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"


def _xfrm(el) -> Box | None:
    x = el.find(f".//{A}xfrm")
    if x is None:
        x = el.find(f".//{P}xfrm")
    if x is None:
        return None
    off, ext = x.find(f"{A}off"), x.find(f"{A}ext")
    if off is None or ext is None:
        return None
    return Box(int(off.get("x", 0)), int(off.get("y", 0)), int(ext.get("cx", 0)), int(ext.get("cy", 0)))


def _style_colour(theme: Theme, sp, ref: str) -> Colour | None:
    style = sp.find(f"{P}style")
    if style is None:
        return None
    r = style.find(f"{A}{ref}")
    if r is None or r.get("idx") in (None, "0"):
        return None
    return theme.colour(r)


def _draw_shape(cv: Canvas, theme: Theme, sp, b: Box) -> None:
    spPr = sp.find(f"{P}spPr")
    geom = "rect"
    adj = None
    if spPr is not None:
        pg = spPr.find(f"{A}prstGeom")
        if pg is not None:
            geom = pg.get("prst", "rect")
            gd = pg.find(f"{A}avLst/{A}gd")
            if gd is not None and (gd.get("fmla") or "").startswith("val "):
                adj = int(gd.get("fmla")[4:]) / 100000
    fill: Colour | None = None
    if spPr is not None:
        if spPr.find(f"{A}noFill") is not None:
            fill = None
        elif spPr.find(f"{A}solidFill") is not None:
            fill = theme.colour(spPr.find(f"{A}solidFill"))
        elif spPr.find(f"{A}gradFill") is not None:
            gs = spPr.find(f".//{A}gs")
            fill = theme.colour(gs) if gs is not None else None
        else:
            fill = _style_colour(theme, sp, "fillRef")
    line: Colour | None = None
    line_w = 0.0
    ln = spPr.find(f"{A}ln") if spPr is not None else None
    if ln is not None:
        if ln.find(f"{A}noFill") is None:
            line = theme.colour(ln.find(f"{A}solidFill")) or _style_colour(theme, sp, "lnRef")
            line_w = _attr_int(ln, "w", 12700)
    else:
        line = _style_colour(theme, sp, "lnRef")
        line_w = 12700
    if fill is None and line is None:
        return
    x0, y0, x1, y1 = cv.box(b)
    lay, d = cv.layer(any(c is not None and c.alpha < 1 for c in (fill, line)))
    width = max(1, round(cv.px(line_w))) if line else 0
    kw = {"fill": fill.rgba() if fill else None, "outline": line.rgba() if line else None, "width": width}
    if geom == "ellipse":
        d.ellipse([x0, y0, x1, y1], **kw)
    elif geom in ("roundRect", "round2SameRect"):
        r = (adj if adj is not None else 0.16667) * min(x1 - x0, y1 - y0)
        d.rounded_rectangle([x0, y0, x1, y1], radius=r, **kw)
    elif geom in ("line", "straightConnector1"):
        d.line([x0, y0, x1, y1], fill=(line or fill).rgba(), width=max(1, width))
    else:
        d.rectangle([x0, y0, x1, y1], **kw)
    cv.merge(lay)


def _draw_picture(cv: Canvas, slide, pic, b: Box) -> None:
    blip = pic.find(f".//{A}blip")
    if blip is None:
        return
    rid = blip.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed")
    try:
        part = slide.part.related_part(rid)
        im = Image.open(io.BytesIO(part.blob)).convert("RGBA")
    except Exception:
        return
    x0, y0, x1, y1 = cv.box(b)
    w, h = max(1, round(x1 - x0)), max(1, round(y1 - y0))
    im = im.resize((w, h), Image.LANCZOS)
    lay = Image.new("RGBA", cv.img.size, (0, 0, 0, 0))
    lay.paste(im, (round(x0), round(y0)), im)
    cv.merge(lay)


def _draw_table(cv: Canvas, theme: Theme, frame_el, b: Box) -> None:
    tbl = frame_el.find(f".//{A}tbl")
    if tbl is None:
        return
    widths = [int(g.get("w", 0)) for g in tbl.findall(f"{A}tblGrid/{A}gridCol")]
    y = b.y
    for tr in tbl.findall(f"{A}tr"):
        row_h = int(tr.get("h", 0))
        cells = tr.findall(f"{A}tc")
        frames = []
        for c, tc in enumerate(cells):
            tcPr = tc.find(f"{A}tcPr")
            fr = _read_frame(tc.find(f"{A}txBody"), theme, Colour((0, 0, 0)), 18.0)
            fr.l_ins = _attr_int(tcPr, "marL", 91440)
            fr.r_ins = _attr_int(tcPr, "marR", 91440)
            fr.t_ins = _attr_int(tcPr, "marT", 45720)
            fr.b_ins = _attr_int(tcPr, "marB", 45720)
            fr.anchor = (tcPr.get("anchor") if tcPr is not None else None) or "t"
            frames.append((tc, tcPr, fr))
            # A row grows to fit its tallest cell, as PowerPoint grows it.
            if c < len(widths):
                k_pt, k_emu = 96 / 72, 96 / EMU_PER_IN
                _, th = _measure(fr, (widths[c] - fr.l_ins - fr.r_ins) * k_emu, k_pt, k_emu, 1.0, 1.0)
                row_h = max(row_h, int(th / k_emu) + fr.t_ins + fr.b_ins)
        x = b.x
        for c, (tc, tcPr, fr) in enumerate(frames):
            w = widths[c] if c < len(widths) else 0
            cb = Box(x, y, w, row_h)
            fill = theme.colour(tcPr.find(f"{A}solidFill")) if tcPr is not None else None
            lay, d = cv.layer(fill is not None and fill.alpha < 1)
            x0, y0, x1, y1 = cv.box(cb)
            if fill:
                d.rectangle([x0, y0, x1, y1], fill=fill.rgba())
            # The table style's inner borders: a hairline in white.
            d.rectangle([x0, y0, x1, y1], outline=(255, 255, 255, 255), width=max(1, round(cv.px(12700))))
            cv.merge(lay)
            _draw_frame(cv, fr, cb)
            x += w
        y += row_h


# ── Charts ────────────────────────────────────────────────────────────────────
_CHART_FALLBACK = ["4472C4", "ED7D31", "A5A5A5", "FFC000", "5B9BD5", "70AD47"]


def _nice_ticks(lo: float, hi: float, n: int = 5) -> list[float]:
    if hi <= lo:
        hi = lo + 1
    span = hi - lo
    raw = span / n
    mag = 10 ** math.floor(math.log10(raw))
    step = next(s * mag for s in (1, 2, 2.5, 5, 10) if s * mag >= raw)
    start = math.floor(lo / step) * step
    ticks = []
    v = start
    while v <= hi + step * 0.001:
        ticks.append(round(v, 10))
        v += step
    if ticks[-1] < hi:
        ticks.append(ticks[-1] + step)
    return ticks


def _fmt_num(v: float) -> str:
    if abs(v - round(v)) < 1e-9:
        return f"{int(round(v)):,}"
    return f"{v:,.1f}" if abs(v) >= 10 else f"{v:,.2f}".rstrip("0").rstrip(".")


def _fill_of(theme: Theme, fmt_el) -> Colour | None:
    if fmt_el is None:
        return None
    sp = fmt_el.find("{http://schemas.openxmlformats.org/drawingml/2006/chart}spPr")
    if sp is None:
        return None
    return theme.colour(sp.find(f"{A}solidFill"))


def _line_of(theme: Theme, fmt_el) -> tuple[Colour | None, float]:
    C = "{http://schemas.openxmlformats.org/drawingml/2006/chart}"
    sp = fmt_el.find(f"{C}spPr") if fmt_el is not None else None
    ln = sp.find(f"{A}ln") if sp is not None else None
    if ln is None or ln.find(f"{A}noFill") is not None:
        return None, 0.0
    return theme.colour(ln.find(f"{A}solidFill")), _attr_int(ln, "w", 28575)


def _draw_chart(cv: Canvas, theme: Theme, gframe, b: Box) -> None:
    C = "{http://schemas.openxmlformats.org/drawingml/2006/chart}"
    try:
        chart = gframe.chart
        ctype = chart.chart_type
        plot = chart.plots[0]
        cats = [str(c) for c in plot.categories]
        series = list(plot.series)
    except Exception:
        return
    k_pt = cv.k * EMU_PER_IN / 72

    def text_colour(holder, fallback: Colour) -> Colour:
        """The colour of a chart part's own text style (c:txPr), if it sets one."""
        tx = holder.find(f"{C}txPr") if holder is not None else None
        sf = tx.find(f".//{A}solidFill") if tx is not None else None
        return theme.colour(sf) or fallback if sf is not None else fallback

    cs = chart._chartSpace
    # Axes take the chart's text style; the legend and data labels their own.
    sub = text_colour(cs, Colour((100, 116, 139)))
    legend_colour = text_colour(cs.find(f".//{C}legend"), sub)
    label_colour = text_colour(cs.find(f".//{C}dLbls"), Colour((255, 255, 255)))
    label_font = _font(False, 10 * k_pt)
    x0, y0, x1, y1 = cv.box(b)
    is_area_chart = chart.chart_type in (XL_CHART_TYPE.AREA, XL_CHART_TYPE.AREA_STACKED)
    lay, d = cv.layer(is_area_chart)

    def colour_for(si: int, ser, pi: int | None = None) -> Colour:
        el = ser._element
        if pi is not None:
            for dpt in el.findall(f"{C}dPt"):
                if int(dpt.find(f"{C}idx").get("val")) == pi:
                    c = _fill_of(theme, dpt)
                    if c:
                        return c
        c = _fill_of(theme, el)
        if c:
            return c
        lc, _ = _line_of(theme, el)
        if lc:
            return lc
        idx = pi if pi is not None else si
        return Colour(_hex_rgb(_CHART_FALLBACK[idx % len(_CHART_FALLBACK)]))

    is_pie = ctype in (XL_CHART_TYPE.PIE, XL_CHART_TYPE.DOUGHNUT, XL_CHART_TYPE.PIE_EXPLODED,
                       XL_CHART_TYPE.DOUGHNUT_EXPLODED)
    # Legend along the bottom, as the renderer places it.
    legend_h = 0.0
    entries: list[tuple[str, Colour]] = []
    if chart.has_legend:
        if is_pie and series:
            entries = [(c, colour_for(0, series[0], i)) for i, c in enumerate(cats)]
        else:
            entries = [(s.name or f"Series {i + 1}", colour_for(i, s)) for i, s in enumerate(series)]
        legend_h = 10 * k_pt * 2.2
        sw = 10 * k_pt * 0.8
        widths = [sw * 1.6 + label_font.getlength(t) + 10 * k_pt for t, _ in entries]
        lx = x0 + ((x1 - x0) - sum(widths)) / 2
        ly = y1 - legend_h / 2
        for (t, col), w in zip(entries, widths):
            d.rectangle([lx, ly - sw / 2, lx + sw, ly + sw / 2], fill=col.rgba())
            d.text((lx + sw * 1.6, ly), t, font=label_font, fill=legend_colour.rgba(), anchor="lm")
            lx += w
    py1 = y1 - legend_h

    if is_pie:
        vals = [max(0.0, float(v or 0)) for v in (series[0].values if series else [])]
        total = sum(vals) or 1.0
        size = min(x1 - x0, py1 - y0) * 0.92
        cx, cy = (x0 + x1) / 2, (y0 + py1) / 2
        bbox = [cx - size / 2, cy - size / 2, cx + size / 2, cy + size / 2]
        hole = 0.0
        if ctype in (XL_CHART_TYPE.DOUGHNUT, XL_CHART_TYPE.DOUGHNUT_EXPLODED):
            hs = chart._chartSpace.find(f".//{C}holeSize")
            hole = (int(hs.get("val")) if hs is not None else 50) / 100
        start = -90.0
        for i, v in enumerate(vals):
            sweep = v / total * 360
            d.pieslice(bbox, start, start + sweep, fill=colour_for(0, series[0], i).rgba(),
                       outline=(255, 255, 255, 255), width=max(1, round(1.5 * k_pt)))
            mid = math.radians(start + sweep / 2)
            r = size / 2 * ((1 + hole) / 2 if hole else 0.62)
            if sweep >= 12:
                d.text((cx + r * math.cos(mid), cy + r * math.sin(mid)), f"{v / total:.1%}",
                       font=label_font, fill=label_colour.rgba(), anchor="mm")
            start += sweep
        if hole:
            hr = size / 2 * hole
            d.ellipse([cx - hr, cy - hr, cx + hr, cy + hr], fill=(255, 255, 255, 255))
        cv.merge(lay)
        return

    horizontal = ctype in (XL_CHART_TYPE.BAR_CLUSTERED, XL_CHART_TYPE.BAR_STACKED)
    is_line = ctype in (XL_CHART_TYPE.LINE, XL_CHART_TYPE.LINE_MARKERS)
    is_area = ctype in (XL_CHART_TYPE.AREA, XL_CHART_TYPE.AREA_STACKED)
    values = [[float(v or 0) for v in s.values] for s in series]
    flat = [v for vs in values for v in vs] or [0.0]
    # The axis as the chart sets it: a minimum (a trend's axis near its data)
    # and the category order (a ranking reads from the top).
    vmin = cs.find(f".//{C}valAx/{C}scaling/{C}min")
    orient = cs.find(f".//{C}catAx/{C}scaling/{C}orientation")
    reverse = orient is not None and orient.get("val") == "maxMin"
    if vmin is not None:
        floor = float(vmin.get("val"))
        ticks = [t for t in _nice_ticks(floor, max(0.0, max(flat))) if t >= floor - 1e-9]
        if not ticks or ticks[0] > floor + 1e-9:
            ticks = [floor] + ticks
    else:
        # Round ticks either side of zero, as PowerPoint draws them: a raw
        # minimum (-22.6) used as the floor put a stray label over -20 and let
        # the lowest bar run under the plot, which the review then called a
        # broken chart and dropped (measured on 8080, 2026-12-15).
        ticks = _nice_ticks(min(0.0, min(flat)), max(0.0, max(flat)))
    lo, hi = ticks[0], ticks[-1]
    base = lo if lo > 0 else 0.0  # where bars and areas start: zero, or the axis floor
    tick_w = max(label_font.getlength(_fmt_num(t)) for t in ticks)
    pad = 10 * k_pt * 0.6
    if horizontal:
        cat_w = min((x1 - x0) * 0.35, max(label_font.getlength(c) for c in cats) if cats else 0)
        ax0, ax1 = x0 + cat_w + pad, x1 - pad
        ay0, ay1 = y0 + pad, py1 - 10 * k_pt * 1.8
    else:
        ax0, ax1 = x0 + tick_w + pad, x1 - pad
        ay0, ay1 = y0 + pad, py1 - 10 * k_pt * 1.9

    def vpos(v: float) -> float:
        t = (v - lo) / (hi - lo)
        return ax0 + t * (ax1 - ax0) if horizontal else ay1 - t * (ay1 - ay0)

    # The chart's own gridline and axis colours: a dark deck writes dark ones.
    grid_ln = cs.find(f".//{C}valAx/{C}majorGridlines/{C}spPr/{A}ln/{A}solidFill")
    grid = (theme.colour(grid_ln) or Colour((238, 242, 247))).rgba()
    for t in ticks:
        if horizontal:
            gx = vpos(t)
            d.line([gx, ay0, gx, ay1], fill=grid, width=max(1, round(0.75 * k_pt)))
            d.text((gx, ay1 + pad * 0.6), _fmt_num(t), font=label_font, fill=sub.rgba(), anchor="mt")
        else:
            gy = vpos(t)
            d.line([ax0, gy, ax1, gy], fill=grid, width=max(1, round(0.75 * k_pt)))
            d.text((ax0 - pad * 0.6, gy), _fmt_num(t), font=label_font, fill=sub.rgba(), anchor="rm")
    n = max(1, len(cats))
    axis_ln = cs.find(f".//{C}catAx/{C}spPr/{A}ln/{A}solidFill")
    axis = (theme.colour(axis_ln) or Colour((231, 235, 240))).rgba()
    if horizontal:
        d.line([vpos(base), ay0, vpos(base), ay1], fill=axis, width=max(1, round(0.75 * k_pt)))
    else:
        d.line([ax0, vpos(base), ax1, vpos(base)], fill=axis, width=max(1, round(0.75 * k_pt)))
    band = ((ay1 - ay0) if horizontal else (ax1 - ax0)) / n

    def slot(i: int) -> int:
        """Where category i sits: bars list it from the bottom unless reversed."""
        return n - 1 - i if (horizontal and reverse) else i
    # Category labels: bars list the first category at the bottom, as PowerPoint does.
    for i, c in enumerate(cats):
        if horizontal:
            cyc = ay1 - band * (slot(i) + 0.5)
            label = c
            while label and label_font.getlength(label) > cat_w:
                label = label[:-2] + "…" if len(label) > 2 else ""
            d.text((ax0 - pad * 0.6, cyc), label, font=label_font, fill=sub.rgba(), anchor="rm")
        else:
            cxc = ax0 + band * (i + 0.5)
            label = c
            while label and label_font.getlength(label) > band * 0.98:
                label = label[:-2] + "…" if len(label) > 2 else ""
            d.text((cxc, ay1 + pad * 0.6), label, font=label_font, fill=sub.rgba(), anchor="mt")

    if is_line or is_area:
        for si, (ser, vs) in enumerate(zip(series, values)):
            col = colour_for(si, ser)
            pts = [(ax0 + band * (i + 0.5), vpos(v)) for i, v in enumerate(vs)]
            if is_area and pts:
                poly = [(pts[0][0], vpos(base)), *pts, (pts[-1][0], vpos(base))]
                d.polygon(poly, fill=col.rgba(0.85))
            if is_line and len(pts) > 1:
                _, lw = _line_of(theme, ser._element)
                d.line(pts, fill=col.rgba(), width=max(1, round(cv.px(lw or 28575))), joint="curve")
            if ctype == XL_CHART_TYPE.LINE_MARKERS:
                r = 3.5 * k_pt
                for px_, py_ in pts:
                    d.ellipse([px_ - r, py_ - r, px_ + r, py_ + r], fill=col.rgba())
        cv.merge(lay)
        return

    # Clustered columns or bars: gap width and overlap from the chart.
    gw = plot._element.find(f"{C}gapWidth")
    gap = (int(gw.get("val")) if gw is not None else 150) / 100
    ov = plot._element.find(f"{C}overlap")
    overlap = (int(ov.get("val")) if ov is not None else 0) / 100
    ns = max(1, len(series))
    bar = band / (ns - (ns - 1) * overlap + gap)
    vary = getattr(plot, "vary_by_categories", False) and ns == 1
    for si, (ser, vs) in enumerate(zip(series, values)):
        for i, v in enumerate(vs):
            col = colour_for(si, ser, i if vary else None)
            start = band * slot(i) + bar * gap / 2 + si * bar * (1 - overlap)
            a, z = vpos(base), vpos(v)
            if horizontal:
                top = ay1 - start - bar
                d.rectangle([min(a, z), top, max(a, z), top + bar], fill=col.rgba())
            else:
                left = ax0 + start
                d.rectangle([left, min(a, z), left + bar, max(a, z)], fill=col.rgba())
    cv.merge(lay)


# ── Slides ────────────────────────────────────────────────────────────────────
def _background(cv: Canvas, theme: Theme, slide) -> None:
    for src in (slide, slide.slide_layout, slide.slide_layout.slide_master):
        bg = src._element.find(f"{P}cSld/{P}bg")
        if bg is None:
            continue
        bgPr = bg.find(f"{P}bgPr")
        col = theme.colour(bgPr.find(f"{A}solidFill")) if bgPr is not None else None
        if col is None and bg.find(f"{P}bgRef") is not None:
            col = theme.colour(bg.find(f"{P}bgRef"))
        if col is not None:
            cv.img.paste((*col.rgb, 255), [0, 0, *cv.img.size])
            return


def _walk(cv: Canvas, theme: Theme, slide, shapes: Iterable) -> None:
    for shape in shapes:
        el = shape._element
        tag = el.tag.replace(P, "")
        b = _xfrm(el)
        if tag == "grpSp":
            _walk(cv, theme, slide, shape.shapes)
            continue
        if b is None:
            continue
        if tag in ("sp", "cxnSp"):
            _draw_shape(cv, theme, el, b)
            tx = el.find(f"{P}txBody")
            if tx is not None:
                fr = _read_frame(tx, theme, theme.colour(el.find(f"{P}style/{A}fontRef")) or Colour((0, 0, 0)))
                _draw_frame(cv, fr, b)
        elif tag == "pic":
            _draw_picture(cv, slide, el, b)
        elif tag == "graphicFrame":
            if el.find(f".//{A}tbl") is not None:
                _draw_table(cv, theme, el, b)
            elif getattr(shape, "has_chart", False) and shape.has_chart:
                _draw_chart(cv, theme, shape, b)


def fit_text_frames(prs) -> int:
    """Write PowerPoint's shrink-on-overflow result into every shrink-to-fit
    text box: `fontScale` and `lnSpcReduction` on its <a:normAutofit>.

    A box marked shrink-to-fit with no scale opens at full size in PowerPoint,
    which re-fits text only when it is edited: an over-long title ran past its
    box until someone clicked into it. The scale is worked out as `fit_scale`
    does for the pictures, so the deck and its pictures agree. Returns the
    number of boxes changed."""
    theme = Theme(prs)
    changed = 0
    for slide in prs.slides:
        for sp in slide.shapes._spTree.iter(f"{P}sp"):
            tx = sp.find(f"{P}txBody")
            b = _xfrm(sp)
            if tx is None or b is None:
                continue
            bp = tx.find(f"{A}bodyPr")
            na = bp.find(f"{A}normAutofit") if bp is not None else None
            if na is None:
                continue
            fr = _read_frame(tx, theme, Colour((0, 0, 0)))
            fr.font_scale = None
            scale, reduction = fit_scale(fr, int(b.w), int(b.h))
            for attr in ("fontScale", "lnSpcReduction"):
                if attr in na.attrib:
                    del na.attrib[attr]
            if scale < 1:
                na.set("fontScale", str(int(round(scale * 100000))))
            if reduction > 0:
                na.set("lnSpcReduction", str(int(round(reduction * 100000))))
            if scale < 1 or reduction > 0:
                changed += 1
    return changed


def render_slides(pptx: bytes, px_per_in: float, limit: int) -> list[Image.Image]:
    """The first `limit` slides as RGB images, `px_per_in` pixels to the inch."""
    prs = Presentation(io.BytesIO(pptx))
    theme = Theme(prs)
    out: list[Image.Image] = []
    for i, slide in enumerate(prs.slides):
        if i >= limit:
            break
        cv = Canvas(prs.slide_width, prs.slide_height, px_per_in)
        _background(cv, theme, slide)
        _walk(cv, theme, slide, slide.shapes)
        size = (round(cv.img.width / SUPERSAMPLE), round(cv.img.height / SUPERSAMPLE))
        out.append(cv.img.resize(size, Image.LANCZOS).convert("RGB"))
    return out
