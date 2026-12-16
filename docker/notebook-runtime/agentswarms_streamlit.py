"""Streamlit in a notebook cell, drawn by the page (2026-12-16).

A cell that calls `st.*` runs as a Streamlit script through Streamlit's own
in-process runner (the one its test harness uses, AppTest): real Streamlit,
with no server and no port. What the script drew comes back as one display,
`application/vnd.agentswarms.streamlit+json`: an element tree the page draws
with its own components, charts included (Streamlit's charts are Vega-Lite,
and plotly figures are plotly's JSON).

The script sees the notebook's variables, and the variables it sets are
there for the cells after it. Its widgets keep their values between runs of
the cell: the page sends a changed one back (`widgets={id: value}`), the
runner sets it and runs the script again, as Streamlit does in an app. In a
batch run (a workflow step, a published call) the widgets keep their
defaults.

Not supported in a cell: multipage apps, custom components, forms, chat
input, file upload and session callbacks across cells. An element the page
cannot draw is named in the tree, never dropped in silence.
"""

import base64
import json
import logging
import sys

# A cell runs Streamlit without a server, which Streamlit warns about on every
# call ("missing ScriptRunContext ... can be ignored in bare mode"): noise in
# the cell's output, and nothing for its author to act on.
for _name in (
    "streamlit.runtime.scriptrunner_utils.script_run_context",
    "streamlit.runtime.caching.cache_data_api",
    "streamlit.runtime.state.session_state_proxy",
):
    logging.getLogger(_name).setLevel(logging.ERROR)

MIME = "application/vnd.agentswarms.streamlit+json"
# How long one run of a cell's script may take, as a cell may (the gateway
# interrupts the cell at its own limit first).
TIMEOUT_SECONDS = 600

# One runner per cell, so a widget keeps its value from run to run.
_APPS = {}
# The notebook's namespace while a cell's script runs, read by its first line.
_CURRENT = {}
# Every in-memory media store the runner makes; an image is read back from it.
_MEDIA_STORES = []

HEADER = "import agentswarms_streamlit as _as_st\nglobals().update(_as_st.namespace())\n"
FOOTER = "\n_as_st.keep(globals())\n"


def namespace():
    """The notebook's variables, for the script's first line."""
    return {k: v for k, v in _CURRENT.items() if not k.startswith("__") and k not in ("In", "Out")}


def keep(script_globals):
    """What the script set or changed goes back to the notebook."""
    target = _CURRENT.get("__as_target__")
    if target is None:
        return
    for k, v in script_globals.items():
        if k.startswith("_") or k in ("In", "Out"):
            continue
        target[k] = v


def _watch_media():
    """Remember each media store the runner creates, to read images back from."""
    try:
        from streamlit.runtime.memory_media_file_storage import MemoryMediaFileStorage
    except Exception:  # noqa: BLE001
        return
    if getattr(MemoryMediaFileStorage, "_as_watched", False):
        return
    original = MemoryMediaFileStorage.__init__

    def init(self, *a, **kw):
        original(self, *a, **kw)
        _MEDIA_STORES.append(self)
        del _MEDIA_STORES[:-4]

    MemoryMediaFileStorage.__init__ = init
    MemoryMediaFileStorage._as_watched = True


def _media(url):
    """An image's bytes and type from a /mock/media/<id>.<ext> URL, or None."""
    file_id = url.rsplit("/", 1)[-1].split(".", 1)[0]
    for store in reversed(_MEDIA_STORES):
        try:
            f = store.get_file(file_id)
        except Exception:  # noqa: BLE001
            continue
        return {"mime": f.mimetype, "data": base64.b64encode(f.content).decode("ascii")}
    return None


def _frame(value):
    try:
        import agentswarms_display

        return agentswarms_display._pandas_frame(value)
    except Exception:  # noqa: BLE001
        return {"columns": [{"name": "value", "type": "string"}], "rows": [[str(value)[:2000]]], "total": 1, "index": None}


