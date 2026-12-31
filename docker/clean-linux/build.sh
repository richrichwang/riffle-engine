#!/usr/bin/env bash
# Build the image and run the clean checks on one commit. Never run by its author.
#
#   docker/clean-linux/build.sh                    # build only
#   docker/clean-linux/build.sh run <commit> <out> # build, then run inside.sh
#
# The container runs without network. The repository is mounted read-only
# and cloned fresh inside. Results are written to <out>.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
platform="${PLATFORM:-linux/amd64}"   # OpenSolver needs amd64; timing under emulation is not evidence
[ -d "$repo/.git" ] || { echo "Run from a full clone: a linked worktree cannot be cloned inside the container" >&2; exit 2; }
set -a; . "$here/pins.env"; set +a
node_sha="$NODE_SHA256_AMD64"; [ "$platform" = linux/arm64 ] && node_sha="$NODE_SHA256_ARM64"
for value in "$BASE_IMAGE" "$APT_SNAPSHOT" "$node_sha"; do
  [ -n "$value" ] || { echo "pins.env is incomplete: run pin.sh first" >&2; exit 2; }
done
case "$BASE_IMAGE" in *@sha256:*) ;; *) echo "BASE_IMAGE must be pinned by digest" >&2; exit 2;; esac
grep -q -- '--hash=sha256:' "$here/requirements.lock" || { echo "requirements.lock has no hashes: run pin.sh first" >&2; exit 2; }
tag="riffle-clean:$(cat "$here/Dockerfile" "$here/pins.env" "$here/requirements.lock" "$here/inside.sh" | shasum -a 256 | cut -c1-12)"
docker build --platform "$platform" -f "$here/Dockerfile" -t "$tag" \
  --build-arg BASE_IMAGE="$BASE_IMAGE" --build-arg APT_SNAPSHOT="$APT_SNAPSHOT" \
  --build-arg NODE_VERSION="$NODE_VERSION" --build-arg NODE_SHA256="$node_sha" "$repo"
docker image inspect "$tag" --format 'image {{.Id}}'
if [ "${1:-}" = run ]; then
  commit="${2:?commit to test}"; out="${3:?output folder}"
  mkdir -p "$out"
  docker run --rm --platform "$platform" --network none --memory "${MEMORY:-12g}" --cpus "${CPUS:-8}" \
    -v "$repo":/repo:ro -v "$(cd "$out" && pwd)":/out "$tag" "$commit" "${@:4}"
fi
