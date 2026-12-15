# AgentSwarms doc-gen service: python-pptx, python-docx and openpyxl renderers,
# and a Pillow drawing of each deck's slides for its thumbnail and review.
# Optional, self-hosted (Node/Docker deploys only) — the app falls back to the
# in-browser pptxgenjs generator when this service isn't configured.
# The base is pinned by digest (R406, VA-25). The bare tag had frozen on
# whatever this host first pulled, two months old, with nothing to say so.
# Dependabot proposes the next digest weekly, and the image-scan workflow
# reads what it brings.
FROM python:3.12-slim@sha256:aa943ce411423c7582288f18707ff66eddcbaeb510502d747a72aeb34f30d159

# resvg draws diagram SVGs (Apache-2.0 OR MIT); the fonts are what slides,
# diagrams and thumbnails are drawn with: Liberation (SIL OFL 1.1, Arial's
# metrics) and DejaVu (Bitstream Vera licence). Every tool here is under a
# permissive licence. LibreOffice (MPL-2.0) drew the slides and recalculated
# workbooks until 2026-12-15; slides.py draws the slides now, and the app
# computes workbook values (src/lib/docGen/xlsxValues.ts). Earlier swaps:
# CairoSVG (LGPL-3.0) for resvg, poppler (GPL-2.0) for pypdfium2.
RUN apt-get update && apt-get install -y --no-install-recommends \
      resvg fonts-dejavu-core fonts-liberation fontconfig \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
# The base's pip is 25.0.1, with six advisories fixed in the 26 releases
# (grype, R406). Upgraded first, so the requirements install runs on it.
RUN pip install --no-cache-dir --upgrade "pip>=26.2"
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .

# Drop root (R469). Until then every render ran as root on documents built
# from user content. The service writes only temporary directories (resvg's,
# per diagram), and HOME=/tmp covers anything a library writes there. Numeric, so
# Kubernetes can enforce runAsNonRoot on it (a user NAME cannot be checked, and
# the pod would stop at CreateContainerConfigError; R470).
RUN groupadd --system --gid 10001 docgen \
 && useradd --system --uid 10001 --gid 10001 --no-create-home --home-dir /tmp --shell /usr/sbin/nologin docgen
USER 10001:10001

EXPOSE 8099
# A writable HOME for any library that keeps a cache there (fontconfig's).
ENV HOME=/tmp
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8099", "--workers", "2"]
