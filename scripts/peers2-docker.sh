#!/usr/bin/env bash
# Riffle against postflop-solver and TexasSolver on identical trees, in the bench image.
# See research/solver/peers2.md.
#
#   scripts/peers2-docker.sh REPO POSTFLOP TEXAS TREES.json OUT COMMIT [HARNESS]
#
# REPO        a full clone holding COMMIT and HARNESS; mounted read-only and cloned inside
# POSTFLOP    b-inary/postflop-solver at the pinned commit; mounted read-only, built inside
# TEXAS       bupticybee/TexasSolver, branch console, at the pinned commit; mounted read-only, built inside
# TREES.json  a development file, or another tree file with MEASURE_PANEL=1
# OUT         results; rerun the same command to resume
# COMMIT      the Riffle commit to measure: its solver is built and run
# HARNESS     the commit holding these scripts (default bench-peers)
#
# The shared evaluator imports the poker-flopsolve package (plain JavaScript); it is taken from the
# node_modules beside this script, as installed by npm ci, or from DEPS.
# No network, four CPUs, one container, nothing else mounted. The image is built once from
# docker/bench-peers/Dockerfile (that build is the only step that downloads anything).
# REPEATS, IDS, PEERS, LADDER, MAX_UPDATES, SCORE_JOBS, SCORE_LADDER, PROTOCOLS and MEASURE_PANEL pass through;
# see scripts/peers2-linux.sh. MEMORY caps the container (default: none beyond Docker's own).
set -euo pipefail
[ $# -ge 6 ] || { sed -n '2,18p' "$0" >&2; exit 2; }
repo=$(cd "$1" && pwd); pfs=$(cd "$2" && pwd); texas=$(cd "$3" && pwd)
trees=$(cd "$(dirname "$4")" && pwd)/$(basename "$4"); mkdir -p "$5"; out=$(cd "$5" && pwd)
commit=$6; harness=${7:-bench-peers}
deps="${DEPS:-$(cd "$(dirname "$0")/.." && pwd)/node_modules/poker-flopsolve}"
[ -d "$deps" ] || { echo "Run npm ci here first, or set DEPS: $deps is missing" >&2; exit 2; }
deps=$(cd "$deps" && pwd)
case "$commit$harness" in *[!A-Za-z0-9._/-]*) echo "unexpected characters in a commit name" >&2; exit 2;; esac
pass=(); for v in REPEATS IDS PEERS LADDER MAX_UPDATES SCORE_JOBS SCORE_LADDER PROTOCOLS MEASURE_PANEL; do [ -z "${!v:-}" ] || pass+=(-e "$v=${!v}"); done
limit=(); [ -z "${MEMORY:-}" ] || limit=(--memory "$MEMORY")
cpus="${CPUS:-4}"; [ "$cpus" = 4 ] || echo "CPUS=$cpus: four workers on fewer than four CPUs is not a measurement" >&2
# ${x[@]+...}: the system bash on macOS rejects an empty array under set -u.
exec docker run --rm --network none --cpus "$cpus" ${limit[@]+"${limit[@]}"} ${pass[@]+"${pass[@]}"} \
  -v "$repo":/src:ro -v "$pfs":/peers/postflop-solver:ro -v "$texas":/peers/TexasSolver:ro -v "$trees":/trees.json:ro -v "$deps":/deps/poker-flopsolve:ro -v "$out":/out \
  "${IMAGE:-riffle-bench-peers:1}" bash -c "git config --global --add safe.directory '*' && git clone -q /src /work/checkout && cd /work/checkout && git checkout -q '$harness' && bash scripts/peers2-linux.sh /trees.json /out '$commit'"
