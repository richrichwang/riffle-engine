#!/usr/bin/env bash
# From repository root. Pass an optional prepared cache for official MIT tests.
set -euo pipefail
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
unset RIFFLE_PRICED RIFFLE_CALIBRATED RIFFLE_CLUSTERED RIFFLE_LEGACY_22 RIFFLE_POLICY
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
e=competition/engine23
make -C competition/cluster23 OUT="$work/cluster" check
make -C "$e" OUT="$work/bin" test
python3 "$e/verify.py"
python3 competition/test_paired.py
python3 competition/test_confirm.py
python3 competition/dev24/test_opponents.py
python3 competition/test_screen.py
python3 competition/search25/test_search.py ${1:+"$1"}
if [ "$#" -gt 0 ]; then
  python3 competition/test_player.py "$1"
  i=0
  for book in priced clustered calibrated; do
    python3 "$e/test_prices.py" "$1" "$work/bin/equity.so" "$e/$book.bin" --mode "$i"
    i=$((i+1))
  done
fi
g++ -std=c++17 -O2 -ffp-contract=off research/table23/test.cpp competition/equity.cpp -o "$work/table"
"$work/table"
node --import tsx --test research/table23/table.test.ts
python3 research/table23/verify.py
python3 research/reference23/verify.py
g++ -std=c++17 -O3 -ffp-contract=off -pthread research/continuation23/flop.cpp -o "$work/flop"
python3 -m research.continuation23.test_flop "$work/flop"
python3 -m research.continuation23.test_continuation
python3 -m research.continuation23.verify
npm run typecheck
