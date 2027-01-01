#!/usr/bin/env bash
# Riffle, postflop-solver and TexasSolver on full-size flop trees, inside the bench image.
# Started by scripts/fullsize-docker.sh; see research/solver/fullsize.md.
#
#   bash scripts/fullsize-linux.sh TREES.json OUT COMMIT
#
# Needs what scripts/peers2-linux.sh needs, except the poker-flopsolve package: nothing is
# re-scored here. Steps: build Riffle's solver from COMMIT, build both peers, write every tree
# out for them, audit, time to target, equal time, root values, tables. Everything is
# resumable: rerun the same command and finished rows are kept.
#
# COMMIT may be the word "worktree": the solver is then built from this checkout as it
# stands. That is for development only.
# IDS (comma-separated tree ids), ENGINES (default all four: riffle, postflop-solver,
# postflop-solver-16, texassolver), STEPS (default "audit,trajectory,timed"), REPEATS (timed
# repeats, default 1), RIFFLE_MEMORY_MIB (Riffle's storage limit, default 4096),
# MEASURE_PANEL=1 (required for a file that is not a development file), TEXAS_CORRECTION=0
# (do not rerun a TexasSolver solve whose fixed update count left the budget unused).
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
mkdir -p "$out/bin" "$out/build"
step() { echo "== $(date -u +%H:%M:%S) $*" | tee -a "$out/steps.log"; }
engines="${ENGINES:-riffle,postflop-solver,postflop-solver-16,texassolver}"
want() { case ",$engines," in *",$1"[,-]*) return 0;; esac; return 1; }
steps="${STEPS:-audit,trajectory,timed}"
doing() { case ",$steps," in *",$1,"*) return 0;; esac; return 1; }

purpose="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("purpose"))' "$trees")"
measure=()
if [ "$purpose" != development ]; then
  [ "${MEASURE_PANEL:-}" = 1 ] || { echo "This is not a development file. Set MEASURE_PANEL=1 to solve it." >&2; exit 2; }
  measure=(--measure-panel)
fi
ids=(); [ -z "${IDS:-}" ] || ids=(--ids "$IDS")

# Riffle: the solver and the file that starts it come from COMMIT; the harness from this checkout.
if [ "$commit" = worktree ]; then
  full="worktree of $(git rev-parse HEAD 2>/dev/null || echo unknown)"; root="$here"
else
  full="$(git rev-parse --verify "$commit^{commit}")" || { echo "no commit $commit in this clone" >&2; exit 2; }
  root=/work/riffle
  mkdir -p "$root" && git archive "$full" | tar -x -C "$root" || exit 2
fi
if [ -e "$out/bin/riffle.commit" ] && [ "$(cat "$out/bin/riffle.commit")" != "$full" ]; then
  echo "$out holds results of another Riffle commit. Use a new output folder." >&2; exit 2
fi
if [ ! -x "$out/bin/native-riffle" ]; then
  step "build Riffle at $full"
  (cd "$root" && run_node --input-type=module -e 'import { buildNative } from "./research/solver/native.ts"; buildNative(process.argv[1]);' "$out/bin/native-riffle") || exit 2
  echo "$full" > "$out/bin/riffle.commit"
fi
args=(--riffle-root "$root" --riffle-bin "$out/bin/native-riffle" --riffle-memory-mib "${RIFFLE_MEMORY_MIB:-4096}" --engines "$engines")

pinned() { # DIR COMMIT NAME
  local got; got="$(git -C "$1" rev-parse HEAD 2>/dev/null)"
  [ "$got" = "$2" ] || { echo "$3 at $1 is at ${got:-no commit}, not the pinned $2" >&2; exit 2; }
}
if want postflop-solver; then
  pinned /peers/postflop-solver "$PFS_COMMIT" postflop-solver
  if [ ! -x "$out/bin/peers2-pfs" ]; then
    step "build postflop-solver adapter"
    CARGO_TARGET_DIR="$out/build/pfs" RUSTFLAGS="$PFS_RUSTFLAGS" cargo build --release --locked --offline \
      --manifest-path scripts/peers2/pfs-adapter/Cargo.toml > "$out/build/pfs.log" 2>&1 || { tail -30 "$out/build/pfs.log" >&2; exit 2; }
    cp "$out/build/pfs/release/peers2-pfs" "$out/bin/peers2-pfs" && rm -rf "$out/build/pfs"
  fi
  args+=(--pfs-bin "$out/bin/peers2-pfs" --pfs-commit "$PFS_COMMIT")
