#!/usr/bin/env bash
# Riffle against postflop-solver and TexasSolver inside the bench image, start to finish.
# Started by scripts/peers2-docker.sh; see research/solver/peers2.md.
#
#   bash scripts/peers2-linux.sh TREES.json OUT COMMIT
#
# Needs: this checkout (a git clone that holds COMMIT), the two peers' sources read-only at
# /peers/postflop-solver and /peers/TexasSolver at the commits pinned below, the Rust
# toolchain and the adapter's crates of the bench image, the poker-flopsolve package at
# /deps/poker-flopsolve (read-only; the shared evaluator imports it), OUT writable. No network.
# Steps: build Riffle's solver from COMMIT, build both peers, write every tree out for
# them, audit, measure, score in the shared evaluator, print the tables. Everything is
# resumable: rerun the same command and finished rows are kept.
#
# REPEATS (default 5), IDS (comma-separated tree ids), PEERS (default
# "postflop-solver,texassolver"), PROTOCOLS (default "fixed,timed"), LADDER=1 (also the
# time-to-target ladder and the root-value comparison; MAX_UPDATES caps it, default 2048),
# SCORE_JOBS (trees scored side by side, default 1), SCORE_LADDER=1 (also score every ladder
# rung in the shared evaluator; otherwise the ladder is judged by each solver's own report),
# MEASURE_PANEL=1 (required for a file that is not a development file).
set -uo pipefail
PFS_COMMIT=9d1509fe5077d019825f833eed04b16d342dfda1
TEXAS_COMMIT=02c8021ee1307c18aa1e76b772c6ae1451601bc6
# The lint is an error in current Rust and was not when postflop-solver was written; allowing it changes no code.
PFS_RUSTFLAGS="-C target-cpu=native -A dangerous_implicit_autorefs"
trees=$1; out=$2; commit=$3
here="$(cd "$(dirname "$0")/.." && pwd)"
cd "$here"
export NODE_TS="node --experimental-transform-types --disable-warning=ExperimentalWarning --import $here/scripts/ts-plain.mjs"
run_node() { $NODE_TS "$@"; }
mkdir -p "$out/bin" "$out/build" node_modules
[ -d node_modules/poker-flopsolve ] || cp -R /deps/poker-flopsolve node_modules/poker-flopsolve || exit 2
step() { echo "== $(date -u +%H:%M:%S) $*" | tee -a "$out/steps.log"; }
peers="${PEERS:-postflop-solver,texassolver}"
want() { case ",$peers," in *",$1,"*) return 0;; esac; return 1; }

purpose="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("purpose"))' "$trees")"
measure=()
if [ "$purpose" != development ]; then
  [ "${MEASURE_PANEL:-}" = 1 ] || { echo "This is not a development file. Set MEASURE_PANEL=1 to solve it." >&2; exit 2; }
  measure=(--measure-panel)
fi
ids=(); [ -z "${IDS:-}" ] || ids=(--ids "$IDS")

# Riffle: the solver and its runner come from COMMIT; the harness and the evaluator from this checkout.
full="$(git rev-parse --verify "$commit^{commit}")" || { echo "no commit $commit in this clone" >&2; exit 2; }
if [ -e "$out/bin/candidate.commit" ] && [ "$(cat "$out/bin/candidate.commit")" != "$full" ]; then
  echo "$out holds results of another Riffle commit. Use a new output folder." >&2; exit 2
fi
mkdir -p /work/riffle && git archive "$full" | tar -x -C /work/riffle || exit 2
if [ ! -x "$out/bin/native-candidate" ]; then
  step "build Riffle at $full"
  (cd /work/riffle && run_node --input-type=module -e 'import { buildNative } from "./research/solver/native.ts"; buildNative(process.argv[1]);' "$out/bin/native-candidate") || exit 2
  echo "$full" > "$out/bin/candidate.commit"
fi
engines=(--riffle-root /work/riffle --candidate-bin "$out/bin/native-candidate")
scorers=("${engines[@]}")

pinned() { # DIR COMMIT NAME
  local got; got="$(git -C "$1" rev-parse HEAD 2>/dev/null)"
  [ "$got" = "$2" ] || { echo "$3 at $1 is at ${got:-no commit}, not the pinned $2" >&2; exit 2; }
}
if want postflop-solver; then
  pinned /peers/postflop-solver "$PFS_COMMIT" postflop-solver
  if [ ! -x "$out/bin/peers2-pfs" ]; then
    step "build postflop-solver adapter"
    CARGO_TARGET_DIR="$out/build/pfs" RUSTFLAGS="$PFS_RUSTFLAGS" cargo build --release --locked --offline \
      --manifest-path scripts/peers2/pfs-adapter/Cargo.toml > "$out/build/pfs.log" 2>&1 || { tail -20 "$out/build/pfs.log" >&2; exit 2; }
    cp "$out/build/pfs/release/peers2-pfs" "$out/bin/peers2-pfs"
  fi
  engines+=(--pfs-bin "$out/bin/peers2-pfs" --pfs-commit "$PFS_COMMIT"); scorers+=(--pfs-bin "$out/bin/peers2-pfs")
