#!/bin/sh
# Longer paired repeats alternate first position twice per game.
set -eu
legacy=$1
shift
for name in "$@"; do
  round=0
  for order in 'peer compact' 'compact peer' 'compact peer' 'peer compact'; do
    for version in $order; do
      node --import tsx --expose-gc scripts/wide16speed.mjs "$legacy" "$name" "$version" "$round" 4
    done
    round=$((round+1))
  done
done
