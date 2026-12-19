// The Python a stream node's generated code calls, emitted once per program.
//
// COMMON is what every stream node on the newer path needs: the exception a
// message that cannot become a row raises, and _StreamBad, which keeps it as
// text, sets it aside in the quarantine, or stops the run, as the node says.
// Quarantined messages are posted to the platform BEFORE the load, through the
// same callback a continuous run reports on; a post that fails stops the run,
// so the cursor does not move and the next run reads them again. Nothing is
// lost and, by the quarantine's unique position, nothing is kept twice.
//
// REGISTRY is the Confluent-compatible schema registry client and its three
// decoders (Avro by fastavro, JSON Schema validated by jsonschema, Protobuf by
// the protobuf runtime). Protobuf takes the registry's own descriptor where it
// serves one, and otherwise reads the .proto text itself: Karapace 6.2 answers
// 500 for the descriptor of any schema with references (checked against its
// source, 2026-12-19). Reasons name the rule a message broke and the schema
// id, never a value from the message: they are shown in the editor and kept
// beside the sealed payload.
//
// Kept as plain Python text so a test can run it as it is emitted.

const COMMON = String.raw`import json as _json
import os


class _Unreadable(Exception):
    """A message that cannot become a row. The reason names the rule it broke, never its values."""

    def __init__(self, reason, schema_id=None):
        super().__init__(reason)
        self.schema_id = schema_id


_QUARANTINE_KEEP_MAX = 1000
_QUARANTINE_PAYLOAD_MAX = 16384


def _as_text(raw):
    if raw is None:
        return None
    return raw.decode('utf-8', 'replace') if isinstance(raw, (bytes, bytearray)) else str(raw)


class _StreamBad:
    """What a stream node does with a message it cannot read: keep it as text, set it aside, or stop."""

    def __init__(self, node, policy, source):
        self.node, self.policy, self.source = node, policy, source
        self.rows, self.count = [], 0

    def take(self, err, position, raw, key, ts):
        reason = str(err)
        if self.policy == 'fail':
            raise RuntimeError('[stream] message ' + position + ' cannot be read: ' + reason)
        if self.policy == 'keep':
            return {'value': _as_text(raw)}
        import base64 as _b64
        self.count += 1
        if len(self.rows) < _QUARANTINE_KEEP_MAX:
            b = bytes(raw) if isinstance(raw, (bytes, bytearray)) else (str(raw).encode('utf-8') if raw is not None else b'')
            self.rows.append({
                'position': position,
                'reason': reason[:500],
                'schema_id': getattr(err, 'schema_id', None),
                'payload': _b64.b64encode(b[:_QUARANTINE_PAYLOAD_MAX]).decode('ascii'),
                'payload_bytes': len(b),
                'key': None if key is None else str(key)[:1000],
                'time': ts,
                'source': self.source,
            })
        return None

    def flush(self):
        if not self.count:
            return
        if os.environ.get('AGENTSWARMS_ETL_PREVIEW') == '1':
            print('[etl] stream: ' + str(self.count) + ' message(s) cannot be read and would be quarantined; the first, '
                  + self.rows[0]['position'] + ': ' + self.rows[0]['reason'])
            return
        import time as _time
        import httpx as _hx
        for i in range(0, len(self.rows), 100):
            # A platform that cannot be reached for a moment is tried again;
            # a refusal (4xx) is not, and either way the run stops rather
            # than load past messages that were not kept.
            why = ''
            for attempt in range(3):
                if attempt:
                    _time.sleep(2 * attempt)
                try:
                    r = _hx.post(
                        os.environ['AGENTSWARMS_ORIGIN'].rstrip('/') + '/api/notebook/runtime/result',
                        json={'partial': True, 'quarantine': {'node': self.node, 'rows': self.rows[i:i + 100]}},
                        headers={'Authorization': 'Bearer ' + os.environ.get('AGENTSWARMS_TOKEN', '')},
                        timeout=60,
                    )
                except _hx.HTTPError as e:
                    why = type(e).__name__
                    continue
                try:
                    answer = r.json() or {}
                except Exception:
                    answer = {}
                if r.status_code == 200 and answer.get('quarantine_ok'):
                    why = ''
                    break
                why = 'HTTP ' + str(r.status_code) + (': ' + str(answer['error'])[:300] if answer.get('error') else '')
                if r.status_code < 500:
                    break
            if why:
                raise RuntimeError('[stream] the quarantined messages could not be recorded (' + why
                                   + '), so the run stops and the next one reads them again')
        kept = '' if len(self.rows) == self.count else ' (' + str(len(self.rows)) + ' kept, the rest counted)'
        print('[etl] stream: ' + str(self.count) + ' message(s) quarantined' + kept)
`;

