#!/usr/bin/env bash
# Point a release's other tags at its images.
#
#   move-tags.sh <version> "<tags>" <repository>...
#
# <tags> is what scripts/release.mjs plan gives: "2.2.2 2.2 latest". Every
# version is looked up before any tag moves, so a missing image stops it with
# nothing changed; and each tag is read back, since an image re-indexed on the
# way would have another digest, and no signature.
set -euo pipefail

version="$1" tags="$2"
shift 2

digest_of() { docker buildx imagetools inspect "$1" --format '{{json .Manifest}}' | jq -r .digest; }

digests=()
for repository in "$@"; do
  digest=$(digest_of "$repository:$version")
  case "$digest" in sha256:*) ;; *) echo "no $repository:$version" >&2; exit 1 ;; esac
  digests+=("$digest")
done

i=0
for repository in "$@"; do
  digest="${digests[$i]}"
  i=$((i + 1))
  for tag in $tags; do
    [ "$tag" = "$version" ] && continue
    docker buildx imagetools create -t "$repository:$tag" "$repository@$digest"
    now=$(digest_of "$repository:$tag")
    [ "$now" = "$digest" ] || { echo "$repository:$tag is $now, not $digest" >&2; exit 1; }
    echo "$repository:$tag is $version ($digest)"
  done
done
