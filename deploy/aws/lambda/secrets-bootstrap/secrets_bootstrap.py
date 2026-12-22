"""Fill a deployment's Secrets Manager secret with every secret it needs (deploy/aws).

Invoked once per apply by Terraform (aws_lambda_invocation) and by the
CloudFormation stack (a custom resource). The secret holds one JSON object;
this adds the keys that are missing and never changes one that is there, so a
second run is a no-op and nothing is ever rotated by accident.

Generated here, inside AWS, so that no deploy tool sees the values: Terraform's
state and CloudFormation's template hold only the secret's ARN. And the
Supabase API keys are HS256 JWTs over the JWT secret, which neither tool can
compute.

Stdlib and boto3 only (both in the Lambda runtime).
"""

import base64
import hashlib
import hmac
import json
import secrets
import time
import urllib.request

import boto3
from botocore.exceptions import ClientError

# name -> bytes of randomness, hex-encoded (twice as many characters).
RANDOM = {
    "jwt_secret": 32,
    "provider_creds_secret": 32,
    "internal_run_secret": 32,
    "notebook_runtime_secret": 32,
    "docgen_token": 32,
    "egress_pull_token": 32,
    "spark_connect_token": 32,
    "provenance_signing_secret": 32,
    "metrics_token": 32,
    "authenticator_password": 24,
    "auth_admin_password": 24,
    "storage_admin_password": 24,
    "lakehouse_catalog_password": 24,
    # The first admin's, set by the deploy task (db-migrate create-admin).
    # Read it from the secret to sign in, then change it in the app.
    "admin_password": 16,
}

# Ten years: the keys are rotated by rotating jwt_secret, not by expiry.
KEY_LIFETIME_S = 10 * 365 * 24 * 3600


# Seconds to wait before each new try of a refused call, for one invocation
# altogether: two minutes, inside the function's timeout (modules/secrets).
WAITS_S = (10,) * 12


def when_allowed(waits: list, call, **request):
    """One AWS call, waiting out IAM: a policy attached seconds ago can still be refused.

    Terraform attaches this function's policy and invokes it right after, and IAM
    takes a moment to agree with itself everywhere; the key it encrypts with is a
    moment old too. Only that refusal is tried again, and only the refused call:
    what was read or generated before it is kept, so nothing is made twice. A
    permission that is really missing fails once `waits` is used up, with AWS's
    words; any other error fails at once.
    """
    while True:
        try:
            return call(**request)
        except ClientError as e:
            refused = e.response["Error"]["Code"] in ("AccessDeniedException", "AccessDenied")
            if not refused or not waits:
                raise
            wait_s = waits.pop()
            print(f"{e.operation_name} refused; trying again in {wait_s}s")
            time.sleep(wait_s)


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def jwt(secret: str, role: str, issued: int) -> str:
    header = b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    claims = {"role": role, "iss": "supabase", "iat": issued, "exp": issued + KEY_LIFETIME_S}
    body = b64url(json.dumps(claims, separators=(",", ":")).encode())
    signing_input = f"{header}.{body}".encode()
    signature = hmac.new(secret.encode(), signing_input, hashlib.sha256).digest()
    return f"{header}.{body}.{b64url(signature)}"


def pkcs1_of(pkcs8: bytes) -> bytes:
    """The RSA key inside a PKCS#8 wrapper, which is what KMS answers and not
    what GoTrue reads ("SAML private key not in PKCS#1 format").

    PrivateKeyInfo is SEQUENCE { INTEGER version, SEQUENCE algorithm, OCTET
    STRING key }, and for RSA the last one's bytes are the PKCS#1 key. A bare
    PKCS#1 key, whose second part is a number, is answered as it is.
    """

    def read(at: int) -> tuple[int, int, int]:
        # tag, where its content starts, where it ends
        length, start = pkcs8[at + 1], at + 2
        if length & 0x80:
            size = length & 0x7F
            length, start = int.from_bytes(pkcs8[start : start + size], "big"), start + size
        return pkcs8[at], start, start + length

    tag, at, _ = read(0)
    if tag != 0x30:
        raise ValueError("not a PKCS#8 key")
    for expected in (0x02, 0x30, 0x04):
        tag, start, end = read(at)
        if expected == 0x30 and tag == 0x02:
            return pkcs8
        if tag != expected:
            raise ValueError("not a PKCS#8 key")
        at = end
    return pkcs8[start:end]


