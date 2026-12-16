#!/usr/bin/env bash
# Draws the AWS architecture diagrams into public/docs-shots/aws/.
#
#   bash deploy/aws/diagrams/render.sh
#
# Builds a small image (Graphviz and the diagrams library) and runs
# architecture.py in it, so nothing is installed on this machine.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
docker build -q -t agentswarms-diagrams:local "$HERE" >/dev/null
# Git Bash would rewrite the container paths; MSYS_NO_PATHCONV leaves them be,
# and Docker on Windows takes the checkout as C:/..., not /c/....
MOUNT=$ROOT
if command -v cygpath >/dev/null 2>&1; then MOUNT=$(cygpath -m "$ROOT"); fi
MSYS_NO_PATHCONV=1 docker run --rm -v "$MOUNT:/work" -w /work agentswarms-diagrams:local \
  python deploy/aws/diagrams/architecture.py
# A 256-colour palette makes them about 70% smaller; it needs Pillow here.
if python -I -c "import PIL" 2>/dev/null; then
  python -I "$HERE/shrink.py"
else
  echo "Pillow is not installed: the diagrams are full-colour PNGs (pip install pillow, then run shrink.py)"
fi
