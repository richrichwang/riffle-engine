#!/usr/bin/env bash
# Runs inside the container, without network. Never run by its author.
#
#   inside.sh <commit> [checks|panel-audit|panel]
#
# checks       every release check from a fresh clone (default)
# panel-audit  structural and one-update audits of the frozen panel, no measurement
# panel        the measured panel; only on an idle machine, see research/solver/panel60.md
#
# Each step's output goes to /out/<step>.log and its exit code to /out/results.tsv.
# A failing step does not stop the run: every step is recorded.
set -uo pipefail
commit="${1:?commit}"; what="${2:-checks}"
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
git config --global --add safe.directory /repo && git config --global --add safe.directory /repo/.git
git clone -q /repo /work/candidate && cd /work/candidate && git checkout -q --detach "$commit" || exit 2
test -z "$(git status --porcelain)" || exit 2
git rev-parse HEAD > /out/commit.txt
{ g++ --version | head -1; node --version; python3 --version; pip freeze; nproc; grep -m1 'model name' /proc/cpuinfo; } > /out/environment.txt 2>&1
step() { # step <id> <command...>
  local id="$1"; shift
  ( "$@" ) > "/out/$id.log" 2>&1; local code=$?
  printf '%s\t%s\t%s\n' "$id" "$code" "$*" >> /out/results.tsv
  echo "$id exit $code"
}
step npm-ci npm ci --offline --cache /opt/npm-cache
cache=/opt/mit
build_native() { node --import tsx --input-type=module -e 'import {buildNative} from "./research/solver/native.ts"; buildNative(process.argv[1])' "$1"; }

if [ "$what" = checks ]; then
  step check-strategy bash scripts/check-strategy.sh "$cache"
  step check-training bash scripts/check-training.sh "$cache"
  step npm-test npm test
  step build npm run build
  step python-tests env PYTHONPATH=python python3 -m unittest discover -s python/tests -v
  step pack npm run solver:pack
  step test-package npm run test:package
  step wheel python3 scripts/wheel.py
  step check-wheel python3 scripts/check-wheel.py
  step independent-check python3 scripts/independent-check.py --out /out/independent-check.ndjson
  step panel-validate-pilot bash -c 'python3 scripts/panel60-fixtures.py --pilot > /work/pilot.json && node --import tsx scripts/panel60-run.mjs validate /work/pilot.json'
  step score-tests python3 scripts/panel60-score-test.py
  step distributed-test make -C competition/engine23 OUT=/work/bin distributed-test
  ( cd downloads 2>/dev/null && sha256sum *.tgz *.whl ) > /out/committed-packages.sha256 2>/dev/null
  ( cd build && sha256sum *.tgz *.whl ) > /out/rebuilt-packages.sha256 2>/dev/null
  exit 0
fi

# The frozen panel is not in the repository. Copy solver-panel-60.json and
# solver-panel-60.sha256 into the output folder before starting.
panel=/out/solver-panel-60.json
test -f "$panel" && test -f /out/solver-panel-60.sha256 || { echo "Put the frozen solver-panel-60.json and .sha256 in the output folder" >&2; exit 2; }
( cd /out && grep ' solver-panel-60.json$' solver-panel-60.sha256 | sha256sum -c - ) || exit 2
git archive v3.0.0 --prefix=v300/ | tar -x -C /work
( cd /work/v300 && ln -s /work/candidate/node_modules node_modules )
step build-candidate build_native /work/bin-candidate
( cd /work/v300 && step build-v300 build_native /work/bin-v300 )
step validate node --import tsx scripts/panel60-run.mjs validate "$panel"
if [ "$(uname -m)" = x86_64 ]; then
  step open-build python3 scripts/blind20.py build /opt/opensolver /work/open
  step open-audit taskset -c 3 python3 scripts/panel60-open.py audit "$panel" /opt/opensolver /work/open --candidate-bin /work/bin-candidate
fi
[ "$what" = panel ] || exit 0
common=(--out /out/panel --base-root /work/v300 --base-bin /work/bin-v300 --candidate-bin /work/bin-candidate --measure-panel)
step panel-flopsolve taskset -c 3 node --import tsx scripts/panel60-run.mjs run "$panel" "${common[@]}"
if [ "$(uname -m)" = x86_64 ]; then
  step panel-opensolver taskset -c 4-7 python3 scripts/panel60-open.py run "$panel" /opt/opensolver /work/open "${common[@]}"
fi
step panel-ladder taskset -c 3 node --import tsx scripts/panel60-run.mjs ladder "$panel" "${common[@]}"   # poker-flopsolve trees, one worker
step panel-shared node --import tsx scripts/panel60-run.mjs score "$panel" "${common[@]}"
step panel-verdict python3 scripts/panel60-score.py --panel "$panel" --out /out/panel-verdict.json /out/panel
step short-idle bash -c 'taskset -c 3 node --import tsx scripts/short1000.mjs /work/bin-candidate idle > /out/short-idle.ndjson'
step short-loaded bash -c 'taskset -c 3 node --import tsx scripts/short1000.mjs /work/bin-candidate loaded > /out/short-loaded.ndjson'