const REGISTRY = String.raw`def _zigzag(b, i):
    shift, result = 0, 0
    while True:
        if i >= len(b):
            raise _Unreadable('the Protobuf message index is cut short')
        byte = b[i]
        i += 1
        result |= (byte & 0x7F) << shift
        if not byte & 0x80:
            break
        shift += 7
        if shift > 63:
            raise _Unreadable('the Protobuf message index is malformed')
    return (result >> 1) ^ -(result & 1), i


def _plain(v):
    # Values pandas and the loaders take as they are: UUIDs as text, nested values walked.
    import uuid as _uuid
    if isinstance(v, dict):
        return {k: _plain(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_plain(x) for x in v]
    if isinstance(v, _uuid.UUID):
        return str(v)
    return v


_PB_SCALARS = {
    'double': 1, 'float': 2, 'int64': 3, 'uint64': 4, 'int32': 5, 'fixed64': 6, 'fixed32': 7, 'bool': 8,
    'string': 9, 'bytes': 12, 'uint32': 13, 'sfixed32': 15, 'sfixed64': 16, 'sint32': 17, 'sint64': 18,
}


def _proto_tokens(text):
    import re as _re
    text = _re.sub(r'/\*.*?\*/', ' ', text, flags=_re.S)
    text = _re.sub(r'//[^\n]*', ' ', text)
    return _re.findall(r'"(?:[^"\\]|\\.)*"|\'(?:[^\'\\]|\\.)*\'|[A-Za-z_][A-Za-z0-9_.]*|\.[A-Za-z_][A-Za-z0-9_.]*|-?\d[\w.+-]*|\S', text)


def _proto_parse(text, name):
    """A .proto file's text as a FileDescriptorProto, for registries that will not serialize one.

    The declarations a message's shape needs: package, imports, messages (nested), enums, fields
    with their labels, oneofs, maps and proto3 optional. Options, reserved ranges, extensions and
    services are read past. Type names are left as written and resolved by _proto_link.
    """
    from google.protobuf import descriptor_pb2 as _d
    t = _proto_tokens(text)
    pos = [0]

    def peek(k=0):
        return t[pos[0] + k] if pos[0] + k < len(t) else None

    def take(expect=None):
        tok = peek()
        if tok is None:
            raise _Unreadable('the schema text ends early')
        if expect is not None and tok != expect:
            raise _Unreadable('the schema text has ' + repr(tok) + ' where ' + repr(expect) + ' belongs')
        pos[0] += 1
        return tok

    def skip_statement():
        depth = 0
        while True:
            tok = take()
            if tok == '{':
                depth += 1
            elif tok == '}':
                depth -= 1
                if depth <= 0:
                    return
            elif tok == ';' and depth == 0:
                return

    def skip_options():
        if peek() == '[':
            depth = 0
            while True:
                tok = take()
                if tok == '[':
                    depth += 1
                elif tok == ']':
                    depth -= 1
                    if depth == 0:
                        return

    fd = _d.FileDescriptorProto(name=name)

    def parse_enum(into):
        e = into.add()
        e.name = take()
        take('{')
        while peek() != '}':
            if peek() in ('option', 'reserved'):
                skip_statement()
                continue
            if peek() == ';':
                take()
                continue
            v = e.value.add()
            v.name = take()
            take('=')
            v.number = int(take(), 0)
            skip_options()
            take(';')
        take('}')

    def parse_field(m, label, oneof_index=None):
        f = m.field.add()
        typ = take()
        if typ == 'map':
            take('<')
            kt = take()
            take(',')
            vt = take()
            take('>')
            f.name = take()
            take('=')
            f.number = int(take(), 0)
            skip_options()
            take(';')
            entry = m.nested_type.add()
            entry.name = ''.join(p[:1].upper() + p[1:] for p in f.name.split('_')) + 'Entry'
            entry.options.map_entry = True
            for n, (fname, ft) in enumerate((('key', kt), ('value', vt)), start=1):
                ef = entry.field.add(name=fname, number=n, label=1)
                if ft in _PB_SCALARS:
                    ef.type = _PB_SCALARS[ft]
                else:
                    ef.type_name = ft
            f.label = 3
            f.type_name = entry.name
            return
        if typ == 'group':
            raise _Unreadable('proto2 groups are not supported')
        f.name = take()
        take('=')
        f.number = int(take(), 0)
        skip_options()
        take(';')
        f.label = {'repeated': 3, 'required': 2}.get(label, 1)
        if typ in _PB_SCALARS:
            f.type = _PB_SCALARS[typ]
        else:
            f.type_name = typ
        if oneof_index is not None:
            f.oneof_index = oneof_index
        elif label == 'optional' and fd.syntax == 'proto3':
            # Its synthetic oneof is added after the message's real ones, as protoc orders them.
            f.proto3_optional = True

    def parse_message(into):
        m = into.add()
        m.name = take()
        take('{')
        while peek() != '}':
            tok = peek()
            if tok == 'message':
                take()
                parse_message(m.nested_type)
            elif tok == 'enum':
                take()
                parse_enum(m.enum_type)
            elif tok == 'oneof':
                take()
                o = m.oneof_decl.add()
                o.name = take()
                idx = len(m.oneof_decl) - 1
                take('{')
                while peek() != '}':
                    if peek() == 'option':
                        skip_statement()
                        continue
                    parse_field(m, None, idx)
                take('}')
            elif tok in ('option', 'reserved', 'extensions', 'extend'):
                skip_statement()
            elif tok == ';':
                take()
            elif tok in ('optional', 'repeated', 'required'):
                take()
                parse_field(m, tok)
            else:
                parse_field(m, None)
        take('}')
        for f in m.field:
            if f.proto3_optional:
                o = m.oneof_decl.add()
                o.name = '_' + f.name
                f.oneof_index = len(m.oneof_decl) - 1

    while peek() is not None:
        tok = take()
        if tok == 'syntax':
            take('=')
            fd.syntax = take().strip('"\'')
            take(';')
        elif tok == 'edition':
            raise _Unreadable('Protobuf editions are not supported')
        elif tok == 'package':
            fd.package = take()
            take(';')
        elif tok == 'import':
            if peek() in ('public', 'weak'):
                take()
            fd.dependency.append(take().strip('"\''))
            take(';')
        elif tok == 'message':
            parse_message(fd.message_type)
        elif tok == 'enum':
            parse_enum(fd.enum_type)
        elif tok in ('option', 'service', 'extend'):
            skip_statement()
        elif tok == ';':
            continue
        else:
            raise _Unreadable('the schema text has ' + repr(tok) + ' at the top level')
    if not fd.syntax:
        fd.syntax = 'proto2'
    return fd


def _proto_link(files):
    """Resolve every type name in the files (parsed above, or as served) the way protoc scopes them."""
    kinds = {}

    def collect(prefix, msgs, enums):
        for e in enums:
            kinds[prefix + '.' + e.name] = 14
        for m in msgs:
            full = prefix + '.' + m.name
            kinds[full] = 11
            collect(full, m.nested_type, m.enum_type)

    for f in files:
        collect('.' + f.package if f.package else '', f.message_type, f.enum_type)

    def known(prefix):
        return prefix in kinds or any(k.startswith(prefix + '.') for k in kinds)

    def resolve(name, scope):
        # protoc's rule: find the first component in the innermost scope that has it, then the rest under it.
        if name.startswith('.'):
            return name if name in kinds else None
        first, _, rest = name.partition('.')
        parts = scope.split('.')[1:] if scope else []
        while True:
            cand = '.' + '.'.join(parts + [first])
            if known(cand):
                full = cand + ('.' + rest if rest else '')
                if full in kinds:
                    return full
            if not parts:
                return None
            parts.pop()

    def link(scope, msgs):
        for m in msgs:
            inner = scope + '.' + m.name
            for f in m.field:
                if f.type_name and not f.type:
                    full = resolve(f.type_name, inner)
                    if full is None:
                        raise _Unreadable('the schema uses a type it does not define or import: ' + f.type_name)
                    f.type_name = full
                    f.type = kinds[full]
            link(inner, m.nested_type)

    for f in files:
        link('.' + f.package if f.package else '', f.message_type)


class _Registry:
    """A Confluent-compatible schema registry, and the decoders for the schemas it serves.

    Every message carries a magic byte 0 and a four-byte schema id; the schema is fetched once per
    id and cached for the run. A registry that cannot be reached, or refuses the credentials, fails
    the run (it is retried, and the messages are read again); a message whose schema the registry
    does not have, or that does not decode with it, is unreadable and goes where the node says.
    """

    def __init__(self, url, user, password, topic='', token=''):
        self.url = url.rstrip('/')
        self.user, self.password = user, password
        # A built-in registry (the app's own) is read with the run's session token.
        self.token = token
        # The topic the node reads: a registry gives one schema id to every subject that registered
        # the same schema, and the subject reported for it should be this topic's own.
        self.topic = topic
        self.cache = {}
        self.meta = {}
        # The value schemas met, for the new-schema alert. Keys are left out: a key schema shared
        # across topics (a plain string, say) would announce itself on every topic that uses it.
        self.seen = {}

    def _get(self, path, soft=False):
        import urllib.request as _ur, urllib.error as _ue, base64 as _b64
        req = _ur.Request(self.url + path, headers={'Accept': 'application/vnd.schemaregistry.v1+json, application/json'})
        if self.token:
            req.add_header('Authorization', 'Bearer ' + self.token)
        elif self.user:
            req.add_header('Authorization', 'Basic ' + _b64.b64encode((self.user + ':' + self.password).encode('utf-8')).decode('ascii'))
        try:
            with _ur.urlopen(req, timeout=30) as r:
                return _json.loads(r.read().decode('utf-8'))
        except _ue.HTTPError as e:
            if e.code == 404 or soft:
                return None
            if e.code in (401, 403):
                raise RuntimeError('[registry] the schema registry refused the credentials (HTTP ' + str(e.code) + ')')
            raise RuntimeError('[registry] the schema registry answered HTTP ' + str(e.code) + ' for ' + path.split('?')[0])
        except _ue.URLError as e:
            if soft:
                return None
            raise RuntimeError('[registry] the schema registry could not be reached: ' + str(e.reason)[:200])

    def _version(self, subject, version):
        import urllib.parse as _up
        v = self._get('/subjects/' + _up.quote(subject, safe='') + '/versions/' + str(version))
        if v is None:
            raise _Unreadable('the schema refers to ' + subject + ' version ' + str(version) + ', which the registry does not have')
        return v

    def key_text(self, raw):
        # A key written through the registry, as text: a string as itself, anything else as JSON.
        # A key that is not in its format, or does not decode, reads as plain text: keys are never quarantined.
        if isinstance(raw, (bytes, bytearray)) and len(raw) >= 5 and raw[0] == 0:
            try:
                row, _sid = self.decode(raw, record=False)
                v = row.get('value') if set(row) == {'value'} else row
                return v if isinstance(v, str) else _json.dumps(v, default=str, sort_keys=True)
            except _Unreadable:
                pass
        return _as_text(raw)

    def decode(self, raw, record=True):
        if raw is None:
            return {}, None
        b = bytes(raw)
        if len(b) < 5 or b[0] != 0:
            raise _Unreadable('not in the schema registry format (no magic byte and schema id)')
        sid = int.from_bytes(b[1:5], 'big')
        dec = self._decoder(sid, record)
        try:
            row = dec(b[5:])
        except _Unreadable as e:
            e.schema_id = sid
            raise
        except Exception as e:
            raise _Unreadable('does not decode with schema ' + str(sid) + ' (' + type(e).__name__ + ')', sid)
        return _plain(row), sid

    def _decoder(self, sid, record=True):
        hit = self.cache.get(sid)
        if isinstance(hit, _Unreadable):
            raise hit
        if hit is None:
            hit = self._build(sid)
        if record and sid in self.meta:
            self.seen[str(sid)] = self.meta[sid]
        return hit

    def _subject_of(self, sid):
        # Which subject and version to name for an id several subjects share: the topic's value
        # subject, then any of the topic's own, then the newest of the rest.
        where = self._get('/schemas/ids/' + str(sid) + '/versions', soft=True) or []
        pairs = [w for w in where if isinstance(w, dict) and w.get('subject')]
        if not pairs:
            return {}
        t = self.topic

        def rank(w):
            subj = w['subject']
            if t and subj == t + '-value':
                return 0
            if t and subj.startswith(t):
                return 1
            return 2

        return sorted(pairs, key=lambda w: (rank(w), -int(w.get('version') or 0)))[0]

    def _build(self, sid):
        try:
            s = self._get('/schemas/ids/' + str(sid))
            if s is None:
                raise _Unreadable('schema id ' + str(sid) + ' is not in the registry', sid)
            kind = (s.get('schemaType') or 'AVRO').upper()
            refs = s.get('references') or []
            if kind == 'AVRO':
                dec, fields = self._avro(s['schema'], refs)
            elif kind == 'JSON':
                dec, fields = self._jsonschema(sid, s['schema'], refs)
            elif kind == 'PROTOBUF':
                dec, fields = self._protobuf(sid, s['schema'], refs)
            else:
                raise _Unreadable('schema id ' + str(sid) + ' is of a type this reader does not know: ' + kind, sid)
        except _Unreadable as e:
            e.schema_id = sid
            self.cache[sid] = e
            raise
        best = self._subject_of(sid)
        self.meta[sid] = {'type': kind, 'subject': best.get('subject'), 'version': best.get('version'), 'fields': fields}
        self.cache[sid] = dec
        return dec

    def _avro(self, text, refs):
        import io as _io
        import fastavro as _fa
        named = {}

        def load(rs, depth=0):
            if depth > 20:
                raise _Unreadable('the schema references nest too deeply')
            for r in rs:
                v = self._version(r['subject'], r['version'])
                load(v.get('references') or [], depth + 1)
                _fa.parse_schema(_json.loads(v['schema']), named_schemas=named)

        load(refs)
        tree = _json.loads(text)
        parsed = _fa.parse_schema(tree, named_schemas=named)

        def dec(body):
            v = _fa.schemaless_reader(_io.BytesIO(body), parsed)
            return v if isinstance(v, dict) else {'value': v}

        def tname(t):
            if isinstance(t, list):
                return '|'.join(tname(x) for x in t)
            if isinstance(t, dict):
                return t.get('logicalType') or t.get('type') if isinstance(t.get('type'), str) else tname(t.get('type'))
            return str(t)

        fields = {f['name']: tname(f['type']) for f in tree.get('fields', [])} if isinstance(tree, dict) else {}
        return dec, fields

    def _jsonschema(self, sid, text, refs):
        tree = _json.loads(text)
        validator = None
        try:
            import jsonschema as _js
            resources = []
            for r in refs:
                v = self._version(r['subject'], r['version'])
                resources.append((r['name'], _json.loads(v['schema'])))
            cls = _js.validators.validator_for(tree)
            if resources:
                from referencing import Registry as _RR, Resource as _Res
                from referencing.jsonschema import DRAFT202012 as _D
                reg = _RR().with_resources([(n, _Res.from_contents(c, default_specification=_D)) for n, c in resources])
                validator = cls(tree, registry=reg)
            else:
                validator = cls(tree)
        except ImportError:
            validator = None

        def dec(body):
            try:
                v = _json.loads(body.decode('utf-8'))
            except Exception as e:
                raise _Unreadable('is not JSON (' + type(e).__name__ + ')')
            if validator is not None:
                errs = sorted(validator.iter_errors(v), key=lambda e: list(e.absolute_path))
                if errs:
                    e = errs[0]
                    at = '/'.join(str(p) for p in e.absolute_path) or 'the message'
                    rule = e.validator + (' ' + _json.dumps(e.validator_value)[:80] if e.validator in ('type', 'required', 'enum', 'format', 'minimum', 'maximum', 'pattern') else '')
                    raise _Unreadable('does not match JSON schema ' + str(sid) + ': ' + at + ' fails ' + rule
                                      + ('' if len(errs) == 1 else ' (and ' + str(len(errs) - 1) + ' more)'))
            return v if isinstance(v, dict) else {'value': v}

        props = tree.get('properties') or {} if isinstance(tree, dict) else {}
        fields = {}
        for k, p in props.items():
            t = p.get('type') if isinstance(p, dict) else None
            fields[k] = t if isinstance(t, str) else ('|'.join(t) if isinstance(t, list) else ('ref' if isinstance(p, dict) and '$ref' in p else 'any'))
        return dec, fields

    def _protobuf(self, sid, text, refs):
        import base64 as _b64
        from google.protobuf import descriptor_pb2 as _d, descriptor_pool as _dp, message_factory as _mf
        files = {}

        def wkt(dep):
            import importlib as _il
            _il.import_module('google.protobuf.' + dep.rsplit('/', 1)[-1][:-len('.proto')] + '_pb2')
            p = _d.FileDescriptorProto()
            _dp.Default().FindFileByName(dep).CopyToProto(p)
            return p

        def serialized(i, name):
            s = self._get('/schemas/ids/' + str(i) + '?format=serialized', soft=True)
            if not s or 'schema' not in s:
                return None
            try:
                p = _d.FileDescriptorProto.FromString(_b64.b64decode(s['schema']))
            except Exception:
                return None
            p.name = name
            return p

        def load(name, i, txt, rs, depth=0):
            if depth > 20:
                raise _Unreadable('the schema references nest too deeply')
            for r in rs:
                if r['name'] in files:
                    continue
                v = self._version(r['subject'], r['version'])
                load(r['name'], v.get('id'), v['schema'], v.get('references') or [], depth + 1)
            # The registry's own descriptor first; its text, read here, when it will not give one
            # (Karapace 6.2 refuses for a schema with references).
            p = serialized(i, name) if i is not None else None
            if p is None:
                p = _proto_parse(txt, name)
                _proto_link(list(files.values()) + [p] + [wkt(dep) for dep in p.dependency if dep.startswith('google/protobuf/')])
            files[name] = p

        main = 'schema_' + str(sid) + '.proto'
        load(main, sid, text, refs)
        pool = _dp.DescriptorPool()
        added = set()

        def add(name):
            if name in added:
                return
            p = files.get(name)
            if p is None:
                if not name.startswith('google/protobuf/'):
                    raise _Unreadable('the schema imports ' + name + ', which it gives no reference for')
                p = wkt(name)
            for dep in p.dependency:
                add(dep)
            pool.Add(p)
            added.add(name)

        for name in files:
            add(name)
        top = files[main]
        if not top.message_type:
            raise _Unreadable('schema ' + str(sid) + ' defines no message')
        cache = {}

        def message_class(indexes):
            key = tuple(indexes)
            if key not in cache:
                try:
                    m = top.message_type[indexes[0]]
                    path = [m.name]
                    for i in indexes[1:]:
                        m = m.nested_type[i]
                        path.append(m.name)
                except IndexError:
                    raise _Unreadable('the message index points past schema ' + str(sid))
                full = (top.package + '.' if top.package else '') + '.'.join(path)
                cache[key] = _mf.GetMessageClass(pool.FindMessageTypeByName(full))
            return cache[key]

        def rep(f):
            r = getattr(f, 'is_repeated', None)
            return r if r is not None else f.label == 3

        def value(f, v):
            if f.message_type is not None:
                n = f.message_type.full_name
                if n == 'google.protobuf.Timestamp':
                    import datetime as _dt
                    return v.ToDatetime(tzinfo=_dt.timezone.utc)
                if n.startswith('google.protobuf.') and n.endswith('Value') and 'value' in f.message_type.fields_by_name and len(f.message_type.fields) == 1:
                    return v.value
                return plain(v)
            if f.enum_type is not None:
                ev = f.enum_type.values_by_number.get(v)
                return ev.name if ev is not None else v
            return v

        def plain(m):
            out = {}
            for f in m.DESCRIPTOR.fields:
                v = getattr(m, f.name)
                if f.message_type is not None and f.message_type.GetOptions().map_entry:
                    vf = f.message_type.fields_by_name['value']
                    out[f.name] = {k: value(vf, x) for k, x in v.items()}
                elif rep(f):
                    out[f.name] = [value(f, x) for x in v]
                elif (f.message_type is not None or f.containing_oneof is not None) and not m.HasField(f.name):
                    # Not set, as opposed to set to its default: a oneof's other members, an
                    # optional left out, a message field never written.
                    out[f.name] = None
                else:
                    out[f.name] = value(f, v)
            return out

        def dec(body):
            n, i = _zigzag(body, 0)
            if n == 0:
                idx = [0]
            else:
                if n < 0 or n > 32:
                    raise _Unreadable('the Protobuf message index is malformed')
                idx = []
                for _ in range(n):
                    x, i = _zigzag(body, i)
                    idx.append(x)
            return plain(message_class(idx).FromString(body[i:]))

        names = {1: 'double', 2: 'float', 3: 'int64', 4: 'uint64', 5: 'int32', 8: 'bool', 9: 'string', 11: 'message',
                 12: 'bytes', 13: 'uint32', 14: 'enum'}
        first = top.message_type[0]
        entries = {n.name: n for n in first.nested_type if n.options.map_entry}

        def tname(f):
            if f.type_name:
                return f.type_name.rsplit('.', 1)[-1]
            return names.get(f.type, 'number')

        fields = {}
        for f in first.field:
            e = entries.get(f.type_name.rsplit('.', 1)[-1]) if f.type_name else None
            if e is not None:
                fields[f.name] = 'map<' + tname(e.field[0]) + ',' + tname(e.field[1]) + '>'
            else:
                fields[f.name] = tname(f) + ('[]' if f.label == 3 else '')
        return dec, fields
`;

/** The helper block for a program whose stream nodes need it. */
export function streamHelpersPython(opts: { registry: boolean }): string {
  return opts.registry ? `${COMMON}\n\n${REGISTRY}` : COMMON;
}
