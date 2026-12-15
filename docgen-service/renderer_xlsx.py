"""
Server-side Excel renderer (openpyxl).

Consumes a MATERIALIZED plan (the client already ran each data sheet's SQL over
the user's real rows, so every sheet is literal here):
  { "sheets": [ { "name": str, "headers": [str],
                  "rows": [[ cell ]] } ] }
where a cell is a literal (str/number/bool/null) or a live formula
  { "formula": "SUM(B2:B10)", "format"?: "$#,##0.00", "value"?: 42 }
in A1 syntax with no leading "=". `value` is the formula's result, computed by
the app with its own spreadsheet engine (src/lib/docGen/xlsxValues.ts).

  • Formulas are written live, each with the value the app computed for it, so
    a viewer that does not calculate (a mail or file preview) shows numbers,
    not blank cells; and the workbook asks Excel to recalculate everything on
    open, so a stored value is never trusted over its formula. LibreOffice did
    this by round-tripping the file until it was taken out of the image
    (2026-12-15: MPL-2.0). A formula the app could not compute has no stored
    value until the file is opened in a spreadsheet program.
  • number formats applied per formula cell,
  • bold shaded header row, frozen header, sensible auto column widths,
  • sheet names sanitised to Excel's constraints.
"""
from __future__ import annotations

import io
import re
import zipfile
from typing import Any

from doc_theme import page_accent
from lxml import etree
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

THIN = Side(style="thin", color="D9DEE5")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
_BAD_SHEET = re.compile(r"[\[\]:*?/\\]")


def _sheet_name(raw: str, used: set[str]) -> str:
    name = _BAD_SHEET.sub(" ", str(raw or "Sheet")).strip()[:31] or "Sheet"
    base, i = name, 2
    while name.lower() in used:
        suffix = f" ({i})"
        name = base[: 31 - len(suffix)] + suffix
        i += 1
    used.add(name.lower())
    return name


def _write_cell(ws, r: int, c: int, value: Any, cached: dict[str, Any]) -> int:
    """Write one cell; return its display length for column-width sizing.

    A cell with no value is not written AT ALL — not even for its border.
    A styled value-less cell (`<c r="B4" s="5"/>`) is correct, but LibreOffice's
    recalc round-trip, which this service used until 2026-12-15, collapsed a
    run of them and dragged the next formula left into the gap (a totals row's
    H4 =SUM(H2:H3) landed in B4). Nothing reads such cells now; they still add
    nothing, so they stay unwritten.

    A formula's computed value goes into `cached`, by cell, for `_cache_values`.
    """
    if value is None:
        return 0
    cell = ws.cell(row=r, column=c)
    cell.border = BORDER
    if isinstance(value, dict) and "formula" in value:
        formula = str(value["formula"]).lstrip("=")
        cell.value = "=" + formula
        fmt = value.get("format")
        if fmt:
            cell.number_format = str(fmt)
        if isinstance(value.get("value"), (int, float, str, bool)):
            cached[cell.coordinate] = value["value"]
        return min(len(formula) + 2, 24)
    if isinstance(value, bool):
        cell.value = value
        return 5
    if isinstance(value, (int, float)):
        cell.value = value
        # A light default numeric format keeps big numbers readable.
        if isinstance(value, float) or abs(value) >= 1000:
            cell.number_format = "#,##0.##"
        return len(str(value)) + 1
    cell.value = str(value)
    return len(str(value))


_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def _cache_values(xlsx: bytes, cached: dict[str, dict[str, Any]]) -> bytes:
    """Put each formula's computed value into its cell (`<v>`), sheet by sheet.

    openpyxl writes a formula with no value; Excel, LibreOffice and Google
    Sheets calculate on open, but a preview that does not calculate shows the
    cell blank. `cached` maps a sheet's title to {cell: value}.
    """
    if not any(cached.values()):
        return xlsx
    src = zipfile.ZipFile(io.BytesIO(xlsx))
    book = etree.fromstring(src.read("xl/workbook.xml"))
    rels = etree.fromstring(src.read("xl/_rels/workbook.xml.rels"))
    target = {r.get("Id"): r.get("Target") for r in rels}
    path_of: dict[str, str] = {}
    for sh in book.iter(f"{{{_NS}}}sheet"):
        t = (target.get(sh.get(f"{{{_REL_NS}}}id")) or "").lstrip("/")
        path_of[sh.get("name")] = t if t.startswith("xl/") else "xl/" + t
    edits: dict[str, bytes] = {}
    for title, values in cached.items():
        path = path_of.get(title)
        if not values or not path:
            continue
        root = etree.fromstring(src.read(path))
        for c in root.iter(f"{{{_NS}}}c"):
            ref = c.get("r")
            if ref not in values or c.find(f"{{{_NS}}}f") is None:
                continue
            v = values[ref]
            for old in c.findall(f"{{{_NS}}}v"):
                c.remove(old)
            ve = etree.SubElement(c, f"{{{_NS}}}v")
            if isinstance(v, bool):
                c.set("t", "b")
                ve.text = "1" if v else "0"
            elif isinstance(v, (int, float)):
                c.attrib.pop("t", None)
                ve.text = repr(float(v)) if isinstance(v, float) else str(v)
            else:
                c.set("t", "str")
                ve.text = str(v)
        edits[path] = etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as dst:
        for item in src.infolist():
            dst.writestr(item, edits.get(item.filename, src.read(item.filename)))
    return out.getvalue()


def render_xlsx(plan: dict[str, Any]) -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    used: set[str] = set()
    cached: dict[str, dict[str, Any]] = {}

    sheets = plan.get("sheets") or []
    if not sheets:
        sheets = [{"name": "Sheet1", "headers": ["Note"], "rows": [["No data"]]}]

    # Header rows in the theme's accent: text readable on its light wash.
    accent_text, wash = page_accent(plan, ("1F2937", "EEF2F7"))
    header_fill = PatternFill("solid", fgColor=wash)
    header_font = Font(bold=True, color=accent_text)

    for sheet in sheets:
        if not isinstance(sheet, dict):
            continue
        ws = wb.create_sheet(_sheet_name(sheet.get("name", "Sheet"), used))
        values = cached.setdefault(ws.title, {})
        headers = [str(h) for h in (sheet.get("headers") or [])]
        rows = sheet.get("rows") or []
        ncols = max(len(headers), max((len(r) for r in rows if isinstance(r, list)), default=0), 1)
        widths = [len(headers[i]) if i < len(headers) else 0 for i in range(ncols)]

        for c in range(1, ncols + 1):
            cell = ws.cell(row=1, column=c, value=headers[c - 1] if c - 1 < len(headers) else "")
            cell.font = header_font
            cell.fill = header_fill
            cell.border = BORDER
            cell.alignment = Alignment(vertical="center")

        for ri, row in enumerate(rows, start=2):
            if not isinstance(row, list):
                continue
            for ci in range(1, ncols + 1):
                val = row[ci - 1] if ci - 1 < len(row) else None
                w = _write_cell(ws, ri, ci, val, values)
                widths[ci - 1] = max(widths[ci - 1], w)

        for i in range(ncols):
            ws.column_dimensions[get_column_letter(i + 1)].width = min(max(widths[i] + 2, 8), 60)
        ws.freeze_panes = "A2"

    if not wb.sheetnames:
        wb.create_sheet("Sheet1")

    # Excel recalculates every formula on open: the values written below are
    # for viewers that do not calculate, never a substitute for the formula.
    wb.calculation.fullCalcOnLoad = True
    buf = io.BytesIO()
    wb.save(buf)
    return _cache_values(buf.getvalue(), cached)
