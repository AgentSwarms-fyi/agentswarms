// Schema registry decoding, quarantine and drift alerts for streaming ETL.
//
// What a Kafka node set to the registry must say, the code it runs, the Python
// that decodes Avro, Protobuf and JSON Schema (run here in the runtime image
// with a fake registry, so no Kafka is needed), the quarantine that keeps what
// cannot be read, and the alerts a run raises. The end-to-end run against a
// real Kafka and Karapace is deploy/ci/schema-registry/run.sh.
import { readFileSync } from "node:fs";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  prepareRunner,
  PYTHON_START_TIMEOUT_MS,
  pythonRunner,
  pythonTimeoutMs,
  runPython,
} from "../fixtures/runtimeImage";

import { compileGraph, compilePreview, requirementsFor, type EtlGraph } from "@/utils/etl/codegen";
import { continuousWrapper } from "@/utils/etl/continuous";
import { schemaFields } from "@/utils/etl/registrySchema";
import { compileSparkGraph } from "@/utils/etl/sparkCodegen";
import {
  badMessagePolicy,
  defaultStreamConfig,
  FASTAVRO_REQUIREMENT,
  registryHost,
  streamEgressHosts,
  streamMetaColumns,
  streamNeedsHelpers,
  streamSecretEnv,
  streamSourcePython,
  validateStreamSource,
  type KafkaSourceConfig,
  type KinesisSourceConfig,
} from "@/utils/etl/streaming";
import { streamHelpersPython } from "@/utils/etl/streamPython";

// ── The fakes recordEtlQuarantine and reportStreamFindings run against ──────

type Op = { table: string; op: string; args: unknown[] };
const ops: Op[] = [];
let runRow: Record<string, unknown> | null = null;
let quarantineCount = 0;
let registryState: string | null = null;
let upsertError: { message: string } | null = null;
const notified: { title: string; body: string; link?: string }[] = [];
let sealFails = false;

