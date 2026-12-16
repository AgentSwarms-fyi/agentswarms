"""Shrink the rendered diagrams to a 256-colour palette (about 70% smaller).

    python -I deploy/aws/diagrams/shrink.py

The drawings are flat icons and text, so a palette loses nothing a reader
sees. Needs Pillow; render.sh runs it when Pillow is installed.
"""
import glob
import os

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "..", "public", "docs-shots", "aws")

for path in sorted(glob.glob(os.path.join(OUT, "aws-*.png"))):
    before = os.path.getsize(path)
    image = Image.open(path)
    if image.mode == "P":
        continue  # already shrunk
    image = image.convert("RGB").quantize(
        colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE
    )
    image.save(path, "PNG", optimize=True)
    print(f"{os.path.basename(path)}: {before // 1024} KB -> {os.path.getsize(path) // 1024} KB")
