"""In-kernel AgentSwarms helper for the server runtime.

Mirrors the browser (Pyodide) helper's API so the sample notebooks run
identically here. Every call is brokered back to the platform with the session
token injected as AGENTSWARMS_TOKEN — provider keys never live in the sandbox,
and calls are governed (IAM model rules, budgets, Traces) exactly as elsewhere.

Callbacks to the platform go direct (the app host is in NO_PROXY); any other
network access (pip, direct LLM calls) is forced through the egress proxy.
"""
import json
import os

import httpx

_ORIGIN = os.environ.get("AGENTSWARMS_ORIGIN", "").rstrip("/")
_TOKEN = os.environ.get("AGENTSWARMS_TOKEN", "")

__all__ = [
    "chat",
    "kb_search",
    "list_knowledge_bases",
    "format_context",
    "run_agent",
    "run_swarm",
    "list_agents",
    "install",
    "lake",
    "connection",
    "connections",
    "sql",
    "interpolate",
    "apply_parameters",
    "output",
]


async def _post(path, payload, timeout=120):
    if not _ORIGIN or not _TOKEN:
        raise RuntimeError(
            "AgentSwarms runtime is not configured (AGENTSWARMS_ORIGIN / AGENTSWARMS_TOKEN)."
        )
    async with httpx.AsyncClient(timeout=timeout, trust_env=True) as client:
        resp = await client.post(
            _ORIGIN + path, json=payload, headers={"Authorization": "Bearer " + _TOKEN}
        )
    try:
        data = resp.json()
    except Exception:
        data = {}
    if resp.status_code // 100 != 2:
        message = data.get("message") or data.get("error") or f"HTTP {resp.status_code}"
        # A swarm run that failed names its run, so it can be opened on Swarm Traces.
        if data.get("runId"):
            message += f" (run {data['runId']})"
        raise RuntimeError(message)
    return data


def _swarm_wait_seconds():
    """How long run_swarm waits: the platform's whole-run budget, plus a minute.

    FOUND IN R646. run_swarm shared the 120 s every other call gets, while the
    platform gives a swarm run 10 minutes by default (SWARM_RUN_TIMEOUT_MS). A
    longer run failed the cell with a bare timeout and kept going, and spending,
    on the platform; running the cell again started a second one. The platform
    passes its budget in AGENTSWARMS_SWARM_RUN_TIMEOUT_S.
    """
    try:
        budget = int(os.environ.get("AGENTSWARMS_SWARM_RUN_TIMEOUT_S") or 600)
    except ValueError:
        budget = 600
    return max(budget, 1) + 60


async def chat(prompt=None, *, model, provider="openrouter", system=None,
               temperature=0.7, max_tokens=1024, messages=None):
    """Send a chat completion through AgentSwarms and return the reply text."""
    if messages is None:
        if prompt is None:
            raise ValueError("Pass a prompt string or a messages list")
        messages = []
        if system:
            messages.append({"role": "system", "content": str(system)})
        messages.append({"role": "user", "content": str(prompt)})
    data = await _post("/api/python-chat", {
        "provider": provider,
        "model": model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    })
    return data["content"]


async def kb_search(query, *, kb_ids=None, top_k=5):
    """Hybrid retrieval over your knowledge bases. Returns list of dicts."""
    data = await _post("/api/python-kb", {
        "action": "search",
        "query": str(query),
        "kb_ids": list(kb_ids) if kb_ids else None,
        "top_k": top_k,
    })
    return data.get("results", [])


async def list_knowledge_bases():
    """List the knowledge bases your account can read."""
    data = await _post("/api/python-kb", {"action": "list"})
    return data.get("knowledge_bases", [])


async def run_agent(agent_id, prompt, *, history=None):
    """Run one of your saved agents and return its reply text.

    Unlike chat(), this uses the agent exactly as configured in the Agent
    Builder — its system prompt, tools, knowledge bases, memory and guardrails —
    so a notebook gets the same behaviour as the rest of the platform instead of
    a re-implementation that drifts.

        reply = await agentswarms.run_agent(agent_id, "Summarise ticket 48213")
    """
    payload = {"action": "run_agent", "agent_id": agent_id, "prompt": prompt}
    if history:
        payload["history"] = history
    data = await _post("/api/python-agent", payload)
    return data.get("output", "")


async def run_swarm(swarm_id, input="", *, inputs=None):
    """Run one of your saved swarms end to end and return its final output.

    `inputs` supplies typed start-form values by field name. Approval nodes are
    REJECTED rather than waited on: a notebook cell is unattended, so a human
    gate would simply hang until the run times out. It waits as long as the
    platform lets a run take (10 minutes by default); in the workspace, the
    cell time limit may stop the cell sooner.

        out = await agentswarms.run_swarm(swarm_id, "Weekly summary")
    """
    payload = {"action": "run_swarm", "swarm_id": swarm_id, "input": input}
    if inputs:
        payload["inputs"] = inputs
    wait = _swarm_wait_seconds()
    try:
        data = await _post(
            "/api/python-agent", payload, timeout=httpx.Timeout(wait, connect=10)
        )
    except httpx.TimeoutException:
        raise RuntimeError(
            f"run_swarm had no answer within {wait} s. The run may still be going: "
            'find it on Swarm Traces, named after the swarm with "(notebook)". '
            "Running this cell again starts a second run."
        ) from None
    return data.get("output", "")


