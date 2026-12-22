#!/usr/bin/env bash
# The object store image (SeaweedFS behind a TCP forwarder): it answers S3 with
# a signature and refuses without one, keeps every other listener on loopback
# (its parts have no authentication, and its gateway's gRPC port can add S3
# users), hands out a short-lived credential the store itself limits to a
# prefix, and its bucket one-shot creates the bucket once and accepts it after.
. "$(dirname "$0")/lib.sh"
PORT=19009
KEY=smokeaccesskey
SECRET=smoke-secret-key-123
NET="smoke-objectstore-net-$$"
INIT="smoke-objectstore-init-$$"
VOL="smoke-objectstore-data-$$"
cleanup_more() {
  docker rm -f "$INIT" >/dev/null 2>&1
  cleanup
  docker network rm "$NET" >/dev/null 2>&1
  docker volume rm "$VOL" >/dev/null 2>&1
}
trap cleanup_more EXIT

s3() { curl -s -o "$BODY_FILE" -w '%{http_code}' --max-time 20 --aws-sigv4 'aws:amz:us-east-1:s3' "$@" 2>/dev/null || true; }

echo "== $IMAGE"
not_root
docker network create "$NET" >/dev/null || fail "docker network create"
start --network "$NET" --network-alias minio -p 127.0.0.1:$PORT:9000 -v "$VOL:/data" \
  -e AWS_ACCESS_KEY_ID=$KEY -e AWS_SECRET_ACCESS_KEY=$SECRET "$IMAGE"
wait_for_status "http://127.0.0.1:$PORT/healthz" 120
ok "/healthz answers through the forwarder"

# Only the forwarder listens beyond loopback.
open="$(docker exec "$NAME" netstat -tln 2>/dev/null | awk '/LISTEN/ {print $4}' \
  | grep -v -E '^(127\.0\.0\.1|127\.0\.0\.11|::1):' | sort -u | tr '\n' ' ')"
case "$open" in
  "0.0.0.0:9000 :::9000 " | ":::9000 0.0.0.0:9000 " | "0.0.0.0:9000 " | ":::9000 ") ok "only port 9000 listens beyond loopback" ;;
  *) fail "listeners beyond loopback: $open" ;;
esac

# The bucket one-shot: created, then already there.
for want in "Created bucket lakehouse." "Bucket lakehouse is already there."; do
  out="$(docker run --rm --name "$INIT" --network "$NET" -e S3_KEY_ID=$KEY -e S3_SECRET=$SECRET \
    --entrypoint /bin/sh "$IMAGE" /etc/agentswarms/objectstore/create-bucket.sh 2>&1)"
  [ "$out" = "$want" ] || fail "create-bucket.sh said: $out"
  ok "create-bucket.sh: $want"
done

code=$(status_of "http://127.0.0.1:$PORT/lakehouse/")
case "$code" in
  401 | 403) ok "an unsigned listing is refused ($code)" ;;
  *) fail "an unsigned listing answered $code" ;;
esac
[ "$(s3 --user "$KEY:$SECRET" -X PUT --data-binary 'smoke object' "http://127.0.0.1:$PORT/lakehouse/smoke/a.txt")" = 200 ] \
  || fail "a signed PUT failed: $(head -c 300 "$BODY_FILE")"
[ "$(s3 --user "$KEY:$SECRET" "http://127.0.0.1:$PORT/lakehouse/smoke/a.txt")" = 200 ] \
  && grep -qx 'smoke object' "$BODY_FILE" || fail "a signed GET did not return the object"
ok "a signed PUT and GET round-trip"
[ "$(s3 --user "$KEY:wrong-secret" "http://127.0.0.1:$PORT/lakehouse/smoke/a.txt")" = 403 ] \
  || fail "a wrong secret was not refused"
ok "a wrong secret is refused"

# A credential limited to smoke/, as the Spark cluster gets.
policy='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["s3:GetObject","s3:PutObject"],"Resource":["arn:aws:s3:::lakehouse/smoke/*"]}]}'
code=$(curl -s -o "$BODY_FILE" -w '%{http_code}' --max-time 20 -X POST --aws-sigv4 'aws:amz:us-east-1:sts' \
  --user "$KEY:$SECRET" --data-urlencode 'Action=AssumeRole' --data-urlencode 'Version=2011-06-15' \
  --data-urlencode 'DurationSeconds=900' --data-urlencode 'RoleSessionName=smoke' \
  --data-urlencode "Policy=$policy" "http://127.0.0.1:$PORT/" 2>/dev/null || true)
[ "$code" = 200 ] || fail "AssumeRole answered $code: $(head -c 300 "$BODY_FILE")"
pick() { sed -n "s:.*<$1>\([^<]*\)</$1>.*:\1:p" "$BODY_FILE" | head -1; }
SK="$(pick AccessKeyId)"; SS="$(pick SecretAccessKey)"; ST="$(pick SessionToken)"
[ -n "$SK" ] && [ -n "$ST" ] || fail "AssumeRole returned no credential"
ok "AssumeRole hands out a session credential"
[ "$(s3 --user "$SK:$SS" -H "x-amz-security-token: $ST" -X PUT --data-binary x "http://127.0.0.1:$PORT/lakehouse/smoke/b.txt")" = 200 ] \
  || fail "the session could not write inside its prefix: $(head -c 300 "$BODY_FILE")"
ok "the session writes inside its prefix"
[ "$(s3 --user "$SK:$SS" -H "x-amz-security-token: $ST" -X PUT --data-binary x "http://127.0.0.1:$PORT/lakehouse/other/c.txt")" = 403 ] \
  || fail "the session wrote outside its prefix"
ok "the session is refused outside its prefix"

# A new secret on the same data: the store takes it when it starts, the old
# pair is refused, and the objects are still there.
docker rm -f "$NAME" >/dev/null 2>&1
STARTED=""
start --network "$NET" --network-alias minio -p 127.0.0.1:$PORT:9000 -v "$VOL:/data" \
  -e AWS_ACCESS_KEY_ID=$KEY -e AWS_SECRET_ACCESS_KEY=rotated-secret-456 "$IMAGE"
wait_for_status "http://127.0.0.1:$PORT/healthz" 120
[ "$(s3 --user "$KEY:$SECRET" "http://127.0.0.1:$PORT/lakehouse/smoke/a.txt")" = 403 ] \
  || fail "the old secret still works after the store took a new one"
ok "after a new secret, the old one is refused"
# Asked again for a minute, as an S3 client does. /healthz answers before the
# store has elected its leader and its volume has joined, and until then a read
# is a 500: two releases stopped here on an unchanged image (2.2.1, 2.2.2).
for _ in $(seq 30); do
  code=$(s3 --user "$KEY:rotated-secret-456" "http://127.0.0.1:$PORT/lakehouse/smoke/a.txt")
  [ "$code" = 200 ] && break
  sleep 2
done
[ "$code" = 200 ] && grep -qx 'smoke object' "$BODY_FILE" \
  || fail "the new secret did not read the object written before ($code)"
ok "the new secret reads what was written before"
echo "PASSED"
