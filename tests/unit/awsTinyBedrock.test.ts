// The one-machine AWS install connects Bedrock without a key: a small service on
// the machine hands the app credentials to a role of its own. Run here with
// Python, against a stand-in for `aws sts assume-role`.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { containerCredentialsUrl } from "@/utils/aws/credentials.server";

const TINY = "deploy/aws/terraform/tiny";
const rd = (p: string) => readFileSync(p, "utf8");
const python = ["python3", "python"].find(
  (c) => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0,
);

const HARNESS = String.raw`
import datetime, importlib.util, json, os, sys, threading, types, urllib.error, urllib.request

work, script = sys.argv[1], sys.argv[2]
open(os.path.join(work, "token"), "w").write("the-token\n")
os.environ.update(BEDROCK_ROLE_ARN="arn:aws:iam::1:role/x-bedrock", AWS_REGION="eu-west-1",
                  CREDENTIALS_DIRECTORY=work, LISTEN="127.0.0.1:0")
spec = importlib.util.spec_from_file_location("server", script)
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)

asked, plan = [], []
def assume(cmd, **kw):
    asked.append(cmd)
    minutes = plan.pop(0)
    if minutes is None:
        return types.SimpleNamespace(returncode=254, stdout="", stderr="AccessDenied: not yet")
    end = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=minutes)
    keys = {"AccessKeyId": f"AK{len(asked)}", "SecretAccessKey": "SK", "SessionToken": "ST", "Expiration": end.isoformat()}
    return types.SimpleNamespace(returncode=0, stdout=json.dumps({"Credentials": keys}), stderr="")
server.subprocess = types.SimpleNamespace(run=assume)

httpd = server.http.server.ThreadingHTTPServer((server.HOST, int(server.PORT)), server.Handler)
threading.Thread(target=httpd.serve_forever, daemon=True).start()
def ask(path="/bedrock", token="the-token"):
    r = urllib.request.Request(f"http://127.0.0.1:{httpd.server_port}{path}", headers={"Authorization": token} if token else {})
    try:
        with urllib.request.urlopen(r, timeout=10) as a:
            return a.status, json.loads(a.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())

out = {"no_token": ask(token=None), "wrong_token": ask(token="guess"), "asked_before": len(asked)}
plan[:] = [None, 60]
out["refused"] = ask()
out["first"] = ask()
out["again"] = ask()
out["asked"] = len(asked)
server.kept = None
plan[:] = [14, 60]
out["short"] = ask()
out["renewed"] = ask()
out["elsewhere"] = ask(path="/")
out["command"] = asked[0]
print("RESULT " + json.dumps(out))
`;

type Answer = [number, Record<string, string>];
let dir = "";
let out: Record<string, Answer> & { asked: unknown; asked_before: unknown; command: unknown };

beforeAll(() => {
  if (!python) return;
  dir = mkdtempSync(join(tmpdir(), "tiny-bedrock-"));
  writeFileSync(join(dir, "harness.py"), HARNESS);
  const r = spawnSync(
    python,
    ["-B", join(dir, "harness.py"), dir, resolve(TINY, "bedrock_credentials.py")],
    { encoding: "utf8", timeout: 60_000 },
  );
  const line = (r.stdout ?? "").split(/\r?\n/).find((l) => l.startsWith("RESULT "));
  if (!line) throw new Error(`${r.stdout}\n${r.stderr}`);
  out = JSON.parse(line.slice("RESULT ".length));
}, 90_000);
afterAll(() => dir && rmSync(dir, { recursive: true, force: true }));

describe.skipIf(!python)("the keys the app on one machine gets", () => {
  it("go to whoever has the token, and nobody else", () => {
    expect(out.no_token[0]).toBe(403);
    expect(out.wrong_token[0]).toBe(403);
    // Refused before AWS is asked for anything.
    expect(out.asked_before).toBe(0);
    expect(out.elsewhere[0]).toBe(404);
  });

  it("are the Bedrock role's, in the shape an ECS task's come in", () => {
    const [status, body] = out.first;
    expect(status).toBe(200);
    expect(Object.keys(body).sort()).toEqual([
      "AccessKeyId",
      "Expiration",
      "RoleArn",
      "SecretAccessKey",
      "Token",
    ]);
    expect(body.RoleArn).toBe("arn:aws:iam::1:role/x-bedrock");
    expect(body.Expiration).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(out.command).toEqual(expect.arrayContaining(["assume-role", body.RoleArn, "eu-west-1"]));
  });

  it("are kept until a quarter of an hour before they end, and a refusal is not", () => {
    expect(out.refused).toEqual([
      502,
      { code: "AssumeRoleFailed", message: "AccessDenied: not yet" },
    ]);
    expect(out.again[1].AccessKeyId).toBe(out.first[1].AccessKeyId);
    expect(out.asked).toBe(2);
    expect(out.renewed[1].AccessKeyId).not.toBe(out.short[1].AccessKeyId);
  });
});

describe("how the machine is set up for it", () => {
  const main = rd(join(TINY, "main.tf"));
  const converge = rd(join(TINY, "converge.sh.tftpl"));

  it("gives the app an address its own credential chain accepts", () => {
    const url = converge.match(/AWS_CONTAINER_CREDENTIALS_FULL_URI "(http[^"]+)"/)![1];
    expect(containerCredentialsUrl({ AWS_CONTAINER_CREDENTIALS_FULL_URI: url })).toBe(url);
    const server = rd(join(TINY, "bedrock_credentials.py"));
    expect(server).toContain(`"${new URL(url).host}"`);
    expect(server).toContain(`"${new URL(url).pathname}"`);
    // Caddy has port 80 of every address on the machine.
    expect(new URL(url).port).not.toBe("");
  });

  it("lends a role that can do nothing else, and still not the machine's own", () => {
    const role = main.slice(main.indexOf('resource "aws_iam_role" "bedrock"'));
    expect(role).toMatch(/Principal = \{ AWS = aws_iam_role\.this\.arn \}/);
    expect(main).toMatch(/role\s+= aws_iam_role\.bedrock\[0\]\.id\s+policy = .*module\.bedrock/);
    expect(main).toMatch(/http_put_response_hop_limit = 1/);
  });

  it("is undone when it is turned off", () => {
    expect(main).toMatch(/BEDROCK_USE_APP_ROLE = ""/);
    const off = converge.slice(converge.indexOf('elif [ -f "$UNIT" ]'));
    expect(off).toContain("systemctl disable --quiet --now agentswarms-bedrock");
    expect(off).toContain('setenv AWS_CONTAINER_CREDENTIALS_FULL_URI ""');
    expect(off).toContain('setenv AWS_CONTAINER_AUTHORIZATION_TOKEN ""');
  });

  it("reaches a machine that is already installed", () => {
    const doc = main.slice(main.indexOf('resource "aws_ssm_document" "converge"'));
    // The script of its first boot knows nothing of this.
    expect(doc).toMatch(/base64encode\(local\.converge\)[^"]*base64 -d >\$C\.new/);
  });
});
