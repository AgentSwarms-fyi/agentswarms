// Streaming sources for ETL pipelines, the pure half: Kafka (and everything
// that speaks its protocol - Redpanda, Confluent, MSK, Event Hubs), Kinesis
// and Pub/Sub as source nodes, read in micro-batches on the pipeline's own
// schedule.
//
// A run reads from where the previous run durably loaded, up to a message
// cap or until the stream goes quiet, and reports the new positions as the
// engine-managed watermark the CDC source already uses: the cursor is server
// state, persisted only when the run's load committed, so a crash between
// read and load re-reads the same messages - at-least-once, never lost. No
// consumer-group offsets are committed; the platform is the record.
//
// Credentials arrive as secrets the owner bound by name (the pipeline's
// KEY={{secret:NAME}} contract), resolved server-side into the node's env
// stem. Everything below is data and text; the runner and the code generator
// import it, and so do the tests.

export const STREAM_SOURCE_TYPES = ["kafka", "kinesis", "pubsub"] as const;

/** AWS regions a Kinesis stream may live in, for the editor's picker. */
export const AWS_REGIONS: ReadonlyArray<{ code: string; name: string }> = [
  { code: "us-east-1", name: "US East (N. Virginia)" },
  { code: "us-east-2", name: "US East (Ohio)" },
  { code: "us-west-1", name: "US West (N. California)" },
  { code: "us-west-2", name: "US West (Oregon)" },
  { code: "ca-central-1", name: "Canada (Central)" },
  { code: "sa-east-1", name: "South America (São Paulo)" },
  { code: "eu-west-1", name: "Europe (Ireland)" },
  { code: "eu-west-2", name: "Europe (London)" },
  { code: "eu-west-3", name: "Europe (Paris)" },
  { code: "eu-central-1", name: "Europe (Frankfurt)" },
  { code: "eu-central-2", name: "Europe (Zurich)" },
  { code: "eu-north-1", name: "Europe (Stockholm)" },
  { code: "eu-south-1", name: "Europe (Milan)" },
  { code: "eu-south-2", name: "Europe (Spain)" },
  { code: "me-south-1", name: "Middle East (Bahrain)" },
  { code: "me-central-1", name: "Middle East (UAE)" },
  { code: "il-central-1", name: "Israel (Tel Aviv)" },
  { code: "af-south-1", name: "Africa (Cape Town)" },
  { code: "ap-south-1", name: "Asia Pacific (Mumbai)" },
  { code: "ap-south-2", name: "Asia Pacific (Hyderabad)" },
  { code: "ap-southeast-1", name: "Asia Pacific (Singapore)" },
  { code: "ap-southeast-2", name: "Asia Pacific (Sydney)" },
  { code: "ap-southeast-3", name: "Asia Pacific (Jakarta)" },
  { code: "ap-southeast-4", name: "Asia Pacific (Melbourne)" },
  { code: "ap-northeast-1", name: "Asia Pacific (Tokyo)" },
  { code: "ap-northeast-2", name: "Asia Pacific (Seoul)" },
  { code: "ap-northeast-3", name: "Asia Pacific (Osaka)" },
  { code: "ap-east-1", name: "Asia Pacific (Hong Kong)" },
  { code: "cn-north-1", name: "China (Beijing)" },
  { code: "cn-northwest-1", name: "China (Ningxia)" },
  { code: "us-gov-east-1", name: "AWS GovCloud (US-East)" },
  { code: "us-gov-west-1", name: "AWS GovCloud (US-West)" },
];
export type StreamSourceType = (typeof STREAM_SOURCE_TYPES)[number];

export const STREAM_SOURCE_LABELS: Record<StreamSourceType, string> = {
  kafka: "Kafka / Redpanda topic",
  kinesis: "Amazon Kinesis stream",
  pubsub: "Google Pub/Sub subscription",
};

/**
 * How a message's payload becomes columns. "registry" is the Confluent wire
 * format: a magic byte, a four-byte schema id, then Avro, Protobuf or JSON
 * Schema, decoded with the schema the registry holds under that id (Kafka).
 */
export type StreamPayloadFormat = "json" | "text" | "registry";

