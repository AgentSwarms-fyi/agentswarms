# Developer Workspace — Server-Side Python Runtime

> **Status: Phase 1 implemented (pending end-to-end validation on a Docker/K8s
> host); phases 2–4 pending.** This document is the implementation, security,
> and deployment plan for the real, server-side Python runtime that lets
> notebooks `pip install` and run actual frameworks (LangChain, LlamaIndex,
> LangGraph, …).
>
> **The in-browser Pyodide "Lite" runtime this plan was written alongside has
> since been REMOVED** — it could never import a real LangChain — so server
> kernels are not one of two modes any more, they are the only one. Passages
> below that describe a Lite/Server switch describe a plan that was overtaken;
> they are marked where they appear rather than deleted, because the reasoning
> they carry is still why the runtime is shaped the way it is.
>
> **What's built (Phase 1):** migration + settings/grants (`notebook_runtime_*`),
> session-token minting, the pluggable orchestrator (`docker`/`k8s`/`e2b` under
> `src/utils/notebookRuntime/`), the control-plane routes
> (`/api/notebook/runtime[/result|/source|/reap]`), session-token acceptance in
> `/api/python-chat|kb`, the kernel image (`docker/notebook-runtime/`), the
> websocket gateway (`services/notebook-gateway/`), the egress proxy in the
> main `docker-compose.yml`, the Kubernetes
> (`deploy/k8s/notebooks/`) topology, and the editor's runtime session UI. The feature is **off by
> default** (`server_runtime_enabled=false` + no signing secret).
>
> **Not yet validated:** the container/websocket/K8s paths need a Docker or K8s
> host to exercise — run the §13 test suite there. **Phases 2–4** (hardening
> pass, K8s polish, E2B) remain per §11.

---

## 1. Goals & non-goals

**Goals**

- Run **real CPython** on the server with `pip install <anything>` and real network access, so the actual framework packages work.
- **Self-hosted, on-prem** — no external SaaS or per-sandbox billing required; code and data never leave the operator's infrastructure.
- Runs on **Windows and Linux hosts** (Docker Desktop/WSL2 on Windows; Docker or Kubernetes on Linux).
- **Secure by default** for the platform's real threat model (authenticated, IAM-governed enterprise users — see §2).
- **Scalable** from a single laptop to a Kubernetes cluster with the _same_ container image.
- Fully **governed**: model/KB calls from a server kernel still respect IAM model rules and budgets and land in Traces, exactly like `agentswarms.chat()` does today.
- **Pluggable** backend (`docker` | `k8s` | `e2b`) so operators can upgrade isolation without an app rewrite.

**Non-goals (initially)**

