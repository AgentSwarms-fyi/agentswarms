#!/usr/bin/env bash
# Copy a published multi-arch image into this account's ECR, registry to
# registry (deploy/aws/terraform/modules/sandboxes runs it).
#
#   copy-image.sh <source image> <ECR image> <region>
#
# A Fargate sandbox has no route out, so it pulls from ECR through the VPC
# endpoints, never from ghcr.io. `docker buildx imagetools create` copies the
# whole index (amd64 and arm64) without pulling it here. Needs docker with
# buildx and the AWS CLI, signed in to the account (aws sso login).
# Idempotent: a tag ECR already has is left as it is (the repository's tags
# are immutable).
set -euo pipefail
SRC="${1:?source image}"
DST="${2:?destination ECR image}"
REGION="${3:?region}"
REGISTRY="${DST%%/*}"
REPO_AND_TAG="${DST#*/}"
REPO="${REPO_AND_TAG%:*}"
TAG="${REPO_AND_TAG##*:}"

for tool in docker aws; do
  command -v "$tool" >/dev/null 2>&1 || {
    echo "copy-image: $tool is not installed here. Install it, or copy $SRC to $DST yourself and set sandbox_image_override." >&2
    exit 1
  }
done

if aws ecr describe-images --region "$REGION" --repository-name "$REPO" \
     --image-ids imageTag="$TAG" >/dev/null 2>&1; then
  echo "copy-image: $DST is already there"
  exit 0
fi

# Not `docker login`: Windows' credential store cannot hold an ECR token from a
# role session ("The stub received bad data"). Docker gets a configuration of its
# own for this copy, readable by this user only and removed when the script ends;
# your own is neither read nor changed.
TOKEN="$(aws ecr get-login-password --region "$REGION")"
# buildx may be one of your own plugins, which docker looks for beside its
# configuration: name the place, or the copy would not find it.
PLUGINS="${DOCKER_CONFIG:-$HOME/.docker}/cli-plugins"
command -v cygpath >/dev/null 2>&1 && PLUGINS="$(cygpath -m "$PLUGINS")"
DOCKER_CONFIG="$(mktemp -d)"
# In Git Bash that is a path only its own programs know (/tmp/...). Bash rewrites
# such a path for Windows' docker as it starts it, unless MSYS_NO_PATHCONV is set,
# as many people have it: docker then found no configuration, so no token, and
# ECR answered 401 Unauthorized. A path both understand needs no rewriting.
command -v cygpath >/dev/null 2>&1 && DOCKER_CONFIG="$(cygpath -m "$DOCKER_CONFIG")"
export DOCKER_CONFIG
trap 'rm -rf "$DOCKER_CONFIG"' EXIT
chmod 700 "$DOCKER_CONFIG"
(umask 077 && printf '{"auths":{"%s":{"auth":"%s"}},"cliPluginsExtraDirs":["%s"]}' "$REGISTRY" \
  "$(printf 'AWS:%s' "$TOKEN" | base64 | tr -d '\r\n')" "$PLUGINS" >"$DOCKER_CONFIG/config.json")
echo "copy-image: $SRC -> $DST"
docker buildx imagetools create --tag "$DST" "$SRC"
