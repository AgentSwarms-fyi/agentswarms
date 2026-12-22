#!/usr/bin/python3
"""Hands the app on this machine short-lived keys to one role, the Bedrock one.

The machine's own role can set the admin's password and snapshot the disk, and no
container may have it: the instance metadata answers one network hop, and a
container is two away. So the app's keys come from here, as an ECS task's or an
EKS pod's come from their agents: a request on a link-local address, with a token
only the app has been given (in its .env, beside its other secrets). This takes
the Bedrock role with the machine's (sts:AssumeRole) and answers with what comes
back, good for an hour, and asks again a quarter of an hour before it ends.

Runs as a user of its own with no rights (agentswarms-bedrock.service, made by
agentswarms-converge). Python's standard library and the AWS CLI, both part of
Amazon Linux.
"""

import datetime
import hmac
import http.server
import json
import os
import pathlib
import subprocess
import threading

ROLE = os.environ["BEDROCK_ROLE_ARN"]
REGION = os.environ["AWS_REGION"]
HOST, _, PORT = os.environ.get("LISTEN", "169.254.170.23:8470").rpartition(":")
TOKEN = (pathlib.Path(os.environ["CREDENTIALS_DIRECTORY"]) / "token").read_text().strip()
RENEW_BEFORE = datetime.timedelta(minutes=15)

lock = threading.Lock()
kept = None  # (the answer, when it ends)


def ends_at(text):
    # Python 3.9, Amazon Linux's, does not read a Z.
    return datetime.datetime.fromisoformat(text.replace("Z", "+00:00"))


def credentials():
    global kept
    with lock:
        now = datetime.datetime.now(datetime.timezone.utc)
        if kept and now < kept[1] - RENEW_BEFORE:
            return kept[0]
        out = subprocess.run(
            ["aws", "sts", "assume-role", "--region", REGION, "--role-arn", ROLE,
             "--role-session-name", "agentswarms-app", "--output", "json"],
            capture_output=True, text=True, timeout=30,
        )  # fmt: skip
        if out.returncode != 0:
            raise RuntimeError(out.stderr.strip() or "aws sts assume-role failed")
        c = json.loads(out.stdout)["Credentials"]
        end = ends_at(c["Expiration"])
        answer = {
            "RoleArn": ROLE,
            "AccessKeyId": c["AccessKeyId"],
            "SecretAccessKey": c["SecretAccessKey"],
            "Token": c["SessionToken"],
            "Expiration": end.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
        kept = (answer, end)
        return answer


class Handler(http.server.BaseHTTPRequestHandler):
    timeout = 10

    def do_GET(self):
        given = self.headers.get("Authorization") or ""
        if not hmac.compare_digest(given.encode(), TOKEN.encode()):
            return self.answer(403, {"code": "AccessDenied", "message": "Not for you."})
        if self.path != "/bedrock":
            return self.answer(404, {"code": "NotFound", "message": "No such path."})
        try:
            self.answer(200, credentials())
        except Exception as e:  # the app shows the reason, and asks again
            print(f"no credentials: {e}", flush=True)
            self.answer(502, {"code": "AssumeRoleFailed", "message": str(e)[:500]})

    def answer(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    if not TOKEN:
        raise SystemExit("the token is empty")
    server = http.server.ThreadingHTTPServer((HOST, int(PORT)), Handler)
    server.daemon_threads = True
    server.serve_forever()