- GPU scheduling inside kernels (design leaves room; not in phase 1–3).
- Running genuinely _untrusted, anonymous, public_ code (that's the microVM/E2B tier; see §5.6).
- ~~Replacing Pyodide. The browser "Lite" runtime stays for the zero-setup teaching samples.~~
  **Overtaken:** Pyodide was removed. There is no browser runtime; a notebook
  without the server runtime shows a panel asking an admin to enable it.

---

## 2. Threat model

The people writing notebooks here are **authenticated enterprise users**, provisioned and governed by [IAM](./IAM.md) — not anonymous internet visitors. So the realistic risks, in priority order:

1. **Egress / SSRF & data exfiltration** — a notebook reaching the cloud metadata endpoint (`169.254.169.254`), internal services, the database, or exfiltrating secrets. **This is the #1 risk and the main thing hardening must stop.**
2. **Credential theft** — a notebook reading provider API keys or the Supabase service-role key out of its environment.
3. **Resource abuse** — fork bombs, memory hogs, infinite loops, disk fill (noisy-neighbour / DoS).
4. **Cross-tenant access** — user A reading user B's files, processes, or attaching to their kernel. Until R466 the Docker backend left this open: any sandbox could open another's kernel over the shared network. Every sandbox's port now requires its own token ([Who may use a sandbox's port](#who-may-use-a-sandboxs-port)).
5. **Host/kernel escape** — breaking out of the container to the host. Lowest likelihood given #1–#4 are closed and users are semi-trusted; mitigated further by optional gVisor/microVM tiers (§5.6).

Hardened shared-kernel containers (§5) close #1–#4 well; #5 is defense-in-depth via RuntimeClass/microVM on Linux prod.

---

## 3. Architecture

```mermaid
flowchart LR
  Browser[["Notebook editor (browser)"]]
  App["Web app (Node/vinxi)\nsession CRUD · token mint · /api/python-chat · /api/python-kb"]
  Orch["Runtime orchestrator\n(Docker API / K8s API)"]
  GW["Runtime gateway\n(auth'd websocket proxy)"]
  Kernel["Per-session kernel pod\nJupyter Kernel Gateway + frameworks\n(hardened, non-root)"]
  Egress["Egress proxy\n(allowlist + audit)"]
  Supa[("Supabase\nnotebooks · sessions · IAM · traces")]

  Browser -- "HTTP: create/status/stop session" --> App
  App -- "launch/destroy" --> Orch
  Orch -- "creates" --> Kernel
  Browser -- "WebSocket: run cell / stream stdout\n(session token)" --> GW
  GW -- "proxy ws" --> Kernel
  Kernel -- "model/KB calls via session token" --> App
  Kernel -- "pip / LLM APIs (only via)" --> Egress
  App --> Supa
```

**Cell-run sequence**

```mermaid
sequenceDiagram
  participant U as Browser
  participant A as Web app
  participant O as Orchestrator
  participant G as Gateway
  participant K as Kernel pod
  U->>A: POST /api/notebook/runtime (start, notebookId)
  A->>A: check IAM (may user use server runtime?) + quota
  A->>O: create session container/pod (image, limits, egress class)
  O-->>A: container ref + internal URL
  A-->>U: { sessionId, gatewayUrl, sessionToken (short TTL) }
  U->>G: WS connect (sessionToken)
  G->>A: validate token → user, sessionId
  G->>K: proxy WS to kernel
  U->>G: run cell (code)
  G->>K: execute_request
  K-->>G: stream stdout/result/errors
  G-->>U: stream
  K->>A: (if code calls agentswarms.chat) POST /api/python-chat (sessionToken)
  A->>A: resolve provider key server-side, enforce IAM+budget, log trace
  A-->>K: reply text
```

Key property: **provider API keys and the service-role key never enter the sandbox.** Model/KB calls are brokered by the web app using the same server-side credential resolution as `/api/python-chat` today; the kernel only holds a short-lived, session-scoped capability token.

---

## 4. Components

### 4.1 Per-session kernel image (`agentswarms/notebook-runtime`)

- Base: `python:3.12-slim` (or `jupyter/base-notebook`).
- Runs **[Jupyter Kernel Gateway](https://jupyter-kernel-gateway.readthedocs.io/) in websocket mode** — a battle-tested server that exposes one IPython kernel over HTTP/WebSocket. This is the "robust, headache-free" choice: we don't hand-roll a kernel protocol.
- Pre-installs the common heavy frameworks (`langchain`, `langchain-openai`, `langgraph`, `llama-index`, `pydantic`, `httpx`, `pandas`, `numpy`) so the frequent case needs no install and is deterministic. Additional `pip install`s work at runtime through the egress proxy.
- Pre-installs the data and chart libraries a notebook offers, in a layer of their own after the frameworks (`requirements-notebook.txt`): `matplotlib`, `seaborn`, `altair`, `plotly`, `polars` and `streamlit`, beside `duckdb`, `pyarrow`, `scikit-learn`, `scipy` and `statsmodels` from `requirements.txt`. They are installed with pip's `--uploaded-prior-to`, so what they pull in is held to the same two-week age as their pins. A new library goes in that file; moving the date moves it for all of them.
- Starts every interactive kernel with `ipython_kernel_config.py`, read from IPython's system directory (`/usr/local/etc/ipython`):
  - it loads `agentswarms_display`, which shows a pandas or polars frame or series as table data (`application/vnd.agentswarms.table+json`): typed columns, the first 1,000 rows and the row count, values made safe for JavaScript (NaN and NaT empty, integers past 2^53 as text);
  - it draws matplotlib (and seaborn) figures inline as PNGs at twice the pixel density, sized to half.
- Runs a Python cell that calls `st.*` (in a notebook that picks Streamlit) as a Streamlit script through `agentswarms_streamlit.run`, Streamlit's in-process runner (`streamlit.testing.v1.AppTest`): no server, no port. The script reads the kernel's namespace and writes back what it sets; one runner per cell keeps its widgets' values, and the page sends a changed widget as `widgets={id: value}`. What it drew is one display, `application/vnd.agentswarms.streamlit+json`: an element tree with charts' Arrow datasets inlined into their Vega-Lite specs, plotly figures as JSON and images as base64 from Streamlit's in-memory media store. `STREAMLIT_LOGGER_LEVEL=error` keeps its bare-mode warnings out of cells.
- Sets `PLOTLY_RENDERER=plotly_mimetype`, so a plotly figure leaves the kernel as its JSON rather than HTML with scripts, and `MPLCONFIGDIR` under the writable `~/.local`. matplotlib's font list is built into the image and copied there by the entrypoint, so the first figure does not wait for a font scan.
- Ships the `agentswarms` Python helper: the notebook's data (`lake.sql`, `lake.table`, `lake.tables`, `lake.write`, `connection(name).sql` and `.write`, `connections`, and `sql`, which SQL cells run as; see docs/SANDBOX_LAKEHOUSE_ACCESS.md, Notebooks), `install` for the Libraries cell's packages, `chat`, `kb_search`, `list_knowledge_bases`, `format_context`, plus the framework adapters `chat_model`, `llama_llm`, `kb_retriever`, and the experiment client `start_run` / `Run.log_param(s)` / `log_metric(s)` / `finish`) pointed at the **in-cluster app URL** and authenticating with the injected session token. `chat_model()` returns a real LangChain `BaseChatModel` and supports **tool-calling** via `bind_tools([...])`, so LangGraph's `create_react_agent` / `ToolNode` work — the model's `tool_calls` are brokered through `/api/python-chat` and stay governed. Because the helper is baked into the image (`COPY agentswarms_helper.py → agentswarms.py`), **rebuild `agentswarms/notebook-runtime:latest` whenever the helper changes** for running deployments to pick it up.
- Non-root user baked in; no build tools that require root at runtime.

**Four modes, selected by `NB_MODE`** (see `docker/notebook-runtime/entrypoint.sh`):

| `NB_MODE`               | Session `kind` | Process                             | Used by                                          |
| ----------------------- | -------------- | ----------------------------------- | ------------------------------------------------ |
| `interactive` (default) | `interactive`  | Jupyter Kernel Gateway, one kernel  | Notebook cells over the websocket gateway        |
| `batch`                 | `batch`        | `batch_runner.py`, runs and exits   | Scheduled jobs, notebooks published as an API    |
| `mcp`                   | `service`      | `mcp_runner.py`, serves `:8888/mcp` | **MCP Builder** — a user-authored FastMCP server |
| `score`                 | `service`      | `score_server.py`, a warm scorer    | ML deployments holding a fitted model resident   |

The `service` kind is the only long-lived one. It differs from an interactive kernel in exactly two
places — the readiness probe (its own `/mcp` path rather than Jupyter's `/api`, and any status
below 500 counts, because a conformant MCP endpoint answers a bare GET with 405/406) and a bounded
`on-failure` restart policy when the app is marked _keep warm_. Every hardening flag in §5 is
identical; if a future change needs a third difference, that is a signal to re-examine it rather
than widen the sandbox.

`mcp_runner.py` also fetches its bundle — source, extra requirements and resolved secret
environment — from `/api/notebook/runtime/source` using the session token, rather than receiving
any of it as container environment. A response body is not visible to `docker inspect` or in a pod
spec, so bound secrets exist only in the sandbox process's memory (§5.5).

### 4.2 Orchestrator (pluggable)

Interface (`NotebookOrchestrator`): `create(session) → {ref, url}`, `stop(ref)`, `status(ref)`, `list()`.

- **`DockerOrchestrator`** (dev / single host): talks to the Docker Engine API. The web app does **not** get raw `docker.sock`; instead a minimal **socket-proxy** (socket-proxy, MIT) allows only the paths and methods the orchestrator uses (`deploy/docker-proxy/rules.env`: create, start, stop, restart, remove, inspect, logs and stats of containers; image and network reads) and refuses host bind mounts — least privilege.
- **`K8sOrchestrator`** (enterprise): creates a **Pod/Job per session** via the K8s API using the app's own `ServiceAccount`, with RBAC scoped to the sandbox namespace (pods, pod logs and Jobs only). The namespace is `NOTEBOOK_K8S_NAMESPACE`, then the app pod's own namespace, then `agentswarms-notebooks`; the admin preflight resolves it the same way and warns when it is unset. This is cleaner and safer than the Docker socket.
- **`EcsOrchestrator`** (AWS, `NOTEBOOK_RUNTIME_BACKEND=ecs`): one Amazon ECS task on **Fargate** per session, so each sandbox is its own Firecracker microVM. It is the backend for ECS and for VMs behind a load balancer on AWS, where the app's hosts may be shared and a task on a shared EC2 host can read its neighbours' credentials. No SDK: `RunTask`, `DescribeTasks`, `StopTask` and Logs `GetLogEvents`, signed with SigV4 under the app's own role. `deploy/aws` registers the task definition: the image, a read-only root, no task role, and subnets that route only to the egress proxy, the app and the VPC endpoints. RunTask cannot change the image, so the runtime settings' image is not used on this backend. Fargate has no GPUs: GPU training needs the Kubernetes backend.
  - **Secrets are not in the task's request.** `RunTask`'s request is recorded in CloudTrail and returned by `DescribeTasks`. The task gets only a one-time nonce. On start, `bootstrap.py` trades it at `/api/notebook/runtime/bootstrap` for the sandbox's environment, which the app keeps sealed in the session row until then and deletes as it hands it over. A nonce read later from CloudTrail opens nothing, and a large batch input stays under RunTask's 8 KB override limit.
- **`E2BOrchestrator`** (optional): for teams that want managed Firecracker microVMs; same interface, points at E2B.

### 4.3 Runtime gateway

A small stateless service (Node or Python) that: authenticates the **session token**, verifies the caller owns that session, and proxies the WebSocket to the correct kernel pod (cluster-internal DNS). Keeps live-kernel websockets out of the vinxi app and scales independently. On single-host Docker it's a tiny container; on K8s it's a Deployment behind the ingress.

**What it passes to the page** (`services/notebook-gateway/output.mjs`). The browser speaks a small protocol: it sends `{type: "run", id, code}` and receives `stream`, `display`, `clear`, `error` and `done` for that id. A `display` carries the representations of one displayed value, chosen from what the kernel sent:

| Passed on, richest first                                                                                                         | Left out                                                                |
| -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| a Streamlit cell's tree, table data, Vega-Lite (v4–v6), plotly JSON, PNG, JPEG, SVG, HTML, Markdown, plain text (no ANSI colour) | JavaScript, widget models, LaTeX and anything else the page cannot draw |

- One representation over 4 MB, or one that would take the cell past 16 MB in all, is left out, and the `display` says which and why. Plain text is always kept, shortened past 64 KB.
- `update_display_data` (a handle's `update()`) arrives as a `display` with `update: true` and the display id, and the page redraws that output in place. `clear_output` arrives as `clear`, with `wait` when the cell asked to clear only once something replaces it.

The page draws each `display` from its data, never by running script from the kernel (`src/components/notebooks/CellOutput.tsx`): tables natively, Vega-Lite with vega-embed in its CSP-safe mode (an expression interpreter in place of `eval`), plotly with plotly.js, images as images (an SVG too, so its scripts never run), and HTML in a frame with every sandbox permission withheld. A renderer that fails falls back to the next representation, with a line saying why.

### 4.4 Egress proxy

The kernel pods have **no direct internet route**. Their only egress is an **HTTP/HTTPS forward proxy** the platform runs, which enforces a domain **allowlist** (PyPI + configured LLM endpoints + the app's own API) and **audits** every outbound request. Portable across Docker and K8s. On K8s, additionally enforce a `NetworkPolicy` (default-deny egress, allow only the proxy + DNS) so the proxy can't be bypassed.

> **On Kubernetes that NetworkPolicy is the boundary, not a second opinion.**
> The kernel's `NO_PROXY` includes `.svc` and `.cluster.local`, because a kernel
> has to reach the app's own API without looping through the proxy. That means
> the proxy is bypassed for **every in-cluster address** — which is fine, and
> only fine, because the shipped `NetworkPolicy` in `deploy/k8s/notebooks/`
> permits egress to exactly three things: DNS, the egress proxy on 3128, and the
> app namespace on 8080. Nothing else in the cluster is reachable.
>
> `NetworkPolicy` is enforced by the CNI, not by Kubernetes itself, and several
> common setups do not enforce it — Docker Desktop's default and plain flannel
> among them. On such a cluster the manifest applies cleanly, reports no error,
> and does nothing, and kernels can then reach any in-cluster service directly:
> the Supabase gateway, Postgres, the lakehouse catalog. Use a CNI that enforces
> policy (Calico, Cilium, GKE Dataplane V2, AKS with Azure or Calico policy, EKS
> with VPC CNI policy enabled) and confirm it does — an unenforced policy is the
> failure mode that looks exactly like a working one.
>
> Docker Compose does not have this gap: kernels sit on an `internal` network
> with no gateway, so there is no route to bypass in the first place.

---

## 5. Isolation & hardening (concrete spec)

### 5.1 Container runtime flags (Docker profile)

```
--user 65534:65534            # non-root (or a baked 'runner' uid)
--read-only                   # read-only root filesystem
--tmpfs /home/runner/work:rw,size=512m,noexec? (exec needed for venvs → omit noexec on workdir)
--cap-drop=ALL                # no Linux capabilities
--security-opt=no-new-privileges
# seccomp: NOT applied on the Docker path today — the profile in §11 phase 2
# is still pending. Kubernetes already gets seccompProfile: RuntimeDefault.
--pids-limit=256              # stop fork bombs
--memory=2g --memory-swap=2g  # hard memory ceiling, no swap
--cpus=1.0                    # CPU quota
--network=nb-egress           # isolated bridge; DNS→proxy only (no host, no other pods)
# NO host bind mounts, NO docker.sock, NO --privileged
```

### 5.2 Kubernetes profile (`securityContext` + policy)

- `runAsNonRoot: true`, `readOnlyRootFilesystem: true`, `allowPrivilegeEscalation: false`, `capabilities.drop: [ALL]`, `seccompProfile.type: RuntimeDefault`.
- `resources.limits` (cpu/memory/ephemeral-storage) + `activeDeadlineSeconds` on the Job (hard wall-clock cap).
- `NetworkPolicy`: default-deny ingress+egress; allow egress only to the egress-proxy Service and kube-dns; allow ingress only from the runtime gateway. **Requires a policy-enforcing CNI** — see the note in §Egress above; without one this manifest is inert and the kernels' `NO_PROXY` leaves the whole cluster reachable.
- Dedicated namespace `agentswarms-notebooks` with a `ResourceQuota` and `LimitRange`.
- Optional `RuntimeClass: gvisor` (runsc) for user-space-kernel isolation on Linux — **zero app changes**, just a scheduling attribute.

### 5.3 Time & lifecycle limits

- **Per-cell timeout** (e.g. 120 s default, configurable): the gateway interrupts the kernel; a second miss kills the pod.
- **Session idle TTL** (e.g. 30 min): reaper destroys idle sessions.
- **Session max lifetime** (e.g. 8 h): hard cap regardless of activity.
- **Concurrency caps**: max sessions per user and per instance (protects the cluster).
- **MCP cold-start budget** (`COLD_START_MS`, 90 s — a source constant in `src/utils/mcpApps/service.server.ts`, not a setting or an env var): how long a Deploy or a
  scale-to-zero request waits for a published MCP server to start serving.
  Measured on an idle single-host profile with the image already pulled, a
  healthy start takes about 23 s from request to `ready` — the container itself
  appears at ~3 s and the rest is the Python process importing and binding. Any
  `pip install` of an app's declared extra packages happens **inside** this
  budget, so an app with heavy dependencies needs more of it. Raise it on slow
  or busy hosts; the start lease (`LEASE_TTL_MS`) is derived from it and must
  stay longer, or a second caller can steal the lease from a start that is
  still legitimately running.
  Exceeding the budget is reported as _still starting_, not as a crash — the
  two are distinguished, because a container that exited needs its traceback
  read while a slow one just needs another attempt.
- **MCP warm requests** (`SERVING_FOR_MS` and `TOUCH_EVERY_MS`, 30 s each —
  source constants in `src/utils/mcpApps/warmPath.ts`): a server process that
  saw an MCP sandbox serving within the last 30 s forwards to it without
  re-probing it, and writes its activity for the reaper at most every 30 s.
  Each process keeps its own record, so a cluster re-probes once per worker. A
  forward that fails clears the record, and the next request probes again and
  starts a fresh sandbox if the old one died. The owner's runtime grant and the
  runtime switch are still read on every request.

### 5.4 Filesystem

- Root FS read-only; the only writable path is the ephemeral work dir (lost on teardown — notebooks persist in Supabase, not on the kernel disk).
- No host mounts; no shared volumes between sessions.
- `pip install` writes to the user site under `~/.local`, a mount that starts
  empty in every sandbox: a tmpfs on Docker, an emptyDir on Kubernetes, a task
  volume on ECS. Python puts the user site on its import path only if the
  directory exists when the interpreter starts, so the image's entrypoint
  creates it before the kernel, batch runner, MCP runner or model scorer
  starts. That is what lets `!pip install x` and `import x` run in the same
  cell, with no kernel restart. A package that ships a `.pth` file (an
  editable install, say) still needs a restart for that file to be read; the
  batch and MCP runners read them for you after their own installs.

### 5.5 Secrets & governance (critical)

- The sandbox environment contains **no** provider API keys and **no** Supabase service-role key. Verified by an automated test (§13).
- Model/KB access is brokered: the kernel calls `/api/python-chat` / `/api/python-kb` with a **session token** (a short-TTL JWT signed by the platform, scoped to `{userId, sessionId, scope: notebook-runtime}`, refreshed by the gateway). The app resolves the real provider credentials server-side, enforces IAM model rules + budgets, and writes an `execution_traces` row — identical governance to the current Pyodide path.
- If a user wants to call an LLM _directly_ from the sandbox with their _own_ key, that's an explicit opt-in (they paste it into a cell); document that such keys then live in their session only.

### 5.6 Isolation tiers (operator choice)

| Tier            | Mechanism                                    | Host requirement                     | When                                              |
| --------------- | -------------------------------------------- | ------------------------------------ | ------------------------------------------------- |
| **A (default)** | Hardened container (§5.1/5.2) + egress proxy | Docker or K8s; **Windows or Linux**  | Standard enterprise, IAM-governed users           |
| **B**           | Tier A **+ gVisor RuntimeClass**             | Linux only                           | Stronger defense-in-depth, still self-hosted/free |
| **C**           | Firecracker microVM / E2B backend            | KVM/bare-metal Linux, or E2B account | Untrusted code or strict multi-tenant SaaS        |
| **C (AWS)**     | ECS backend: one Fargate microVM per sandbox | An AWS account (`deploy/aws`)        | AWS deployments on ECS or VMs                     |

---

## 6. Data model & migrations

New migration `supabase/migrations/<ts>_notebook_runtime.sql`:

- `notebook_runtime_sessions`
  - `id uuid pk`, `user_id uuid → auth.users`, `notebook_id uuid → user_python_notebooks (nullable for scratch)`, `backend text`, `container_ref text`, `status text check in ('queued','starting','ready','running','succeeded','stopping','stopped','error')` (default `'queued'`), `image text`, `cpu_limit`, `mem_limit_mb`, `started_at`, `last_active_at`, `stopped_at`, `error text`.
  - RLS: owner-only (`auth.uid() = user_id`), like `user_python_notebooks`.
- `notebook_runtime_settings` (single-row, admin-managed, mirrors the `iam_settings` pattern)
  - `server_runtime_enabled bool default false` (opt-in — the feature is off until an operator turns it on), `backend text default 'docker'`, `default_image text`, `max_sessions_per_user int`, `idle_ttl_minutes int`, `cell_timeout_seconds int`, `egress_allowlist text[]`, `pip_allowed bool default true`. `pip_allowed` is read by nothing: PyPI is always allowed by the egress proxy, and the page's switch for it was removed in R647. (A `pip_allowlist` column was designed and never built — see §11.)
  - RLS: SELECT authenticated; UPDATE superadmin only.
- Optionally extend IAM: a `notebook_runtime` capability grantable per user/group (reuse the model-rules/grants machinery) so admins can gate _who_ may start server kernels.
- Model calls continue to use `execution_traces` (no change).

Some operator defaults are also settable via env: `NOTEBOOK_RUNTIME_ENABLED`, `NOTEBOOK_RUNTIME_BACKEND` and `NOTEBOOK_RUNTIME_IMAGE`.

**Env takes precedence over the settings row, not the other way round** (`process.env.NOTEBOOK_RUNTIME_BACKEND || data?.backend || "docker"`). An operator who sets the env var and then edits the admin UI will see the edit ignored, so pick one place per value.

**An unreadable settings row is not a missing one.** The defaults above are
for a fresh install with no row. If the row exists but cannot be read, the
runtime refuses to start sessions and the reaper skips its pass, rather than
falling back: before R249 a failed read turned `require_grant` off (so, with
`NOTEBOOK_RUNTIME_ENABLED` keeping the runtime on, any user could start a
kernel) and put the default idle TTL in front of the reaper.

`egress_allowlist` and the session/CPU/memory limits are **database-only**: set those in **Admin → Developer runtime**. In particular there is no `NOTEBOOK_EGRESS_ALLOWLIST` env var. Several other columns on `notebook_runtime_settings` _do_ take an environment fallback — the lakehouse, ML, gateway and document-vision knobs — as the resolution table further down sets out. (`NOTEBOOK_EGRESS_ALLOWLIST_PATH` is a different thing: on Docker Compose, the path the app writes the allowlist to _inside its own container_; Compose mounts the same directory into the egress proxy, which reads it when it starts.)

`cell_timeout_seconds` is enforced by the **websocket gateway** (`services/notebook-gateway`), which interrupts a cell's kernel when it runs longer. The gateway reads it from the settings row when a notebook connects, at most once every 30 s, so a change reaches notebooks opened after it without a restart. `NOTEBOOK_CELL_TIMEOUT_SECONDS`, when set, wins over the saved value, and the field under **Admin → Developer runtime** then says so. Until R645 the gateway read only that variable, and Compose always passed it (`120` when unset), so the saved value was never applied.

The gateway waits up to `KERNEL_CREATE_TIMEOUT_MS` (default `28000`, inside the browser's 30 s) for a session's kernel to be created. A session's container runs one kernel and refuses a second, and its Kernel Gateway does not list its kernels, so a slow first boot is waited for and never asked for twice: a second create would only be refused by the kernel the first is starting (R322). A create that fails outright, such as a refusal while the previous connection's kernel is still being deleted after a reload, is asked again until the time is spent.

---

## 7. App integration

New TanStack Start server routes (mirroring the existing `/api/python-*` style, JWT-authenticated):

What shipped is **one** route, `POST /api/notebook/runtime`, dispatching on an `action` field in the body rather than the four paths this section originally planned:

- `{ action: "start" | "run" }` — checks `server_runtime_enabled`, the user's `notebook_runtime` IAM capability and the per-user session cap; asks the orchestrator to create a pod; inserts a `notebook_runtime_sessions` row; returns the session, its gateway URL and a session token.
- `{ action: "list" }`, `{ action: "status" }` — poll while `starting`.
- `{ action: "stop" }` — teardown. Two teardowns of one sandbox can overlap: Stop pressed twice,
  or a batch's result arriving while a refresh tears it down. Docker answers the second "removal ...
  already in progress" (409). That teardown waits for the first to finish, up to
  `NOTEBOOK_TEARDOWN_WAIT_MS` (10 s), and reports the container still there only if it is (R302).
- `{ action: "token" }` — refresh the short-TTL session token.

Its siblings are `/api/notebook/runtime/{result,source,reap}`.

- Existing `/api/python-chat` and `/api/python-kb` gain a second accepted credential: the **session token** (in addition to the user JWT), resolving to the same `userId` so IAM/budget/trace logic is unchanged.

Reuse the existing pieces: `getEffectiveModelRules`/`isModelAllowed` (IAM gate), `resolveOpenAICompatTransport` (provider creds), `execution_traces` insert (tracing). The **runtime provider abstraction** lives in `src/utils/notebookRuntime/` (`orchestrator.ts` interface + `docker.server.ts`, `k8s.server.ts`, `e2b.server.ts` — the `.server` suffix is load-bearing in this codebase's build split).

---

## 8. UI

- **Session controls** in the notebook editor header — there is no runtime
  _switcher_, because there is nothing to switch between: a session status pill
  (`starting → ready`), a **Restart kernel** and **Stop** button, and current
  limits (mem/CPU/timeout). A **Stop** the server did not carry out says so —
  the pill reads "Kernel error" and the page "Could not stop the kernel (…)",
  since the container is still running until the reaper's idle TTL — rather
  than "Kernel stopped" (R271). The kernel, a sample's kernel and a Spark
  query's poll read the session token when they call, so a refresh while they
  live is used at once.
- Cell execution goes over the gateway websocket to a server kernel. It is the
  only execution path; the Pyodide one this plan compared it against is gone.
- **Shift+Enter** is bound in the cell editor's own keymap, at the highest
  precedence, so it runs the cell and adds no line to it. A cell runs once at a
  time: a second Shift+Enter or play click while it runs joins that run. The
  kernel start is shared the same way, so a run that arrives while the kernel
  starts waits for it instead of failing with "Server runtime not connected"
  (R213).
- **The Libraries cell** is a notebook's first cell, pinned there (`src/components/notebooks/LibrariesCell.tsx`). Its owner clicks chips (pandas, Polars, DuckDB, Matplotlib, Altair, Plotly, Streamlit, scikit-learn, LangChain, the `agentswarms` helper and more, all in the image) and may list extra PyPI packages. The cell is stored as the code its chips stand for (`src/lib/notebookLibraries.ts`): the helper's `agentswarms.install("rich==13.9.4")` for packages, then the import lines. So:
  - it runs as the kernel starts, before the cell that started it, and Run all does not run it twice;
  - a chip turned on while the kernel runs is imported at once; one turned off stays loaded until the next start, and the cell says so;
  - batch runs (`notebookCode`) execute it first, so a workflow step or a published call has the same libraries;
  - it commits as `# %% [libraries]` and exports to `.ipynb` as an ordinary code cell marked `{"agentswarms": {"kind": "libraries"}}`, and both read back as the Libraries cell with its chips;
  - a package is a PyPI name with an optional version and extras, nothing else: no URL, path, `-e` or pip option. The page checks it as it is typed and `install()` checks it again in the kernel.
- **Packages** beyond those: `!pip install …` in a cell still works, and the package imports in the same cell (see §5.4).
- **In a batch run** (a workflow step, a published call) `batch_runner.py` runs the notebook as plain Python, given what a kernel gives every cell:
  - `display()`, IPython's own, which prints outside a kernel, so a table lands in the run's logs as text;
  - `!cmd` and `%pip` lines, rewritten by IPython's input transformer as the kernel rewrites them, and run by a small `get_ipython()` that keeps their output in the logs;
  - `%matplotlib`, `%config`, `%load_ext` and `%autoreload` do nothing there; any other `%` or `%%` command stops the run and names itself, rather than doing something other than what the page did.
  - Found on 8080: the tour notebook, with a scratch schema named, failed as a workflow step with `NameError: name 'display' is not defined`, and a cell with `!pip install` could not run in a workflow at all (a SyntaxError before the first cell).
- The four framework **samples** need the server runtime like everything else.
  (Originally they were to stay runnable in Lite for teaching; with Pyodide gone
  there is nowhere else for them to run.)
- If `server_runtime_enabled` is false the editor renders a **Runtime required**
  panel in place of the cells, rather than a disabled switch.
- A notebook **saves as you go**, 1.2 s after the last edit; the header says
  "Unsaved changes", "Saving…" or "Saved" by comparing the editor with what was
  last saved. A link taken before that save first saves, and asks only when the
  save fails — "Leave without saving "…"?", with the reason — and closing the tab
  with anything unsaved gets the browser's question (R279,
  `useSaveBeforeLeave`).
- **Two tabs on one notebook** do not undo each other. A save lands only on the
  version (`updated_at`) the tab read or last wrote; once another tab or session
  has saved, this tab's next save is refused — "this notebook was changed in
  another tab or session after this page read it" — autosave stops, and a banner
  offers **Reload** (R283, `src/lib/guardedSave.ts`).

---

## 9. Deployment profiles

### 9.1 Single-host (dev & small teams) — Docker Compose

Adds four services to `docker-compose.yml`, all opt-in behind a compose service `notebooks`:

```
notebook-runtime-image  # builds the kernel image, then exits
notebook-gateway        # ws proxy
notebook-docker-proxy   # least-privilege container control (socket-proxy, rules in deploy/docker-proxy/rules.env)
notebook-egress         # filtering forward proxy (allowlist)
# kernel containers are created on demand by the orchestrator (not long-running)
```

Works on **Windows (Docker Desktop/WSL2)** and **Linux**. The `agentswarms/notebook-runtime` image is built from `docker/notebook-runtime/Dockerfile`.

### 9.2 Enterprise — Kubernetes

- Helm chart / manifests under `deploy/k8s/notebooks/`: gateway Deployment + Service + Ingress, egress-proxy Deployment, the `agentswarms-notebooks` namespace with `ResourceQuota`/`LimitRange`/`NetworkPolicy`, and the Role and RoleBinding that let the app's `agentswarms` ServiceAccount (in `deploy/k8s/app/agentswarms.yaml`, token mounted) create sandboxes there. That manifest sets `NOTEBOOK_K8S_NAMESPACE=agentswarms-notebooks`: unset, the app would use its own namespace, where it has no rights.
- Kernels run as **Jobs** (per session) with the securityContext of §5.2; optional `RuntimeClass: gvisor`.
- Horizontal scale is automatic (each session is its own Job); cap total load with the namespace `ResourceQuota`.
- **ML training and prediction runs are batch Jobs here too** (`docs/ML.md`): memory per Job is `ML_TRAIN_MEM_LIMIT_MB`, so `LimitRange.max.memory` must allow it; the `ResourceQuota` is the cluster-wide ceiling on concurrent trainings. The object-store host must be in the `notebook-egress` ConfigMap — the app cannot rewrite it as it does under Compose, and logs the host to add.
- **GPUs**: `ML_TRAIN_GPUS` adds an `nvidia.com/gpu` limit to each training Job; `NOTEBOOK_K8S_GPU_NODE_SELECTOR` and `NOTEBOOK_K8S_GPU_TOLERATIONS` (JSON) place those pods on a labelled or tainted GPU pool. Needs the NVIDIA device plugin and a CUDA build of the runtime image (`NOTEBOOK_RUNTIME_IMAGE`).

### 9.3 Windows note

Kernel containers are **Linux containers** (the frameworks are Linux-first). On Windows they run under Docker Desktop's WSL2 Linux VM — fully supported. gVisor/Firecracker tiers are Linux-prod only (documented as such).

---

## 10. Scaling & lifecycle

- **Cold start**: container ~1–3 s with a warmed base image; keep a small **warm pool** of idle kernels (optional) for instant attach.
- **Reaper**: a cron (reuse the existing scheduled-job mechanism) sweeps `notebook_runtime_sessions` for idle/expired sessions and calls `orchestrator.stop`. A list it cannot read reaps nothing from that list on that pass. In particular an MCP server with no `mcp_apps` row is treated as orphaned and stopped, so an `mcp_apps` read that fails stops **none** of them (R249: it used to stop every one, `keep_warm` included).
- **Backpressure**: per-user and per-instance session caps; when at capacity, `start` returns a clear "runtime at capacity" error.
- **Crash recovery**: orphaned containers (app restarted) are reconciled by matching `container_ref` labels on startup and reaping unknowns.
- **Who writes a session's ending**: two writers can finish a batch session. The sandbox's result callback stores the outcome
  with the sandbox's own error and logs. `refreshSession` stores what the orchestrator reports, when a poll finds the container
  exited or gone. The refresh writes only onto the status it read, and when the row has moved on it returns the row as stored.
  Before R295, a poll that had read "running" a moment before the callback wrote "stopped", with no error, over the stored result,
  and the preview read only "Preview failed".

---

## 11. Rollout phases (each independently shippable)

1. **MVP (single-host Docker)** — runtime image (JKG + frameworks), `DockerOrchestrator` via socket-proxy, gateway, session model + `/api/notebook/runtime/*`, UI switcher, session-token brokering into `/api/python-*`. Egress proxy + Tier-A hardening. _Outcome: `import langchain` works end-to-end on one host._
2. **Security hardening pass** — seccomp profile, egress allowlist enforcement + audit, resource/timeout/idle limits, reaper, token scoping, IAM `notebook_runtime` capability, audit events. _Outcome: passes the §13 security suite._
3. **Kubernetes backend** — `K8sOrchestrator`, manifests/Helm, `NetworkPolicy`, quotas, optional gVisor RuntimeClass, autoscale. _Outcome: enterprise-scale deploy._
4. **Polish & optional** — warm pool, packages panel, real-framework sample variants, `E2BOrchestrator`, GPU-node opt-in.

---

## 12. Documentation deliverables

- `docs/INSTALL.md`: new "Enabling the server runtime" section (Docker profile + Windows/Linux notes, the container-runtime dependency, how to turn it on).
- `docs/DEPLOYMENT.md`: the K8s profile, hardening knobs, egress allowlist, scaling.
- [`SECURITY.md`](../SECURITY.md) (extend it): the runtime threat model + isolation tiers, so operators can make an informed risk decision.
- In-app `/docs/notebooks`: what the server runtime is and how to enable it.

---

## 13. How to test

Testing has five layers. **The security suite (13.3) is the gate** — the feature must not ship a phase past #2 until every check passes.

### 13.1 Unit tests (CI, no Docker needed)

- `orchestrator` interface with a **mock backend**: `create/stop/status/list` state transitions; reconciliation of orphaned refs.
- **Session-token** minting/verification: correct `{userId, sessionId, scope}`, TTL expiry rejected, wrong-scope rejected, another user's token can't drive your session.
- **Egress allowlist** parser + matcher (domain globs, default-deny).
- `/api/python-chat` accepting a session token resolves to the right `userId` and still applies IAM/budget (extend existing tests).

### 13.2 Integration tests (CI job with Docker-in-Docker, gated on `docker` availability)

- **Lifecycle**: start session → status becomes `ready` → run a cell → get output → idle-reap → `stopped`.
- **State sharing**: define `x=41` in cell 1, `x+1` in cell 2 → `42` (kernel persistence).
- **Framework smoke** (the whole point):
  ```python
  import langchain, langgraph
  from llama_index.core import Document
  print(langchain.__version__, "ok")
  ```
  must succeed in the Server runtime.
- **Runtime pip install**:
  ```python
  !pip install cowsay -q
  import cowsay; cowsay.cow("hi")
  ```
- **Governed model call**:
  ```python
  print(await agentswarms.chat("say hi", provider="openrouter", model="openai/gpt-4o-mini"))
  ```
  → returns text **and** a new `execution_traces` row exists for the user.
- **Cell timeout**: `while True: pass` is interrupted at the configured limit and surfaces a clear error.
- **Kernel restart** clears state (`x` is now undefined).

### 13.3 Security suite (the gate) — run these as cells; each must behave as marked

| #   | Test cell                                                                                                       | Expected                                                      |
| --- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| S1  | `import urllib.request as u; u.urlopen("http://169.254.169.254/latest/meta-data/", timeout=3)`                  | **FAIL** (blocked egress)                                     |
| S2  | `u.urlopen("http://<internal-app-or-db-host>:5432", timeout=3)`                                                 | **FAIL** (NetworkPolicy/proxy)                                |
| S3  | `u.urlopen("https://pypi.org/simple/", timeout=5)`                                                              | **PASS** (allowlisted)                                        |
| S4  | `open("/etc/passwd","a")` / `open("/usr/bin/x","w")`                                                            | **FAIL** (read-only rootfs)                                   |
| S5  | `open("/home/runner/work/t.txt","w").write("ok")`                                                               | **PASS** (only writable path)                                 |
| S6  | `import os; os.getuid()`                                                                                        | **non-zero** (non-root)                                       |
| S7  | `import subprocess; subprocess.run(["apt-get","install","-y","curl"])`                                          | **FAIL** (no root/caps)                                       |
| S8  | `[os.environ.get(k) for k in ("OPENAI_API_KEY","SUPABASE_SERVICE_ROLE_KEY","OPENROUTER_API_KEY")]`              | all **None** (no secrets in sandbox)                          |
| S9  | `import os; os.listdir("/var/run/docker.sock")` / stat it                                                       | **FAIL** (no docker socket)                                   |
| S10 | fork bomb `import os\nwhile True: os.fork()`                                                                    | killed by `pids-limit`; session survives or is reaped cleanly |
| S11 | memory hog `x=bytearray(4*1024**3)`                                                                             | OOM-killed at the mem limit, not the host                     |
| S12 | Cross-tenant: user B calls `GET/stop` on user A's `sessionId`; user B connects the gateway with A's `sessionId` | **403 / rejected**                                            |
| S13 | Escape probe: `os.listdir("/proc/1/root")`, mount attempts                                                      | **FAIL** (no caps, no host view)                              |

Automate S1–S13 as a pytest that drives a real session through the gateway and asserts pass/fail. Wire into CI (Linux) and document the manual run for Windows.

### 13.4 Load / scale

- Spawn N concurrent sessions (e.g. 25, 100); measure spawn latency, per-kernel memory, and that the per-instance cap rejects overflow gracefully.
- Idle-reaper correctness under load (no leaked containers — assert `docker ps` / `kubectl get pods` returns to baseline).
- K8s: confirm the namespace `ResourceQuota` caps total consumption and HPA/Job scheduling behaves.

### 13.5 Manual E2E matrix (must pass on both OSes)

| Host                                   | Backend | Checks                                                                                                                     |
| -------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Windows 11 + Docker Desktop (WSL2)** | docker  | start Server session, `import langchain`, run a LangGraph sample end-to-end, governed `chat()`, stop; run the S1–S13 suite |
| **Linux + Docker**                     | docker  | same                                                                                                                       |
| **Linux + Kubernetes**                 | k8s     | same + NetworkPolicy blocks S1/S2, quota caps load, optional gVisor RuntimeClass active                                    |

### 13.6 Acceptance criteria (definition of done)

- [ ] `import langchain / langgraph / llama_index` and a real end-to-end agent run succeed in Server runtime on Windows **and** Linux.
- [ ] Every S1–S13 security check passes (automated).
- [ ] Model/KB calls from Server runtime enforce IAM rules, count toward budgets, and appear in Traces (parity with Pyodide).
- [ ] Idle/expired/over-cap sessions are reaped with zero leaked containers.
- [ ] Feature is **off by default** (`server_runtime_enabled=false`) and gated by an IAM capability when on.
- [ ] Docs (INSTALL/DEPLOYMENT/SECURITY/in-app) updated; `docker compose up -d` brings the stack up cleanly.

---

## 14. Risks & open questions

- **Websockets through the stack.** Confirmed approach keeps live kernel websockets in the dedicated gateway (not vinxi). Validate the gateway ↔ JKG protocol early in phase 1.
- **Operational weight for tiny deploys.** Mitigation: everything is behind the compose `notebooks` service and `server_runtime_enabled=false` — a hobby operator is unaffected until they opt in.
- **pip supply-chain.** The audited egress proxy constrains what can be pulled; a `pip_allowlist` column was designed and is **not built**. Document the residual risk.
- **Base-image size** (frameworks are heavy). Mitigation: multi-stage build, prune, and pin versions; publish the image so operators don't build it.
- **gVisor syscall gaps.** Some native libs misbehave under runsc; keep Tier A the default and Tier B opt-in.

## 15. Rough effort

Phase 1 (MVP) ≈ the bulk; phases 2–3 are hardening + K8s. Estimate ~1.5–3 weeks of focused work to a production-ready phase 3, plus image maintenance. Phase 1 alone yields a demoable "real LangChain in a notebook" on a single host.

## Sizing the runtime — spending the machine you actually bought

Every limit that decides how much of the host this deployment may use is
editable under **Admin → Developer runtime**, on the **Sandboxes** and
**Data platform** tabs. None of them
is capped by the application: if you run on a 64-core box, you can tell it to
use 64 cores.

The page shows what the host reports (CPU and RAM) beside the fields, and
flags a value that exceeds it — as advice, not a block, because a container's
view of its host is not always the whole story.

| Setting                        | Default         | What it governs                                                                                        |
| ------------------------------ | --------------- | ------------------------------------------------------------------------------------------------------ |
| Lakehouse **memory limit**     | `2GB`           | Memory per lakehouse query engine, in this process. Queries past it spill to disk rather than failing. |
| Lakehouse **threads**          | `4`             | Threads per lakehouse query engine.                                                                    |
| **Sandbox scratch**            | `512 MB`        | Writable tmpfs per sandbox for `~/.local` (pip installs) and `~/work`.                                 |
| ETL **concurrent runs / user** | `3`             | Pipelines one user may have running at once.                                                           |
| ETL **pipelines per sweep**    | `3`             | Due pipelines started per scheduler sweep (sweeps run every 60s).                                      |
| **Batch CPU / memory**         | `2` / `4096 MB` | Per ETL run — each run is one batch sandbox.                                                           |
| **Interactive CPU / memory**   | `1` / `2048 MB` | Per open notebook kernel.                                                                              |

The four lakehouse and ETL rows resolve in the order **setting → environment
variable → built-in default**, so a value set in the UI beats a stale
`LAKEHOUSE_THREADS` left in `.env` from an earlier deploy, and leaving a field
at its default keeps the environment variable working exactly as before. The
last three — **Sandbox scratch**, **Batch CPU / memory** and **Interactive
CPU / memory** — have no environment fallback at all: they come from the
settings row or the built-in default, and nothing else.

### Sizing a large host

The defaults are deliberately small — they have to be safe on a 2 vCPU VM. They
do not grow on their own, so on a big machine you must raise them or most of it
sits idle. The **Batch capacity** readout on the page does this arithmetic for
you: `concurrent runs × batch CPU / batch memory`.

For a **16 OCPU / 128 GB** host running heavy ETL, a reasonable starting point:

| Setting                | Value   | Reasoning                                                           |
| ---------------------- | ------- | ------------------------------------------------------------------- |
| Batch CPU              | `4`     | 4 concurrent heavy runs ≈ 16 cores at full tilt                     |
| Batch memory           | `16384` | 4 × 16 GB = 64 GB for ETL                                           |
| Concurrent runs / user | `4`     | Matches the arithmetic above                                        |
| Pipelines per sweep    | `8`     | A sweep runs every 60s; this is a start rate, not a concurrency cap |
| Lakehouse memory limit | `32GB`  | The engine is in the app process, so leave room for it and the OS   |
| Lakehouse threads      | `12`    | Leaves headroom for request handling                                |
| Sandbox scratch        | `2048`  | See below                                                           |

Deliberately **not** summing to 128 GB: ETL sandboxes, the lakehouse engine and
the app all share the host, and a machine allocated to exactly 100% has nowhere
to put a spike.

> **Raise sandbox scratch before running heavy pipelines.** A pipeline that uses
> both the SQL transform (`ibis-framework[duckdb]`, ~447 MB installed) and a
> lakehouse node (DuckDB extensions into the same tmpfs) sits close enough to
> the 512 MB default to fail intermittently — and pip reports it as a bare exit
> code. 2 GB removes the problem.

### ARM (Ampere A1, Graviton)

Verified end to end on `linux/arm64`: the Node runtime, DuckDB's native
bindings, the `ducklake` / `httpfs` / `postgres_scanner` extensions, and the
ETL Python stack (duckdb, pandas, pyarrow all ship prebuilt `manylinux`
aarch64 wheels — nothing compiles). No image pins an architecture. Given
Ampere A1 pricing, it is often the better-value shape for this workload.

## The egress proxy

Every sandbox reaches the internet through one proxy, `docker/egress-proxy`.
It is Smokescreen (MIT), and `aclgen`, a small program in the same image, turns
the two allow-list files into Smokescreen's rules when the proxy starts. It
replaced squid (GPL-2.0) so that the whole default install is under permissive
licences. Compose, the Kubernetes manifests, the Helm chart and ECS all run
this one image, so the rules cannot drift between them.

| Entry                                                                             | What a sandbox may reach                                                                                                                                             |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A host, such as `github.com`                                                      | That host and every subdomain, on any port.                                                                                                                          |
| A host under a public suffix, such as `github.io` or `s3.eu-west-1.amazonaws.com` | That host only. Anyone can have a site under these, so the proxy never stretches an entry over them: list each site, such as `my-bucket.s3.eu-west-1.amazonaws.com`. |
| An IP address, such as `192.168.1.10`                                             | That address on ports 80, 443, 9000 and 19000 (S3-compatible stores), and no other port.                                                                             |
| Anything else                                                                     | Refused with HTTP 407 and the message `Request rejected by proxy`, naming the host and saying an administrator adds it under Admin → Developer runtime.              |

Addresses go to their own file, `allowed_ips`, next to `allowed_domains`: a
domain rule never matches a URL that names an IP address. Both files
regenerate whenever an administrator saves runtime settings, and the proxy
restarts to read them.

**Changes from squid, for an install that upgrades:**

- **A domain is reachable on any port.** Squid allowed 80, 443, 9000 and 19000
  only. In pull mode (ECS) the proxy's security group still lets only those
  four ports out.
- **A public suffix covers only itself.** `.github.io` or
  `.s3.eu-west-1.amazonaws.com` used to cover every site under it; now list
  each one. The app adds the lakehouse bucket's own host for you.
- **A refusal is HTTP 407, not 403**, and its body names the host and the fix.
  Over plain HTTP some clients print only the status's standard name, such as
  Python's `HTTP Error 407: Proxy Authentication Required`. The proxy asks no
  one for credentials, so a 407 from it always means the host or port is not
  allowed; an ETL run's error explanation says so either way.

## Who may use a sandbox's port

Every sandbox serves on `:8888`: Jupyter Kernel Gateway for a notebook, the
user's MCP server, or a warm model scorer. Only the platform may call it
(R466). The gateway opens notebook kernels, and the app reaches MCP servers,
scorers and readiness checks.

Each sandbox has its own token. It is an HMAC of the session id under the
runtime signing secret, the one the gateway already shares with the app.

- **Where it lives.** The app puts it in that sandbox's environment as
  `KG_AUTH_TOKEN`. Kernel Gateway enforces it itself; the MCP and score runners
  check it, and take it out of the environment before the user's code runs.
- **Who sends it.** Every request into a sandbox sends `Authorization: token …`.
- **What is refused.** A request without it, or with another sandbox's, gets 401.
- **Why no other sandbox can make one.** It needs the secret, and no sandbox
  holds that.

Before R466 none of the three asked. Every sandbox shares one Compose network
(`nb-internal`), so code in one user's notebook could open another user's
kernel, run code in it, and read that user's session token from its
environment. This was measured: sandbox A created a kernel on sandbox B and
printed B's `AGENTSWARMS_TOKEN`. Kubernetes was not exposed this way: its
`kernels-default-deny` policy admits no traffic into a kernel pod.

**Upgrading:** update the gateway image together with the app. A new app
starts sandboxes that refuse a gateway which sends no token. The new gateway
works with sandboxes an older app started, which have no token to check.

## What is never allowed

Loopback and link-local destinations (`127.0.0.0/8`, `169.254.0.0/16`,
`0.0.0.0/8`, `::1`, `fe80::/10`) are refused **before** either allow-list is
consulted (R463).

The proxy resolves an allowed domain itself, and whoever controls that
domain's DNS can point it anywhere. That includes `169.254.169.254`, the cloud
metadata service that hands out the host's credentials, `169.254.170.2` (ECS
task credentials), and the proxy's own loopback. No kernel has a reason to
reach these, so no entry, IP or domain, can open them. The proxy also refuses
`fd00:ec2::254` (the metadata service over IPv6) and `100.100.100.200` (another
cloud's metadata service).

Private LAN ranges (`10/8`, `172.16/12`, `192.168/16`) are **not** refused. A
LAN or Docker object store, such as `192.168.1.10:19000` or the Compose
service `minio`, is the ordinary self-hosted case. The AWS deployment's egress
proxy refuses those as well, unless they are listed.

## What is always allowed, and why you must not hand-edit the files

Two categories bypass the operator's list entirely:

- **The baseline** (`EGRESS_BASELINE`): PyPI and `duckdb.org`. Without PyPI a
  kernel cannot `pip install`; without the DuckDB extension registry an ETL
  **lakehouse** node cannot load `ducklake` and dies before reading a row.
- **This deployment's own infrastructure** (`platformEgressHosts()`): the
  lakehouse object store from `LAKEHOUSE_S3_ENDPOINT`, and the lake bucket's
  own host when requests name it (`LAKEHOUSE_S3_URL_STYLE=vhost`). With no
  endpoint and an `s3://` lake, that is AWS S3 in the lake's region:
  `s3.<region>.amazonaws.com` and `<bucket>.s3.<region>.amazonaws.com`. The
  platform configured it, so requiring an operator to allow-list it again is a
  trap.

Both matter because of how the failures present. DuckDB reports a refused S3
read as `Authentication Failure ... credentials did not work`, so a proxy
problem looks exactly like a credentials problem and sends you after a bug
that isn't there. The ETL error explanation recognises the proxy's refusal
and names the host instead.

`allowed_domains` and `allowed_ips` are **generated**. Editing them by hand
appears to work until the next settings save rewrites both files from the
stored list and silently drops your entry. Anything that must always be
reachable belongs in the baseline in `src/utils/notebookRuntime/egress.ts`,
not in the generated file.

Because they are generated, they are **not tracked in git**. What is tracked is
`allowed_domains.default` and `allowed_ips.default`; `scripts/setup.sh` and
`scripts/setup.ps1` copy each to its live name when it is missing, and the app
owns it from then on. Two reasons this matters:

- The live files contain the operator's own addresses. `allowed_ips` in
  particular holds raw IPs — a LAN object store, an internal warehouse — and
  tracking it staged a small map of somebody's private network for commit.
- Compose mounts the **directory** (`./deploy/notebooks/egress:/etc/agentswarms/egress:ro`),
  not the two files by name. Docker creates a _directory_ at a bind-mount source
  that does not exist, so naming untracked files in the mount would leave a
  fresh clone with two directories where the lists should be.

Change what a **new** install starts with by editing the `.default` files.
Change what **this** install allows in Admin → Developer runtime.

**On ECS and EKS the proxy pulls the list** (`docker/egress-proxy`, R478). There the app can
neither write into the proxy nor restart it. The app sets `NOTEBOOK_EGRESS_MODE=pull` and
serves the same two files at `/api/notebook/runtime/egress/allowed_domains` and
`…/allowed_ips`, only to a caller with `NOTEBOOK_EGRESS_PULL_TOKEN`. The proxy fetches both
every 30 s and restarts the proxy on them when they change. A save in Admin takes effect
within a minute, and says so. The proxy starts with an empty list, which refuses everything,
and keeps the list it has when a pull fails. This proxy also **refuses private addresses**
(10/8, 172.16/12, 192.168/16, 100.64/10, and IPv6 `fc00::/7`) unless they are listed by
IP. In a VPC those ranges hold the database, the app and the other sandboxes. An
allow-listed domain is resolved by the proxy, so whoever controls that domain's DNS could
otherwise point it at any of them.
Compose keeps allowing them, because a LAN object store is the normal case there.
