#!/bin/bash
# The release checks from a clean clone, inside the campaign image.
# Args: <git ref>. Mounts: /src (repository, read-only), /cache (pinned MIT files, read-only), /out (writable).
#
#   docker run --rm --cpus 3 -v "$repo":/src:ro -v "$mit":/cache:ro -v "$out":/out \
#     -v "$repo/docker/clean-linux/check.sh":/check.sh:ro riffle-campaign:1 /check.sh <ref>
#
# One row per step in /out/steps.tsv: name, exit code, seconds. A failing step does not stop the run.
# npm packages come from the image's offline cache when it has one; otherwise npm needs the network.
set -u
ref=$1
git config --global --add safe.directory '*'
rm -rf /work/checkout && git clone -q /src /work/checkout && cd /work/checkout && git checkout -q "$ref" || exit 2
git rev-parse HEAD > /out/commit.txt
: > /out/steps.tsv
step() { # name, command...
  local name=$1; shift
  local t0=$(date +%s)
  ( "$@" ) > "/out/$name.log" 2>&1; local rc=$?
  printf '%s\t%s\t%s\n' "$name" "$rc" "$(( $(date +%s) - t0 ))" >> /out/steps.tsv
  echo "$name exit $rc"
}
if [ -d /opt/npm-cache ]; then step npm-ci npm ci --offline --cache /opt/npm-cache; else step npm-ci npm ci; fi
step check-strategy bash scripts/check-strategy.sh /cache
step check-training bash scripts/check-training.sh /cache
step npm-test npm test
step npm-build npm run build
step python-tests env PYTHONPATH=python python3 -m unittest discover -s python/tests
step solver-pack bash -c 'npm run solver:pack && npm run test:package'
step wheel bash -c 'python3 scripts/wheel.py && python3 scripts/check-wheel.py'
[ -f scripts/independent-check.py ] && step independent-check python3 scripts/independent-check.py
[ -f scripts/panel60-score-test.py ] && step panel-score-tests python3 scripts/panel60-score-test.py
if [ -f competition/replay24/test_live.py ]; then
  step live-replay bash -c 'make -C competition/engine23 OUT=/tmp/e23 /tmp/e23/equity.so >/dev/null && cd competition/engine23 && python3 ../replay24/test_live.py /tmp/e23/equity.so ${BOOK:+--signed $BOOK}'
fi
echo "check finished"