async def list_agents():
    """Your saved agents and swarms as {"agents": [...], "swarms": [...]}."""
    return await _post("/api/python-agent", {"action": "list"})


def format_context(hits):
    """Turn kb_search() results into a numbered context block for a prompt."""
    return "\n".join(
        f"[{i}] ({h.get('knowledge_base', 'KB')} / {h.get('document', 'doc')}) "
        + h.get("snippet", "")
        for i, h in enumerate(hits, 1)
    )


# ── Packages ─────────────────────────────────────────────────────────────────
# A notebook's Libraries cell lists extra PyPI packages as
# `agentswarms.install("rich==13.9.4", ...)`, so they install as the kernel
# starts and in every batch run alike (a `!pip` line would not run outside
# IPython). The page checks each spec as it is typed; this checks again, so a
# spec edited into a file cannot become a pip option, a URL or a path.

_PACKAGE_NAME = r"[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?"
_PACKAGE_VERSION = r"(?:===|==|~=|!=|>=|<=|>|<)\s*[A-Za-z0-9.*+!_-]+"
_PACKAGE = __import__("re").compile(
    rf"^{_PACKAGE_NAME}(?:\[\s*{_PACKAGE_NAME}(?:\s*,\s*{_PACKAGE_NAME})*\s*\])?"
    rf"(?:\s*{_PACKAGE_VERSION}(?:\s*,\s*{_PACKAGE_VERSION})*)?$"
)


def install(*packages):
    """Install packages from PyPI into this session; returns the specs installed.

    They go to the session's writable ~/.local and import straight away. PyPI
    is reached through the egress proxy, which always allows it.
    """
    import importlib
    import subprocess
    import sys

    specs = []
    for p in packages:
        spec = str(p).strip()
        if not _PACKAGE.match(spec):
            raise ValueError(
                f"Not a package: {spec!r}. A package is a PyPI name with an optional "
                "version, such as rich==13.9.4."
            )
        specs.append(spec)
    if not specs:
        return []
    done = subprocess.run(
        [sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "-q", *specs],
        capture_output=True,
        text=True,
    )
    if done.returncode != 0:
        raise RuntimeError(
            "pip could not install " + ", ".join(specs) + ":\n" + (done.stderr or done.stdout)[-2000:]
        )
    importlib.invalidate_caches()
    print("Installed: " + ", ".join(specs))
    return specs


# ── Data: the lakehouse and your connections ─────────────────────────────────
# The kernel holds no lakehouse or connection credential. Each call asks the
# app over this session's channel (/api/notebook/runtime/source, nb_* parts),
# which answers as you, with the Lakehouse editor's and the workbench's rules:
# your schema grants, the owners' policies, the read and write time limits.
# A query's rows come back as Parquet behind a short-lived URL; a frame you
# write goes up the same way and the app loads it.

_ALL = object()  # max_rows not given: the app's default bound applies


def _source(part, body, timeout=3600):
    if not _ORIGIN or not _TOKEN:
        raise RuntimeError(
            "This kernel is not connected to AgentSwarms (no session token): "
            "data calls work in a notebook's own kernel."
        )
    resp = httpx.post(
        _ORIGIN + "/api/notebook/runtime/source",
        json=dict(body, part=part),
        headers={"Authorization": "Bearer " + _TOKEN},
        timeout=timeout,
        # The app is reached directly (it is in NO_PROXY).
    )
    if resp.status_code // 100 != 2:
        try:
            why = resp.json().get("error") or resp.text
        except Exception:  # noqa: BLE001
            why = resp.text
        raise RuntimeError(str(why)[:2000])
    return resp.json()


def _sql_paths(paths):
    return "[" + ", ".join("'" + p.replace("'", "''") + "'" for p in paths) + "]"


def _read_staged(files):
    """The Parquet files a read staged, as one pandas frame; deleted once read."""
    import shutil
    import tempfile

    import duckdb

    tmp = tempfile.mkdtemp()
    try:
        paths = []
        for i, f in enumerate(files):
            path = os.path.join(tmp, f"{i}.parquet")
            # The object store is reached through the egress proxy, as ETL's reads are.
            with httpx.stream("GET", f["get"], timeout=3600) as got:
                got.raise_for_status()
                with open(path, "wb") as fh:
                    for chunk in got.iter_bytes():
                        fh.write(chunk)
            paths.append(path)
            try:
                httpx.delete(f["delete"], timeout=60)
            except Exception:  # noqa: BLE001 — the app sweeps staging anyway
                pass
        con = duckdb.connect()
        try:
            return con.execute("SELECT * FROM read_parquet(" + _sql_paths(paths) + ")").df()
        finally:
            con.close()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _rows_frame(columns, rows):
    import pandas as pd

    # Rows arrive as lists (the lakehouse) or as dicts by column (a connection).
    names = [c["name"] if isinstance(c, dict) else str(c) for c in columns]
    return pd.DataFrame(rows, columns=names)


_TABLE_PART = r'(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)'
_TABLE_NAME = __import__("re").compile(rf"^{_TABLE_PART}\.{_TABLE_PART}$")


def _check_table(name):
    name = str(name).strip()
    if not _TABLE_NAME.match(name):
        raise ValueError(
            f"{name!r} is not a lakehouse table name: write it as schema.table, "
            "for example analytics.orders"
        )
    return name


