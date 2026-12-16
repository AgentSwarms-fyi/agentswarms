#!/usr/bin/env bash
# Interactive sessions run Jupyter Kernel Gateway (one kernel, websocket mode);
# batch jobs run the headless runner which executes the notebook and posts its
# result back to the platform; mcp serves a user-authored FastMCP server; score
# holds one trained model in memory and answers predictions over HTTP.
set -euo pipefail

# The ECS backend (R477) starts the task with a one-time nonce instead of its
# secrets, which RunTask would have written to CloudTrail. Trade it for the
# environment before anything else runs; no environment, no sandbox.
if [ -n "${NB_BOOTSTRAP_URL:-}" ]; then
  boot="$(python -I /opt/agentswarms/bootstrap.py)" || exit 1
  eval "$boot"
  unset boot NB_BOOTSTRAP_NONCE NB_BOOTSTRAP_URL
fi

# What a sandbox pip-installs goes to the user site (PIP_USER=1), under
# ~/.local, which is mounted empty: a tmpfs on Docker, an emptyDir on
# Kubernetes, a task volume on ECS. Python puts the user site on sys.path only
# if it exists when the interpreter starts, so a kernel's `!pip install x`
# followed by `import x` failed until a restart (found from the UI on 8080).
# Made here, before any interpreter starts, every mode sees what pip adds
# later. Best effort: a mount it cannot write fails the install itself, with
# pip's own message. -P keeps the working directory off the import path.
user_site="$(python -P -c 'import site; print(site.getusersitepackages())' 2>/dev/null)" \
  && [ -n "$user_site" ] && mkdir -p "$user_site" 2>/dev/null || true
unset user_site

# matplotlib's font list, built into the image, put where matplotlib looks
# (MPLCONFIGDIR, under the writable ~/.local), so a session's first figure
# does not spend seconds scanning fonts. Best effort, like the user site.
if [ -n "${MPLCONFIGDIR:-}" ] && [ -d /opt/agentswarms/mplconfig ]; then
  mkdir -p "$MPLCONFIGDIR" 2>/dev/null \
    && cp /opt/agentswarms/mplconfig/fontlist-*.json "$MPLCONFIGDIR"/ 2>/dev/null || true
fi

if [ "${NB_MODE:-interactive}" = "batch" ]; then
  exec python /opt/agentswarms/batch_runner.py
fi

# MCP Builder: one user-authored FastMCP server, served over Streamable HTTP.
if [ "${NB_MODE:-interactive}" = "mcp" ]; then
  exec python /opt/agentswarms/mcp_runner.py
fi

# Warm inference: one trained model held in memory, scored over HTTP.
if [ "${NB_MODE:-interactive}" = "score" ]; then
  exec python /opt/agentswarms/score_server.py
fi

exec jupyter kernelgateway \
  --KernelGatewayApp.ip="${KG_IP:-0.0.0.0}" \
  --KernelGatewayApp.port="${KG_PORT:-8888}" \
  --KernelGatewayApp.allow_origin='*' \
  --KernelGatewayApp.api='kernel_gateway.jupyter_websocket' \
  --KernelGatewayApp.max_kernels=1
