// The Lambda that makes a deployment's secrets, run with Python against fakes
// of Secrets Manager and KMS: a first apply invokes it seconds after its policy
// is attached, when IAM may still refuse it.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const LAMBDA = resolve("deploy/aws/lambda/secrets-bootstrap");
const python = ["python3", "python"].find(
  (c) => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0,
);

const HARNESS = String.raw`
import json, sys, types

class ClientError(Exception):
    def __init__(self, code, operation):
        super().__init__(f"{code} calling {operation}")
        self.response = {"Error": {"Code": code}}
        self.operation_name = operation

class NotFound(Exception):
    pass

boto3 = types.ModuleType("boto3")
botocore = types.ModuleType("botocore")
exceptions = types.ModuleType("botocore.exceptions")
exceptions.ClientError = ClientError
botocore.exceptions = exceptions
sys.modules.update({"boto3": boto3, "botocore": botocore, "botocore.exceptions": exceptions})
sys.path.insert(0, sys.argv[1])
case = json.loads(sys.argv[2])

# A PKCS#8 wrapper around the six bytes "secret", which is all pkcs1_of reads.
inner = b"\x04\x06secret"
body = b"\x02\x01\x00" + b"\x30\x00" + inner
KEY = b"\x30" + bytes([len(body)]) + body

calls, stored, slept = [], [], []

def refuse(name):
    calls.append(name)
    left = case["refuse"].get(name, 0)
    if left:
        case["refuse"][name] = left - 1
        raise ClientError(case.get("code", "AccessDeniedException"), name)

class SecretsManager:
    exceptions = types.SimpleNamespace(ResourceNotFoundException=NotFound)
    def get_secret_value(self, SecretId):
        refuse("get")
        if case.get("current") is None:
            raise NotFound()
        return {"SecretString": json.dumps(case["current"])}
    def put_secret_value(self, SecretId, SecretString):
        refuse("put")
        stored.append(json.loads(SecretString))

class Kms:
    def generate_data_key_pair(self, KeyId, KeyPairSpec):
        refuse("key")
        return {"PrivateKeyPlaintext": KEY}

boto3.client = lambda name: {"secretsmanager": SecretsManager(), "kms": Kms()}[name]
import secrets_bootstrap as lam
lam.time.sleep = slept.append

try:
    answer = lam.handler({"secret_id": "s", "kms_key_id": "k"}, None)
except Exception as e:
    answer = {"error": type(e).__name__, "message": str(e)}
print("RESULT " + json.dumps({"answer": answer, "calls": calls, "stored": stored, "slept": slept}))
`;

type Case = {
  current?: Record<string, string> | null;
  refuse: Record<string, number>;
  code?: string;
};
type Result = {
  answer: { added?: string[]; error?: string };
  calls: string[];
  stored: Record<string, string>[];
  slept: number[];
};

let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "secrets-bootstrap-"));
  writeFileSync(join(dir, "harness.py"), HARNESS);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(c: Case): Result {
  const r = spawnSync(
    python!,
    ["-B", join(dir, "harness.py"), LAMBDA, JSON.stringify({ current: null, ...c })],
    { encoding: "utf8", timeout: 60_000 },
  );
  const line = (r.stdout ?? "").split(/\r?\n/).find((l) => l.startsWith("RESULT "));
  if (!line) throw new Error(`${r.stdout}\n${r.stderr}`);
  return JSON.parse(line.slice("RESULT ".length)) as Result;
}

describe.skipIf(!python)("the Lambda that makes the deployment's secrets", () => {
  it("waits when KMS refuses it, and keeps what it had already made", () => {
    const r = run({ refuse: { key: 3 } });
    expect(r.answer.error).toBeUndefined();
    expect(r.answer.added).toContain("saml_private_key");
    // Only the refused call is made again: the secret is read once and written once.
    expect(r.calls).toEqual(["get", "key", "key", "key", "key", "put"]);
    expect(r.slept).toEqual([10, 10, 10]);
    expect(r.stored).toHaveLength(1);
    expect(r.stored[0].saml_private_key).toBe(Buffer.from("secret").toString("base64"));
  });

  it("never changes a secret that is there, however often it is refused", () => {
    const current = { jwt_secret: "kept", admin_password: "kept too", saml_private_key: "mine" };
    const r = run({ current, refuse: { get: 2, put: 2 } });
    expect(r.stored).toHaveLength(1);
    expect(r.stored[0]).toMatchObject(current);
    expect(r.answer.added).not.toContain("jwt_secret");
    // It has its own key already, so it asks KMS for none.
    expect(r.calls).toEqual(["get", "get", "get", "put", "put", "put"]);
  });

  it("does not take a refusal for an empty secret", () => {
    const r = run({ current: { jwt_secret: "kept" }, refuse: { get: 99 } });
    expect(r.answer.error).toBe("ClientError");
    expect(r.stored).toEqual([]);
    expect(new Set(r.calls)).toEqual(new Set(["get"]));
  });

  it("waits at most as long as its timeout leaves, for all its calls together", () => {
    const r = run({ refuse: { get: 5, key: 5, put: 99 } });
    expect(r.answer.error).toBe("ClientError");
    const waited = r.slept.reduce((a, b) => a + b, 0);
    const tf = readFileSync("deploy/aws/terraform/modules/secrets/main.tf", "utf8");
    const timeout = Number(tf.match(/^\s+timeout\s+= (\d+)$/m)![1]);
    expect(waited).toBe(120);
    expect(timeout).toBeGreaterThanOrEqual(waited + 45);
  });

  it("does not wait for anything but a refusal", () => {
    const r = run({ refuse: { key: 1 }, code: "NotFoundException" });
    expect(r.answer.error).toBe("ClientError");
    expect(r.slept).toEqual([]);
    expect(r.stored).toEqual([]);
  });
});
