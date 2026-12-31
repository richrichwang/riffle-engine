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
# time-to-target ladder), SCORE_JOBS (trees scored side by side, default 1),
# PROTOCOLS (development files only: "fixed" runs the fixed-work half alone,
# whose strength numbers do not depend on how busy the machine is),
# MEASURE_PANEL=1 (required to solve the frozen panel), REPLACEMENTS (the
# reserve substitutions file that scripts/panel60-score.py reads).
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
  # One candidate build per output folder. If the solver sources have changed
  # since, the folder's rows belong to another build: start a new folder.
  local now; now="$(git ls-tree -r HEAD research/solver | grep -v '\.md$' | sha256sum | cut -c1-64)"
  if [ -x "$out/bin/native-candidate" ] && [ "$(cat "$out/bin/candidate.tree" 2>/dev/null)" != "$now" ]; then
    if [ -s "$out/raw.ndjson" ]; then echo "$out holds results of a different candidate build. Use a new output folder." >&2; exit 2; fi
    rm -f "$out/bin/native-candidate"
  fi
  if [ ! -x "$out/bin/native-candidate" ]; then
    step "build candidate"; build "$here" "$out/bin/native-candidate" && echo "$now" > "$out/bin/candidate.tree" || exit 2
  fi
  rm -rf /work/v300 && mkdir -p /work/v300 && git archive v3.0.0 | tar -x -C /work/v300 && ln -sfn "$here/node_modules" /work/v300/node_modules
  if [ ! -x "$out/bin/native-v300" ]; then step "build v3.0.0"; build /work/v300 "$out/bin/native-v300" || exit 2; fi
  sha256sum "$out/bin/native-candidate" "$out/bin/native-v300" > "$out/bin/sha256.txt"
  { git rev-parse HEAD; g++ --version | head -1; node --version; python3 --version; uname -m; nproc; cat /sys/fs/cgroup/cpu.max 2>/dev/null; } > "$out/environment.txt" 2>&1
}

if [ "$mode" = short ]; then
  out=$2; mkdir -p "$out"; prepare
  # One CPU for the caller, every solve and, in the loaded condition, one busy worker.
  # The load average seen in here is the container host's, not the machine's: check the machine itself first.
  cpu="${SHORT_CPU:-3}"; worst=0
  for load in idle loaded; do
    step "short jobs, $load, pinned to CPU $cpu"
    taskset -c "$cpu" $NODE_TS scripts/short1000.mjs "$out/bin/native-candidate" "$load" ${SHORT_COUNT:+--count "$SHORT_COUNT"} > "$out/short-$load.ndjson"
    code=$?; [ "$code" -le "$worst" ] || worst=$code
    echo "exit $code"; tail -1 "$out/short-$load.ndjson" | cut -c1-600
  done
  exit "$worst"   # 0 pass, 1 fail, 3 not evidence
fi

trees=$2; out=$3; mkdir -p "$out"; prepare
purpose="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["purpose"])' "$trees")"
measure=(); [ "$purpose" != panel ] || [ "${MEASURE_PANEL:-}" != 1 ] || measure=(--measure-panel)
if [ "$purpose" = panel ] && [ "${MEASURE_PANEL:-}" != 1 ]; then echo "This is the frozen panel. Set MEASURE_PANEL=1 to solve it." >&2; exit 2; fi
swaps=(); [ -z "${REPLACEMENTS:-}" ] || swaps=(--replacements "$REPLACEMENTS")
protocols="${PROTOCOLS:-fixed,timed}"
if [ "$protocols" != fixed,timed ] && [ "$purpose" != development ]; then echo "PROTOCOLS applies to development files only." >&2; exit 2; fi

