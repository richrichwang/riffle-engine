#!/bin/sh
# First-position balance, fresh processes, matching short step counts.
set -eu
multiplier=1
for name in "$@"; do
  round=0
  for order in 'compact stable full' 'full compact stable' 'stable full compact'; do
    for version in $order; do
      node --import tsx --expose-gc scripts/wide16speed.mjs . "$name" "$version" "$round" "$multiplier"
    done
    round=$((round+1))
  done
done
