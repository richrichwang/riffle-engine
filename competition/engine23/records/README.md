# Engine 23 benchmark records

The [engine guide](../README.md) describes the main training runs, arena, match panels and reproduction commands. Each line of an NDJSON file is one JSON object.

## Additional development runs

These records preserve earlier Riffle experiments. Their SHA-256 values identify the packed policies. All five control exports and four transfer policies reproduced byte for byte from their training checkpoints. Replaying the eight duels reproduced every original result except elapsed time.

- [Packing controls](packing-controls.ndjson) contains exports from `pack.cpp`. The three middle checkpoints share the 16M run's seed and 15% guest setting. The wider `fine.bin` run used scale 16 and no guests. `served` counts populated rows. The six `tv` entries give the maximum total variation distance from rounding at each decision stage. `extraLossChips` bounds the effect of rounding alone.
- [Transfer pilot](transfer-1b-pilot.ndjson) joins each `transfer.cpp` weight with its two `arena.cpp` results. The source had 1,073,741,824 training deals. `vsLegacy` faces the pooled predecessor and `vsSource` faces the original 1B policy. Each duel reused seed 237040 for one million seat-swapped pairs. `bb100` and `se` report the candidate's return and standard error in big blinds per 100 hands. Treat these as correlated tuning results. The [later sweep](transfer.ndjson) used a different checkpoint.
- [Price audits](price-audits.ndjson) summarizes `test_prices.cpp` on one fixed deal per policy. Divide call mass by 65,535 for call probability. The 48-chip example follows a specific betting history. The [clustered and calibrated row map](clustered-price-rows.csv) and [field row map](prices.txt) instead show the first history found for each pot. Only the row map in `prices.txt` applies to field. Its coverage and call masses describe `priced.bin`.

From the repository root, inspect the pilot and replay the price checks with the bundled policies.

```sh
cd competition/engine23
python3 -c 'import json, sys
for row in map(json.loads, sys.stdin):
    print(row["transfer"]["weight"], row["vsLegacy"]["bb100"], row["vsSource"]["bb100"])' < records/transfer-1b-pilot.ndjson
make ../../build/engine23/test_prices
for policy in clustered.bin calibrated.bin field.bin
do
  ../../build/engine23/test_prices "$policy"
done
```
