#!/bin/sh
# Create the lake's bucket in the object store, once. Run by the minio-init
# one-shot (docker-compose.yml) with the lake's keys in S3_KEY_ID / S3_SECRET.
#
# A signed S3 PUT (curl's --aws-sigv4), so it needs no client of the store's
# own. 200 means it was created; 409 means it is already there, which is the
# case on every start after the first. Anything else fails the one-shot, and
# says what the store answered.
set -eu

endpoint="${S3_ENDPOINT:-http://minio:9000}"
bucket="${S3_BUCKET:-lakehouse}"
answer=/tmp/create-bucket.xml

code="$(curl -s -o "$answer" -w '%{http_code}' -X PUT \
  --aws-sigv4 'aws:amz:us-east-1:s3' \
  --user "${S3_KEY_ID:?}:${S3_SECRET:?}" \
  "$endpoint/$bucket")"

case "$code" in
  200) echo "Created bucket $bucket." ;;
  409) echo "Bucket $bucket is already there." ;;
  *)
    echo "Could not create bucket $bucket: the store answered HTTP $code." >&2
    cat "$answer" >&2 || true
    exit 1
    ;;
esac
