"""
Pictures from documents and drawings, with permissively licensed tools only.

PDF pages: pypdfium2 (Apache-2.0 / BSD-3-Clause), the PDFium engine. It
replaced pdf2image, which drives poppler's pdftoppm (GPL-2.0).

SVG: resvg (Apache-2.0 OR MIT), the command-line build Debian packages. It
replaced CairoSVG (LGPL-3.0).
"""
from __future__ import annotations

import os
import re
import subprocess
import tempfile
import threading

import pypdfium2 as pdfium
from PIL import Image

# PDFium is not thread-safe, and FastAPI runs these handlers on a thread pool:
# one document at a time per process (uvicorn runs two processes).
_PDFIUM = threading.Lock()


def pdf_pages(path: str, dpi: int, last: int) -> list[Image.Image]:
    """The first `last` pages of the PDF at `path`, as RGB images at `dpi`,
    on white, as pdf2image gave them."""
    out: list[Image.Image] = []
    if last <= 0:
        return out
    with _PDFIUM:
        pdf = pdfium.PdfDocument(path)
        try:
            for i in range(min(last, len(pdf))):
                page = pdf[i]
                try:
                    bitmap = page.render(scale=dpi / 72)
                    try:
                        # A copy: the image would otherwise share the bitmap's
                        # memory, which closing the bitmap frees.
                        out.append(bitmap.to_pil().convert("RGB").copy())
                    finally:
                        bitmap.close()
                finally:
                    page.close()
        finally:
            pdf.close()
    return out


# href / xlink:href values a drawing may keep: a reference inside the document
# or an inline image. Anything else (a file path, a URL) is dropped, so a
# drawing cannot pull a file off this container into the slide. CairoSVG
# refused external references by default; resvg loads them.
_HREF = re.compile(r"""(\s(?:xlink:)?href\s*=\s*)(["'])(.*?)\2""", re.IGNORECASE | re.DOTALL)


def _local_refs_only(svg: str) -> str:
    def keep(m: re.Match[str]) -> str:
        value = m.group(3).strip()
        if value.startswith("#") or value.lower().startswith("data:image/"):
            return m.group(0)
        return f"{m.group(1)}{m.group(2)}#{m.group(2)}"

    return _HREF.sub(keep, svg)


# The fonts generic names resolve to. The app's diagrams ask for "Segoe UI,
# Arial, sans-serif"; neither named font is in the image, and resvg, unlike
# CairoSVG, does not use fontconfig's aliases: its own default for sans-serif
# is Arial, so every label was dropped (found on the first end-to-end render).
# Liberation is metric-compatible with Arial, Times and Courier, so text takes
# the width the app laid it out for.
_FONT_FLAGS = [
    "--font-family", "Liberation Sans",
    "--sans-serif-family", "Liberation Sans",
    "--serif-family", "Liberation Serif",
    "--monospace-family", "Liberation Mono",
]


def svg_png(svg: str, width: int, height: int, timeout: float = 30) -> bytes:
    """Rasterise an SVG document to a PNG of `width` × `height` pixels."""
    with tempfile.TemporaryDirectory() as d:
        src = os.path.join(d, "drawing.svg")
        dst = os.path.join(d, "drawing.png")
        with open(src, "w", encoding="utf-8") as f:
            f.write(_local_refs_only(svg))
        subprocess.run(
            # --resources-dir: relative references (none survive the filter
            # above) would resolve inside this empty directory.
            ["resvg", "--resources-dir", d, *_FONT_FLAGS,
             "--width", str(width), "--height", str(height), src, dst],
            check=True,
            timeout=timeout,
            capture_output=True,
        )
        with open(dst, "rb") as f:
            return f.read()