/**
 * What a message that cannot become a row does: set aside in the pipeline's
 * quarantine while the run goes on, the run stops, or it is kept as text in
 * one `value` column. Keeping is how every node behaved before there was a
 * choice, and still the answer for a node saved before it.
 */
export const BAD_MESSAGE_POLICIES = ["quarantine", "fail", "keep"] as const;
/** Days a quarantined message is kept (the migration's purge says the same). */
export const QUARANTINE_DAYS = 30;
export type BadMessagePolicy = (typeof BAD_MESSAGE_POLICIES)[number];

export type KafkaSourceConfig = {
  type: "kafka";
  /** host:port[,host:port] */
  brokers: string;
  topic: string;
  format: StreamPayloadFormat;
  /** Where the first run starts when no cursor exists. */
  start: "earliest" | "latest";
  max_messages: number;
  /** Stop a batch after this long with nothing new. */
  idle_ms: number;
  security: "plaintext" | "ssl" | "sasl_plaintext" | "sasl_ssl";
  sasl_mechanism: "PLAIN" | "SCRAM-SHA-256" | "SCRAM-SHA-512";
  /** Secret names (Settings → Secrets) holding the SASL username and password. */
  username_secret: string;
  password_secret: string;
  /**
   * The schema registry's base URL, for the "registry" payload: any
   * Confluent-compatible API (Confluent, Karapace, Apicurio's compatibility
   * endpoint). Absent on nodes saved before it existed.
   */
  registry_url?: string;
  /**
   * A registry on the Schema Registry page (Data engineering), by id, in
   * place of registry_url: one kept here, or one connected there. The run
   * reads it through the app with its own session token, as the pipeline's
   * owner: no egress entry, no secrets. A connected registry is asked by the
   * app, through its connection.
   */
  registry_builtin?: string;
  /** Secret names holding the registry's basic-auth username and password; both empty for none. */
  registry_username_secret?: string;
  registry_password_secret?: string;
  /** What a message that cannot become a row does; absent means "keep". */
  bad_messages?: BadMessagePolicy;
};

export type KinesisSourceConfig = {
  type: "kinesis";
  stream: string;
  region: string;
  format: StreamPayloadFormat;
  start: "trim_horizon" | "latest";
  max_messages: number;
  idle_ms: number;
  /** Secret names holding the AWS access key id and secret access key. */
  access_key_secret: string;
  secret_key_secret: string;
  /** Custom endpoint (LocalStack et al.); empty on AWS. */
  endpoint: string;
  /** What a message that cannot become a row does; absent means "keep". */
  bad_messages?: BadMessagePolicy;
};

export type PubSubSourceConfig = {
  type: "pubsub";
  project: string;
  subscription: string;
  format: StreamPayloadFormat;
  max_messages: number;
  idle_ms: number;
  /** Secret name holding the service-account JSON. */
  credentials_secret: string;
  /** What a message that cannot become a row does; absent means "keep". */
  bad_messages?: BadMessagePolicy;
};

export type StreamSourceConfig = KafkaSourceConfig | KinesisSourceConfig | PubSubSourceConfig;

export function isStreamSource(
  cfg: { type?: string } | null | undefined,
): cfg is StreamSourceConfig {
  return Boolean(cfg && (STREAM_SOURCE_TYPES as readonly string[]).includes(cfg.type ?? ""));
}

export function defaultStreamConfig(type: StreamSourceType): StreamSourceConfig {
  switch (type) {
    case "kafka":
      return {
        type,
        brokers: "",
        topic: "",
        format: "json",
        start: "earliest",
        max_messages: 10_000,
        idle_ms: 5_000,
        security: "plaintext",
        sasl_mechanism: "SCRAM-SHA-256",
        username_secret: "",
        password_secret: "",
        registry_url: "",
        registry_username_secret: "",
        registry_password_secret: "",
        bad_messages: "quarantine",
      };
    case "kinesis":
      return {
        type,
        stream: "",
        region: "us-east-1",
        format: "json",
        start: "trim_horizon",
        max_messages: 10_000,
        idle_ms: 5_000,
        access_key_secret: "",
        secret_key_secret: "",
        endpoint: "",
        bad_messages: "quarantine",
      };
    case "pubsub":
      return {
        type,
        project: "",
        subscription: "",
        format: "json",
        max_messages: 10_000,
        idle_ms: 5_000,
        credentials_secret: "",
        bad_messages: "quarantine",
      };
  }
}

