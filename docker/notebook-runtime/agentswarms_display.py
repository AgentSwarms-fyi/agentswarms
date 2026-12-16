"""What a notebook cell's values look like in the page.

Loaded into every interactive kernel as an IPython extension (see
ipython_kernel_config.py). IPython already turns a value into a bundle of
representations (text, HTML, PNG, a chart spec) and the gateway forwards the
ones the page can draw. This adds two:

- a pandas or polars frame (or series) as table data,
  `application/vnd.agentswarms.table+json`, which the page draws as a sortable
  table with the frame's row count. The page prefers it to pandas' own HTML,
  which it could only show as an inert block;
- an altair chart as its Vega-Lite spec. Altair's own renderer, outside
  JupyterLab, sends only HTML whose scripts load Vega from a CDN, which the
  page does not run, so a chart drew nothing (found in the kernel image,
  2026-12-16). The page draws the spec itself.

Nothing here imports pandas, polars or altair: the formatters are registered
by type name and only run once a cell shows one.
"""

import datetime as _dt
import decimal as _decimal
import math as _math

from IPython.core.formatters import BaseFormatter
from traitlets import ObjectName, Unicode

TABLE_MIME = "application/vnd.agentswarms.table+json"
# Rows sent to the page. A frame's own size is unbounded; the page shows this
# many and says how many there were, and the gateway caps the bytes as well.
MAX_ROWS = 1000
# Characters of one value: a long text column must not fill the cap on its own.
MAX_CHARS = 1000
# Integers JavaScript holds exactly; anything bigger goes as text.
MAX_SAFE_INT = 2**53 - 1


class TableFormatter(BaseFormatter):
    """Frames and series as rows and typed columns."""

    format_type = Unicode(TABLE_MIME)
    print_method = ObjectName("_repr_agentswarms_table_")
    _return_type = dict


VEGALITE_MIMES = {"v6": "application/vnd.vegalite.v6+json", "v5": "application/vnd.vegalite.v5+json"}


def _vegalite_formatter(mime):
    class VegaLiteFormatter(BaseFormatter):
        format_type = Unicode(mime)
        print_method = ObjectName("_repr_agentswarms_vegalite_")
        _return_type = dict

    return VegaLiteFormatter


def _altair_spec(chart):
    """The chart's Vega-Lite spec, or nothing (its text shows) when it cannot make one.

    A chart over more rows than altair inlines (5,000 by default) cannot: its
    own error says how to raise the limit, and the cell shows its text.
    """
    try:
        return chart.to_dict()
    except Exception:  # noqa: BLE001
        return None


def _text(value):
    s = str(value)
    return s if len(s) <= MAX_CHARS else s[: MAX_CHARS - 1] + "…"


def _cell(value):
    """One value as JSON the page can show: never NaN, never a lossy number."""
    if value is None:
        return None
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return value if -MAX_SAFE_INT <= value <= MAX_SAFE_INT else str(value)
    if isinstance(value, float):
        if _math.isnan(value):
            return None
        if _math.isinf(value):
            return "Infinity" if value > 0 else "-Infinity"
        return value
    if isinstance(value, str):
        return _text(value)
    if isinstance(value, (_dt.datetime, _dt.date, _dt.time)):
        # pandas' NaT is a datetime too; it is the one that is not equal to itself.
        if value != value:
            return None
        return value.isoformat()
    if isinstance(value, _dt.timedelta):
        return str(value)
    if isinstance(value, _decimal.Decimal):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return f"<{len(value)} bytes>"
    # numpy and pandas scalars: NaT, numpy.float64, Timestamp and the like.
    try:
        import pandas as pd

        if value is pd.NaT or (pd.api.types.is_scalar(value) and pd.isna(value)):
            return None
        if isinstance(value, pd.Timestamp):
            return value.isoformat()
    except Exception:  # noqa: BLE001 — pandas absent or the check itself failed
        pass
    item = getattr(value, "item", None)
    if callable(item):
        try:
            return _cell(item())
        except Exception:  # noqa: BLE001
            pass
    return _text(value)


