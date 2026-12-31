#!/usr/bin/env bash
# Start the solver panel, or the short-job test, in the campaign Linux image.
#
#   scripts/panel60-docker.sh panel REPO OPENSOLVER TREES.json OUT [REF]
#   scripts/panel60-docker.sh short REPO OPENSOLVER OUT [REF]
#
# REPO        a full clone holding REF (default campaign-survey); mounted read-only and cloned inside
# OPENSOLVER  weston/OpenSolver at the pinned commit; mounted read-only, built inside
# TREES.json  a development file, or the frozen panel with MEASURE_PANEL=1
# OUT         results; rerun the same command to resume
#
# No network, four CPUs (CPUS=2 for less; not for evidence), one container. poker-flopsolve is plain JavaScript and
# is taken from the node_modules beside this script, as installed by npm ci.
# REPEATS, IDS, LADDER, SCORE_JOBS, PROTOCOLS, MEASURE_PANEL, REPLACEMENTS, SHORT_COUNT
# and SHORT_CPU pass through; see scripts/panel60-linux.sh.
set -euo pipefail
mode=$1; repo=$(cd "$2" && pwd); peer=$(cd "$3" && pwd)
here="$(cd "$(dirname "$0")/.." && pwd)"
deps="$here/node_modules/poker-flopsolve"
[ -d "$deps" ] || { echo "Run npm ci here first: $deps is missing" >&2; exit 2; }
pass=(); for v in REPEATS IDS LADDER SCORE_JOBS PROTOCOLS MEASURE_PANEL SHORT_COUNT SHORT_CPU; do [ -z "${!v:-}" ] || pass+=(-e "$v=${!v}"); done
if [ -n "${REPLACEMENTS:-}" ]; then pass+=(-e REPLACEMENTS=/replacements.json -v "$(cd "$(dirname "$REPLACEMENTS")" && pwd)/$(basename "$REPLACEMENTS")":/replacements.json:ro); fi
if [ "$mode" = panel ]; then
  trees=$(cd "$(dirname "$4")" && pwd)/$(basename "$4"); mkdir -p "$5"; out=$(cd "$5" && pwd); ref=${6:-campaign-survey}
  mounts=(-v "$trees":/trees.json:ro); inner="bash scripts/panel60-linux.sh panel /trees.json /out"
else
  mkdir -p "$4"; out=$(cd "$4" && pwd); ref=${5:-campaign-survey}
  mounts=(); inner="bash scripts/panel60-linux.sh short /out"
fi
# ${x[@]+...}: the system bash on macOS rejects an empty array under set -u.
cpus="${CPUS:-4}"; case "$cpus" in 1|2|3|4) ;; *) echo "CPUS must be 1 to 4" >&2; exit 2;; esac
exec docker run --rm --network none --cpus "$cpus" ${pass[@]+"${pass[@]}"} ${mounts[@]+"${mounts[@]}"} \
  -v "$repo":/src:ro -v "$peer":/peer:ro -v "$deps":/deps/poker-flopsolve:ro -v "$out":/out \
  "${IMAGE:-riffle-campaign:1}" bash -c "git config --global --add safe.directory '*' && git clone -q /src /work/checkout && cd /work/checkout && git checkout -q '$ref' && $inner"