def _caller_namespace(depth=2):
    """The variables of the code that called the public function (a cell)."""
    import inspect

    frame = inspect.currentframe()
    try:
        for _ in range(depth):
            frame = frame.f_back
        namespace = dict(frame.f_globals)
        namespace.update(frame.f_locals)
        return namespace
    finally:
        del frame


class _Lake:
    """Your lakehouse, as you: `lake.sql(...)`, `lake.table(...)`, `lake.write(...)`."""

    def sql(self, query, *, max_rows=_ALL):
        """Run SQL on the lakehouse and return a pandas frame.

        `{{name}}` brings in a Python variable, quoted, as in a SQL cell. A
        SELECT reads at most 1,000,000 rows unless you say otherwise:
        `max_rows=500` for fewer, `max_rows=None` for all of them. Any other
        statement (CREATE TABLE … AS, INSERT, MERGE, DELETE, DESCRIBE) runs as
        the Lakehouse editor runs it, and returns what the editor shows.
        """
        text = str(query)
        if "{{" in text:
            text = interpolate(text, _caller_namespace())
        return self._sql(text, max_rows=max_rows)

    def _sql(self, text, *, max_rows=_ALL):
        """lake.sql with the values already in (sql() fills them once, not twice)."""
        body = {"sql": text}
        if max_rows is not _ALL:
            body["max_rows"] = max_rows
        out = _source("nb_lake_query", body)
        if out.get("kind") == "rows":
            df = _read_staged(out["files"])
            bound = body.get("max_rows", 1_000_000)
            if bound and len(df) >= bound:
                print(
                    f"Read the first {len(df):,} rows. There may be more: "
                    "pass max_rows=None to read all of them."
                )
            return df
        frame = _rows_frame(out.get("columns") or [], out.get("rows") or [])
        kind = out.get("statement")
        if kind == "dml":
            # A write answers one row holding its count, as in the editor.
            count = frame.iloc[0, 0] if len(frame) and len(frame.columns) == 1 else None
            if count is None:
                print("Done.")
            else:
                print(f"Changed {int(count):,} row{'' if int(count) == 1 else 's'}.")
            return None
        if kind == "ddl":
            print("Done.")
            return None
        return frame  # DESCRIBE, SHOW and the like answer rows

    def table(self, name, *, max_rows=_ALL):
        """A whole table (or its first rows) as a frame: `lake.table("sales.orders")`."""
        return self._sql(f"SELECT * FROM {_check_table(name)}", max_rows=max_rows)

    def tables(self, schema=None):
        """The tables you may read, one row per table, with their columns."""
        import pandas as pd

        out = _source("nb_lake_tables", {"schema": schema} if schema else {})
        return pd.DataFrame(
            [
                {
                    "table": f"{t['schema']}.{t['table']}",
                    "columns": ", ".join(c["name"] for c in t["columns"]),
                }
                for t in out.get("tables", [])
            ],
            columns=["table", "columns"],
        )

    def write(self, df, table, *, mode="append", key=None):
        """Write a frame to a lakehouse table; returns the rows written.

        mode="append" adds rows (making the table if it is new),
        mode="replace" makes it these rows exactly, and mode="upsert" replaces
        the rows whose `key` columns match and adds the rest. The table's
        schema must be one you may write, as in the Lakehouse editor.
        """
        import shutil
        import tempfile

        import duckdb

        if mode not in ("append", "replace", "upsert"):
            raise ValueError('mode is "append", "replace" or "upsert"')
        keys = [key] if isinstance(key, str) else list(key or [])
        if mode == "upsert" and not keys:
            raise ValueError("An upsert needs key=[...]: the columns that identify a row")
        name = _check_table(table)
        spec = {"table": name, "mode": mode, "key": keys}
        tmp = tempfile.mkdtemp()
        try:
            path = os.path.join(tmp, "part.parquet")
            con = duckdb.connect()
            try:
                con.register("_frame", df)
                con.execute(
                    "COPY (SELECT * FROM _frame) TO '" + path.replace("'", "''") + "' (FORMAT parquet)"
                )
            finally:
                con.close()
            staged = _source("nb_lake_stage", dict(spec, parts=1, headers=True))
            with open(path, "rb") as fh:
                put = httpx.put(
                    staged["puts"][0], content=fh.read(), headers=staged.get("headers") or {}, timeout=3600
                )
            put.raise_for_status()
            done = _source("nb_lake_commit", dict(spec, batch=staged["batch"], parts=1))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        rows = int(done.get("rows", 0))
        print(f"Wrote {rows:,} rows to {done.get('table', name)} ({mode}).")
        return rows


lake = _Lake()


