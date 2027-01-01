#!/usr/bin/env bash
# Riffle, postflop-solver and TexasSolver on full-size flop trees, in the bench image.
# See research/solver/fullsize.md.
#
#   scripts/fullsize-docker.sh REPO POSTFLOP TEXAS TREES.json OUT COMMIT [HARNESS]
#
# REPO        a full clone holding COMMIT and HARNESS; mounted read-only and cloned inside
# POSTFLOP    b-inary/postflop-solver at the pinned commit; mounted read-only, built inside
# TEXAS       bupticybee/TexasSolver, branch console, at the pinned commit; mounted read-only, built inside
# TREES.json  from scripts/fullsize-trees.mjs: a development file, or another with MEASURE_PANEL=1
# OUT         results; rerun the same command to resume
# COMMIT      the Riffle commit to measure: its solver is built and run
# HARNESS     the commit holding these scripts (default bench-full)
#
# No network, four CPUs, one container, nothing else mounted. MEMORY caps the container
# (default 5g) and RIFFLE_MEMORY_MIB is Riffle's own storage limit inside it (default 4096).
# IDS, ENGINES, STEPS, REPEATS, MEASURE_PANEL and TEXAS_CORRECTION pass through; see scripts/fullsize-linux.sh.
set -euo pipefail
[ $# -ge 6 ] || { sed -n '2,17p' "$0" >&2; exit 2; }
repo=$(cd "$1" && pwd); pfs=$(cd "$2" && pwd); texas=$(cd "$3" && pwd)
trees=$(cd "$(dirname "$4")" && pwd)/$(basename "$4"); mkdir -p "$5"; out=$(cd "$5" && pwd)
commit=$6; harness=${7:-bench-full}
case "$commit$harness" in *[!A-Za-z0-9._/-]*) echo "unexpected characters in a commit name" >&2; exit 2;; esac
pass=(); for v in IDS ENGINES STEPS REPEATS RIFFLE_MEMORY_MIB MEASURE_PANEL TEXAS_CORRECTION; do [ -z "${!v:-}" ] || pass+=(-e "$v=${!v}"); done
cpus="${CPUS:-4}"; [ "$cpus" = 4 ] || echo "CPUS=$cpus: four workers on fewer than four CPUs is not a measurement" >&2
# ${x[@]+...}: the system bash on macOS rejects an empty array under set -u.
exec docker run --rm --network none --cpus "$cpus" --memory "${MEMORY:-5g}" --memory-swap "${MEMORY:-5g}" ${pass[@]+"${pass[@]}"} \
  -v "$repo":/src:ro -v "$pfs":/peers/postflop-solver:ro -v "$texas":/peers/TexasSolver:ro -v "$trees":/trees.json:ro -v "$out":/out \
  "${IMAGE:-riffle-bench-peers:1}" bash -c "git config --global --add safe.directory '*' && git clone -q /src /work/checkout && cd /work/checkout && git checkout -q '$harness' && bash scripts/fullsize-linux.sh /trees.json /out '$commit'"