def _pandas_type(dtype):
    import pandas.api.types as t

    if t.is_bool_dtype(dtype):
        return "boolean"
    if t.is_integer_dtype(dtype):
        return "integer"
    if t.is_float_dtype(dtype) or t.is_complex_dtype(dtype):
        return "number"
    if t.is_datetime64_any_dtype(dtype):
        return "datetime"
    if t.is_timedelta64_dtype(dtype):
        return "duration"
    return "string"


def _column_name(name):
    if isinstance(name, tuple):
        return " / ".join(str(part) for part in name)
    return str(name)


def _pandas_frame(df):
    import pandas as pd

    head = df.head(MAX_ROWS)
    index = None
    # A meaningful index (named, or not 0..n-1) is part of what the frame says.
    if not isinstance(df.index, pd.RangeIndex) or any(n is not None for n in df.index.names):
        try:
            with_index = head.reset_index()
            index = [_column_name(n) for n in with_index.columns[: df.index.nlevels]]
            head = with_index
        except ValueError:
            pass  # an index level named like a column; shown without it
    return {
        "columns": [
            {"name": _column_name(name), "type": _pandas_type(dtype)}
            for name, dtype in zip(head.columns, head.dtypes)
        ],
        "rows": [[_cell(v) for v in row] for row in head.itertuples(index=False, name=None)],
        "total": int(len(df)),
        "index": index,
    }


def _pandas_series(series):
    name = series.name if series.name is not None else "value"
    return _pandas_frame(series.to_frame(name=name))


def _polars_type(dtype):
    try:
        if dtype.is_integer():
            return "integer"
        if dtype.is_float() or dtype.is_decimal():
            return "number"
        if dtype.is_temporal():
            text = str(dtype)
            if text.startswith("Duration"):
                return "duration"
            return "date" if text == "Date" else "datetime"
    except AttributeError:
        pass
    return "boolean" if str(dtype) == "Boolean" else "string"


def _polars_frame(df):
    head = df.head(MAX_ROWS)
    return {
        "columns": [{"name": str(n), "type": _polars_type(t)} for n, t in head.schema.items()],
        "rows": [[_cell(v) for v in row] for row in head.iter_rows()],
        "total": int(df.height),
        "index": None,
    }


def _polars_series(series):
    return _polars_frame(series.to_frame())


def load_ipython_extension(ip):
    formatter = TableFormatter(parent=ip.display_formatter)
    ip.display_formatter.formatters[TABLE_MIME] = formatter
    # The list of formats IPython computes is fixed when the shell starts;
    # without this the new one would never be asked.
    if TABLE_MIME not in ip.display_formatter.active_types:
        ip.display_formatter.active_types.append(TABLE_MIME)
    # By the module a class reports. pandas 3 reports its public classes as
    # `pandas`; before 3 they were `pandas.core.frame` and `pandas.core.series`
    # (a notebook may pip-install an older pandas). Registered under the old
    # name only, every pandas 3 frame fell through to HTML (found in the
    # kernel image, 2026-12-16).
    for module in ("pandas", "pandas.core.frame"):
        formatter.for_type_by_name(module, "DataFrame", _pandas_frame)
    for module in ("pandas", "pandas.core.series"):
        formatter.for_type_by_name(module, "Series", _pandas_series)
    formatter.for_type_by_name("polars.dataframe.frame", "DataFrame", _polars_frame)
    formatter.for_type_by_name("polars.series.series", "Series", _polars_series)

    # Every altair chart (layered, concatenated, faceted) shares TopLevelMixin,
    # and a formatter looks a value up along its class's MRO.
    for version, mime in VEGALITE_MIMES.items():
        vl = _vegalite_formatter(mime)(parent=ip.display_formatter)
        ip.display_formatter.formatters[mime] = vl
        if mime not in ip.display_formatter.active_types:
            ip.display_formatter.active_types.append(mime)
        vl.for_type_by_name(f"altair.vegalite.{version}.api", "TopLevelMixin", _altair_spec)