class _Connection:
    """One of your connections (or one shared with you), by name or id."""

    def __init__(self, ref):
        self.ref = str(ref)

    def __repr__(self):
        return f"connection({self.ref!r})"

    def sql(self, query, *, max_rows=None):
        """Run a read-only query on it and return a pandas frame.

        `{{name}}` brings in a Python variable, quoted. The credential stays
        on the server; the connection's row cap applies (the workbench's), and
        `max_rows` asks for fewer.
        """
        text = str(query)
        if "{{" in text:
            text = interpolate(text, _caller_namespace())
        return self._sql(text, max_rows=max_rows)

    def _sql(self, text, *, max_rows=None):
        body = {"connection": self.ref, "sql": text}
        if max_rows:
            body["max_rows"] = int(max_rows)
        out = _source("nb_conn_query", body)
        df = _rows_frame(out.get("columns") or [], out.get("rows") or [])
        if out.get("truncated"):
            print(f"The connection's row cap stopped the read at {len(df):,} rows.")
        return df

    def write(self, df, table, *, mode="append"):
        """Write a frame to a table on a connection you own; returns the rows written.

        Postgres, MySQL and SQL Server families only, as ETL targets. Its
        credential comes into this kernel for the write (yours, never a shared
        one), and the driver is installed from PyPI the first time.
        """
        import importlib

        if mode not in ("append", "replace"):
            raise ValueError('mode is "append" or "replace"')
        info = _source("nb_conn_url", {"connection": self.ref})
        module = {"psycopg2-binary": "psycopg2", "pymysql": "pymysql", "pymssql": "pymssql"}[info["driver"]]
        try:
            importlib.import_module(module)
        except ImportError:
            install(info["driver"])
        import sqlalchemy as sa

        schema, _, name = str(table).rpartition(".")
        engine = sa.create_engine(info["url"])
        try:
            df.to_sql(
                name,
                engine,
                schema=schema or None,
                if_exists=mode,
                index=False,
                chunksize=10_000,
                method="multi",
            )
        finally:
            engine.dispose()
        rows = len(df)
        print(f"Wrote {rows:,} rows to {table} on {info.get('connection', self.ref)} ({mode}).")
        return rows


def connection(ref):
    """A connection by its name or id: `connection("Sales Postgres").sql("SELECT …")`."""
    return _Connection(ref)


def connections():
    """The connections you may use, without their credentials."""
    import pandas as pd

    out = _source("nb_conn_list", {})
    return pd.DataFrame(out.get("connections", []), columns=["name", "provider", "owned", "active", "id"])


# ── A notebook as a step: parameters in, outputs out ─────────────────────────
# A cell that begins `# parameters` holds the notebook's parameters with their
# defaults. In a batch run (a workflow step, a published call) the values the
# caller gave replace them, right after that cell runs, as papermill does. A
# run's outputs (`output(rows=1200)`) are its result: the workflow step shows
# them, the API returns them.

_OUTPUTS = {}


def _batch_inputs():
    raw = os.environ.get("NB_INPUTS") or ""
    if not raw:
        return None
    try:
        inputs = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(inputs, dict):
        return None
    # A workflow names its run's parameters; a published call's inputs are them.
    if inputs.get("trigger") == "workflow":
        params = inputs.get("params")
        return params if isinstance(params, dict) else {}
    return {k: v for k, v in inputs.items() if k != "trigger"}


def apply_parameters(namespace):
    """Replace the parameters cell's values with the run's own, in a batch run.

    Only names the cell defined are replaced, so a caller cannot set a name
    the notebook does not expect. A workflow's parameters arrive as text: a
    value is turned into the type of the default it replaces when it can be
    (a number, True/False, a list from JSON).
    """
    given = _batch_inputs()
    if not given:
        return {}
    applied = {}
    for name, value in given.items():
        if not isinstance(name, str) or not name.isidentifier() or name.startswith("_"):
            continue
        if name not in namespace:
            print(f"Parameter {name} is not one this notebook defines; left out.")
            continue
        default = namespace[name]
        if isinstance(value, str) and not isinstance(default, str):
            try:
                if isinstance(default, bool):
                    value = value.strip().lower() in ("1", "true", "yes", "on")
                elif isinstance(default, int):
                    value = int(value)
                elif isinstance(default, float):
                    value = float(value)
                elif isinstance(default, (list, dict)):
                    value = json.loads(value)
            except ValueError:
                pass
        namespace[name] = value
        applied[name] = value
    if applied:
        print("Parameters: " + ", ".join(f"{k}={v!r}" for k, v in applied.items()))
    return applied


def output(**values):
    """Record this run's outputs: shown beside its workflow step, returned by its API.

    Values must be JSON: numbers, text, True/False, None, lists and dicts of
    them. Call it more than once to add more; a name given again is replaced.
    """
    for name, value in values.items():
        try:
            json.dumps(value)
        except TypeError as e:
            raise TypeError(f"output {name}: {e}. Give a number, text, list or dict.") from None
        _OUTPUTS[name] = value
    return dict(_OUTPUTS)


# ── SQL with Python values, as a SQL cell runs it ────────────────────────────

_PLACEHOLDER = __import__("re").compile(r"\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?:\|\s*(ident)\s*)?\}\}")


def _sql_literal(value, name):
    import datetime as dt
    import decimal

    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        return "NULL" if value != value else repr(value)
    if isinstance(value, decimal.Decimal):
        return str(value)
    if isinstance(value, (dt.datetime, dt.date, dt.time)):
        return "'" + value.isoformat() + "'"
    if isinstance(value, str):
        return "'" + value.replace("'", "''") + "'"
    if isinstance(value, (list, tuple, set, frozenset)):
        items = list(value)
        if not items:
            raise ValueError(f"{{{{{name}}}}} is empty: an IN (...) needs at least one value")
        return "(" + ", ".join(_sql_literal(v, name) for v in items) + ")"
    item = getattr(value, "item", None)  # a numpy or pandas scalar
    if callable(item):
        return _sql_literal(item(), name)
    raise TypeError(
        f"{{{{{name}}}}} is a {type(value).__name__}. A value in SQL is a number, text, "
        "a date or time, a list (for IN), True/False or None; use {{name | ident}} for a name."
    )