const SECRET_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/** The first thing wrong with a stream source, in the words the node editor shows. */
export function validateStreamSource(cfg: StreamSourceConfig): string | null {
  if (!(cfg.max_messages > 0)) return "Messages per run must be a positive number.";
  if (!(cfg.idle_ms >= 0)) return "The idle wait must be zero or more milliseconds.";
  if (
    cfg.bad_messages !== undefined &&
    !(BAD_MESSAGE_POLICIES as readonly string[]).includes(cfg.bad_messages)
  ) {
    return "An unreadable message is quarantined, stops the run, or is kept as text.";
  }
  if (cfg.format === "registry" && cfg.type !== "kafka") {
    return "A schema registry payload is read from Kafka topics.";
  }
  const secretOk = (s: string) => !s || SECRET_NAME.test(s);
  switch (cfg.type) {
    case "kafka": {
      if (!cfg.brokers.trim()) return "Brokers are required (host:port, comma-separated).";
      if (!cfg.topic.trim()) return "A topic is required.";
      if (cfg.security.startsWith("sasl")) {
        if (!cfg.username_secret || !cfg.password_secret) {
          return "SASL needs the username and password secrets.";
        }
      }
      if (!secretOk(cfg.username_secret) || !secretOk(cfg.password_secret)) {
        return "A secret name is letters, digits and underscores.";
      }
      if (cfg.format === "registry" && cfg.registry_builtin) {
        if (
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            cfg.registry_builtin,
          )
        ) {
          return "Choose one of your schema registries.";
        }
      } else if (cfg.format === "registry") {
        const url = (cfg.registry_url ?? "").trim();
        if (!url) return "The schema registry URL is required (http://host:8081 or https://...).";
        if (!/^https?:\/\/[^/\s]+/i.test(url) || /\s/.test(url)) {
          return "The schema registry URL starts with http:// or https:// and has no spaces.";
        }
        if (/^https?:\/\/[^/]*@/i.test(url)) {
          return "Put the registry's username and password in secrets, not in its URL.";
        }
        const user = cfg.registry_username_secret ?? "";
        const pass = cfg.registry_password_secret ?? "";
        if (Boolean(user) !== Boolean(pass)) {
          return "The registry needs both its username and password secrets, or neither.";
        }
        if (!secretOk(user) || !secretOk(pass)) {
          return "A secret name is letters, digits and underscores.";
        }
      }
      return null;
    }
    case "kinesis": {
      if (!cfg.stream.trim()) return "A stream name is required.";
      if (!cfg.region.trim()) return "A region is required.";
      if (!cfg.access_key_secret || !cfg.secret_key_secret) {
        return "Kinesis needs the access key and secret key secrets.";
      }
      if (!secretOk(cfg.access_key_secret) || !secretOk(cfg.secret_key_secret)) {
        return "A secret name is letters, digits and underscores.";
      }
      return null;
    }
    case "pubsub": {
      if (!cfg.project.trim()) return "A project id is required.";
      if (!cfg.subscription.trim()) return "A subscription is required.";
      if (!cfg.credentials_secret) return "Pub/Sub needs the service-account secret.";
      if (!secretOk(cfg.credentials_secret)) {
        return "A secret name is letters, digits and underscores.";
      }
      return null;
    }
  }
}

/** Columns every message row carries beside its payload. */
export const STREAM_META_COLUMNS: Record<StreamSourceType, string[]> = {
  kafka: [
    "_stream_topic",
    "_stream_partition",
    "_stream_offset",
    "_stream_key",
    "_stream_timestamp",
  ],
  kinesis: ["_stream_shard", "_stream_sequence", "_stream_key", "_stream_timestamp"],
  pubsub: ["_stream_message_id", "_stream_publish_time", "_stream_attributes"],
};

/**
 * The Avro decoder a registry node installs, pinned: the runtime image has
 * protobuf and jsonschema already, not fastavro, and an unpinned name would
 * pull whatever was released that morning. 1.14.0 was released 2026-12-02.
 */
export const FASTAVRO_REQUIREMENT = "fastavro==1.14.0";