def _arrow_rows(data):
    import pyarrow as pa

    table = pa.ipc.open_stream(data).read_all()
    rows = table.to_pylist()
    for row in rows:
        for k, v in row.items():
            if hasattr(v, "isoformat"):
                row[k] = v.isoformat()
    return rows


def _vega_lite(proto):
    spec = json.loads(proto.spec)
    datasets = {}
    for ds in proto.datasets:
        try:
            datasets[ds.name] = _arrow_rows(ds.data.data)
        except Exception:  # noqa: BLE001
            datasets[ds.name] = []
    if datasets:
        spec["datasets"] = {**spec.get("datasets", {}), **datasets}
    # A chart with no width fills the cell, as it fills a Streamlit column.
    spec.setdefault("width", "container")
    return {"t": "vega_lite", "spec": spec}


def _attr(el, name, default=None):
    try:
        return getattr(el, name)
    except Exception:  # noqa: BLE001
        return default


def _jsonable(v):
    try:
        json.dumps(v)
        return v
    except Exception:  # noqa: BLE001
        if isinstance(v, (list, tuple)):
            return [_jsonable(x) for x in v]
        if hasattr(v, "isoformat"):
            return v.isoformat()
        return str(v)


TEXT = {"title", "header", "subheader", "markdown", "caption", "text", "code", "latex", "json"}
ALERTS = {"success", "info", "warning", "error"}
WIDGETS = {
    "slider",
    "select_slider",
    "selectbox",
    "multiselect",
    "radio",
    "checkbox",
    "toggle",
    "text_input",
    "text_area",
    "number_input",
    "date_input",
    "button",
    "color_picker",
}


def _widget(el, kind):
    proto = _attr(el, "proto")
    out = {
        "t": "widget",
        "kind": kind,
        "id": _attr(el, "id"),
        "label": _attr(el, "label", ""),
        "value": _jsonable(_attr(el, "value")),
        "disabled": bool(_attr(proto, "disabled", False)) if proto is not None else False,
    }
    options = _attr(el, "options")
    if options is not None:
        out["options"] = [str(o) for o in options]
    if proto is not None:
        for f in ("min", "max", "step"):
            if hasattr(proto, f):
                out[f] = _jsonable(getattr(proto, f))
        if hasattr(proto, "data_type") and kind in ("slider", "number_input"):
            # Streamlit's own enumeration: 0 is a whole number, 1 a fraction.
            out["integer"] = getattr(proto, "data_type") == 0
    return out


def _element(el):
    kind = _attr(el, "type", type(el).__name__)
    if kind in TEXT:
        return {"t": kind, "body": str(_attr(el, "value", ""))}
    if kind == "divider" or (kind == "markdown" and _attr(el, "value") == "---"):
        return {"t": "divider"}
    if kind in ALERTS:
        return {"t": "alert", "kind": kind, "body": str(_attr(el, "value", ""))}
    if kind == "exception":
        return {"t": "exception", "body": str(_attr(el, "message", _attr(el, "value", "")))}
    if kind == "metric":
        return {
            "t": "metric",
            "label": str(_attr(el, "label", "")),
            "value": str(_attr(el, "value", "")),
            "delta": str(_attr(el, "delta", "") or ""),
        }
    if kind in ("dataframe", "table"):
        return {"t": "table", "data": _frame(_attr(el, "value"))}
    if kind == "vega_lite_chart" or kind == "arrow_vega_lite_chart":
        return _vega_lite(el.proto)
    if kind == "plotly_chart":
        return {"t": "plotly", "figure": json.loads(el.proto.spec)}
    if kind == "image":
        images = [m for m in (_media(u) for u in (_attr(el, "value") or [])) if m]
        return {"t": "images", "images": images}
    if kind in WIDGETS:
        return _widget(el, kind)
    if kind in ("flex_container", "vertical", "horizontal", "container"):
        children = [_element(c) for c in _children(el)]
        if children and all(c.get("t") == "column" for c in children):
            return {"t": "columns", "columns": children}
        return {"t": "block", "children": children}
    if kind == "column":
        return {"t": "column", "children": [_element(c) for c in _children(el)]}
    if kind == "tab_container":
        return {
            "t": "tabs",
            "tabs": [
                {"label": str(_attr(c, "label", "")), "children": [_element(g) for g in _children(c)]}
                for c in _children(el)
            ],
        }
    if kind == "expander":
        return {
            "t": "expander",
            "label": str(_attr(el, "label", "")),
            "children": [_element(c) for c in _children(el)],
        }
    return {"t": "unsupported", "name": str(kind)}