def _sql_ident(value):
    return ".".join('"' + part.replace('"', '""') + '"' for part in str(value).split("."))


def interpolate(query, namespace):
    """`query` with each {{name}} replaced by that Python value as a SQL literal.

    `{{name | ident}}` puts it in as a quoted identifier (a table or column
    name, `schema.table` quoted part by part). Text is quoted and escaped, so
    a value can never become SQL of its own.
    """

    def fill(m):
        name, as_ident = m.group(1), m.group(2)
        if name not in namespace:
            raise NameError(f"{{{{{name}}}}}: no variable named {name} in the notebook")
        value = namespace[name]
        return _sql_ident(value) if as_ident else _sql_literal(value, name)

    return _PLACEHOLDER.sub(fill, str(query))


def _notebook_frames(namespace):
    for name, value in namespace.items():
        if name.startswith("_"):
            continue
        kind = type(value)
        if kind.__name__ in ("DataFrame", "Table") and kind.__module__.split(".")[0] in (
            "pandas",
            "polars",
            "pyarrow",
        ):
            yield name, value


def sql(query, *, source="lakehouse", max_rows=_ALL):
    """Run SQL as a SQL cell does, and return a pandas frame.

    source="lakehouse" (the default) runs it on your lakehouse;
    source="notebook" runs it with DuckDB over this notebook's frames, each
    by its variable name; source="connection:<name>" runs it on that
    connection. {{name}} brings in a Python variable (see interpolate()).
    """
    import inspect

    frame = inspect.currentframe().f_back
    namespace = dict(frame.f_globals)
    namespace.update(frame.f_locals)
    del frame
    text = interpolate(query, namespace)
    if source == "lakehouse":
        return lake._sql(text, max_rows=max_rows)
    if source == "notebook":
        import duckdb

        con = duckdb.connect()
        try:
            for name, value in _notebook_frames(namespace):
                con.register(name, value)
            return con.execute(text).df()
        finally:
            con.close()
    if isinstance(source, str) and source.startswith("connection:"):
        rows = None if max_rows is _ALL else max_rows
        return connection(source[len("connection:"):])._sql(text, max_rows=rows)
    raise ValueError('source is "lakehouse", "notebook" or "connection:<name>"')


# ── Framework adapters ───────────────────────────────────────────────────────
# Real LangChain / LlamaIndex objects that route their model calls through the
# platform instead of holding a provider key. That keeps notebooks written in
# genuine framework code (LCEL chains, LangGraph nodes, LlamaIndex query
# engines) while IAM model rules, budgets and Traces still apply — and no API
# key ever exists inside the sandbox.
#
# Imported lazily so kernels start fast and stay usable without the frameworks.

def _to_role(message_type):
    return {"system": "system", "ai": "assistant", "human": "user", "tool": "tool"}.get(
        message_type, "user"
    )


def _message_to_openai(m):
    """Convert one LangChain message to an OpenAI chat-completions dict,
    preserving tool calls (on AI messages) and tool results (tool messages)."""
    import json as _json

    role = _to_role(getattr(m, "type", "human"))
    content = m.content if m.content is not None else ""
    out = {"role": role, "content": content}

    # Tool result: ToolMessage carries the id of the call it answers.
    tool_call_id = getattr(m, "tool_call_id", None)
    if tool_call_id:
        out["role"] = "tool"
        out["tool_call_id"] = tool_call_id
        out["content"] = "" if content is None else str(content)
        return out

    # Assistant tool calls: LangChain AIMessage.tool_calls → OpenAI shape.
    tool_calls = getattr(m, "tool_calls", None)
    if tool_calls:
        out["tool_calls"] = [
            {
                "id": tc.get("id") or f"call_{i}",
                "type": "function",
                "function": {
                    "name": tc.get("name"),
                    "arguments": _json.dumps(tc.get("args", {})),
                },
            }
            for i, tc in enumerate(tool_calls)
        ]
        # OpenAI wants content null (not "") when tool_calls are present.
        if not content:
            out["content"] = None
    return out