/** Whether a node decodes through a schema registry. */
export function usesRegistry(cfg: StreamSourceConfig): cfg is KafkaSourceConfig {
  return cfg.type === "kafka" && cfg.format === "registry";
}

/** The node's policy for a message it cannot read; a node saved before the choice keeps it. */
export function badMessagePolicy(cfg: StreamSourceConfig): BadMessagePolicy {
  return cfg.bad_messages && (BAD_MESSAGE_POLICIES as readonly string[]).includes(cfg.bad_messages)
    ? cfg.bad_messages
    : "keep";
}

/**
 * Whether the node's code needs the stream helpers (streamPython.ts): a
 * registry to decode through, or a policy other than keeping as text. A node
 * that needs neither is emitted as it was before they existed.
 */
export function streamNeedsHelpers(cfg: StreamSourceConfig): boolean {
  return usesRegistry(cfg) || badMessagePolicy(cfg) !== "keep";
}

/** The columns of a node's empty frame: its metadata, and the schema id when it decodes one. */
export function streamMetaColumns(cfg: StreamSourceConfig): string[] {
  return usesRegistry(cfg)
    ? [...STREAM_META_COLUMNS.kafka, "_stream_schema_id"]
    : STREAM_META_COLUMNS[cfg.type];
}

/** The registry URL's host name, for the egress allow-list. */
export function registryHost(url: string): string {
  return url
    .trim()
    .replace(/^[a-z]+:\/\//i, "")
    .split("/")[0]
    .replace(/^.*@/, "")
    .replace(/:\d+$/, "")
    .replace(/^\[|\]$/g, "");
}

/**
 * The secrets a node needs, as (env variable, secret name) pairs the runner
 * resolves as the owner into the node's env stem.
 */
export function streamSecretEnv(
  stem: string,
  cfg: StreamSourceConfig,
): { env: string; secret: string }[] {
  switch (cfg.type) {
    case "kafka":
      return [
        ...(cfg.security.startsWith("sasl")
          ? [
              { env: `${stem}_SASL_USERNAME`, secret: cfg.username_secret },
              { env: `${stem}_SASL_PASSWORD`, secret: cfg.password_secret },
            ]
          : []),
        ...(usesRegistry(cfg) &&
        !cfg.registry_builtin &&
        cfg.registry_username_secret &&
        cfg.registry_password_secret
          ? [
              { env: `${stem}_REGISTRY_USERNAME`, secret: cfg.registry_username_secret },
              { env: `${stem}_REGISTRY_PASSWORD`, secret: cfg.registry_password_secret },
            ]
          : []),
      ];
    case "kinesis":
      return [
        { env: `${stem}_ACCESS_KEY_ID`, secret: cfg.access_key_secret },
        { env: `${stem}_SECRET_ACCESS_KEY`, secret: cfg.secret_key_secret },
      ];
    case "pubsub":
      return [{ env: `${stem}_CREDENTIALS_JSON`, secret: cfg.credentials_secret }];
  }
}

/** Hosts the sandbox must be allowed to reach for this source. */
export function streamEgressHosts(cfg: StreamSourceConfig): string[] {
  switch (cfg.type) {
    case "kafka":
      return [
        ...cfg.brokers
          .split(",")
          .map(
            (b) =>
              b
                .trim()
                .replace(/^[a-z]+:\/\//i, "")
                .split("/")[0]
                .split(":")[0],
          )
          .filter(Boolean),
        // The registry is HTTP: it goes through the egress proxy like any web call.
        // A built-in registry is the app itself, which a run reaches directly.
        ...(usesRegistry(cfg) && !cfg.registry_builtin
          ? [registryHost(cfg.registry_url ?? "")].filter(Boolean)
          : []),
      ];
    case "kinesis": {
      if (cfg.endpoint.trim()) {
        const host = cfg.endpoint
          .trim()
          .replace(/^[a-z]+:\/\//i, "")
          .split("/")[0]
          .split(":")[0];
        return host ? [host] : [];
      }
      return [`kinesis.${cfg.region.trim()}.amazonaws.com`];
    }
    case "pubsub":
      return ["pubsub.googleapis.com", "oauth2.googleapis.com"];
  }
}

/** The engine cursor: next position per partition / shard, as JSON text. */
export function parseStreamCursor(raw: string | null | undefined): Record<string, string | number> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Record<string, string | number> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (typeof x === "number" || typeof x === "string") out[k] = x;
    }
    return out;
  } catch {
    return {};
  }
}

