#!/usr/bin/env bash
# Build the campaign image with every download pinned. Never run by its author.
#
#   docker/clean-linux/build.sh [tag]
#
# Needs pins.env and requirements.lock filled in by pin.sh. For the unpinned
# build that made riffle-campaign:1, see the top of the Dockerfile.
# Run the release checks with check.sh and the solver panel with
# scripts/panel60-docker.sh.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
platform="${PLATFORM:-linux/$(uname -m | sed 's/x86_64/amd64/; s/aarch64/arm64/')}"   # the host's own platform: emulated timing is not evidence
set -a; . "$here/pins.env"; set +a
node_sha="$NODE_SHA256_AMD64"; [ "$platform" = linux/arm64 ] && node_sha="$NODE_SHA256_ARM64"
for value in "$BASE_IMAGE" "$APT_SNAPSHOT" "$node_sha"; do
  [ -n "$value" ] || { echo "pins.env is incomplete: run pin.sh first" >&2; exit 2; }
done
case "$BASE_IMAGE" in *@sha256:*) ;; *) echo "BASE_IMAGE must be pinned by digest" >&2; exit 2;; esac
grep -q -- '--hash=sha256:' "$here/requirements.lock" || { echo "requirements.lock has no hashes: run pin.sh first" >&2; exit 2; }
tag="${1:-riffle-campaign:pinned}"
docker build --platform "$platform" -f "$here/Dockerfile" -t "$tag" \
  --build-arg BASE_IMAGE="$BASE_IMAGE" --build-arg APT_SNAPSHOT="$APT_SNAPSHOT" \
  --build-arg NODE_VERSION="$NODE_VERSION" --build-arg NODE_SHA256="$node_sha" "$repo"
docker image inspect "$tag" --format 'image {{.Id}}'
