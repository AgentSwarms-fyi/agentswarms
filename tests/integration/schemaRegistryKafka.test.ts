// A Kafka source decoding through a REAL schema registry, end to end.
//
// Real Kafka, real Karapace, real Avro, Protobuf and JSON Schema bytes; the
// reader the compiler emits, run in the sandbox image as a pipeline runs it,
// posting what it sets aside to a stand-in for the app's callback. What only
// shows up here: Karapace's answers (the serialized Protobuf descriptor it
// refuses for a schema with references), fastavro on real references, the
// wire format as producers write it, and the cursor moving past what was set
// aside. Skipped unless SCHEMA_REGISTRY_RIG_NETWORK is set; the rig is
// deploy/ci/schema-registry/run.sh, which starts it and runs this file.
//
//   SCHEMA_REGISTRY_RIG_NETWORK=sr-rig \
//   SCHEMA_REGISTRY_RIG_BROKERS=sr-kafka:9092 \
//   SCHEMA_REGISTRY_RIG_URL=http://sr-registry:8081 \
//     npx vitest run --config vitest.integration.config.ts tests/integration/schemaRegistryKafka.test.ts
import { execFile } from "node:child_process";

import { describe, expect, it } from "vitest";

import { localRuntimeImage } from "../fixtures/runtimeImage";

import {
  defaultStreamConfig,
  FASTAVRO_REQUIREMENT,
  streamSourcePython,
  type KafkaSourceConfig,
} from "@/utils/etl/streaming";
import { streamHelpersPython } from "@/utils/etl/streamPython";

const NETWORK = process.env.SCHEMA_REGISTRY_RIG_NETWORK;
const BROKERS = process.env.SCHEMA_REGISTRY_RIG_BROKERS ?? "sr-kafka:9092";
const REGISTRY = process.env.SCHEMA_REGISTRY_RIG_URL ?? "http://sr-registry:8081";
const IMAGE = NETWORK ? localRuntimeImage() : null;
// Unique per run, so a rig can be run against again.
const RUN = `sr${Date.now().toString(36)}`;
const TOPIC = `${RUN}-orders`;

/** Python in the sandbox image, on the rig's network, with the pinned Avro decoder. */
function inRig(code: string, env: Record<string, string> = {}): Promise<string> {
  const args = ["run", "--rm", "-i", "--network", NETWORK!];
  for (const [k, v] of Object.entries(env)) args.push("-e", `${k}=${v}`);
  args.push(
    "--entrypoint",
    "sh",
    IMAGE!,
    "-c",
    `python -m pip install --user -q --no-input ${FASTAVRO_REQUIREMENT} >/dev/null && python -`,
  );
  return new Promise((resolve, reject) => {
    const child = execFile("docker", args, { maxBuffer: 32 * 1024 * 1024 }, (err, out, errOut) =>
      err ? reject(new Error(`${err.message}\n${out}\n${errOut}`)) : resolve(out),
    );
    child.stdin?.end(code);
  });
}