export function serializeStreamCursor(cursor: Record<string, string | number>): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.keys(cursor)
        .sort()
        .map((k) => [k, cursor[k]]),
    ),
  );
}

const pyStr = (s: string) => JSON.stringify(s);

/** The payload parser, shared by the three readers. */
function payloadLines(cfg: StreamSourceConfig, stem: string): string[] {
  if (usesRegistry(cfg)) {
    return [
      // A built-in registry reads with the run's own session token.
      `    _reg = _Registry(os.environ['${stem}_REGISTRY_URL'], os.environ.get('${stem}_REGISTRY_USERNAME', ''), os.environ.get('${stem}_REGISTRY_PASSWORD', ''), ${pyStr(cfg.topic.trim())}${cfg.registry_builtin ? ", os.environ.get('AGENTSWARMS_TOKEN', '')" : ""})`,
      `    def _payload(raw):`,
      `        row, _sid = _reg.decode(raw)`,
      `        row = dict(row)`,
      `        row['_stream_schema_id'] = _sid`,
      `        return row`,
    ];
  }
  if (cfg.format === "json" && streamNeedsHelpers(cfg)) {
    // Strict: bytes that are not UTF-8, or text that is not JSON, are
    // unreadable, where the older parser replaced and kept them as text.
    return [
      `    def _payload(raw):`,
      `        if raw is None:`,
      `            return {}`,
      `        try:`,
      `            v = _json.loads(raw.decode('utf-8') if isinstance(raw, (bytes, bytearray)) else str(raw))`,
      `        except Exception as _e:`,
      `            raise _Unreadable('is not JSON (' + type(_e).__name__ + ')')`,
      `        return v if isinstance(v, dict) else {'value': v}`,
    ];
  }
  return cfg.format === "json"
    ? [
        `    def _payload(raw):`,
        `        if raw is None:`,
        `            return {}`,
        `        s = raw.decode('utf-8', 'replace') if isinstance(raw, (bytes, bytearray)) else str(raw)`,
        `        try:`,
        `            v = _json.loads(s)`,
        `        except Exception:`,
        `            return {'value': s}`,
        `        return v if isinstance(v, dict) else {'value': v}`,
      ]
    : [
        `    def _payload(raw):`,
        `        if raw is None:`,
        `            return {'value': None}`,
        `        return {'value': raw.decode('utf-8', 'replace') if isinstance(raw, (bytes, bytearray)) else str(raw)}`,
      ];
}

/**
 * The source function for a stream node, one micro-batch. `nodeId` names the
 * function and its watermark global (the code generator's convention); `stem`
 * is the node's env prefix. The generated code never commits offsets to the
 * broker: the position it reports becomes the engine cursor when the run's
 * load has committed.
 *
 * A node that decodes through a registry, or does anything but keep an
 * unreadable message as text, calls the stream helpers (streamPython.ts) and
 * reports `_stream_info_<node>`: how many messages it quarantined and, with a
 * registry, the schemas it met. A message set aside still moves the position
 * past it, and counts toward the node's message cap, so a topic of nothing but
 * bad messages drains in bounded runs instead of one unbounded one.
 */
