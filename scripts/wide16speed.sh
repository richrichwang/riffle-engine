#!/bin/sh
set -eu
legacy=$1
shift
for name in "$@"; do
 round=0
 for order in 'predictive compact peer' 'peer predictive compact' 'compact peer predictive'; do
  for version in $order; do
   node --import tsx --expose-gc scripts/wide16speed.mjs "$legacy" "$name" "$version" "$round"
  done
  round=$((round+1))
 done
done
