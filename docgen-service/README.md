# AgentSwarms doc-gen service (optional)

A small rendering service for the three Office formats:

- **PowerPoint** — **python-pptx** with **native, editable** charts / tables /
  KPI cards / text. The service also draws each slide itself (`slides.py`,
  Pillow) for the deck's thumbnail and for Deep mode's review: the app shows
  the pictures to a vision model, applies its constrained fixes, and asks for a
  second render. Text is measured and wrapped as PowerPoint wraps it, and text
  that overflows its box is drawn past it, where the review can see it. A
  shrink-to-fit box gets its fitted size written into the file, so PowerPoint
  opens it fitted rather than at full size until someone edits it.
- **Word** — **python-docx**: a cover page, an updatable table-of-contents field,
  level-1 sections that each start a new page (multi-page output), and
  fixed-width bordered/shaded tables.
- **Excel** — **openpyxl**: live formulas, each stored with the value the app's
  own spreadsheet engine computed for it (`src/lib/docGen/xlsxValues.ts`), so a
  preview that does not calculate shows numbers rather than blank cells. The
  workbook asks Excel to recalculate everything on open.

Every tool in the image is under a permissive licence: Pillow (MIT-CMU), resvg
(Apache-2.0 OR MIT) for diagrams, and the Liberation (SIL OFL 1.1) and DejaVu
fonts. LibreOffice (MPL-2.0) drew the slides and recalculated workbooks until
2026-12-15.

This is **optional and Node/Docker-only**. By default AgentSwarms generates all
three formats **in the browser** (pptxgenjs / docx / write-excel-file) — which
works on every deploy. When this service is
configured the app uses it and **falls back to the browser generators** if it's
unreachable, so nothing breaks by default.

## Run it

```bash
docker compose --profile docgen up -d --build
```

Then point the app at it (in `.env`):

```bash
DOCGEN_SERVICE_URL=http://docgen:8099
# optional, if you set DOCGEN_TOKEN on the container, set the same here:
DOCGEN_TOKEN=your-shared-secret
```

The service needs no model key and makes no outbound call. Deep mode's slide
review used to run here, on the container's own `OPENROUTER_API_KEY` and with a
model the request named, outside every budget and trace. Since R405 the app
runs it as the user (`src/utils/deckReview.server.ts`): on the chat's model,
else the instance default, through the same channel as every other model call.

## How the app uses it

1. The browser plans the document and **fills numbers from your real data** (BI
   analyst) — chart data + diagram SVGs for decks, materialised SQL rows +
   live formulas (with their computed values) for spreadsheets.
2. It POSTs the filled plan to the app route (`/api/docgen/pptx`, `/docx` or
   `/xlsx`), which forwards to this service.
3. The service builds the native file and returns it (base64). A deck comes
   with its first slide as a thumbnail and, for Deep mode, small JPEGs of its
   slides; the app has a vision model review them as the user, applies the
   fixes, and renders again. A report or a workbook comes back with no
   thumbnail: the app draws its own from the plan.

## Endpoints

- `GET  /health` → `{ ok, renderer: "pillow", verify_available, formats }`
- `POST /render` → `{ pptx_base64, thumb, images? }` (body: `{ plan, images? }`; `images: true`
  adds up to ten slides as small JPEG data URIs, 640 px wide, so a review fits
  in one request to the app's chat channel)
- `POST /render/docx` → `{ docx_base64, thumb: null }` (body: `{ plan }`)
- `POST /render/xlsx` → `{ xlsx_base64, thumb: null }` (body: `{ plan }`, sheets already materialised)

## Checking it

`python selftest.py` (inside the image, or locally with the requirements
installed) checks what the pictures are for, by comparing pixels: every slide
drawn, charts drawn, overflowing text drawn past its box, a fitted scale
written into an overfull shrink-to-fit box, and a workbook's stored values.
The release smoke test (`deploy/release/smoke/docgen.sh`) runs it.

## Local dev (without Docker)

```bash
pip install -r requirements.txt
# resvg draws diagrams; the Liberation fonts are what slides are drawn with.
# On Debian/Ubuntu:
#   apt-get install resvg fonts-liberation fonts-dejavu-core
uvicorn app:app --host 0.0.0.0 --port 8099
```