fi
if want texassolver; then
  pinned /peers/TexasSolver "$TEXAS_COMMIT" TexasSolver
  native=-mcpu=native; [ "$(uname -m)" != x86_64 ] || native=-march=native
  if [ ! -x "$out/bin/peers2-texas" ]; then
    step "build TexasSolver and its driver"
    { CXX="g++ $native" cmake -S scripts/peers2/texas-driver -B "$out/build/texas" -DCMAKE_BUILD_TYPE=Release -DTEXAS_SOURCE=/peers/TexasSolver \
        && cmake --build "$out/build/texas" -j4; } > "$out/build/texas.log" 2>&1 || { tail -20 "$out/build/texas.log" >&2; exit 2; }
    cp "$out/build/texas/peers2-texas" "$out/bin/peers2-texas"
  fi
  engines+=(--texas-bin "$out/bin/peers2-texas" --texas-commit "$TEXAS_COMMIT" --texas-resources /peers/TexasSolver/resources)
  scorers+=(--texas-bin "$out/bin/peers2-texas" --texas-resources /peers/TexasSolver/resources)
fi
(cd "$out/bin" && sha256sum native-candidate peers2-* > sha256.txt)
{ echo "harness $(git rev-parse HEAD)"; echo "riffle $full"; echo "postflop-solver $PFS_COMMIT, RUSTFLAGS=$PFS_RUSTFLAGS, cargo build --release --locked --offline";
  echo "TexasSolver $TEXAS_COMMIT, CXX=g++ ${native:-}, CMAKE_BUILD_TYPE=Release (-O3, OpenMP)"; echo "peers measured: $peers";
  rustc --version; cargo --version; cmake --version | head -1; g++ --version | head -1; node --version; python3 --version; uname -m; nproc; cat /sys/fs/cgroup/cpu.max 2>/dev/null;
} > "$out/environment.txt" 2>&1

step "write the trees out"
run_node scripts/peers2-tree.mjs prepare "$trees" "$out" "${ids[@]}" > "$out/prepare.log" || { tail -3 "$out/prepare.log" >&2; exit 2; }
common=("$trees" --prep "$out" --out "$out" "${engines[@]}" "${ids[@]}" "${measure[@]}")

# The audit comes before any measurement. A tree it refuses for a peer is not measured for that peer.
step audit
python3 scripts/peers2-run.py audit "${common[@]}" 2>> "$out/run.log" || grep '"incompatible"' "$out/audit.ndjson" | cut -c1-300
step "measure, four workers"
python3 scripts/peers2-run.py run "${common[@]}" --repeats "${REPEATS:-5}" --protocols "${PROTOCOLS:-fixed,timed}" 2>> "$out/run.log" || exit 2
if [ "${LADDER:-}" = 1 ]; then
  step ladder
  python3 scripts/peers2-run.py ladder "${common[@]}" --max-updates "${MAX_UPDATES:-2048}" 2>> "$out/run.log"
  step "root values"
  python3 scripts/peers2-run.py values "$trees" --out "$out" "${ids[@]}" "${measure[@]}" > "$out/values.txt"; tail -3 "$out/values.txt"
fi
# Scoring is not timed, so SCORE_JOBS trees may be scored side by side. Each job holds one tree's evaluator in memory.
jobs="${SCORE_JOBS:-1}"
rungs=(--no-ladder); [ "${SCORE_LADDER:-}" != 1 ] || rungs=()
all="$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); w=set(sys.argv[2].split(",")) if sys.argv[2] else None; print(",".join(t["id"] for t in d["panel"]+d.get("reserve",[]) if not w or t["id"] in w))' "$trees" "${IDS:-}")"
step "shared evaluator, $jobs at a time"
for ((j = 0; j < jobs; j++)); do
  part="$(echo "$all" | tr ',' '\n' | awk -v n="$jobs" -v j="$j" 'NR % n == j' | paste -sd, -)"
  [ -z "$part" ] || run_node scripts/peers2-score.mjs "$trees" --prep "$out" --out "$out" "${scorers[@]}" "${rungs[@]}" --ids "$part" 2>> "$out/score.log" &
done
wait
step tables
python3 scripts/peers2-table.py --trees "$trees" "$out" --repeats "${REPEATS:-5}" --out "$out/tables.json" --text "$out/tables.md" | head -60 | cut -c1-260
step finished
