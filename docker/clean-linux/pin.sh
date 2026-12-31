#!/usr/bin/env bash
# Resolve every pin the Dockerfile needs. Needs network access and Docker.
# Never run by its author. Review the output before committing it.
#
#   docker/clean-linux/pin.sh 20261230T000000Z
set -euo pipefail
cd "$(dirname "$0")"
snapshot="${1:?apt snapshot timestamp, for example 20261230T000000Z}"
node_version="$(grep '^NODE_VERSION=' pins.env | cut -d= -f2)"

digest="$(docker buildx imagetools inspect ubuntu:24.04 --format '{{.Manifest.Digest}}')"
sums="$(curl -fsSL "https://nodejs.org/dist/v${node_version}/SHASUMS256.txt")"
amd64="$(printf '%s\n' "$sums" | awk -v f="node-v${node_version}-linux-x64.tar.xz" '$2 == f {print $1}')"
arm64="$(printf '%s\n' "$sums" | awk -v f="node-v${node_version}-linux-arm64.tar.xz" '$2 == f {print $1}')"
test -n "$digest" && test -n "$amd64" && test -n "$arm64"
cat > pins.env <<PINS
# Written by pin.sh on $(date -u +%Y-%m-%d). Review, then commit.
BASE_IMAGE=ubuntu@${digest}
APT_SNAPSHOT=${snapshot}
NODE_VERSION=${node_version}
NODE_SHA256_AMD64=${amd64}
NODE_SHA256_ARM64=${arm64}
PINS

# Python: download inside the pinned base image so the files match its
# platform and interpreter, then record a hash for each one.
for platform in linux/amd64 linux/arm64; do
  docker run --rm --platform "$platform" -v "$PWD":/pin "ubuntu@${digest}" bash -euc '
    apt-get update -qq && apt-get install -y -qq python3 python3-venv >/dev/null
    python3 -m venv /v && /v/bin/pip download -q -d /w -r /pin/requirements.in
    cd /w && for f in *; do
      name="${f%%-[0-9]*}"; version="$(echo "$f" | sed -E "s/^[^-]+-([^-]+)(-.*|\.tar\.gz)$/\1/")"
      echo "${name}==${version} --hash=sha256:$(sha256sum "$f" | cut -d" " -f1)"
    done' 
done | sort -u | awk '{k=$1; h[k]=h[k] " " $2} END {for (k in h) print k h[k]}' | sort > requirements.lock
echo "Wrote pins.env and requirements.lock"
