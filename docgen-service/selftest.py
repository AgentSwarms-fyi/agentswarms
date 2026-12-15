"""
The service's own checks, run inside its image by the release smoke test
(deploy/release/smoke/docgen.sh): `python selftest.py`. Exit status 0 = pass.

They check what the pictures are for. Deep mode's review is a model looking
at them, so a chart that is not drawn, or text that overflows but is drawn as
if it fitted, would pass the review unseen. "A picture came back" proves none
of that; each check below compares pixels.
"""
from __future__ import annotations

import io
import sys
import zipfile

from PIL import Image, ImageChops
from pptx import Presentation
from pptx.util import Inches, Pt

from renderer import render_pptx
from renderer_xlsx import render_xlsx
from slides import P, A, fit_text_frames, render_slides
from verify import slide_images

FAILED: list[str] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    print(("ok   " if ok else "FAIL ") + name + (f" ({detail})" if detail else ""))
    if not ok:
        FAILED.append(name)


def differs(a: Image.Image, b: Image.Image, threshold: int = 40) -> int:
    diff = ImageChops.difference(a.convert("L"), b.convert("L"))
    return sum(1 for v in diff.get_flattened_data() if v > threshold)


PLAN = {
    "title": "Self test",
    "subtitle": "Pictures of every kind of slide",
    "slides": [
        {"title": "Headline", "layout": "kpi",
         "kpis": [{"label": "Revenue", "value": "$12.4M"}, {"label": "Orders", "value": "48,210"}],
         "takeaway": "One line."},
        {"title": "Trend", "layout": "chart",
         "chart": {"type": "line", "categories": ["Jan", "Feb", "Mar", "Apr"],
                   "series": [{"name": "Revenue", "values": [3.1, 3.4, 3.2, 4.0]}]},
         "bullets": ["Up in April"]},
        {"title": "Share", "layout": "chart",
         "chart": {"type": "doughnut", "categories": ["A", "B", "C"],
                   "series": [{"name": "Share", "values": [50, 30, 20]}]},
         "bullets": ["A is half"]},
        {"title": "Table", "layout": "table",
         "table": {"columns": ["Region", "Margin"], "rows": [["North", "43%"], ["South", "40%"]]}},
    ],
}


def main() -> int:
    deck = render_pptx(PLAN)
    prs = Presentation(io.BytesIO(deck))
    pages = render_slides(deck, 48, 20)
    check("draws every slide", len(pages) == len(prs.slides), f"{len(pages)} of {len(prs.slides)}")

    thumb, review = slide_images(deck, 10)
    tw, th = Image.open(io.BytesIO(thumb)).size if thumb else (0, 0)
    check("thumbnail is the first slide at 90 dpi", (tw, th) == (1200, 675), f"{tw}x{th}")
    check("review images are 640 px JPEGs, one a slide",
          len(review) == len(prs.slides) and Image.open(io.BytesIO(review[0])).size == (640, 360))

    # A chart is drawn: the slide with its chart against the same slide without.
    for idx, label in ((3, "line chart"), (4, "doughnut")):
        with_chart = render_slides(deck, 48, idx + 1)[idx]
        bare = Presentation(io.BytesIO(deck))
        tree = bare.slides[idx].shapes._spTree
        for gf in list(tree.iter(f"{P}graphicFrame")):
            gf.getparent().remove(gf)
        out = io.BytesIO()
        bare.save(out)
        without = render_slides(out.getvalue(), 48, idx + 1)[idx]
        n = differs(with_chart, without)
        check(f"draws the {label}", n > 2000, f"{n} pixels")

    # Overflow is drawn past the box, where a reader would see it.
    prs2 = Presentation()
    prs2.slide_width, prs2.slide_height = Inches(13.333), Inches(7.5)
    s = prs2.slides.add_slide(prs2.slide_layouts[6])
    tb = s.shapes.add_textbox(Inches(1), Inches(1), Inches(4), Inches(1))
    tb.text_frame.word_wrap = True
    tb.text_frame.text = " ".join(["overflowing words"] * 40)
    tb.text_frame.paragraphs[0].runs[0].font.size = Pt(18)
    buf = io.BytesIO()
    prs2.save(buf)
    img = render_slides(buf.getvalue(), 48, 1)[0].convert("L")
    below = img.crop((48, int(2.2 * 48), int(5 * 48), int(4 * 48)))
    dark = sum(1 for v in below.get_flattened_data() if v < 128)
    check("draws text that overflows its box below the box", dark > 200, f"{dark} dark pixels")

    # A shrink-to-fit box opens fitted in PowerPoint: its scale is written in.
    stuffed = render_pptx({"title": "Stuffed", "slides": [
        {"title": "Many bullets", "layout": "bullets",
         "bullets": ["A bullet long enough to wrap across the slide at least once or twice"] * 14}]})
    p3 = Presentation(io.BytesIO(stuffed))
    scales = [na.get("fontScale") for na in p3.slides[1].shapes._spTree.iter(f"{A}normAutofit")]
    check("writes a fitted scale into an overfull shrink-to-fit box",
          any(v and int(v) < 100000 for v in scales), str([v for v in scales if v]))
    check("leaves a box that fits at full size", None in scales)
    fit_text_frames(p3)
    again = [na.get("fontScale") for na in p3.slides[1].shapes._spTree.iter(f"{A}normAutofit")]
    check("fitting a fitted deck again changes nothing", again == scales)

    # The theme the app sends is the one drawn: a Dark deck has dark slides and
    # its accent on them; without a theme, AgentSwarms teal on white.
    dark = dict(PLAN, theme={"look": "dark", "accent": "DEA143",
                             "cover": {"bg": "0A0D11"},
                             "slide": {"bg": "12161B", "surface": "1A1F26", "ink": "F1F5F9",
                                       "body": "CBD5E1", "sub": "94A3B8", "border": "2A313B",
                                       "card": "171C22", "grid": "232A33", "shadow": "000000"}})
    page = render_slides(render_pptx(dark), 24, 4)[3].convert("RGB")
    bg = page.getpixel((page.width - 6, page.height // 2))
    check("draws a Dark theme's slides dark", max(bg) < 40, str(bg))
    plain = render_slides(render_pptx(PLAN), 24, 4)[3].convert("RGB")
    spine = plain.getpixel((1, plain.height // 2))
    check("draws AgentSwarms teal without a theme", abs(spine[0] - 0) < 30 and spine[2] > 100,
          str(spine))

    # A workbook's formulas carry the values the app computed, and Excel recalculates.
    import openpyxl

    xlsx = render_xlsx({"sheets": [{"name": "S", "headers": ["a", "b", "sum"],
                                    "rows": [[2, 3, {"formula": "A2+B2", "value": 5}]]}]})
    wb = openpyxl.load_workbook(io.BytesIO(xlsx), data_only=True)
    check("stores a formula's computed value", wb["S"]["C2"].value == 5, repr(wb["S"]["C2"].value))
    book = zipfile.ZipFile(io.BytesIO(xlsx)).read("xl/workbook.xml").decode()
    check("asks Excel to recalculate on open", 'fullCalcOnLoad="1"' in book)

    print("PASSED" if not FAILED else f"FAILED: {', '.join(FAILED)}")
    return 1 if FAILED else 0


if __name__ == "__main__":
    sys.exit(main())