vi.mock("@/integrations/supabase/client.server", () => {
  const from = (table: string) => {
    const q: Record<string, unknown> = {};
    const chain =
      (op: string) =>
      (...args: unknown[]) => {
        ops.push({ table, op, args });
        return q;
      };
    for (const op of ["select", "eq", "in", "order", "limit", "delete"]) q[op] = chain(op);
    q.maybeSingle = () => {
      if (table === "etl_runs") return Promise.resolve({ data: runRow, error: null });
      if (table === "etl_pipeline_state") {
        return Promise.resolve({
          data: registryState === null ? null : { cursor_value: registryState },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    };
    q.upsert = (rows: unknown, opts: unknown) => {
      ops.push({ table, op: "upsert", args: [rows, opts] });
      if (table === "etl_pipeline_state") {
        registryState = (rows as { cursor_value: string }).cursor_value;
      }
      return Promise.resolve({ error: table === "etl_quarantine" ? upsertError : null });
    };
    // A head count: `select("id", { count: "exact", head: true }).eq(...)` awaited.
    q.then = (resolve: (v: unknown) => void) =>
      resolve({ data: null, error: null, count: quarantineCount });
    return q;
  };
  return { supabaseAdmin: { from, rpc: () => Promise.resolve({ data: 0, error: null }) } };
});

vi.mock("@/utils/chat/sealedThreads.server", () => ({
  sealJson: async (value: unknown, opts: { where: string }) => {
    if (sealFails) {
      const { DataKeyUnavailableError } = await import("@/utils/kms/keyHierarchy.server");
      throw new DataKeyUnavailableError("no key");
    }
    return { sealed: JSON.stringify(value), where: opts.where };
  },
  openJson: async (stored: { sealed: string }) => JSON.parse(stored.sealed),
  unreadableReason: (e: Error) => e.message,
}));

vi.mock("@/utils/kms/keyHierarchy.server", () => ({
  DataKeyUnavailableError: class DataKeyUnavailableError extends Error {},
}));

vi.mock("@/utils/notify.server", () => ({
  notifyUser: async (_user: string, n: { title: string; body: string; link?: string }) => {
    notified.push(n);
  },
}));

const rd = (p: string) => readFileSync(p, "utf8");

const kafka = (over: Partial<KafkaSourceConfig> = {}): KafkaSourceConfig => ({
  ...(defaultStreamConfig("kafka") as KafkaSourceConfig),
  brokers: "sr-kafka:9092",
  topic: "orders",
  ...over,
});
const registry = (over: Partial<KafkaSourceConfig> = {}) =>
  kafka({ format: "registry", registry_url: "http://sr-registry:8081", ...over });

const graphWith = (source: unknown, target: Record<string, unknown> = {}): EtlGraph =>
  ({
    nodes: [
      { id: "n1", kind: "source", label: "orders", config: source },
      {
        id: "t1",
        kind: "target",
        label: "out",
        config: {
          type: "object_storage",
          dataset: "raw",
          table: "orders",
          format: "parquet",
          write_mode: "append",
          ...target,
        },
      },
    ],
    edges: [{ id: "e1", from: "n1", to: "t1" }],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any;

// ── What a node must say ────────────────────────────────────────────────────

describe("what a registry node must say", () => {
  it("needs a registry URL that is http(s), carries no credentials, and both secrets or neither", () => {
    expect(validateStreamSource(registry({ registry_url: "" }))).toMatch(
      /registry URL is required/,
    );
    expect(validateStreamSource(registry({ registry_url: "sr-registry:8081" }))).toMatch(
      /starts with http/,
    );
    expect(validateStreamSource(registry({ registry_url: "http://u:p@sr-registry:8081" }))).toMatch(
      /in secrets, not in its URL/,
    );
    expect(validateStreamSource(registry({ registry_username_secret: "SR_USER" }))).toMatch(
      /both its username and password secrets, or neither/,
    );
    expect(
      validateStreamSource(
        registry({ registry_username_secret: "SR_USER", registry_password_secret: "bad name" }),
      ),
    ).toMatch(/letters, digits and underscores/);
    expect(validateStreamSource(registry())).toBeNull();
  });

  it("reads a registry from Kafka only, and refuses a policy it does not know", () => {
    const kinesis = {
      ...(defaultStreamConfig("kinesis") as KinesisSourceConfig),
      stream: "s",
      access_key_secret: "A",
      secret_key_secret: "B",
      format: "registry",
    } as unknown as KinesisSourceConfig;
    expect(validateStreamSource(kinesis)).toMatch(/read from Kafka topics/);
    expect(validateStreamSource(kafka({ bad_messages: "drop" as unknown as "keep" }))).toMatch(
      /quarantined, stops the run, or is kept as text/,
    );
  });

  it("a new node quarantines; a node saved before the choice keeps, and is emitted as before", () => {
    expect(defaultStreamConfig("kafka").bad_messages).toBe("quarantine");
    expect(defaultStreamConfig("kinesis").bad_messages).toBe("quarantine");
    expect(defaultStreamConfig("pubsub").bad_messages).toBe("quarantine");
    const saved = kafka({ bad_messages: undefined });
    expect(badMessagePolicy(saved)).toBe("keep");
    expect(streamNeedsHelpers(saved)).toBe(false);
    expect(streamNeedsHelpers(kafka())).toBe(true);
    expect(streamNeedsHelpers(registry({ bad_messages: "keep" }))).toBe(true);
  });

  it("resolves the registry's secrets only when the node uses them", () => {
    const stem = "ETL_N1";
    expect(streamSecretEnv(stem, registry()).map((s) => s.env)).toEqual([]);
    expect(
      streamSecretEnv(
        stem,
        registry({ registry_username_secret: "SR_USER", registry_password_secret: "SR_PASS" }),
      ),
    ).toEqual([
      { env: "ETL_N1_REGISTRY_USERNAME", secret: "SR_USER" },
      { env: "ETL_N1_REGISTRY_PASSWORD", secret: "SR_PASS" },
    ]);
    // A JSON node with registry secrets left over from an earlier choice does not resolve them.
    expect(
      streamSecretEnv(
        stem,
        kafka({ registry_username_secret: "SR_USER", registry_password_secret: "SR_PASS" }),
      ),
    ).toEqual([]);
  });

  it("puts the registry's host, not its port or path, beside the brokers on the egress check", () => {
    expect(streamEgressHosts(registry())).toEqual(["sr-kafka", "sr-registry"]);
    expect(registryHost("https://psrc-1.eu-central-1.aws.confluent.cloud/x")).toBe(
      "psrc-1.eu-central-1.aws.confluent.cloud",
    );
    expect(registryHost("http://[::1]:8081")).toBe("::1");
    expect(streamEgressHosts(kafka())).toEqual(["sr-kafka"]);
  });
});

// ── The code a run executes ─────────────────────────────────────────────────

describe("the code a registry node runs", () => {
  it("decodes through the registry, keys too, and reports what it met", () => {
    const py = streamSourcePython("n1", "ETL_N1", registry());
    expect(py).toContain(
      "_reg = _Registry(os.environ['ETL_N1_REGISTRY_URL'], os.environ.get('ETL_N1_REGISTRY_USERNAME', ''), os.environ.get('ETL_N1_REGISTRY_PASSWORD', ''), \"orders\")",
    );
    expect(py).toContain("row['_stream_schema_id'] = _sid");
    expect(py).toContain("_kt = _reg.key_text(_k)");
    expect(py).toContain("_bad = _StreamBad('n1', 'quarantine', \"orders\")");
    expect(py).toContain("'schemas': _reg.seen");
    expect(py).toContain("global _stream_last_n1, _stream_info_n1");
    // An empty frame still has the schema id column, so the shape is stable.
    expect(streamMetaColumns(registry())).toContain("_stream_schema_id");
    expect(py).toContain('"_stream_schema_id"]');
  });

  it("sets a message aside before the load, past its position, and counts it toward the cap", () => {
    const py = streamSourcePython("n1", "ETL_N1", registry());
    expect(py).toContain("while (len(rows) + _bad.count) < _max:");
    const take = py.indexOf(
      "row = _bad.take(_e, 'p' + str(msg.partition()) + '@' + str(msg.offset())",
    );
    const move = py.indexOf("nxt[str(msg.partition())] = msg.offset() + 1");
    const skip = py.indexOf("if row is None:");
    expect(take).toBeGreaterThan(0);
    expect(move).toBeGreaterThan(take);
    expect(skip).toBeGreaterThan(move);
    // Flushed in the source function: before any target loads.
    expect(py.indexOf("_bad.flush()")).toBeLessThan(py.indexOf("return pd.DataFrame("));
  });

  it("keeps every column any message had, not the first message's alone", () => {
    for (const cfg of [registry(), kafka({ bad_messages: "keep" })]) {
      const py = streamSourcePython("n1", "ETL_N1", cfg);
      expect(py).toContain("columns=(list(dict.fromkeys(k for r in rows for k in r)) if rows else");
      expect(py).not.toContain("list(rows[0].keys())");
    }
  });

  it("a JSON node that quarantines is strict about bytes and JSON; kinesis and pubsub take the same path", () => {
    const json = streamSourcePython("n1", "ETL_N1", kafka());
    expect(json).toContain("raise _Unreadable('is not JSON (' + type(_e).__name__ + ')')");
    expect(json).not.toContain("_Registry");
    const kinesis = streamSourcePython("n2", "ETL_N2", {
      ...(defaultStreamConfig("kinesis") as KinesisSourceConfig),
      stream: "orders-stream",
      access_key_secret: "A",
      secret_key_secret: "B",
    });
    expect(kinesis).toContain("row = _bad.take(_e, shard + '@' + str(rec['SequenceNumber'])");
    expect(kinesis).toContain("Limit=min(1000, _max - (len(rows) + _bad.count))");
    const pubsub = streamSourcePython("n3", "ETL_N3", {
      ...defaultStreamConfig("pubsub"),
      project: "p",
      subscription: "s",
      credentials_secret: "C",
    } as never);
    expect(pubsub).toContain("row = _bad.take(_e, str(m.message_id)");
    expect(pubsub).toContain(
      "nxt = {'acked': int(_cursor.get('acked', 0)) + len(rows) + _bad.count}",
    );
  });

  it("the compiled program carries the helpers once, the stream report, and the pinned decoder", () => {
    const graph = graphWith(registry());
    const code = compileGraph(graph);
    expect(code.split("class _Registry:").length - 1).toBe(1);
    expect(code.split("class _StreamBad:").length - 1).toBe(1);
    expect(code).toContain("_stream_info_n1 = None");
    expect(code).toContain("        _streams['n1'] = _stream_info_n1");
    expect(code).toContain("        'streams': _streams,");
    expect(requirementsFor(graph).split("\n")).toContain(FASTAVRO_REQUIREMENT);
    expect(FASTAVRO_REQUIREMENT).toBe("fastavro==1.14.0");
    // The preview is a second compiler: it needs the helpers too.
    expect(compilePreview(graph, "n1")).toContain("class _Registry:");
    // So is the Spark engine's, which lifts the same source function.
    const spark = compileSparkGraph(graph);
    expect(spark).toContain("class _Registry:");
    expect(spark).toContain("'streams': _streams,");
  });

  it("a node that keeps, as saved before, gets no helpers, no report and no decoder", () => {
    const graph = graphWith(kafka({ bad_messages: undefined }));
    const code = compileGraph(graph);
    expect(code).not.toContain("class _StreamBad:");
    expect(code).not.toContain("_stream_info_n1");
    expect(code).not.toContain("'streams': _streams");
    expect(requirementsFor(graph)).not.toContain("fastavro");
    // A JSON node that quarantines needs the common half only.
    const json = compileGraph(graphWith(kafka()));
    expect(json).toContain("class _StreamBad:");
    expect(json).not.toContain("class _Registry:");
  });
});

describe("drift a target logs, and an empty batch", () => {
  it("an empty batch is neither checked nor recorded as the shape", () => {
    const code = compileGraph(graphWith(kafka(), { schema_policy: "strict" }));
    const guard = code.indexOf("    if len(f_n1.index):");
    expect(guard).toBeGreaterThan(0);
    expect(code.indexOf("        _schemas['t1'] = {str(c): str(t)")).toBeGreaterThan(guard);
    expect(code).toContain("                raise RuntimeError('[schema] ' + _msg)");
    const spark = compileSparkGraph(graphWith(kafka(), { schema_policy: "strict" }));
    expect(spark).toContain("    if not _sdf.isEmpty():");
  });

  it("warn reports its drift in the run's metrics; evolve and strict do not add the key", () => {
    const warn = compileGraph(graphWith(kafka(), { schema_policy: "warn" }));
    expect(warn).toContain("                _drift['t1'] = _msg");
    expect(warn).toContain("        'drift': _drift,");
    expect(compileGraph(graphWith(kafka()))).not.toContain("'drift': _drift");
    expect(compileGraph(graphWith(kafka(), { schema_policy: "strict" }))).not.toContain(
      "'drift': _drift",
    );
  });

  it("a continuous run moves the shape it judges drift against after every tick", () => {
    const loop = continuousWrapper({ n1: "ETL_N1" }, { t1: "ETL_T1" });
    expect(loop).toContain('_SCHEMA_ENV = {"t1": "ETL_T1"}');
    expect(loop).toContain("os.environ[_stem + '_SCHEMA'] = json.dumps(v)");
    expect(loop).toContain("_s['quarantined'] += int((v or {}).get('quarantined') or 0)");
    expect(loop).toContain("total['drift'] = m.get('drift') or {}");
    const code = compileGraph(graphWith(kafka(), { schema_policy: "warn" }));
    expect(code).toContain('_SCHEMA_ENV = {"t1": "ETL_T1"}');
  });
});

// ── The Python itself, run where it runs ────────────────────────────────────

// What the helpers call, not just the packages' names: GitHub's machines have a
// protobuf from before GetMessageClass and no httpx, so a check on the package
// alone ran these there and failed on the machine, not on the code.
const RUNNER = pythonRunner(
  "import jsonschema, httpx; from google.protobuf.message_factory import GetMessageClass",
);

/** The helpers, a fake registry answering from a dict, and `body` after them. */
function program(body: string): string {
  return [
    streamHelpersPython({ registry: true }),
    "",
    "class FakeRegistry(_Registry):",
    "    def __init__(self, store):",
    "        super().__init__('http://fake', '', '')",
    "        self.store = store",
    "    def _get(self, path, soft=False):",
    "        return self.store.get(path)",
    "",
    "import struct",
    "def frame(sid, body, idx=b''):",
    "    return b'\\x00' + struct.pack('>I', sid) + idx + body",
    "",
    body,
  ].join("\n");
}

describe("the decoders, run", () => {
  beforeAll(() => prepareRunner(RUNNER), PYTHON_START_TIMEOUT_MS);

  it(
    "Protobuf with a reference, read from the .proto text when the registry will not serialize it",
    { timeout: pythonTimeoutMs(RUNNER) },
    async () => {
      if (!RUNNER) {
        console.warn("no protobuf+jsonschema and no runtime image; the decoders were not run");
        return;
      }
      const out = await runPython(
        RUNNER,
        program(
          [
            "common = 'syntax = \"proto3\";\\npackage shop;\\nmessage Money { string currency = 1; int64 cents = 2; }\\n'",
            'order = (\'syntax = "proto3";\\npackage shop;\\nimport "shop-common.proto";\\nimport "google/protobuf/timestamp.proto";\\n\'',
            "         'message Order { string id = 1; Money total = 2; google.protobuf.Timestamp at = 3; repeated string tags = 4;\\n'",
            "         '  map<string, Money> by_currency = 5; optional string note = 6; oneof pay { string card = 7; string cash = 8; } }\\n')",
            "reg = FakeRegistry({",
            "  '/schemas/ids/2': {'schemaType': 'PROTOBUF', 'schema': order, 'references': [{'name': 'shop-common.proto', 'subject': 'shop-common.proto', 'version': 1}]},",
            "  '/subjects/shop-common.proto/versions/1': {'id': 1, 'schema': common, 'schemaType': 'PROTOBUF'},",
            "  '/schemas/ids/2/versions': [{'subject': 'orders-value', 'version': 3}],",
            "})",
            "from google.protobuf import descriptor_pool, message_factory, descriptor_pb2, timestamp_pb2",
            "f1 = _proto_parse(common, 'shop-common.proto'); f2 = _proto_parse(order, 'o.proto')",
            "wkt = descriptor_pb2.FileDescriptorProto(); timestamp_pb2.DESCRIPTOR.CopyToProto(wkt)",
            "_proto_link([f1, f2, wkt])",
            "pool = descriptor_pool.DescriptorPool(); pool.Add(wkt); pool.Add(f1); pool.Add(f2)",
            "Order = message_factory.GetMessageClass(pool.FindMessageTypeByName('shop.Order'))",
            "o = Order(id='ORD-1', tags=['a'], card='4111'); o.total.currency = 'EUR'; o.total.cents = 1250",
            "o.at.seconds = 1797600000; o.by_currency['USD'].cents = 99",
            "row, sid = reg.decode(frame(2, o.SerializeToString(), b'\\x00'))",
            "print('ROW', sid, sorted(row.items(), key=lambda kv: kv[0]))",
            "print('SEEN', reg.seen['2']['subject'], reg.seen['2']['version'], reg.seen['2']['fields']['by_currency'])",
          ].join("\n"),
        ),
      );
      expect(out).toContain("ROW 2");
      expect(out).toContain("('total', {'currency': 'EUR', 'cents': 1250})");
      expect(out).toContain("('cash', None)");
      expect(out).toContain("('note', None)");
      expect(out).toContain("('by_currency', {'USD': {'currency': '', 'cents': 99}})");
      expect(out).toContain(
        "('at', datetime.datetime(2026, 12, 18, 13, 20, tzinfo=datetime.timezone.utc))",
      );
      expect(out).toContain("SEEN orders-value 3 map<string,Money>");
    },
  );

  it(
    "JSON Schema: a message that fails says which rule, never the value; the reasons are value-free",
    { timeout: pythonTimeoutMs(RUNNER) },
    async () => {
      if (!RUNNER) return;
      const out = await runPython(
        RUNNER,
        program(
          [
            "import json",
            "schema = json.dumps({'type': 'object', 'properties': {'id': {'type': 'string'}, 'amount': {'type': 'number'}}, 'required': ['id']})",
            "reg = FakeRegistry({'/schemas/ids/5': {'schemaType': 'JSON', 'schema': schema}})",
            "row, _ = reg.decode(frame(5, json.dumps({'id': 'A', 'amount': 3.5}).encode()))",
            "print('OK', row)",
            "for bad in [frame(5, json.dumps({'id': 'A', 'amount': 'SECRET-VALUE-123'}).encode()),",
            "            frame(5, b'{not json'), b'plain text', frame(9, b'{}')]:",
            "    try:",
            "        reg.decode(bad); print('NO ERROR')",
            "    except _Unreadable as e:",
            "        print('BAD', e.schema_id, str(e))",
          ].join("\n"),
        ),
      );
      expect(out).toContain("OK {'id': 'A', 'amount': 3.5}");
      expect(out).toContain('BAD 5 does not match JSON schema 5: amount fails type "number"');
      expect(out).toContain("BAD 5 is not JSON (JSONDecodeError)");
      expect(out).toContain("BAD None not in the schema registry format");
      expect(out).toContain("BAD 9 schema id 9 is not in the registry");
      expect(out).not.toContain("SECRET-VALUE-123");
      expect(out).not.toContain("NO ERROR");
    },
  );

  it(
    "each policy: keep as text, stop the run, or set aside (16 KB kept, all counted, nothing posted in a preview)",
    { timeout: pythonTimeoutMs(RUNNER) },
    async () => {
      if (!RUNNER) return;
      const out = await runPython(
        RUNNER,
        program(
          [
            "err = _Unreadable('not in the schema registry format', 7)",
            "print('KEEP', _StreamBad('n1', 'keep', 'orders').take(err, 'p0@1', b'hello', None, 0))",
            "try:",
            "    _StreamBad('n1', 'fail', 'orders').take(err, 'p0@2', b'x', None, 0); print('NO STOP')",
            "except RuntimeError as e:",
            "    print('STOP', str(e))",
            "q = _StreamBad('n1', 'quarantine', 'orders')",
            "print('SKIP', q.take(err, 'p0@3', b'y' * 20000, 'k1', 1797600000000))",
            "r = q.rows[0]",
            "import base64",
            "print('ROWS', q.count, r['position'], r['schema_id'], r['payload_bytes'], len(base64.b64decode(r['payload'])), r['key'], r['source'])",
            "os.environ['AGENTSWARMS_ETL_PREVIEW'] = '1'",
            "q.flush()",
          ].join("\n"),
        ),
      );
      expect(out).toContain("KEEP {'value': 'hello'}");
      expect(out).toContain(
        "STOP [stream] message p0@2 cannot be read: not in the schema registry format",
      );
      expect(out).toContain("SKIP None");
      expect(out).toContain("ROWS 1 p0@3 7 20000 16384 k1 orders");
      expect(out).toContain("would be quarantined; the first, p0@3");
    },
  );

  it(
    "posting the quarantine: tried again when the platform answers 5xx, not when it refuses, and the reason is the run's error",
    { timeout: pythonTimeoutMs(RUNNER) },
    async () => {
      if (!RUNNER) return;
      const out = await runPython(
        RUNNER,
        program(
          [
            "import json, threading",
            "from http.server import BaseHTTPRequestHandler, HTTPServer",
            "ANSWERS, POSTS = [], []",
            "class H(BaseHTTPRequestHandler):",
            "    def do_POST(self):",
            "        self.rfile.read(int(self.headers['Content-Length']))",
            "        code, body = ANSWERS.pop(0)",
            "        POSTS.append(code)",
            "        out = json.dumps(body).encode()",
            "        self.send_response(code); self.send_header('Content-Type', 'application/json')",
            "        self.send_header('Content-Length', str(len(out))); self.end_headers(); self.wfile.write(out)",
            "    def log_message(self, *a):",
            "        pass",
            "srv = HTTPServer(('127.0.0.1', 0), H)",
            "threading.Thread(target=srv.serve_forever, daemon=True).start()",
            "os.environ['AGENTSWARMS_ORIGIN'] = 'http://127.0.0.1:' + str(srv.server_address[1])",
            "os.environ['AGENTSWARMS_TOKEN'] = 'run-token'",
            "os.environ.pop('AGENTSWARMS_ETL_PREVIEW', None)",
            "err = _Unreadable('not in the schema registry format', None)",
            "def attempt(answers):",
            "    ANSWERS[:] = answers; POSTS.clear()",
            "    q = _StreamBad('n1', 'quarantine', 'orders')",
            "    q.take(err, 'p0@1', b'x', None, 0)",
            "    try:",
            "        q.flush(); return 'KEPT ' + str(POSTS)",
            "    except RuntimeError as e:",
            "        return 'STOPPED ' + str(POSTS) + ' ' + str(e)",
            "print('BLIP', attempt([(503, {'error': 'busy'}), (200, {'ok': True, 'quarantine_ok': True})]))",
            "print('REFUSED', attempt([(404, {'error': 'This session is not a pipeline run.'})]))",
            "print('DOWN', attempt([(503, {'error': 'The run could not be looked up: fetch failed'})] * 3))",
          ].join("\n"),
        ),
      );
      expect(out).toContain("BLIP KEPT [503, 200]");
      expect(out).toContain(
        "REFUSED STOPPED [404] [stream] the quarantined messages could not be recorded (HTTP 404: This session is not a pipeline run.)",
      );
      expect(out).toContain(
        "DOWN STOPPED [503, 503, 503] [stream] the quarantined messages could not be recorded (HTTP 503: The run could not be looked up: fetch failed), so the run stops",
      );
    },
  );
});

// ── The quarantine and the alerts ───────────────────────────────────────────

describe("keeping what was set aside", () => {
  beforeEach(() => {
    ops.length = 0;
    notified.length = 0;
    runRow = { id: "run-1", status: "running", pipeline_id: "pipe-1", user_id: "user-1" };
    quarantineCount = 0;
    upsertError = null;
    sealFails = false;
  });

  const post = (n: number, extra: Record<string, unknown> = {}) => ({
    node: "n1",
    rows: Array.from({ length: n }, (_, i) => ({
      position: `p0@${i}`,
      reason: "not in the schema registry format",
      schema_id: null,
      payload: "aGVsbG8=",
      payload_bytes: 5,
      key: "k",
      time: 1797600000000,
      source: "orders",
      ...extra,
    })),
  });

  it("keeps each message sealed, once per position, and answers ok", async () => {
    const { recordEtlQuarantine } = await import("@/utils/etl/streamFindings.server");
    const res = await recordEtlQuarantine("run-1", post(2));
    expect(res).toEqual({ ok: true, stored: 2 });
    const up = ops.find((o) => o.table === "etl_quarantine" && o.op === "upsert")!;
    const [rows, opts] = up.args as [Record<string, unknown>[], Record<string, unknown>];
    expect(opts).toEqual({ onConflict: "pipeline_id,node_id,position", ignoreDuplicates: true });
    expect(rows[0]).toMatchObject({
      pipeline_id: "pipe-1",
      run_id: "run-1",
      user_id: "user-1",
      node_id: "n1",
      position: "p0@0",
      message_time: new Date(1797600000000).toISOString(),
    });
    // Sealed, and bound to the row's own id.
    const message = rows[0].message as { sealed: string; where: string };
    expect(JSON.parse(message.sealed)).toEqual({ payload: "aGVsbG8=", key: "k" });
    expect(message.where).toBe(`etl_quarantine/${rows[0].id as string}/message`);
    expect(JSON.stringify(rows)).not.toContain('"payload":"aGVsbG8="');
  });

  it("refuses a run that is not running, a malformed post, and says when the database refused", async () => {
    const { recordEtlQuarantine } = await import("@/utils/etl/streamFindings.server");
    expect(await recordEtlQuarantine("run-1", { node: "n1", rows: [{}] })).toMatchObject({
      ok: false,
    });
    upsertError = { message: "boom" };
    expect(await recordEtlQuarantine("run-1", post(1))).toEqual({ ok: false, error: "boom" });
    runRow = { ...runRow, status: "succeeded" };
    expect(await recordEtlQuarantine("run-1", post(1))).toMatchObject({ ok: false });
  });

  it("keeps a thousand per run, and without the owner's key keeps the reason but not the message", async () => {
    const { recordEtlQuarantine, QUARANTINE_KEEP_PER_RUN } =
      await import("@/utils/etl/streamFindings.server");
    quarantineCount = QUARANTINE_KEEP_PER_RUN - 1;
    expect(await recordEtlQuarantine("run-1", post(5))).toEqual({ ok: true, stored: 1 });
    quarantineCount = 0;
    sealFails = true;
    ops.length = 0;
    await recordEtlQuarantine("run-1", post(1));
    const [rows] = ops.find((o) => o.op === "upsert")!.args as [Record<string, unknown>[]];
    expect(rows[0].message).toBeNull();
    expect(rows[0].reason).toMatch(/message not kept: the owner's data key could not be had/);
  });
});

describe("what the owner is told", () => {
  const pipeline = { id: "pipe-1", user_id: "user-1", name: "Orders", alerts: {} };
  beforeEach(() => {
    ops.length = 0;
    notified.length = 0;
    registryState = null;
  });

  it("a new schema version: silent on the first run, then the field changes", async () => {
    const { reportStreamFindings } = await import("@/utils/etl/streamFindings.server");
    const v1 = {
      type: "AVRO",
      subject: "orders-value",
      version: 1,
      fields: { id: "string", amount: "double" },
    };
    const v2 = {
      type: "AVRO",
      subject: "orders-value",
      version: 2,
      fields: { id: "string", amount: "string", coupon: "null|string" },
    };
    await reportStreamFindings(pipeline, {
      streams: { n1: { quarantined: 0, schemas: { "11": v1 } } },
    });
    expect(notified).toEqual([]);
    await reportStreamFindings(pipeline, {
      streams: { n1: { quarantined: 0, schemas: { "11": v1 } } },
    });
    expect(notified).toEqual([]);
    await reportStreamFindings(pipeline, {
      streams: { n1: { quarantined: 0, schemas: { "12": v2 } } },
    });
    expect(notified).toHaveLength(1);
    expect(notified[0].title).toBe(
      'Pipeline "Orders": a new schema arrived (orders-value version 2)',
    );
    expect(notified[0].body).toContain(
      "added coupon (null|string); changed amount from double to string",
    );
    expect(notified[0].link).toBe("/etl?open=pipe-1");
    expect(JSON.parse(registryState!)).toHaveProperty("12");
  });

  it("quarantine once per run, drift as logged, and nothing when the owner turned data alerts off", async () => {
    const { reportStreamFindings } = await import("@/utils/etl/streamFindings.server");
    const m = {
      streams: { n1: { quarantined: 3, first_reason: "schema id 9 is not in the registry" } },
      drift: { t1: "schema drift on raw.orders: added coupon" },
    };
    await reportStreamFindings(pipeline, m);
    expect(notified.map((n) => n.title)).toEqual([
      'Pipeline "Orders" set aside 3 message(s)',
      'Pipeline "Orders": the data changed shape',
    ]);
    expect(notified[0].body).toContain("(the first: schema id 9 is not in the registry)");
    expect(notified[0].link).toBe("/etl?open=pipe-1&tab=quarantine");
    expect(notified[1].body).toBe(
      "Schema drift on raw.orders: added coupon. The load went ahead (the target is set to warn).",
    );
    notified.length = 0;
    await reportStreamFindings(pipeline, { streams: m.streams }, { quarantineAlready: 2 });
    expect(notified).toEqual([]);
    await reportStreamFindings({ ...pipeline, alerts: { on_data_issue: false } }, m);
    expect(notified).toEqual([]);
  });
});

describe("the field changes, in words", () => {
  it("names added, removed and changed fields with their types, and reads each schema kind", async () => {
    const { describeFieldChanges, newRegistrySchemas } =
      await import("@/utils/etl/streamFindings.server");
    expect(describeFieldChanges({ a: "int", b: "string" }, { a: "long", c: "boolean" })).toBe(
      "added c (boolean); removed b; changed a from int to long",
    );
    expect(newRegistrySchemas(null, { "1": {} }).fresh).toEqual([]);
    const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [String(i + 1), {}]));
    expect(Object.keys(newRegistrySchemas(many, {}).next)).toHaveLength(50);

    expect(
      schemaFields(
        "AVRO",
        JSON.stringify({
          type: "record",
          name: "O",
          fields: [
            { name: "id", type: "string" },
            { name: "at", type: { type: "long", logicalType: "timestamp-millis" } },
            { name: "coupon", type: ["null", "string"] },
          ],
        }),
      ),
    ).toEqual({ id: "string", at: "timestamp-millis", coupon: "null|string" });
    expect(
      schemaFields(
        "JSON",
        JSON.stringify({ properties: { a: { type: "number" }, b: { $ref: "#/x" } } }),
      ),
    ).toEqual({ a: "number", b: "ref" });
    expect(
      schemaFields(
        "PROTOBUF",
        'syntax = "proto3";\n// c\nmessage Order { string id = 1; repeated string tags = 2;\n message Line { int32 q = 1; }\n map<string, int64> m = 3; optional string note = 4; }',
      ),
    ).toEqual({ id: "string", tags: "string[]", m: "map<string,int64>", note: "string" });
  });
});

// ── The wiring ──────────────────────────────────────────────────────────────

describe("the wiring", () => {
  it("the runtime callback answers a quarantine post, and the sandbox stops unless it was kept", () => {
    const route = rd("src/routes/api/notebook.runtime.result.ts");
    expect(route).toContain("m.recordEtlQuarantine(session.etl_run_id as string, body.quarantine)");
    expect(route).toContain(
      "return json(200, { ok: true, quarantine_ok: true, stored: kept.stored });",
    );
    expect(streamHelpersPython({ registry: false })).toContain(
      "if r.status_code == 200 and answer.get('quarantine_ok'):",
    );
    // A lookup that failed is said as such, not as "not a pipeline run".
    expect(route).toContain("if (lookupError) {");
  });

  it("the table is the owner's to read and delete, written by the server alone, and purged after 30 days", () => {
    const sql = rd("supabase/migrations/20261231030000_etl_quarantine.sql");
    expect(sql).toContain("ALTER TABLE public.etl_quarantine ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain("FOR SELECT TO authenticated");
    expect(sql).toContain("FOR DELETE TO authenticated");
    expect(sql).not.toMatch(/FOR (INSERT|UPDATE|ALL)/);
    expect(sql).toContain(
      "CONSTRAINT etl_quarantine_position_key UNIQUE (pipeline_id, node_id, position)",
    );
    expect(sql).toContain("q.created_at < now() - interval '30 days'");
    expect(sql).toContain(
      "GRANT EXECUTE ON FUNCTION public.purge_expired_etl_quarantine() TO service_role;",
    );
    expect(rd("src/utils/bi/refresh.server.ts")).toContain('"quarantine-purge"');
  });

  it("the run sets the registry URL, and the registry check is held to the run's egress rule", () => {
    expect(rd("src/utils/etl/service.server.ts")).toContain(
      'if (usesRegistry(cfg)) env[`${stem}_REGISTRY_URL`] = (cfg.registry_url ?? "").trim();',
    );
    // The check and a connected registry share one client, held to that rule.
    const check = rd("src/utils/etl/registryCheck.server.ts");
    expect(check).toContain("r.openRemote(");
    expect(check).toContain("{ ownSecretsOnly: true }");
    const remote = rd("src/utils/schemaRegistry/remote.server.ts");
    expect(remote).toContain("if (!(await reachableByRuns(host)))");
    expect(remote).toContain("assertPublicUrl(base, { allowPrivate: true })");
    expect(remote.indexOf("reachableByRuns(host)")).toBeLessThan(remote.indexOf("safeFetch("));
  });
});
