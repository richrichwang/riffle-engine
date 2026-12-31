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

# Python: resolve inside the pinned base image so the files match its
# platform and interpreter. Wheels only.
# Known gap: in the image built on 2026-12-30 pkrbot 1.0.4 carries the tag
# linux_aarch64, so on arm64 it was compiled from its source archive and no
# arm64 wheel was used. This step will then stop on arm64. Pinning that
# needs the hash of the source archive and hashed build requirements; decide
# that with network access, not here. One line per package, with the hash
# of its wheel on each platform.
for platform in linux/amd64 linux/arm64; do
  docker run --rm --platform "$platform" -v "$PWD":/pin:ro "ubuntu@${digest}" bash -euc '
    apt-get update -qq && apt-get install -y -qq python3 python3-venv >/dev/null
    python3 -m venv /v
    /v/bin/pip install -q --dry-run --ignore-installed --only-binary :all: --report /tmp/report.json -r /pin/requirements.in >&2
    /v/bin/python - <<PY
import json
for item in json.load(open("/tmp/report.json"))["install"]:
    print(item["metadata"]["name"].lower() + "==" + item["metadata"]["version"],
          "--hash=sha256:" + item["download_info"]["archive_info"]["hashes"]["sha256"])
PY'
done | sort -u | awk '{h[$1] = h[$1] " " $2} END {for (k in h) print k h[k]}' | sort > requirements.lock
grep -q -- '--hash=sha256:' requirements.lock
echo "Wrote pins.env and requirements.lock"