def chat_model(model="openai/gpt-4o-mini", provider="openrouter", temperature=0.7, max_tokens=1024):
    """A LangChain chat model backed by AgentSwarms.

        from agentswarms import chat_model
        llm = chat_model(model="openai/gpt-4o-mini")
        chain = prompt | llm | StrOutputParser()

    Works anywhere a LangChain BaseChatModel is accepted — LCEL chains,
    LangGraph nodes, agents, and LlamaIndex via LangChainLLM. Supports
    tool-calling via ``llm.bind_tools([...])`` (and therefore LangGraph's
    ``create_react_agent`` / ``ToolNode``) when the routed provider returns
    ``tool_calls`` (OpenAI, OpenRouter, Groq, …).
    """
    import json as _json

    from langchain_core.language_models.chat_models import BaseChatModel
    from langchain_core.messages import AIMessage
    from langchain_core.outputs import ChatGeneration, ChatResult
    from langchain_core.utils.function_calling import convert_to_openai_tool

    # Bind to differently-named locals: a class body cannot read an enclosing
    # function's variable whose name it also assigns (LOAD_NAME, not closure).
    _m, _p, _t, _mt = model, provider, temperature, max_tokens

    class AgentSwarmsChatModel(BaseChatModel):
        model_name: str = _m
        provider_name: str = _p
        temperature: float = _t
        max_tokens: int = _mt

        @property
        def _llm_type(self) -> str:
            return "agentswarms"

        def bind_tools(self, tools, *, tool_choice=None, **kwargs):
            """Attach tools so the model can emit tool_calls. Accepts anything
            convert_to_openai_tool understands (@tool functions, Pydantic
            models, dicts). Returns a runnable bound with the OpenAI schemas."""
            formatted = [convert_to_openai_tool(t) for t in tools]
            if tool_choice is not None:
                kwargs["tool_choice"] = tool_choice
            return self.bind(tools=formatted, **kwargs)

        def _payload(self, messages, **kwargs):
            payload = {
                "provider": self.provider_name,
                "model": self.model_name,
                "messages": [_message_to_openai(m) for m in messages],
                "temperature": self.temperature,
                "max_tokens": self.max_tokens,
            }
            tools = kwargs.get("tools")
            if tools:
                payload["tools"] = tools
            tool_choice = kwargs.get("tool_choice")
            if tool_choice is not None:
                payload["tool_choice"] = tool_choice
            return payload

        @staticmethod
        def _result(text, tool_calls=None):
            lc_tool_calls = []
            for i, tc in enumerate(tool_calls or []):
                fn = tc.get("function", {}) if isinstance(tc, dict) else {}
                raw_args = fn.get("arguments") or "{}"
                try:
                    parsed = _json.loads(raw_args) if isinstance(raw_args, str) else raw_args
                except Exception:
                    parsed = {}
                lc_tool_calls.append({
                    "name": fn.get("name"),
                    "args": parsed if isinstance(parsed, dict) else {},
                    "id": tc.get("id") or f"call_{i}",
                    "type": "tool_call",
                })
            msg = AIMessage(content=text or "", tool_calls=lc_tool_calls)
            return ChatResult(generations=[ChatGeneration(message=msg)])

        def _generate(self, messages, stop=None, run_manager=None, **kwargs):
            if not _ORIGIN or not _TOKEN:
                raise RuntimeError("AgentSwarms runtime is not configured in this kernel.")
            with httpx.Client(timeout=120, trust_env=True) as client:
                resp = client.post(
                    _ORIGIN + "/api/python-chat",
                    json=self._payload(messages, **kwargs),
                    headers={"Authorization": "Bearer " + _TOKEN},
                )
            data = resp.json() if resp.content else {}
            if resp.status_code // 100 != 2:
                raise RuntimeError(data.get("message") or data.get("error") or f"HTTP {resp.status_code}")
            return self._result(data.get("content"), data.get("tool_calls"))

        async def _agenerate(self, messages, stop=None, run_manager=None, **kwargs):
            data = await _post("/api/python-chat", self._payload(messages, **kwargs))
            return self._result(data.get("content"), data.get("tool_calls"))

    return AgentSwarmsChatModel()


def llama_llm(model="openai/gpt-4o-mini", provider="openrouter", temperature=0.7, max_tokens=1024):
    """A LlamaIndex LLM backed by AgentSwarms (for query engines and agents)."""
    from llama_index.core.llms import CustomLLM, CompletionResponse, LLMMetadata
    from llama_index.core.llms.callbacks import llm_completion_callback

    _m, _p, _t, _mt = model, provider, temperature, max_tokens

    class AgentSwarmsLlamaLLM(CustomLLM):
        model_name: str = _m
        provider_name: str = _p
        temperature: float = _t
        num_output: int = _mt

        @property
        def metadata(self) -> LLMMetadata:
            return LLMMetadata(context_window=8192, num_output=self.num_output,
                               model_name=self.model_name)

        def _complete(self, prompt: str) -> str:
            if not _ORIGIN or not _TOKEN:
                raise RuntimeError("AgentSwarms runtime is not configured in this kernel.")
            with httpx.Client(timeout=120, trust_env=True) as client:
                resp = client.post(
                    _ORIGIN + "/api/python-chat",
                    json={
                        "provider": self.provider_name,
                        "model": self.model_name,
                        "messages": [{"role": "user", "content": prompt}],
                        "temperature": self.temperature,
                        "max_tokens": self.num_output,
                    },
                    headers={"Authorization": "Bearer " + _TOKEN},
                )
            data = resp.json() if resp.content else {}
            if resp.status_code // 100 != 2:
                raise RuntimeError(data.get("message") or data.get("error") or f"HTTP {resp.status_code}")
            return data["content"]

        @llm_completion_callback()
        def complete(self, prompt: str, **kwargs) -> CompletionResponse:
            return CompletionResponse(text=self._complete(prompt))

        @llm_completion_callback()
        def stream_complete(self, prompt: str, **kwargs):
            text = self._complete(prompt)
            yield CompletionResponse(text=text, delta=text)

    return AgentSwarmsLlamaLLM()