// What the producers write: the registry's own subjects, and messages good and bad.
const PRODUCE = String.raw`
import json, os, struct, io, urllib.request
import fastavro
from confluent_kafka import Producer
from confluent_kafka.admin import AdminClient, NewTopic
from google.protobuf import descriptor_pb2, descriptor_pool, message_factory

R, B, T = os.environ['REG'], os.environ['BROKERS'], os.environ['TOPIC']

def reg(subject, body):
    req = urllib.request.Request(R + '/subjects/' + subject + '/versions', data=json.dumps(body).encode(), method='POST',
                                 headers={'Content-Type': 'application/vnd.schemaregistry.v1+json'})
    return json.loads(urllib.request.urlopen(req, timeout=60).read())['id']

def frame(sid, body, idx=b''):
    return b'\x00' + struct.pack('>I', sid) + idx + body

# Avro: an order that refers to a Money record in another subject; then a second version.
money = {'type': 'record', 'name': 'Money', 'namespace': 'shop', 'fields': [
    {'name': 'currency', 'type': 'string'}, {'name': 'cents', 'type': 'long'}]}
reg(T + '-money', {'schema': json.dumps(money)})
ref = [{'name': 'shop.Money', 'subject': T + '-money', 'version': 1}]
v1 = {'type': 'record', 'name': 'Order', 'namespace': 'shop', 'fields': [
    {'name': 'id', 'type': 'string'}, {'name': 'total', 'type': 'shop.Money'},
    {'name': 'at', 'type': {'type': 'long', 'logicalType': 'timestamp-millis'}}]}
v2 = dict(v1, fields=v1['fields'] + [{'name': 'coupon', 'type': ['null', 'string'], 'default': None}])
a1 = reg(T + '-value', {'schema': json.dumps(v1), 'references': ref})
a2 = reg(T + '-value', {'schema': json.dumps(v2), 'references': ref})
key_id = reg(T + '-key', {'schema': json.dumps('string')})
named = {}
fastavro.parse_schema(money, named_schemas=named)
p1 = fastavro.parse_schema(v1, named_schemas=named)
p2 = fastavro.parse_schema(v2, named_schemas=named)
pkey = fastavro.parse_schema('string')
def avro(parsed, rec):
    b = io.BytesIO(); fastavro.schemaless_writer(b, parsed, rec); return b.getvalue()
import datetime
at = datetime.datetime(2026, 12, 19, 9, 30, tzinfo=datetime.timezone.utc)

# Protobuf: an order importing a Money message from another subject (Karapace
# will not serialize this one's descriptor: the reader reads its text).
common = 'syntax = "proto3";\npackage pshop;\nmessage Money { string currency = 1; int64 cents = 2; }\n'
porder = ('syntax = "proto3";\npackage pshop;\nimport "pshop-common.proto";\n'
          'message Order { string id = 1; Money total = 2; repeated string tags = 3; }\n')
reg(T + '-pcommon', {'schemaType': 'PROTOBUF', 'schema': common})
pb = reg(T + '-pvalue', {'schemaType': 'PROTOBUF', 'schema': porder,
                         'references': [{'name': 'pshop-common.proto', 'subject': T + '-pcommon', 'version': 1}]})
# The producer's own descriptors, built by hand: independent of the reader's parser.
fc = descriptor_pb2.FileDescriptorProto(name='pshop-common.proto', package='pshop', syntax='proto3')
m = fc.message_type.add(name='Money')
m.field.add(name='currency', number=1, type=9, label=1)
m.field.add(name='cents', number=2, type=3, label=1)
fo = descriptor_pb2.FileDescriptorProto(name='porder.proto', package='pshop', syntax='proto3', dependency=['pshop-common.proto'])
o = fo.message_type.add(name='Order')
o.field.add(name='id', number=1, type=9, label=1)
o.field.add(name='total', number=2, type=11, label=1, type_name='.pshop.Money')
o.field.add(name='tags', number=3, type=9, label=3)
pool = descriptor_pool.DescriptorPool(); pool.Add(fc); pool.Add(fo)
Order = message_factory.GetMessageClass(pool.FindMessageTypeByName('pshop.Order'))
po = Order(id='P-1', tags=['gift', 'rush']); po.total.currency = 'GBP'; po.total.cents = 4200

# JSON Schema.
js = reg(T + '-jvalue', {'schemaType': 'JSON', 'schema': json.dumps({
    'type': 'object', 'properties': {'sku': {'type': 'string'}, 'qty': {'type': 'integer', 'minimum': 1}},
    'required': ['sku', 'qty']})})

# Held in a name: a client dropped before its future resolves is destroyed mid-call.
admin = AdminClient({'bootstrap.servers': B})
admin.create_topics([NewTopic(T, num_partitions=1, replication_factor=1)])[T].result(60)
p = Producer({'bootstrap.servers': B})
msgs = [
    (frame(key_id, avro(pkey, 'K-1')), frame(a1, avro(p1, {'id': 'A-1', 'total': {'currency': 'EUR', 'cents': 1250}, 'at': at}))),
    (b'plain-key', frame(a1, avro(p1, {'id': 'A-2', 'total': {'currency': 'EUR', 'cents': 99}, 'at': at}))),
    (None, frame(a2, avro(p2, {'id': 'A-3', 'total': {'currency': 'USD', 'cents': 5}, 'at': at, 'coupon': 'WINTER'}))),
    (None, frame(pb, po.SerializeToString(), b'\x00')),
    (None, frame(js, json.dumps({'sku': 'S-1', 'qty': 2}).encode())),
    # Set aside, each for its own reason:
    (None, frame(js, json.dumps({'sku': 'S-2', 'qty': 0}).encode())),
    (None, json.dumps({'id': 'no-magic-byte'}).encode()),
    (None, frame(999999, b'whatever')),
    (None, frame(a1, b'\x02')),
]
for k, v in msgs:
    p.produce(T, key=k, value=v)
p.flush(60)
print('PRODUCED', len(msgs), 'ids', a1, a2, pb, js)
`;

