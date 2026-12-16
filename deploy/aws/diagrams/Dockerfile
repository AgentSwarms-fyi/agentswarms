# Renders the AWS architecture diagrams (architecture.py beside this file).
# Local tooling only: nothing here ships. diagrams 0.25.1 (MIT, 2025-11-22)
# bundles the AWS Architecture Icons; Graphviz lays the drawings out.
FROM python:3.12-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends graphviz fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*
# --no-deps: diagrams' metadata also asks for pre-commit, a developer tool its
# code never imports. Every version pinned.
RUN pip install --no-cache-dir --no-deps \
      diagrams==0.25.1 graphviz==0.20.3 jinja2==3.1.6 markupsafe==3.0.4
WORKDIR /work