# The trees to run: the panel list, never the unused reserves, after any
# recorded reserve substitution (the scorer's rule is applied before anything
# is measured), narrowed by IDS. Every tool below is given this list.
select_ids() { # all | opensolver | audited (passed the audit) | unaudited
  python3 - "$trees" "${IDS:-}" "${REPLACEMENTS:-}" "$out/audit.ndjson" "$1" <<'PY'
import importlib.util, json, os, sys
file, ids, swaps, audit, want = sys.argv[1:]
spec = importlib.util.spec_from_file_location("score", "scripts/panel60-score.py")
score = importlib.util.module_from_spec(spec); spec.loader.exec_module(score)
active = score.active_trees(json.load(open(file)), json.load(open(swaps)) if swaps else None)
if ids:
    unknown = set(ids.split(",")) - set(active)
    if unknown: sys.exit(f"not in the active list: {sorted(unknown)}")
    active = {k: v for k, v in active.items() if k in ids.split(",")}
state = {}
if os.path.exists(audit):
    for line in open(audit):
        row = json.loads(line); state[row["id"]] = row["audit"]
keep = {"all": lambda t: True, "opensolver": lambda t: t["peer"] == "opensolver",
        "audited": lambda t: t["peer"] == "opensolver" and state.get(t["id"]) == "ok",
        "unaudited": lambda t: t["peer"] == "opensolver" and t["id"] not in state,
        "refused": lambda t: t["peer"] == "opensolver" and state.get(t["id"], "ok") != "ok"}[want]
print(",".join(k for k, t in active.items() if keep(t)))
PY
}
all="$(select_ids all)" || exit 2
[ -n "$all" ] || { echo "no trees selected" >&2; exit 2; }
echo "$all" > "$out/active-ids.txt"

# OpenSolver: one build per output folder, so every row of a resumed run names the same binary.
if [ ! -x "$out/OpenSolver/solver" ]; then
  step "build OpenSolver"
  rm -rf "$out/OpenSolver" && cp -R /peer "$out/OpenSolver" && make -C "$out/OpenSolver" -j4 CXX=g++ solver > "$out/open-build.log" 2>&1 || { echo "OpenSolver build failed" >&2; exit 2; }
fi
open="$out/OpenSolver/solver"; sha256sum "$open" > "$out/open-solver.sha256"

step validate
run_node scripts/panel60-run.mjs validate "$trees" > "$out/validate.log" || { tail -3 "$out/validate.log"; exit 2; }

# The one-update audit comes before any measurement of either arm.
todo="$(select_ids unaudited)"
if [ -n "$todo" ]; then
  step "OpenSolver audit: $todo"
  python3 scripts/panel60-open.py audit "$trees" /peer --open-bin "$open" --candidate-bin "$out/bin/native-candidate" --ids "$todo" >> "$out/audit.ndjson"
fi
refused="$(select_ids refused)"
if [ -n "$refused" ]; then
  grep '"incompatible"' "$out/audit.ndjson"
  # In the panel a failed audit means a reserve substitution, decided by a person before any result exists.
  [ "$purpose" != panel ] || { echo "Audit failed on $refused: record a reserve substitution in REPLACEMENTS, then rerun." >&2; exit 4; }
fi
passed="$(select_ids audited)"

common=(--out "$out" --base-root /work/v300 --base-bin "$out/bin/native-v300" --candidate-bin "$out/bin/native-candidate")
step "poker-flopsolve arm, one worker"
run_node scripts/panel60-run.mjs run "$trees" "${common[@]}" --repeats "${REPEATS:-5}" --protocols "$protocols" --ids "$all" "${measure[@]}" 2>> "$out/run.log"
if [ -n "$passed" ]; then
  step "OpenSolver arm, four workers"
  python3 scripts/panel60-open.py run "$trees" /peer --open-bin "$open" "${common[@]}" --repeats "${REPEATS:-5}" --protocols "$protocols" --ids "$passed" "${measure[@]}" 2>> "$out/run.log"
fi
if [ "${LADDER:-}" = 1 ]; then
  step ladder
  run_node scripts/panel60-run.mjs ladder "$trees" "${common[@]}" --ids "$all" "${measure[@]}" 2>> "$out/run.log"
fi
# Scoring is not timed, so SCORE_JOBS trees may be scored side by side. Each job holds one tree's evaluator in memory.
jobs="${SCORE_JOBS:-1}"
step "shared evaluator, $jobs at a time"
for ((j = 0; j < jobs; j++)); do
  part="$(echo "$all" | tr ',' '\n' | awk -v n="$jobs" -v j="$j" 'NR % n == j' | paste -sd, -)"
  [ -z "$part" ] || run_node scripts/panel60-run.mjs score "$trees" "${common[@]}" --open-bin "$open" --ids "$part" 2>> "$out/score.log" &
done
wait
step scorer
fewer=(); [ "$purpose" != development ] || fewer=(--repeats "${REPEATS:-5}")
python3 scripts/panel60-score.py --panel "$trees" --out "$out/verdict.json" "${swaps[@]}" "${fewer[@]}" "$out" > "$out/verdict.txt"; code=$?
head -16 "$out/verdict.txt" | cut -c1-240
step "finished, scorer exit $code"
exit "$code"
