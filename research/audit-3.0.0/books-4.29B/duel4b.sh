#!/bin/zsh
# Duels for the staged 4.29B signed-regret books. Appends ndjson lines to duels4b.ndjson.
cd /private/tmp/claude-501/s/521369807173/scratchpad/work/orch2 || exit 1
R=/private/tmp/claude-501/s/521369807173/scratchpad/riffle
PRICED=$R/riffle-engine/competition/engine23/priced.bin
FINE=$R/baselines/fine.bin
ONEB=$R/baselines/1B.bin
N=5000000
OUT=duels4b.ndjson
: > $OUT
duel() { # labelA fileA labelB fileB seed
  local r
  r=$(b/arena $2 $4 $N 1 $5) || { echo "DUEL FAIL $1 $3"; exit 1; }
  echo "{\"a\":\"$1\",\"b\":\"$3\",\"result\":$r}" >> $OUT
}
# volume curve vs pooled predecessor, same pairs as the 1.07B test
for n in q15 q0 q15long; do
  for k in 1 2 3 4; do
    duel $n.h$k $n.h$k.bin pooled b/previous.old 237010
  done
done
duel priced4.29B $PRICED pooled b/previous.old 237010
duel floored1B $ONEB pooled b/previous.old 237010
# matched volume: signed 4.29B vs shipped floored 4.29B
for n in q15 q0 q15long; do
  duel $n.h4 $n.h4.bin priced4.29B $PRICED 240031
  duel $n.h4 $n.h4.bin fine $FINE 240032
  duel $n.h4 $n.h4.bin floored1B $ONEB 240030
done
duel priced4.29B $PRICED fine $FINE 240032
# self-progress and twins
duel q15.h4 q15.h4.bin q15.h1 q15.h1.bin 240036
duel q0.h4 q0.h4.bin q0.h1 q0.h1.bin 240036
duel q15long.h4 q15long.h4.bin q15long.h1 q15long.h1.bin 240036
duel q15long.h4 q15long.h4.bin q15.h4 q15.h4.bin 240033
duel q0.h4 q0.h4.bin q15.h4 q15.h4.bin 240034
echo "duels done: $(wc -l < $OUT) lines"