def _children(node):
    kids = _attr(node, "children", None)
    if isinstance(kids, dict):
        return list(kids.values())
    return list(kids or [])


def _tree(at):
    main = [_element(c) for c in _children(at.main)]
    side = [_element(c) for c in _children(at.sidebar)]
    return {"version": 1, "main": main, "sidebar": side}


def _find_widget(node, widget_id):
    for child in _children(node):
        if _attr(child, "id") == widget_id:
            return child
        found = _find_widget(child, widget_id)
        if found is not None:
            return found
    return None


def _set_widget(at, widget_id, value):
    w = _find_widget(at.main, widget_id) or _find_widget(at.sidebar, widget_id)
    if w is None:
        return False
    kind = _attr(w, "type")
    if kind == "button":
        w.click()
    elif kind == "date_input" and isinstance(value, str):
        import datetime as dt

        w.set_value(dt.date.fromisoformat(value[:10]))
    elif kind in ("slider", "select_slider") and isinstance(value, list):
        w.set_value(tuple(value))
    else:
        w.set_value(value)
    return True


def run(source, key, widgets=None):
    """Run a cell's Streamlit script and show what it drew; returns nothing.

    `key` names the cell, so its widgets keep their values from run to run;
    `widgets` is {widget id: value} for the ones the page changed.
    """
    from streamlit.testing.v1 import AppTest

    try:
        from IPython import get_ipython
        from IPython.display import display

        ip = get_ipython()
    except Exception:  # noqa: BLE001
        ip, display = None, None
    # The notebook's own namespace in a kernel; the caller's in a batch run.
    target = ip.user_ns if ip is not None else sys._getframe(1).f_globals
    _CURRENT.clear()
    _CURRENT.update(target)
    _CURRENT["__as_target__"] = target
    _watch_media()

    held = _APPS.get(key)
    if held is None or held[0] != source:
        at = AppTest.from_string(HEADER + source + FOOTER, default_timeout=TIMEOUT_SECONDS)
        _APPS[key] = (source, at)
    else:
        at = held[1]
    missing = []
    for widget_id, value in (widgets or {}).items():
        if not _set_widget(at, widget_id, value):
            missing.append(widget_id)
    at.run()
    _CURRENT.clear()
    # Figures the script drew are Streamlit's to show; the inline backend
    # would show them a second time under the cell.
    if "matplotlib.pyplot" in sys.modules:
        sys.modules["matplotlib.pyplot"].close("all")
    tree = _tree(at)
    n = len(tree["main"]) + len(tree["sidebar"])
    if ip is not None and display is not None:
        display({MIME: tree, "text/plain": f"<Streamlit: {n} elements>"}, raw=True)
    else:
        # A batch run has no page to draw on. IPython's display() there
        # printed the whole bundle, a page of JSON, into the run's logs
        # (found on 8080); the line the page would show in its place is enough.
        print(f"<Streamlit: {n} elements>")
    errors = [e for e in tree["main"] if e.get("t") == "exception"]
    if errors:
        raise RuntimeError("The Streamlit script raised: " + errors[0]["body"][:500])
