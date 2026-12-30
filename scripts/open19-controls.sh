#!/usr/bin/env bash
# Rebuild only the CPU solver translation unit, retaining the same upstream
# objects in a clean Linux g++ build. No source patches or GPU work.
set -euo pipefail
src=$(realpath "${1:?pass the OpenSolver checkout}")
out=$(realpath -m "${2:?pass the output directory}")
mkdir -p "$out"/{novec,nofast}
cd "$src"
flags=(-std=c++20 -O3 -march=native -DNDEBUG)
mapfile -t objects < <(find build -name '*.o' ! -name solver.o)
for mode in nofast novec; do
  options=(-DPIO_NO_AVX512 -DPIO_NO_AVX2_LANES)
  if [[ "$mode" == novec ]]; then options+=(-fno-tree-vectorize); fi
  g++ "${flags[@]}" "${options[@]}" -c src/solver.cpp -o "$out/$mode/solver.o"
  g++ "${flags[@]}" "$out/$mode/solver.o" "${objects[@]}" -o "$out/$mode/solver" -lz -lpthread -ldl
done
