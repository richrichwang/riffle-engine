#!/bin/sh
# Run a fixed-step and timed pair for each game on one externally pinned CPU.
set -eu
out=$1
shift
mkdir -p "$out"
for g in "$@"; do
  case "$g" in
    turn|flop|rust-flop|deep-turn|rust-b-turn) fixed=peer,stable; timed=stable,peer ;;
    *) fixed=stable,peer; timed=peer,stable ;;
  esac
  for mode in fixed timed; do
    order=$fixed
    if [ "$mode" = timed ]; then order=$timed; fi
    node --expose-gc --import tsx scripts/wide15bench.mjs "$g" "$mode" "$order" > "$out/$g-$mode.json"
  done
done
