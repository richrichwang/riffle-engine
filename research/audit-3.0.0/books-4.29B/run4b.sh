#!/bin/zsh
# usage: run4b.sh name trainer packer population
# Trains from hand 0 in four 2^30-hand stages (same seed/settings as the 1.07B run),
# packing a book after each stage: NAME.h1.bin .. NAME.h4.bin. Keeps only the newest checkpoint.
cd /private/tmp/claude-501/s/521369807173/scratchpad/work/orch2 || exit 1
S=1073741824
prev=""
for k in 1 2 3 4; do
  H=$((S*k))
  cur=$1.s$k.ckpt
  if [[ -z "$prev" ]]; then
    b/$2 --out $cur --threads 1 --hands $H --every $S --seed 231217 --cluster 0 --resolution 2 --population $4 >> $1.4b.log 2>&1 || { echo "TRAIN FAIL $1 stage $k"; exit 1; }
  else
    b/$2 --resume $prev --out $cur --threads 1 --hands $H --every $S >> $1.4b.log 2>&1 || { echo "TRAIN FAIL $1 stage $k"; exit 1; }
  fi
  b/$3 $cur $1.h$k.bin > $1.h$k.pack 2>&1 || { echo "PACK FAIL $1 stage $k"; exit 1; }
  [[ -n "$prev" ]] && rm -f $prev
  prev=$cur
  echo "$(date +%H:%M:%S) $1 stage $k done"
done
echo "done $1"