def kb_retriever(top_k=4, kb_ids=None):
    """A LlamaIndex retriever over your AgentSwarms knowledge bases.

    Uses the platform's managed hybrid search, so there is no embedding model to
    configure and access stays RLS-scoped to what you may read.
    """
    from llama_index.core.retrievers import BaseRetriever
    from llama_index.core.schema import NodeWithScore, TextNode

    class AgentSwarmsKBRetriever(BaseRetriever):
        def _retrieve(self, query_bundle):
            hits = _run_sync(kb_search(query_bundle.query_str, kb_ids=kb_ids, top_k=top_k))
            return [
                NodeWithScore(
                    node=TextNode(
                        text=h.get("snippet", ""),
                        metadata={
                            "document": h.get("document"),
                            "knowledge_base": h.get("knowledge_base"),
                        },
                    ),
                    score=1.0,
                )
                for h in hits
            ]

    return AgentSwarmsKBRetriever()


def _run_sync(coro):
    """Run a coroutine from sync code, whether or not a loop is already running."""
    import asyncio
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)
    # Inside a running loop (IPython autoawait): use a worker thread.
    import concurrent.futures
    with concurrent.futures.ThreadPoolExecutor(1) as pool:
        return pool.submit(asyncio.run, coro).result()


__all__ += ["chat_model", "llama_llm", "kb_retriever"]


# --- Experiment tracking ---------------------------------------------------
#
# A training loop is the least patient caller in the platform: it is in the
# middle of something, it is running unattended, and it will not tolerate a
# logging call that raises three hours in. So the rules here are deliberate:
#
#   start_run RAISES if it cannot start, because a run you think is recording
#   and is not is worse than one that never began. Every later call WARNS and
#   continues — losing an epoch's metrics is not worth losing the epoch.
#
# Synchronous on purpose. The async helpers above exist because chat calls sit
# in async notebooks; a loop logging once an epoch should not have to reach
# through an event loop to do it.

_RUN_TIMEOUT = 30
# An artifact is megabytes over a local hop, not a chat turn: its own budget.
_ARTIFACT_TIMEOUT = 300


def _post_sync(path, payload):
    if not _ORIGIN or not _TOKEN:
        raise RuntimeError(
            "AgentSwarms runtime is not configured (AGENTSWARMS_ORIGIN / AGENTSWARMS_TOKEN)."
        )
    with httpx.Client(timeout=_RUN_TIMEOUT, trust_env=True) as client:
        resp = client.post(
            _ORIGIN + path, json=payload, headers={"Authorization": "Bearer " + _TOKEN}
        )
    try:
        data = resp.json() if resp.content else {}
    except Exception:
        data = {}
    # Any 2xx, not only 200: registering a version answers 201 Created, which
    # is the right status for it and was never a failure.
    if resp.status_code // 100 != 2:
        raise RuntimeError(data.get("message") or data.get("error") or f"HTTP {resp.status_code}")
    return data


def _scalar(value):
    """Flatten a value to something two runs can be compared on."""
    if value is None or isinstance(value, (str, bool, int, float)):
        # numpy scalars are not bool/int/float but do have .item()
        return value
    item = getattr(value, "item", None)
    if callable(item):
        try:
            return item()
        except Exception:
            pass
    return str(value)


