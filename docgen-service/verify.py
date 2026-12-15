"""
Pictures of a generated .pptx: the first slide as the thumbnail, and the first
slides as small JPEGs for Deep mode's slide review.

The slides are drawn by slides.py (Pillow). LibreOffice used to turn the deck
into a PDF for this; it is MPL-2.0 and was taken out of the image (2026-12-15).

The review itself (the vision model, its constrained fixes) runs in the app as
the user, since R405: src/lib/docGen/deckReview.ts and
src/utils/deckReview.server.ts. This service holds no model key and makes no
outbound call.
"""
from __future__ import annotations

import io

from PIL import Image

from slides import render_slides

THUMB_DPI = 90
# Review slides go to a model inside one request, and the app's chat channel
# refuses a request over 500k characters. Ten 90 dpi PNGs, base64-encoded,
# came to more than that, so the first live review was refused (413). At
# 48 dpi a 13.33 in slide is 640 px wide, enough to see overflowing or
# clipped text; as JPEG it is a few tens of kilobytes.
REVIEW_DPI = 48
REVIEW_JPEG_QUALITY = 70


def slide_images(pptx_bytes: bytes, review_slides: int = 0) -> tuple[bytes | None, list[bytes]]:
    """The first slide as a PNG thumbnail and, when asked, the first
    `review_slides` slides as small JPEGs. Each slide is drawn once, at the
    thumbnail's size, and scaled down for the review. (None, []) if the deck
    cannot be read."""
    try:
        pages = render_slides(pptx_bytes, THUMB_DPI, max(1, review_slides))
    except Exception:
        return None, []
    if not pages:
        return None, []
    b = io.BytesIO()
    pages[0].save(b, format="PNG", optimize=True)
    thumb = b.getvalue()
    review: list[bytes] = []
    for page in pages[:review_slides]:
        small = page.resize(
            (round(page.width * REVIEW_DPI / THUMB_DPI), round(page.height * REVIEW_DPI / THUMB_DPI)),
            Image.LANCZOS,
        )
        j = io.BytesIO()
        small.save(j, format="JPEG", quality=REVIEW_JPEG_QUALITY, optimize=True)
        review.append(j.getvalue())
    return thumb, review
