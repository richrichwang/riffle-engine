#!/bin/sh
# Pin the parent shell to one logical CPU. Keep exactly one engine alive per process.
set -eu
version=$1
package=$2
if [ "$version" = small ]; then
  games="rust-b-turn rust-b-flop rust-a-turn rust-a-flop deep-turn deep-flop rust-flop rust-turn flop turn"
else
  games="turn flop rust-turn rust-flop deep-turn deep-flop rust-a-flop rust-a-turn rust-b-flop rust-b-turn"
fi
for game in $games; do
  node --expose-gc scripts/memory17.mjs "$version" "$game" "$package" 3
done