class Run:
    """One attempt at an experiment: its parameters, its metrics, its outcome.

    Usable as a context manager, which is the form worth reaching for — it
    finishes the run whichever way the cell ends, including the traceback when
    training raises:

        with agentswarms.start_run("churn-v2", params={"lr": 0.01}) as run:
            for epoch in range(10):
                run.log_metric("loss", loss, step=epoch)
            run.log_metric("auc", 0.91)
    """

    def __init__(self, run_id, experiment_id, experiment):
        self.run_id = run_id
        self.experiment_id = experiment_id
        self.experiment = experiment
        self.artifact_uri = None
        self.artifact_sha256 = None
        self._finished = False

    def __repr__(self):
        return f"<Run {self.run_id} of {self.experiment!r}>"

    def _send(self, payload, what):
        try:
            _post_sync("/api/ml/experiments", dict(payload, run_id=self.run_id))
            return True
        except Exception as exc:  # noqa: BLE001 - logging must not end a run
            print(f"[agentswarms] could not {what}: {exc}")
            return False

    def log_param(self, key, value):
        """Record one setting this run used."""
        return self.log_params({key: value})

    def log_params(self, params):
        return self._send({"op": "log", "params": {k: _scalar(v) for k, v in dict(params).items()}},
                          "log params")

    def log_metric(self, key, value, step=None):
        """Record one measurement.

        With a `step` the point is kept as `key@step` AND the bare `key` is
        updated to the latest value — so the curve survives and "what did this
        run score" still has a single answer.
        """
        if step is None:
            return self.log_metrics({key: value})
        return self.log_metrics({key: value, f"{key}@{int(step)}": value})

    def log_metrics(self, metrics, step=None):
        m = {k: _scalar(v) for k, v in dict(metrics).items()}
        if step is not None:
            m.update({f"{k}@{int(step)}": v for k, v in list(m.items())})
        return self._send({"op": "log", "metrics": m}, "log metrics")

    def finish(self, status="finished", metrics=None, notes=None, error=None,
               artifact_uri=None, artifact_sha256=None):
        """Close the run. Recording an artifact here is what makes it promotable
        into the model registry later — both the URI and its sha256, because a
        version whose artifact nobody can verify is not a version."""
        if self._finished:
            return True
        payload = {"op": "finish", "status": status}
        if metrics:
            payload["metrics"] = {k: _scalar(v) for k, v in dict(metrics).items()}
        if notes:
            payload["notes"] = str(notes)[:4000]
        if error:
            payload["error"] = str(error)[:4000]
        if artifact_uri:
            payload["artifact_uri"] = str(artifact_uri)
        if artifact_sha256:
            payload["artifact_sha256"] = str(artifact_sha256)
        ok = self._send(payload, "finish the run")
        self._finished = True
        return ok

    def save_model(self, model, features, task="classification", classes=None,
                   name="model.joblib"):
        """Save a fitted pipeline as this run's artifact, and return its digest.

        The kernel holds no bucket credentials, so the bytes go to the platform
        and it writes them beside the models its own trainer produces. The
        digest recorded is the one the app computes from what arrived — the one
        inference verifies before ever loading the file.

        `features` is the input columns IN ORDER, because that is what a
        pipeline is handed at serving time and a list that drifts from the
        training order fails quietly rather than loudly.

        This one RAISES on failure, unlike the logging calls: a save you
        believe happened and did not is the same lie as a run that never
        started, and the caller still has the fitted model in memory to retry
        with.
        """
        import hashlib
        import io
        import joblib

        payload = {"task": str(task), "pipeline": model,
                   "features": [str(c) for c in features], "external": True}
        if classes is not None:
            payload["classes"] = [str(c) for c in classes]
        buf = io.BytesIO()
        joblib.dump(payload, buf, compress=3)
        blob = buf.getvalue()
        digest = hashlib.sha256(blob).hexdigest()
        if not _ORIGIN or not _TOKEN:
            raise RuntimeError(
                "AgentSwarms runtime is not configured (AGENTSWARMS_ORIGIN / AGENTSWARMS_TOKEN)."
            )
        params = {"run_id": self.run_id, "name": str(name), "sha256": digest}
        with httpx.Client(timeout=_ARTIFACT_TIMEOUT, trust_env=True) as client:
            resp = client.post(
                _ORIGIN + "/api/ml/experiments/artifact",
                params=params,
                content=blob,
                headers={"Authorization": "Bearer " + _TOKEN,
                         "Content-Type": "application/octet-stream"},
            )
        try:
            data = resp.json() if resp.content else {}
        except Exception:
            data = {}
        if resp.status_code // 100 != 2:
            raise RuntimeError(data.get("error") or f"HTTP {resp.status_code}")
        self.artifact_uri = data.get("artifact_uri")
        self.artifact_sha256 = data.get("artifact_sha256")
        print(f"[agentswarms] saved {data.get('bytes', len(blob))} bytes to {self.artifact_uri}")
        return self.artifact_uri, self.artifact_sha256

    def register(self, model, task=None, source=None, target_column=None,
                 features=None, classes=None, algorithm=None, metrics=None,
                 promote=False, description=None):
        """Register this run's artifact as a version of `model`.

        `model` is a name or a model id. A name nothing owns yet creates the
        model, which needs `task` and `source={"schema": …, "table": …}` — the
        lakehouse table the training data came from, checked as you.

        The version arrives as a CANDIDATE. Promoting it is a separate,
        deliberate step, on purpose: that is the moment something starts
        serving, and a person should cross it knowing they did.
        """
        body = {"run_id": self.run_id, "model": str(model)}
        if task:
            body["task"] = str(task)
        if source:
            body["source"] = {"schema": str(source["schema"]), "table": str(source["table"])}
        if target_column:
            body["target_column"] = str(target_column)
        if description:
            body["description"] = str(description)[:2000]
        if algorithm:
            body["algorithm"] = str(algorithm)
        if features:
            body["feature_schema"] = [
                {"name": str(c), "dtype": "numeric", "role": "feature"} for c in features
            ] if not isinstance(features[0], dict) else list(features)
        if classes is not None:
            body["classes"] = [str(c) for c in classes]
        if metrics:
            body["metrics"] = {k: (None if v is None else float(v)) for k, v in dict(metrics).items()}
        if promote:
            body["promote"] = True
        data = _post_sync("/api/ml/experiments/register", body)
        self._finished = True
        print(
            f"[agentswarms] registered as {data['model_name']} v{data['version']}"
            + (" (new model)" if data.get("created_model") else "")
        )
        return data

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        if exc_type is not None:
            self.finish(status="failed", error=f"{exc_type.__name__}: {exc}")
        else:
            self.finish()
        return False  # never swallow the traceback


def start_run(experiment, name=None, params=None, tags=None, model_id=None):
    """Begin a run under `experiment`, creating the experiment on first use.

    Raises if the run cannot be started — a run you believe is recording and is
    not is the one failure mode worth interrupting for.
    """
    payload = {"op": "start", "experiment": str(experiment)}
    if name:
        payload["name"] = str(name)
    if params:
        payload["params"] = {k: _scalar(v) for k, v in dict(params).items()}
    if tags:
        payload["tags"] = [str(t) for t in tags]
    if model_id:
        payload["model_id"] = str(model_id)
    data = _post_sync("/api/ml/experiments", payload)
    return Run(data["run_id"], data["experiment_id"], str(experiment))


__all__ += ["start_run", "Run"]
