"""Headless batch runner for heavy / scheduled notebook jobs.

Fetches the notebook's code from the platform (using the session token),
executes it (top-level await supported), optionally calls an entrypoint(inputs)
function, and POSTs the result back to NB_RESULT_CALLBACK. Runs under the same
hardening + governance as an interactive kernel, but with no live websocket.
"""
import ast
import asyncio
import inspect
import io
import json
import os
import sys
import traceback

import httpx

ORIGIN = os.environ.get("AGENTSWARMS_ORIGIN", "").rstrip("/")
TOKEN = os.environ.get("AGENTSWARMS_TOKEN", "")
CALLBACK = os.environ.get("NB_RESULT_CALLBACK", "")
ENTRYPOINT = os.environ.get("NB_ENTRYPOINT", "").strip()

try:
    INPUTS = json.loads(os.environ.get("NB_INPUTS", "{}") or "{}")
except Exception:
    INPUTS = {}

# Seconds between posts of the output so far while the job runs.
STREAM_EVERY = 5


def _scrub(text):
    """Replace every secret value this run was handed with ***.

    FOUND IN R292. The platform scrubbed a run's output against the values
    that were current when the output ARRIVED, so a secret replaced or deleted
    while the run was going was no longer on its list, and the value the run
    had printed was stored in clear. A node preview's output was not scrubbed
    at all. The prelude keeps the values the run was handed on
    sys._agentswarms_scrub for as long as the run lasts, and everything this
    runner posts goes through here first. Longest first, so a value that
    contains another is not left in pieces; under four characters is left
    alone, as the platform's own scrub does.
    """
    if not text:
        return text
    values = [v for v in getattr(sys, "_agentswarms_scrub", None) or () if isinstance(v, str)]
    for v in sorted(values, key=len, reverse=True):
        if len(v) >= 4:
            text = text.replace(v, "***")
    return text


def _headers():
    return {"Authorization": "Bearer " + TOKEN}


def fetch_source() -> str:
    with httpx.Client(timeout=60, trust_env=True) as c:
        r = c.post(ORIGIN + "/api/notebook/runtime/source", json={}, headers=_headers())
    # R459: when the server will not hand over the program it says why (a
    # Spark job whose plan no longer matches its seal, a session it has no
    # record of), and that sentence is the run's error, not httpx's
    # "Client error '404' for url ...", which was all a refused job showed.
    if getattr(r, "status_code", 200) >= 400:
        try:
            why = (r.json() or {}).get("error")
        except Exception:
            why = None
        if why:
            raise RuntimeError(str(why))
    r.raise_for_status()
    return r.json().get("code", "")


def post_result(status, result=None, logs="", error=None):
    if not CALLBACK:
        return
    try:
        with httpx.Client(timeout=60, trust_env=True) as c:
            c.post(
                CALLBACK,
                json={
                    "status": status,
                    "result": result,
                    "logs": _scrub(logs),
                    "error": _scrub(error),
                },
                headers=_headers(),
            )
    except Exception:
        pass


def _jsonable(v):
    try:
        json.dumps(v)
        return v
    except Exception:
        return str(v)


# Line magics that only shape what the page shows: in a run they do nothing.
_QUIET_MAGICS = {"matplotlib", "config", "load_ext", "autoreload"}


def _expand(cmd, depth=2):
    """`!echo {name}` with the cell's variables filled in, as IPython does it."""
    try:
        from IPython.utils.text import DollarFormatter

        frame = sys._getframe(depth)
        ns = dict(frame.f_globals)
        ns.update(frame.f_locals)
        return DollarFormatter().vformat(cmd, args=[], kwargs=ns)
    except Exception:  # noqa: BLE001 — IPython falls back to the raw text too
        return cmd


class _RunShell:
    """get_ipython() in a batch run: enough for the !cmd and %pip lines notebooks use.

    FOUND ON 8080 (notebooks, as a workflow step): the page tells people to
    `!pip install` what the image lacks, and this runner compiled the notebook
    as plain Python, so such a notebook stopped with a SyntaxError before its
    first cell. _ipython_syntax() rewrites those lines as the kernel does
    (`get_ipython().system(...)`, `.getoutput(...)`, `.run_line_magic(...)`),
    and this answers them, with their output in the run's logs.
    """

    def system(self, cmd):
        import subprocess

        done = subprocess.run(_expand(cmd), shell=True, capture_output=True, text=True)
        sys.stdout.write(done.stdout)
        sys.stdout.write(done.stderr)

    def getoutput(self, cmd, split=True, depth=0):
        import subprocess

        done = subprocess.run(_expand(cmd), shell=True, capture_output=True, text=True)
        text = done.stdout + done.stderr
        return text.splitlines() if split else text

    def run_line_magic(self, magic_name, line, _stack_depth=1):
        if magic_name == "pip":
            import shlex

            return self.system(f"{shlex.quote(sys.executable)} -m pip {line}")
        if magic_name in _QUIET_MAGICS:
            return None
        raise RuntimeError(
            f"%{magic_name} works only on the notebook's page, not in a workflow or API run. "
            "Take it out of the notebook, or do the same in Python."
        )

    def run_cell_magic(self, magic_name, line, cell):
        raise RuntimeError(
            f"%%{magic_name} works only on the notebook's page, not in a workflow or API run. "
            "Take it out of the notebook, or do the same in Python."
        )