/** The reader, run once or twice, with a stand-in for the app's callback. */
function reader(cfg: KafkaSourceConfig, calls: number): string {
  return [
    "import json, os, threading",
    "import pandas as pd",
    "from http.server import BaseHTTPRequestHandler, HTTPServer",
    "POSTS = []",
    "class H(BaseHTTPRequestHandler):",
    "    def do_POST(self):",
    "        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))",
    "        POSTS.append({'auth': self.headers.get('Authorization'), 'body': body})",
    "        out = json.dumps({'ok': True, 'quarantine_ok': True}).encode()",
    "        self.send_response(200); self.send_header('Content-Type', 'application/json')",
    "        self.send_header('Content-Length', str(len(out))); self.end_headers(); self.wfile.write(out)",
    "    def log_message(self, *a):",
    "        pass",
    "srv = HTTPServer(('127.0.0.1', 0), H)",
    "threading.Thread(target=srv.serve_forever, daemon=True).start()",
    "os.environ['AGENTSWARMS_ORIGIN'] = 'http://127.0.0.1:' + str(srv.server_address[1])",
    "os.environ['AGENTSWARMS_TOKEN'] = 'run-token'",
    streamHelpersPython({ registry: true }),
    "",
    streamSourcePython("n1", "ETL_N1", cfg),
    "",
    `for call in range(${calls}):`,
    "    try:",
    "        df = _src_n1()",
    "    except RuntimeError as e:",
    "        print('STOPPED', str(e))",
    "        break",
    "    os.environ['ETL_N1_CURSOR'] = _stream_last_n1 or '{}'",
    "    print('CALL', call, json.dumps({",
    "        'columns': list(df.columns),",
    "        'rows': json.loads(df.to_json(orient='records', date_format='iso')),",
    "        'info': _stream_info_n1,",
    "        'cursor': _stream_last_n1,",
    "        'posts': POSTS,",
    "    }, default=str))",
    "    POSTS.clear()",
  ].join("\n");
}

const kafka = (over: Partial<KafkaSourceConfig> = {}): KafkaSourceConfig => ({
  ...(defaultStreamConfig("kafka") as KafkaSourceConfig),
  brokers: BROKERS,
  topic: TOPIC,
  format: "registry",
  registry_url: REGISTRY,
  start: "earliest",
  idle_ms: 3000,
  ...over,
});

const env = { ETL_N1_BROKERS: BROKERS, ETL_N1_REGISTRY_URL: REGISTRY, ETL_N1_TOPIC: TOPIC };

type Call = {
  columns: string[];
  rows: Record<string, unknown>[];
  info: {
    quarantined: number;
    first_reason: string | null;
    schemas: Record<string, Record<string, unknown>>;
  };
  cursor: string | null;
  posts: {
    auth: string;
    body: { quarantine: { node: string; rows: Record<string, unknown>[] } };
  }[];
};
const calls = (out: string): Call[] =>
  out
    .split("\n")
    .filter((l) => l.startsWith("CALL "))
    .map((l) => JSON.parse(l.slice(l.indexOf("{"))) as Call);

