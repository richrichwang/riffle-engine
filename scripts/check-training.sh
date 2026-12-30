#!/usr/bin/env bash
# Run from the repository root. If supplied, the first argument is the
# directory of pinned MIT sources prepared with competition/sources.py.
set -eu
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
make -C competition/train22 OUT="$work" test
python3 competition/train22/verify.py
python3 competition/belief22/verify.py
if [ "$#" -gt 0 ]; then
  python3 competition/test_player.py "$1"
  python3 competition/train22/test_rules.py "$1" "$work/rules" --traces 10000
fi
g++ -std=c++17 -O2 research/preflop22/test.cpp competition/equity.cpp -o "$work/check-preflop"
"$work/check-preflop"
node --import tsx --test research/preflop22/preflop.test.ts
python3 research/preflop22/verify.py
python3 research/preflop22/verify_scale.py
g++ -std=c++17 -O3 -fPIC -shared -fvisibility=hidden -ffp-contract=off \
  research/value22/river.cpp competition/equity.cpp -o "$work/continuation.so"
python3 research/value22/test_value.py "$work/continuation.so"
python3 research/value22/bench.py
npm run typecheck