def _ipython_syntax(code):
    """The notebook's !cmd and %magic lines as calls, rewritten as the kernel rewrites them.

    IPython's transformer reads tokens, so a `%` or `!` inside a string (a SQL
    cell's text) is left alone, exactly as on the page.
    """
    try:
        from IPython.core.inputtransformer2 import TransformerManager

        return TransformerManager().transform_cell(code)
    except Exception:  # noqa: BLE001 — plain Python compiles as it is
        return code


def _namespace():
    """The names a notebook's cells may use without importing them.

    FOUND ON 8080 (notebooks, as a workflow step): `display(df)` ran in the
    editor, where IPython gives every cell `display`, and the same notebook
    failed as a workflow step with NameError, since this runner is plain
    Python. Outside a kernel IPython's own display() prints what it is given,
    so the table lands in the run's logs.
    """
    ns = {"__name__": "__main__"}
    try:
        from IPython.display import display as _ipython_display
    except Exception:  # noqa: BLE001 — an image without IPython still runs

        def _ipython_display(*objs, **_kwargs):
            print(*objs)

    def display(*objs, raw=False, **kwargs):
        # display(bundle, raw=True) hands over a dict of representations;
        # printed whole it is a page of JSON. Its plain-text form is what a
        # log can show.
        if raw:
            objs = tuple(
                o.get("text/plain", "") if isinstance(o, dict) else o for o in objs
            )
        return _ipython_display(*objs, **kwargs)

    ns["display"] = display
    shell = _RunShell()
    ns["get_ipython"] = lambda: shell
    return ns


async def _run(compiled, ns):
    coro = eval(compiled, ns)  # exec-mode code object; returns a coroutine if it awaits
    if inspect.isawaitable(coro):
        await coro
    fn = ns.get(ENTRYPOINT) if ENTRYPOINT else None
    if fn is None:
        return None
    out = fn(INPUTS)
    if inspect.isawaitable(out):
        out = await out
    return out


def _stream_logs(buf, stop):
    """Post the captured-so-far output every few seconds while the job runs.

    Long ETL jobs (a pip install alone can take minutes) were a black box
    until completion; the platform shows these partial posts in the run's
    Logs dialog. Errors are swallowed: live logs are a convenience, and the
    final post carries the authoritative copy.
    """
    import threading

    last = ""
    while not stop.wait(STREAM_EVERY):
        current = buf.getvalue()
        if current != last:
            last = current
            try:
                with httpx.Client(timeout=15, trust_env=True) as c:
                    c.post(
                        CALLBACK,
                        # Scrubbed before it is cut, so the cut cannot leave
                        # the end of a value behind.
                        json={"partial": True, "logs": _scrub(current)[-190_000:]},
                        headers=_headers(),
                    )
            except Exception:
                pass


def main():
    import threading

    buf = io.StringIO()
    real_stdout, real_stderr = sys.stdout, sys.stderr
    sys.stdout = buf
    # FOUND IN R299. Only stdout was captured. `logging` writes to stderr by
    # default, and so do warnings and every library that reports through
    # them: a run's logging.info lines went to the container's log, which is
    # removed with the container once the result is posted, and the Logs
    # dialog showed print() alone. stderr joins the same buffer, in order,
    # and is scrubbed with it.
    sys.stderr = buf
    stop = threading.Event()
    streamer = None
    if CALLBACK:
        streamer = threading.Thread(target=_stream_logs, args=(buf, stop), daemon=True)
        streamer.start()
    try:
        code = _ipython_syntax(fetch_source())
        ns = _namespace()
        compiled = compile(code, "<notebook>", "exec", flags=ast.PyCF_ALLOW_TOP_LEVEL_AWAIT)
        result = asyncio.run(_run(compiled, ns))
        # With no entrypoint answering, the run's result is what it recorded
        # with agentswarms.output(...): a workflow step shows it.
        if result is None:
            helper = sys.modules.get("agentswarms")
            recorded = getattr(helper, "_OUTPUTS", None) if helper else None
            if recorded:
                result = dict(recorded)
        stop.set()
        sys.stdout, sys.stderr = real_stdout, real_stderr
        post_result("succeeded", result=_jsonable(result), logs=buf.getvalue())
    except Exception:
        stop.set()
        sys.stdout, sys.stderr = real_stdout, real_stderr
        error = traceback.format_exc()
        post_result("error", logs=buf.getvalue(), error=error)
        # Not a bare raise: the traceback Python prints on the way out lands
        # in the container's log, which the platform reads when the post above
        # was lost. Same exit status as the uncaught exception.
        sys.stderr.write(_scrub(error))
        sys.exit(1)


if __name__ == "__main__":
    main()
