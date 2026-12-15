"""
The accent a report or a workbook takes from the theme the app resolved
(src/lib/docGen/theme.ts, sent as plan["theme"]). Pages and grids stay white
whatever the look, so a report prints and a workbook reads as a spreadsheet;
only the accent carries over: titles, top-level headings and header rows.
"""
from __future__ import annotations

from typing import Any


def _lin(v: int) -> float:
    s = v / 255
    return s / 12.92 if s <= 0.04045 else ((s + 0.055) / 1.055) ** 2.4


def page_accent(plan: dict[str, Any], fallback: tuple[str, str]) -> tuple[str, str]:
    """(accent as text on white, readable at 4.5:1; a light wash of it for header
    fills), as 6-digit hex. `fallback` when the plan brings no usable theme."""
    t = plan.get("theme") if isinstance(plan.get("theme"), dict) else {}
    accent = str(t.get("accent") or "").strip().lstrip("#")
    if len(accent) != 6 or any(ch not in "0123456789abcdefABCDEF" for ch in accent):
        return fallback
    r, g, b = (int(accent[i:i + 2], 16) for i in (0, 2, 4))
    # Darken until it reads at 4.5:1 on white, as theme.ts's readableOn does.
    k = 0.0
    rr, gg, bb = r, g, b
    while k < 1:
        rr, gg, bb = (round(v * (1 - k)) for v in (r, g, b))
        lum = 0.2126 * _lin(rr) + 0.7152 * _lin(gg) + 0.0722 * _lin(bb)
        if 1.05 / (lum + 0.05) >= 4.5:
            break
        k += 0.05
    wash = "".join(f"{round(v + (255 - v) * 0.88):02X}" for v in (r, g, b))
    return f"{rr:02X}{gg:02X}{bb:02X}", wash