def saml_key(kms_key_id: str, client=None, waits: list | None = None) -> str:
    """A 2048-bit RSA key for GoTrue to sign SAML requests with: base64 PKCS#1.

    Made by KMS, since the runtime's standard library makes none. It is part of
    this service's identity at every identity provider it is registered with, so
    it is made once and never again.
    """
    kms = client or boto3.client("kms")
    pair = when_allowed(
        waits if waits is not None else [],
        kms.generate_data_key_pair,
        KeyId=kms_key_id,
        KeyPairSpec="RSA_2048",
    )
    return base64.b64encode(pkcs1_of(pair["PrivateKeyPlaintext"])).decode()


def fill(current: dict, make_saml_key=None) -> tuple[dict, list[str]]:
    """The secret with what was missing added, and the names added."""
    out = dict(current)
    added = []
    for name, size in RANDOM.items():
        if not out.get(name):
            out[name] = secrets.token_hex(size)
            added.append(name)
    # The keys follow the JWT secret: made again only if it is new or they are missing.
    issued = int(time.time())
    for name, role in (("anon_key", "anon"), ("service_role_key", "service_role")):
        if "jwt_secret" in added or not out.get(name):
            out[name] = jwt(out["jwt_secret"], role, issued)
            added.append(name)
    # What the sign-in service signs its mail requests to the app with, in the
    # Standard Webhooks form it insists on (src/lib/email/authEmail.server.ts).
    if not out.get("auth_email_hook_secret"):
        out["auth_email_hook_secret"] = "v1,whsec_" + base64.b64encode(secrets.token_bytes(32)).decode()
        added.append("auth_email_hook_secret")
    if make_saml_key and not out.get("saml_private_key"):
        out["saml_private_key"] = make_saml_key()
        added.append("saml_private_key")
    return out, added


def ensure(secret_id: str, client=None, make_saml_key=None, waits: list | None = None) -> list[str]:
    sm = client or boto3.client("secretsmanager")
    waits = waits if waits is not None else []
    try:
        # A refusal here is not an empty secret: it raises, or it is waited out.
        raw = when_allowed(waits, sm.get_secret_value, SecretId=secret_id).get("SecretString") or "{}"
        current = json.loads(raw)
    except sm.exceptions.ResourceNotFoundException:
        # The secret exists (the stack made it) but has no value yet.
        current = {}
    if not isinstance(current, dict):
        raise ValueError(f"{secret_id} holds something other than a JSON object; refusing to overwrite it")
    out, added = fill(current, make_saml_key)
    if added:
        when_allowed(waits, sm.put_secret_value, SecretId=secret_id, SecretString=json.dumps(out))
    return added


def cfn_respond(event, context, status, reason="", data=None):
    body = json.dumps(
        {
            "Status": status,
            "Reason": reason or f"See CloudWatch log stream {context.log_stream_name}",
            "PhysicalResourceId": event.get("PhysicalResourceId") or event["LogicalResourceId"],
            "StackId": event["StackId"],
            "RequestId": event["RequestId"],
            "LogicalResourceId": event["LogicalResourceId"],
            "Data": data or {},
        }
    ).encode()
    request = urllib.request.Request(
        event["ResponseURL"], data=body, method="PUT", headers={"Content-Type": ""}
    )
    urllib.request.urlopen(request, timeout=30).read()


def handler(event, context):
    waits = list(WAITS_S)
    # CloudFormation custom resource: answer the presigned URL, and on Delete
    # do nothing (the stack deletes the secret itself, when it does).
    if "RequestType" in event and "ResponseURL" in event:
        try:
            added = []
            if event["RequestType"] in ("Create", "Update"):
                added = ensure(event["ResourceProperties"]["SecretId"], waits=waits)
            cfn_respond(event, context, "SUCCESS", data={"Added": ",".join(added)})
        except Exception as e:  # noqa: BLE001 - CloudFormation must hear back either way
            cfn_respond(event, context, "FAILED", reason=str(e)[:500])
        return
    # Terraform's aws_lambda_invocation: {"secret_id": "...", "kms_key_id": "..."}
    key = event.get("kms_key_id")
    make_saml_key = (lambda: saml_key(key, waits=waits)) if key else None
    added = ensure(event["secret_id"], make_saml_key=make_saml_key, waits=waits)
    # Names only, never values: the answer is kept in Terraform's state.
    return {"added": added}
