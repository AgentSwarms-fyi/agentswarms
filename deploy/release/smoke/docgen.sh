#!/usr/bin/env bash
# The Office renderer image: it renders a deck, a report and a workbook as its
# own unprivileged user (R469), and draws the deck's slides itself (slides.py,
# Pillow): LibreOffice left the image on 2026-12-15 (MPL-2.0).
. "$(dirname "$0")/lib.sh"
PORT=18099

echo "== $IMAGE"
not_root

start -p 127.0.0.1:$PORT:8099 "$IMAGE"
wait_for_status "http://127.0.0.1:$PORT/health" 120
grep -q '"renderer":"pillow"' "$BODY_FILE" || fail "/health does not name the slide renderer: $(head -c 200 "$BODY_FILE")"
grep -q '"verify_available":true' "$BODY_FILE" || fail "/health says the review cannot run: $(head -c 200 "$BODY_FILE")"
ok "/health: slides drawn by the service, review available"
docker run --rm --entrypoint sh "$IMAGE" -c 'command -v soffice || ls /usr/lib/libreoffice' >/dev/null 2>&1 \
  && fail "LibreOffice is in the image"
ok "no LibreOffice in the image"

code=$(MAX_TIME=120 status_of -X POST -H "Content-Type: application/json" \
  --data '{"plan":{"title":"Release smoke test","slides":[{"title":"One","bullets":["a","b"]}]},"images":true}' \
  "http://127.0.0.1:$PORT/render")
[ "$code" = "200" ] || fail "/render answered $code: $(head -c 200 "$BODY_FILE")"
grep -q '"pptx_base64":"UEsDB' "$BODY_FILE" || fail "/render returned no .pptx"
grep -q '"thumb":"data:image/png;base64,' "$BODY_FILE" || fail "no thumbnail"
grep -q '"images":\["data:image/jpeg;base64,' "$BODY_FILE" || fail "no review images"
ok "renders a deck, its thumbnail and its review images"

code=$(MAX_TIME=120 status_of -X POST -H "Content-Type: application/json" \
  --data '{"plan":{"title":"Release smoke test","blocks":[{"type":"paragraph","text":"One."}]}}' \
  "http://127.0.0.1:$PORT/render/docx")
[ "$code" = "200" ] || fail "/render/docx answered $code: $(head -c 200 "$BODY_FILE")"
grep -q '"docx_base64":"UEsDB' "$BODY_FILE" || fail "/render/docx returned no .docx"
ok "renders a document (the app draws its thumbnail)"
code=$(MAX_TIME=120 status_of -X POST -H "Content-Type: application/json" \
  --data '{"plan":{"sheets":[{"name":"S","headers":["a","b","sum"],"rows":[[2,3,{"formula":"A2+B2","value":5}]]}]}}' \
  "http://127.0.0.1:$PORT/render/xlsx")
[ "$code" = "200" ] || fail "/render/xlsx answered $code: $(head -c 200 "$BODY_FILE")"
grep -q '"xlsx_base64":"UEsDB' "$BODY_FILE" || fail "/render/xlsx returned no .xlsx"
# The value the app computed must be stored beside the formula, for viewers
# that do not calculate: read it back with the image's own openpyxl.
cached=$(docker run --rm -i --entrypoint python "$IMAGE" -c \
  "import sys,json,base64,io,openpyxl; d=json.load(sys.stdin); wb=openpyxl.load_workbook(io.BytesIO(base64.b64decode(d['xlsx_base64'])), data_only=True); print(wb['S']['C2'].value)" \
  <"$BODY_FILE") || fail "could not read the workbook back"
[ "$cached" = "5" ] || fail "=A2+B2 holds '$cached', not the 5 it was sent with"
ok "renders a workbook, with =A2+B2 stored as 5"

# The slide drawing itself: charts drawn, overflow visible, decks fitted,
# workbook values stored (docgen-service/selftest.py compares pixels).
docker run --rm --entrypoint python "$IMAGE" selftest.py || fail "the service's self-test: see above"
ok "self-test: slides, charts, overflow, fitting and workbook values"

# Diagrams are rasterised by resvg, which does not use fontconfig's aliases:
# without the font flags in raster.py every label was dropped while the shapes
# drew, so "a picture came back" proves nothing. Render a drawing with its
# label and without, as the app's diagrams name their font, and require a
# difference; and a reference to a file must not reach resvg.
docker run --rm --entrypoint python "$IMAGE" -c '
import io, re, sys
from PIL import Image, ImageChops
from raster import svg_png, _local_refs_only
svg = ("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"400\" height=\"120\" viewBox=\"0 0 400 120\">"
       "<rect width=\"400\" height=\"120\" fill=\"#ffffff\"/>"
       "<text x=\"20\" y=\"70\" font-family=\"Segoe UI, Arial, sans-serif\" font-size=\"36\" fill=\"#0F172A\">Revenue 2026</text></svg>")
bare = re.sub(r"<text\b.*?</text>", "", svg, flags=re.S)
a = Image.open(io.BytesIO(svg_png(svg, 400, 120))).convert("L")
b = Image.open(io.BytesIO(svg_png(bare, 400, 120))).convert("L")
diff = sum(1 for v in ImageChops.difference(a, b).get_flattened_data() if v > 60)
if diff < 300: sys.exit(f"label not drawn ({diff} pixels differ)")
leak = _local_refs_only("<svg><image href=\"file:///etc/passwd\"/><image xlink:href=\"/app/app.py\"/><use href=\"#a\"/></svg>")
if "passwd" in leak or "app.py" in leak or "href=\"#a\"" not in leak: sys.exit("references not filtered: " + leak)
' || fail "diagram rasterising: see above"
ok "draws a diagram's label in the fallback font, and drops references to files"
echo "PASSED"
