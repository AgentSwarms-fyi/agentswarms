#!/usr/bin/env bash
# A Kafka source decoding through a real schema registry (2026-12-19): Apache
# Kafka and Karapace on a private network, then
# tests/integration/schemaRegistryKafka.test.ts, which produces Avro (with a
# cross-subject reference and a second version), Protobuf (importing another
# subject, the case Karapace will not serialize) and JSON Schema messages,
# plus four that cannot be read, and runs the reader the compiler emits in the
# sandbox image as a pipeline does. What it shows:
#
#   1. each format decodes, keys too, and every column any message had is kept
#   2. the four unreadable ones are set aside with their reasons, none quoting
#      a value, and posted before the load
#   3. the next run starts past all nine
#   4. a node set to stop the run stops at the first one
#
# Both images are Apache-2.0. Needs the sandbox image built
# (ghcr.io/agentswarms-fyi/notebook-runtime:local, or NOTEBOOK_RUNTIME_IMAGE)
# and network access for pip (the pinned fastavro).
#
#   bash deploy/ci/schema-registry/run.sh
set -u
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/../../.." || exit 1
KAFKA=apache/kafka:4.4.0
KARAPACE=ghcr.io/aiven-open/karapace:6.2.4
NET=sr-ci-net
ALL="sr-ci-kafka sr-ci-registry"
cleanup() { docker rm -f $ALL >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; }
trap cleanup EXIT
cleanup
docker network create $NET >/dev/null

echo "== Kafka (KRaft, one node)"
docker run -d --name sr-ci-kafka --hostname sr-ci-kafka --network $NET \
  -e KAFKA_NODE_ID=1 -e KAFKA_PROCESS_ROLES=broker,controller \
  -e KAFKA_LISTENERS=PLAINTEXT://:9092,CONTROLLER://:9093 \
  -e KAFKA_ADVERTISED_LISTENERS=PLAINTEXT://sr-ci-kafka:9092 \
  -e KAFKA_CONTROLLER_LISTENER_NAMES=CONTROLLER \
  -e KAFKA_LISTENER_SECURITY_PROTOCOL_MAP=CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT \
  -e KAFKA_CONTROLLER_QUORUM_VOTERS=1@sr-ci-kafka:9093 \
  -e KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR=1 -e KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR=1 \
  -e KAFKA_TRANSACTION_STATE_LOG_MIN_ISR=1 -e KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS=0 \
  -e KAFKA_HEAP_OPTS="-Xmx384m -Xms384m" \
  "$KAFKA" >/dev/null || exit 1

echo "== Karapace"
docker run -d --name sr-ci-registry --hostname sr-ci-registry --network $NET --entrypoint python3 \
  -e KARAPACE_KARAPACE_REGISTRY=true -e KARAPACE_BOOTSTRAP_URI=sr-ci-kafka:9092 \
  -e KARAPACE_HOST=0.0.0.0 -e KARAPACE_PORT=8081 \
  -e KARAPACE_ADVERTISED_HOSTNAME=sr-ci-registry -e KARAPACE_ADVERTISED_PROTOCOL=http \
  -e KARAPACE_CLIENT_ID=sr-ci-registry-0 -e KARAPACE_GROUP_ID=sr-ci-registry \
  -e KARAPACE_MASTER_ELECTION_STRATEGY=highest -e KARAPACE_MASTER_ELIGIBILITY=true \
  -e KARAPACE_TOPIC_NAME=_schemas -e KARAPACE_COMPATIBILITY=BACKWARD \
  -e KARAPACE_KAFKA_SCHEMA_READER_STRICT_MODE=false \
  "$KARAPACE" -m karapace >/dev/null || exit 1

echo "== waiting for the registry"
ready=0
for _ in $(seq 1 90); do
  if docker exec sr-ci-registry python3 -c \
    "import urllib.request; urllib.request.urlopen('http://localhost:8081/subjects', timeout=5)" \
    >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 2
done
if [ "$ready" != 1 ]; then
  echo "FAIL: the registry did not answer within three minutes"
  docker logs --tail 40 sr-ci-registry
  exit 1
fi

echo "== the reader against them"
SCHEMA_REGISTRY_RIG_NETWORK=$NET \
SCHEMA_REGISTRY_RIG_BROKERS=sr-ci-kafka:9092 \
SCHEMA_REGISTRY_RIG_URL=http://sr-ci-registry:8081 \
  npx vitest run --config vitest.integration.config.ts tests/integration/schemaRegistryKafka.test.ts