export function streamSourcePython(nodeId: string, stem: string, cfg: StreamSourceConfig): string {
  const v2 = streamNeedsHelpers(cfg);
  const registry = usesRegistry(cfg);
  // Messages taken from the stream so far: rows, plus those set aside.
  const taken = v2 ? "(len(rows) + _bad.count)" : "len(rows)";
  const sourceName =
    cfg.type === "kafka"
      ? cfg.topic.trim()
      : cfg.type === "kinesis"
        ? cfg.stream.trim()
        : cfg.subscription.trim();
  const head = [
    `def _src_${nodeId}():`,
    v2
      ? `    global _stream_last_${nodeId}, _stream_info_${nodeId}`
      : `    global _stream_last_${nodeId}`,
    `    import json as _json, time as _time`,
    `    _cursor = _json.loads(os.environ.get('${stem}_CURSOR') or '{}')`,
    `    _max = ${Math.max(1, Math.floor(cfg.max_messages))}`,
    `    _idle = ${Math.max(0, cfg.idle_ms) / 1000}`,
    ...(v2
      ? [`    _bad = _StreamBad('${nodeId}', '${badMessagePolicy(cfg)}', ${pyStr(sourceName)})`]
      : []),
    ...payloadLines(cfg, stem),
    `    rows = []`,
    `    nxt = dict(_cursor)`,
  ];
  const tail = (meta: string[]) => [
    // Set aside BEFORE the load: a quarantine that cannot be recorded stops
    // the run here, so the position never moves past a message kept nowhere.
    ...(v2
      ? [
          `    _bad.flush()`,
          `    _stream_info_${nodeId} = {'quarantined': _bad.count, 'first_reason': (_bad.rows[0]['reason'] if _bad.rows else None)${registry ? ", 'schemas': _reg.seen" : ""}}`,
        ]
      : []),
    `    _stream_last_${nodeId} = _json.dumps(nxt, sort_keys=True) if nxt else None`,
    `    print('[etl] stream: ' + str(len(rows)) + ' message(s)')`,
    // Every key any message had, in the order first seen. The columns were
    // once the FIRST message's keys alone, so a field only later messages
    // carried (a newer schema version's, a JSON key added upstream) was
    // dropped from the whole batch without a word.
    `    return pd.DataFrame(rows, columns=(list(dict.fromkeys(k for r in rows for k in r)) if rows else ${JSON.stringify(meta)}))`,
  ];
  // What a reader does with one message's payload: the row, or, on the newer
  // path, the policy's answer for one it cannot read (None: set aside).
  const takeRow = (
    pad: string,
    raw: string,
    position: string,
    key: string,
    ts: string,
  ): string[] =>
    v2
      ? [
          `${pad}try:`,
          `${pad}    row = _payload(${raw})`,
          `${pad}except _Unreadable as _e:`,
          `${pad}    row = _bad.take(_e, ${position}, ${raw}, ${key}, ${ts})`,
        ]
      : [`${pad}row = _payload(${raw})`];
  switch (cfg.type) {
    case "kafka": {
      const sasl = cfg.security.startsWith("sasl");
      return [
        ...head,
        `    from confluent_kafka import Consumer, TopicPartition, KafkaError, OFFSET_BEGINNING, OFFSET_END`,
        `    _topic = ${pyStr(cfg.topic.trim())}`,
        `    conf = {`,
        `        'bootstrap.servers': os.environ['${stem}_BROKERS'],`,
        `        'group.id': 'agentswarms-etl-${nodeId.toLowerCase().replace(/[^a-z0-9_-]/g, "")}',`,
        `        'enable.auto.commit': False,`,
        `        'enable.partition.eof': True,`,
        `        'security.protocol': ${pyStr(cfg.security.toUpperCase())},`,
        ...(sasl
          ? [
              `        'sasl.mechanism': ${pyStr(cfg.sasl_mechanism)},`,
              `        'sasl.username': os.environ.get('${stem}_SASL_USERNAME', ''),`,
              `        'sasl.password': os.environ.get('${stem}_SASL_PASSWORD', ''),`,
            ]
          : []),
        `    }`,
        `    c = Consumer(conf)`,
        `    try:`,
        `        md = c.list_topics(_topic, timeout=20)`,
        `        if _topic not in md.topics or md.topics[_topic].error is not None:`,
        `            raise RuntimeError('Kafka topic not found: ' + _topic)`,
        `        parts = sorted(md.topics[_topic].partitions.keys())`,
        `        # Assign every partition at the stored position; a partition never`,
        `        # seen starts where the node says (earliest or latest). No group`,
        `        # offsets are committed: the engine cursor is the record.`,
        `        c.assign([TopicPartition(_topic, p, int(_cursor[str(p)]) if str(p) in _cursor else ${cfg.start === "earliest" ? "OFFSET_BEGINNING" : "OFFSET_END"}) for p in parts])`,
        `        eof = set()`,
        `        deadline = _time.monotonic() + _idle`,
        `        while ${taken} < _max:`,
        `            msg = c.poll(1.0)`,
        `            if msg is None:`,
        `                if _time.monotonic() > deadline:`,
        `                    break`,
        `                continue`,
        `            if msg.error():`,
        `                if msg.error().code() == KafkaError._PARTITION_EOF:`,
        `                    eof.add(msg.partition())`,
        `                    if len(eof) >= len(parts):`,
        `                        break`,
        `                    continue`,
        `                raise RuntimeError('Kafka: ' + str(msg.error()))`,
        `            deadline = _time.monotonic() + _idle`,
        ...(v2
          ? [
              `            _k = msg.key()`,
              registry
                ? `            _kt = _reg.key_text(_k)`
                : `            _kt = _k.decode('utf-8', 'replace') if isinstance(_k, (bytes, bytearray)) else _k`,
              ...takeRow(
                "            ",
                "msg.value()",
                "'p' + str(msg.partition()) + '@' + str(msg.offset())",
                "_kt",
                "msg.timestamp()[1]",
              ),
              `            nxt[str(msg.partition())] = msg.offset() + 1`,
              `            if row is None:`,
              `                continue`,
              `            row['_stream_topic'] = msg.topic()`,
              `            row['_stream_partition'] = msg.partition()`,
              `            row['_stream_offset'] = msg.offset()`,
              `            row['_stream_key'] = _kt`,
              `            row['_stream_timestamp'] = msg.timestamp()[1]`,
              `            rows.append(row)`,
            ]
          : [
              `            row = _payload(msg.value())`,
              `            _k = msg.key()`,
              `            row['_stream_topic'] = msg.topic()`,
              `            row['_stream_partition'] = msg.partition()`,
              `            row['_stream_offset'] = msg.offset()`,
              `            row['_stream_key'] = _k.decode('utf-8', 'replace') if isinstance(_k, (bytes, bytearray)) else _k`,
              `            row['_stream_timestamp'] = msg.timestamp()[1]`,
              `            rows.append(row)`,
              `            nxt[str(msg.partition())] = msg.offset() + 1`,
            ]),
        `    finally:`,
        `        c.close()`,
        ...tail(streamMetaColumns(cfg)),
      ].join("\n");
    }
    case "kinesis":
      return [
        ...head,
        `    import boto3`,
        `    _stream = ${pyStr(cfg.stream.trim())}`,
        `    kw = {'region_name': ${pyStr(cfg.region.trim())},`,
        `          'aws_access_key_id': os.environ.get('${stem}_ACCESS_KEY_ID', ''),`,
        `          'aws_secret_access_key': os.environ.get('${stem}_SECRET_ACCESS_KEY', '')}`,
        ...(cfg.endpoint.trim() ? [`    kw['endpoint_url'] = ${pyStr(cfg.endpoint.trim())}`] : []),
        `    k = boto3.client('kinesis', **kw)`,
        `    shards = []`,
        `    token = None`,
        `    while True:`,
        `        r = k.list_shards(StreamName=_stream, **({'NextToken': token} if token else {}))`,
        `        shards += [s['ShardId'] for s in r.get('Shards', [])]`,
        `        token = r.get('NextToken')`,
        `        if not token:`,
        `            break`,
        `    for shard in shards:`,
        `        if ${taken} >= _max:`,
        `            break`,
        `        if shard in _cursor:`,
        `            it = k.get_shard_iterator(StreamName=_stream, ShardId=shard, ShardIteratorType='AFTER_SEQUENCE_NUMBER', StartingSequenceNumber=str(_cursor[shard]))['ShardIterator']`,
        `        else:`,
        `            it = k.get_shard_iterator(StreamName=_stream, ShardId=shard, ShardIteratorType=${pyStr(cfg.start === "latest" ? "LATEST" : "TRIM_HORIZON")})['ShardIterator']`,
        `        deadline = _time.monotonic() + _idle`,
        `        while it and ${taken} < _max:`,
        `            r = k.get_records(ShardIterator=it, Limit=min(1000, _max - ${taken}))`,
        `            it = r.get('NextShardIterator')`,
        `            recs = r.get('Records', [])`,
        `            if not recs:`,
        `                if r.get('MillisBehindLatest', 0) == 0 or _time.monotonic() > deadline:`,
        `                    break`,
        `                _time.sleep(0.2)`,
        `                continue`,
        `            deadline = _time.monotonic() + _idle`,
        `            for rec in recs:`,
        ...(v2
          ? [
              ...takeRow(
                "                ",
                "rec['Data']",
                "shard + '@' + str(rec['SequenceNumber'])",
                "rec.get('PartitionKey')",
                "rec['ApproximateArrivalTimestamp'].isoformat() if rec.get('ApproximateArrivalTimestamp') else None",
              ),
              `                nxt[shard] = rec['SequenceNumber']`,
              `                if row is None:`,
              `                    continue`,
              `                row['_stream_shard'] = shard`,
              `                row['_stream_sequence'] = rec['SequenceNumber']`,
              `                row['_stream_key'] = rec.get('PartitionKey')`,
              `                row['_stream_timestamp'] = rec['ApproximateArrivalTimestamp'].isoformat() if rec.get('ApproximateArrivalTimestamp') else None`,
              `                rows.append(row)`,
            ]
          : [
              `                row = _payload(rec['Data'])`,
              `                row['_stream_shard'] = shard`,
              `                row['_stream_sequence'] = rec['SequenceNumber']`,
              `                row['_stream_key'] = rec.get('PartitionKey')`,
              `                row['_stream_timestamp'] = rec['ApproximateArrivalTimestamp'].isoformat() if rec.get('ApproximateArrivalTimestamp') else None`,
              `                rows.append(row)`,
              `                nxt[shard] = rec['SequenceNumber']`,
            ]),
        ...tail(streamMetaColumns(cfg)),
      ].join("\n");
    case "pubsub":
      return [
        ...head,
        `    from google.cloud import pubsub_v1`,
        `    from google.oauth2 import service_account`,
        `    _creds = service_account.Credentials.from_service_account_info(_json.loads(os.environ['${stem}_CREDENTIALS_JSON']))`,
        `    sub = pubsub_v1.SubscriberClient(credentials=_creds)`,
        `    path = sub.subscription_path(${pyStr(cfg.project.trim())}, ${pyStr(cfg.subscription.trim())})`,
        `    deadline = _time.monotonic() + _idle`,
        `    while ${taken} < _max:`,
        `        resp = sub.pull(request={'subscription': path, 'max_messages': min(1000, _max - ${taken})}, timeout=max(5, _idle))`,
        `        if not resp.received_messages:`,
        `            if _time.monotonic() > deadline:`,
        `                break`,
        `            continue`,
        `        deadline = _time.monotonic() + _idle`,
        `        ack_ids = []`,
        `        for rm in resp.received_messages:`,
        `            m = rm.message`,
        ...(v2
          ? [
              ...takeRow(
                "            ",
                "m.data",
                "str(m.message_id)",
                "(m.ordering_key or None)",
                "m.publish_time.isoformat() if m.publish_time else None",
              ),
              `            ack_ids.append(rm.ack_id)`,
              `            if row is None:`,
              `                continue`,
              `            row['_stream_message_id'] = m.message_id`,
              `            row['_stream_publish_time'] = m.publish_time.isoformat() if m.publish_time else None`,
              `            row['_stream_attributes'] = _json.dumps(dict(m.attributes)) if m.attributes else None`,
              `            rows.append(row)`,
            ]
          : [
              `            row = _payload(m.data)`,
              `            row['_stream_message_id'] = m.message_id`,
              `            row['_stream_publish_time'] = m.publish_time.isoformat() if m.publish_time else None`,
              `            row['_stream_attributes'] = _json.dumps(dict(m.attributes)) if m.attributes else None`,
              `            rows.append(row)`,
              `            ack_ids.append(rm.ack_id)`,
            ]),
        `        # Pub/Sub has no replayable position: a message is acknowledged as it`,
        `        # is read, so a run that fails after this point loses it. Use a`,
        `        # dead-letter topic on the subscription, or Kafka, when that matters.`,
        `        if ack_ids and os.environ.get('AGENTSWARMS_ETL_PREVIEW') != '1':`,
        `            sub.acknowledge(request={'subscription': path, 'ack_ids': ack_ids})`,
        `    nxt = {'acked': int(_cursor.get('acked', 0)) + ${v2 ? "len(rows) + _bad.count" : "len(rows)"}}`,
        ...tail(streamMetaColumns(cfg)),
      ].join("\n");
  }
}