describe.skipIf(!NETWORK || !IMAGE)("a Kafka topic read through a real schema registry", () => {
  it(
    "decodes Avro, Protobuf and JSON Schema, sets aside the rest, and moves past both",
    { timeout: 600_000 },
    async () => {
      const produced = await inRig(PRODUCE, { REG: REGISTRY, BROKERS, TOPIC });
      expect(produced).toContain("PRODUCED 9");

      const out = await inRig(reader(kafka(), 2), env);
      const [first, second] = calls(out);
      expect(first, out).toBeDefined();

      // Five rows, in the order written; every column any of them had.
      expect(first.rows.map((r) => r.id ?? r.sku)).toEqual(["A-1", "A-2", "A-3", "P-1", "S-1"]);
      expect(first.columns).toEqual(
        expect.arrayContaining(["coupon", "tags", "sku", "qty", "_stream_schema_id"]),
      );
      const [a1, a2, a3, p1, s1] = first.rows;
      expect(a1.total).toEqual({ currency: "EUR", cents: 1250 });
      expect(String(a1.at)).toMatch(/^2026-12-19T09:30:00/);
      expect(a1._stream_key).toBe("K-1");
      expect(a2._stream_key).toBe("plain-key");
      expect(a3.coupon).toBe("WINTER");
      expect(p1.total).toEqual({ currency: "GBP", cents: 4200 });
      expect(p1.tags).toEqual(["gift", "rush"]);
      expect(s1.qty).toBe(2);

      // Four set aside, each with its own reason, none with a value from the message.
      expect(first.info.quarantined).toBe(4);
      const kept = first.posts.flatMap((p) => p.body.quarantine.rows);
      expect(first.posts.every((p) => p.auth === "Bearer run-token")).toBe(true);
      expect(kept.map((r) => r.position)).toEqual(["p0@5", "p0@6", "p0@7", "p0@8"]);
      const reasons = kept.map((r) => String(r.reason));
      expect(reasons[0]).toMatch(/does not match JSON schema \d+: qty fails minimum 1/);
      expect(reasons[1]).toBe("not in the schema registry format (no magic byte and schema id)");
      expect(reasons[2]).toBe("schema id 999999 is not in the registry");
      expect(reasons[3]).toMatch(/does not decode with schema \d+ \(/);
      expect(JSON.stringify(reasons)).not.toContain("S-2");
      // The bytes as the producer wrote them (Python's json.dumps puts a space after the colon).
      expect(kept[1].payload).toBe(Buffer.from('{"id": "no-magic-byte"}').toString("base64"));

      // What it met, for the new-schema alert: subjects and versions as the registry has them.
      const seen = Object.values(first.info.schemas);
      expect(seen.map((s) => `${s.type} ${s.subject} v${s.version}`).sort()).toEqual(
        [
          `AVRO ${TOPIC}-value v1`,
          `AVRO ${TOPIC}-value v2`,
          `JSON ${TOPIC}-jvalue v1`,
          `PROTOBUF ${TOPIC}-pvalue v1`,
        ].sort(),
      );

      // The next run starts past everything, set-aside messages included.
      expect(JSON.parse(first.cursor ?? "{}")).toEqual({ "0": 9 });
      expect(second.rows).toEqual([]);
      expect(second.info.quarantined).toBe(0);
      expect(second.posts).toEqual([]);
    },
  );

  it(
    "a node set to stop the run stops at the first message it cannot read",
    { timeout: 600_000 },
    async () => {
      const out = await inRig(reader(kafka({ bad_messages: "fail" }), 1), env);
      expect(out).toContain(
        "STOPPED [stream] message p0@5 cannot be read: does not match JSON schema",
      );
      expect(calls(out)).toEqual([]);
    },
  );
});
