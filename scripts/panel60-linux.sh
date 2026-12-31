#!/usr/bin/env bash
# The solver panel inside the campaign Linux image, start to finish.
# Started by scripts/panel60-docker.sh; see research/solver/panel60.md.
#
#   bash scripts/panel60-linux.sh panel TREES.json OUT   # audit, measure both arms, score
#   bash scripts/panel60-linux.sh short OUT              # the 1,000-solve short-job test
#
# Needs: this checkout at /work/checkout or anywhere, the pinned OpenSolver
# source at /peer (read-only), the poker-flopsolve package at
# /deps/poker-flopsolve (read-only), and OUT writable. No network.
# Everything is resumable: rerun the same command and finished rows are kept.
#
# REPEATS (default 5), IDS (comma-separated tree ids), LADDER=1 (also run the
# time-to-target ladder), MEASURE_PANEL=1 (required to solve the frozen panel).
set -uo pipefail
mode=$1
here="$(cd "$(dirname "$0")/.." && pwd)"
cd "$here"
export NODE_TS="node --experimental-transform-types --disable-warning=ExperimentalWarning --import $here/scripts/ts-plain.mjs"
run_node() { $NODE_TS "$@"; }
step() { echo "== $(date -u +%H:%M:%S) $*" | tee -a "$out/steps.log"; }

prepare() {
  mkdir -p "$out/bin" node_modules
  [ -d node_modules/poker-flopsolve ] || cp -R /deps/poker-flopsolve node_modules/poker-flopsolve
  build() { (cd "$1" && run_node --input-type=module -e 'import { buildNative } from "./research/solver/native.ts"; buildNative(process.argv[1]);' "$2"); }
  # The candidate is rebuilt whenever its solver sources change.
  local now; now="$(git rev-parse HEAD:research/solver)"
  if [ ! -x "$out/bin/native-candidate" ] || [ "$(cat "$out/bin/candidate.tree" 2>/dev/null)" != "$now" ]; then
    step "build candidate"; build "$here" "$out/bin/native-candidate" && echo "$now" > "$out/bin/candidate.tree" || exit 2
  fi
  rm -rf /work/v300 && mkdir -p /work/v300 && git archive v3.0.0 | tar -x -C /work/v300 && ln -sfn "$here/node_modules" /work/v300/node_modules
  if [ ! -x "$out/bin/native-v300" ]; then step "build v3.0.0"; build /work/v300 "$out/bin/native-v300" || exit 2; fi
  sha256sum "$out/bin/native-candidate" "$out/bin/native-v300" > "$out/bin/sha256.txt"
  { git rev-parse HEAD; g++ --version | head -1; node --version; python3 --version; uname -m; nproc; cat /sys/fs/cgroup/cpu.max 2>/dev/null; } > "$out/environment.txt" 2>&1
}

if [ "$mode" = short ]; then
  out=$2; mkdir -p "$out"; prepare
  cpu="${SHORT_CPU:-3}"
  for load in idle loaded; do
    step "short jobs, $load, pinned to CPU $cpu"
    taskset -c "$cpu" $NODE_TS scripts/short1000.mjs "$out/bin/native-candidate" "$load" ${SHORT_COUNT:+--count "$SHORT_COUNT"} > "$out/short-$load.ndjson"
    echo "exit $?"; tail -1 "$out/short-$load.ndjson" | cut -c1-600
  done
  exit 0
fi

trees=$2; out=$3; mkdir -p "$out"; prepare
purpose="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["purpose"])' "$trees")"
measure=(); [ "$purpose" != panel ] || [ "${MEASURE_PANEL:-}" != 1 ] || measure=(--measure-panel)
if [ "$purpose" = panel ] && [ "${MEASURE_PANEL:-}" != 1 ]; then echo "This is the frozen panel. Set MEASURE_PANEL=1 to solve it." >&2; exit 2; fi
ids=(); [ -z "${IDS:-}" ] || ids=(--ids "$IDS")

# OpenSolver: one build per output folder, so every row of a resumed run names the same binary.
if [ ! -x "$out/OpenSolver/solver" ]; then
  step "build OpenSolver"
  rm -rf "$out/OpenSolver" && cp -R /peer "$out/OpenSolver" && make -C "$out/OpenSolver" -j4 CXX=g++ solver > "$out/open-build.log" 2>&1 || { echo "OpenSolver build failed" >&2; exit 2; }
fi
open="$out/OpenSolver/solver"; sha256sum "$open" > "$out/open-solver.sha256"

step validate
run_node scripts/panel60-run.mjs validate "$trees" > "$out/validate.log" || { tail -3 "$out/validate.log"; exit 2; }

# The one-update audit comes before any measurement.
if [ ! -s "$out/audit.ndjson" ]; then
  step "OpenSolver audit"
  python3 scripts/panel60-open.py audit "$trees" /peer --open-bin "$open" --candidate-bin "$out/bin/native-candidate" "${ids[@]}" > "$out/audit.tmp"; mv "$out/audit.tmp" "$out/audit.ndjson"
fi
bad="$(grep -c '"incompatible"' "$out/audit.ndjson" || true)"
passed="$(python3 -c 'import json,sys; print(",".join(json.loads(l)["id"] for l in open(sys.argv[1]) if json.loads(l)["audit"] == "ok"))' "$out/audit.ndjson")"
if [ "$bad" != 0 ]; then
  grep '"incompatible"' "$out/audit.ndjson"
  # In the panel a failed audit means a reserve substitution, decided by a person before any result exists.
  [ "$purpose" != panel ] || { echo "Audit failed on $bad panel trees: substitute from the reserve list, then rerun." >&2; exit 4; }
fi

common=(--out "$out" --base-root /work/v300 --base-bin "$out/bin/native-v300" --candidate-bin "$out/bin/native-candidate")
step "poker-flopsolve arm, one worker"
run_node scripts/panel60-run.mjs run "$trees" "${common[@]}" --repeats "${REPEATS:-5}" "${ids[@]}" "${measure[@]}" 2>> "$out/run.log"
if [ -n "$passed" ]; then
  step "OpenSolver arm, four workers"
  python3 scripts/panel60-open.py run "$trees" /peer --open-bin "$open" "${common[@]}" --repeats "${REPEATS:-5}" --ids "$passed" "${measure[@]}" 2>> "$out/run.log"
fi
if [ "${LADDER:-}" = 1 ]; then
  step ladder
  run_node scripts/panel60-run.mjs ladder "$trees" "${common[@]}" "${ids[@]}" "${measure[@]}" 2>> "$out/run.log"
fi
step "shared evaluator"
run_node scripts/panel60-run.mjs score "$trees" "${common[@]}" --open-bin "$open" "${ids[@]}" 2>> "$out/score.log"
step scorer
fewer=(); [ "$purpose" != development ] || fewer=(--repeats "${REPEATS:-5}")
python3 scripts/panel60-score.py --panel "$trees" --out "$out/verdict.json" "${fewer[@]}" "$out" > "$out/verdict.txt"; code=$?
head -16 "$out/verdict.txt" | cut -c1-240
step "finished, scorer exit $code"
exit "$code"
