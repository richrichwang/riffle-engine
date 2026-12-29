#!/bin/sh
# One extra three-way fixture. Use a single pinned CPU for this entire script.
set -eu
cache=$1
name=$2
case "$name" in rust-[ab]-turn|rust-[ab]-flop) ;; *) exit 2 ;; esac
for mode in uniform fixed timed; do
  input="$cache/$name-$mode.json"
  node --import tsx scripts/wide15labrust.mjs "$cache" "$name" "$mode" > "$input"
  if [ "$mode" = uniform ]; then
    node --import tsx scripts/wide15lab.mjs "$cache" "$name" "$mode" > "$cache/control-$name.json"
  else
    case "$name-$mode" in
      rust-a-*-fixed|rust-b-*-timed) order=peer,predictive ;;
      *) order=predictive,peer ;;
    esac
    node --expose-gc --import tsx scripts/wide15bench.mjs "$name" "$mode" "$order" "$input"
  fi
done
