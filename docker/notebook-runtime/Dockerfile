# Server-side notebook kernel image for the AgentSwarms Developer workspace.
#
# Runs Jupyter Kernel Gateway (websocket mode) with one IPython kernel per
# container for interactive sessions, a headless batch runner for jobs, or a
# user-authored FastMCP server for MCP Builder (NB_MODE=mcp).
# Ships the real agentic frameworks and an `agentswarms` helper that brokers
# model/KB calls back to the platform (no provider keys ever live in here).
#
# Built to run under the Tier-A hardening in docs/DEVELOPER_WORKSPACE_RUNTIME.md:
# non-root (uid 1000), read-only root filesystem (writable paths are mounted
# tmpfs/emptyDir at /home/runner/work, /home/runner/.local, /tmp), all caps
# dropped. Runtime `pip install` works because PIP_USER targets the writable
# ~/.local mount, and what it installs imports without a restart because the
# entrypoint creates the user site before any interpreter starts.
# The base is pinned by digest (R406, VA-25). The bare tag had frozen on
# whatever this host first pulled, two months old, with nothing to say so.
# Dependabot proposes the next digest weekly, and the image-scan workflow
# reads what it brings.
FROM python:3.12-slim@sha256:aa943ce411423c7582288f18707ff66eddcbaeb510502d747a72aeb34f30d159

RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential ca-certificates libgomp1 \
    && rm -rf /var/lib/apt/lists/*

RUN useradd -m -u 1000 -s /bin/bash runner

WORKDIR /opt/agentswarms
# The base's pip is 25.0.1, with six advisories fixed in the 26 releases
# (grype, R406). Upgraded first, so the requirements install runs on it, and so
# does every `pip install` a notebook runs.
RUN pip install --no-cache-dir --upgrade "pip>=26.2"
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
# The GPU candidate (R537), without the multi-GPU library it would pull in:
# requirements-nodeps.txt says why.
COPY requirements-nodeps.txt .
RUN pip install --no-cache-dir --no-deps -r requirements-nodeps.txt \
    && python -c "import xgboost; assert xgboost.build_info()['USE_CUDA']; print('xgboost', xgboost.__version__, 'CUDA', xgboost.build_info().get('CUDA_VERSION'))"
# Charts, polars and Streamlit for notebooks, in a layer of their own: adding
# them did not download the 2.5 GB above again. --uploaded-prior-to holds what
# they bring in to the same two-week age as the pins (move it with them).
COPY requirements-notebook.txt .
RUN pip install --no-cache-dir --uploaded-prior-to=2026-12-02T00:00:00Z -r requirements-notebook.txt \
    && python -c "import matplotlib, seaborn, altair, plotly, polars, streamlit; print('notebook libraries', matplotlib.__version__, seaborn.__version__, altair.__version__, plotly.__version__, polars.__version__, streamlit.__version__)"
# matplotlib's font list, built once here rather than at every kernel's first
# figure (several seconds); the entrypoint copies it into the session's
# writable config directory, which is where matplotlib looks.
RUN MPLCONFIGDIR=/opt/agentswarms/mplconfig python -c "import matplotlib.font_manager" \
    && chmod -R a+rX /opt/agentswarms/mplconfig

# DuckDB extensions for lakehouse pipeline nodes, installed at build time into
# a read-only directory the generated code prefers. Without this every run
# with a lakehouse node downloaded them through the egress proxy first — slow,
# and impossible without .duckdb.org on the allow-list. The directory is
# world-readable; LOAD needs nothing more.
RUN python -c "import duckdb; c = duckdb.connect(config={'extension_directory': '/opt/agentswarms/duckdb-ext'}); c.execute('INSTALL ducklake; INSTALL postgres; INSTALL httpfs;'); print('baked', [r[0] for r in c.execute(\"SELECT extension_name FROM duckdb_extensions() WHERE installed\").fetchall()])" \
    && chmod -R a+rX /opt/agentswarms/duckdb-ext

COPY agentswarms_helper.py /opt/agentswarms/agentswarms.py
COPY batch_runner.py /opt/agentswarms/batch_runner.py
COPY mcp_runner.py /opt/agentswarms/mcp_runner.py
COPY score_server.py /opt/agentswarms/score_server.py
COPY bootstrap.py /opt/agentswarms/bootstrap.py
COPY agentswarms_display.py /opt/agentswarms/agentswarms_display.py
COPY agentswarms_streamlit.py /opt/agentswarms/agentswarms_streamlit.py
COPY ipython_kernel_config.py /usr/local/etc/ipython/ipython_kernel_config.py
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

# `import agentswarms` resolves to our helper; runtime pip installs go to the
# writable per-session ~/.local so the root fs can stay read-only.
#
# NVIDIA_DRIVER_CAPABILITIES: what the NVIDIA runtime mounts into a sandbox
# that WAS given a GPU: the CUDA driver (compute) and nvidia-smi (utility),
# which the trainer reads to say what it saw (R537). NVIDIA_VISIBLE_DEVICES is
# deliberately NOT set. CUDA base images set it to "all", and on a node whose
# default runtime is NVIDIA's that hands every GPU on the node to any
# container from the image, whether or not it asked for one. Here only the
# device plugin, or Docker's own GPU request, decides which GPUs a sandbox gets.
#
# MPLCONFIGDIR: matplotlib's config and font cache, in the writable ~/.local;
# its default, ~/.config, is on the read-only root. PLOTLY_RENDERER: a plotly
# figure goes to the page as its JSON, which the page draws; the default would
# send HTML whose scripts the page does not run. STREAMLIT_*: a cell's `st.*`
# runs in the kernel, never as a server, and reports nothing home.
ENV NVIDIA_DRIVER_CAPABILITIES=compute,utility \
    MPLCONFIGDIR=/home/runner/.local/matplotlib \
    PLOTLY_RENDERER=plotly_mimetype \
    STREAMLIT_BROWSER_GATHER_USAGE_STATS=false \
    STREAMLIT_LOGGER_LEVEL=error \
    PYTHONPATH=/opt/agentswarms \
    PYTHONUNBUFFERED=1 \
    PIP_USER=1 \
    PIP_NO_CACHE_DIR=1 \
    PATH=/home/runner/.local/bin:/usr/local/bin:/usr/bin:/bin \
    KG_IP=0.0.0.0 \
    KG_PORT=8888

USER runner
# The working directory is a writable mount; nothing else on the fs is writable.
WORKDIR /home/runner/work
EXPOSE 8888
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