fi
if want texassolver; then
  pinned /peers/TexasSolver "$TEXAS_COMMIT" TexasSolver
  native=-mcpu=native; [ "$(uname -m)" != x86_64 ] || native=-march=native
  if [ ! -x "$out/bin/peers2-texas" ]; then
    step "build TexasSolver and its driver"
    { CXX="g++ $native" cmake -S scripts/peers2/texas-driver -B "$out/build/texas" -DCMAKE_BUILD_TYPE=Release -DTEXAS_SOURCE=/peers/TexasSolver \
        && cmake --build "$out/build/texas" -j4; } > "$out/build/texas.log" 2>&1 || { tail -30 "$out/build/texas.log" >&2; exit 2; }
    cp "$out/build/texas/peers2-texas" "$out/bin/peers2-texas" && rm -rf "$out/build/texas"
  fi
  args+=(--texas-bin "$out/bin/peers2-texas" --texas-commit "$TEXAS_COMMIT" --texas-resources /peers/TexasSolver/resources)
fi
(cd "$out/bin" && sha256sum native-riffle peers2-* > sha256.txt)
{ echo "harness $(git rev-parse HEAD 2>/dev/null)"; echo "riffle $full, storage limit ${RIFFLE_MEMORY_MIB:-4096} MiB";
  echo "postflop-solver $PFS_COMMIT, RUSTFLAGS=$PFS_RUSTFLAGS, cargo build --release --locked --offline";
  echo "TexasSolver $TEXAS_COMMIT, CXX=g++ ${native:-}, CMAKE_BUILD_TYPE=Release (-O3, OpenMP)"; echo "engines: $engines";
  rustc --version; cargo --version; cmake --version | head -1; g++ --version | head -1; node --version; python3 --version; uname -m; nproc;
  echo "cpu.max $(cat /sys/fs/cgroup/cpu.max 2>/dev/null)"; echo "memory.max $(cat /sys/fs/cgroup/memory.max 2>/dev/null)"; grep MemTotal /proc/meminfo;
} > "$out/environment.txt" 2>&1

step "write the trees out"
run_node scripts/peers2-tree.mjs prepare "$trees" "$out" "${ids[@]}" > "$out/prepare.log" || { tail -3 "$out/prepare.log" >&2; exit 2; }
common=("$trees" --prep "$out" --out "$out" "${args[@]}" "${ids[@]}" "${measure[@]}")

# The audit comes before any measurement. A solver that fails it on a tree is not measured on that tree.
if doing audit; then
  step audit
  python3 scripts/fullsize-run.py audit "${common[@]}" 2>> "$out/run.log" || grep -v '"audit": "ok"' "$out/audit.ndjson" | cut -c1-300
fi
# Time to target first: its long runs give the paces that size the budgets of the timed runs.
if doing trajectory; then
  step "time to target"
  python3 scripts/fullsize-run.py trajectory "${common[@]}" 2>> "$out/run.log" || exit 2
fi
if doing timed; then
  step "equal time, four workers"
  python3 scripts/fullsize-run.py timed "${common[@]}" --repeats "${REPEATS:-1}" 2>> "$out/run.log" || exit 2
fi
step "root values"
python3 scripts/fullsize-run.py values "$trees" --out "$out" "${ids[@]}" "${measure[@]}" > "$out/values.txt"; tail -1 "$out/values.txt"
step tables
python3 scripts/fullsize-table.py --trees "$trees" "$out" --out "$out/tables.json" --text "$out/tables.md" | head -80 | cut -c1-260
step finished
