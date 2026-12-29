# Packed river policies

Use `packRiverPolicy` to store both seats in one Uint8Array. A decoder needs the original numeric game definition. It can load the strategy without rerunning the solver. For a small set of human-readable rules, use [playbooks](playbook.md).

```js
import { readFileSync, writeFileSync } from 'node:fs';
import { solveConfig, packRiverPolicy, unpackRiverPolicy, evaluateArena } from '@riffle/engine';
import demo from '@riffle/engine/compress-example.json' with { type: 'json' };

const game = solveConfig(demo);
const result = packRiverPolicy(game, 0.99);
console.log(result.bytes.length, result.sourceTableBytes, result.seats);
console.log(result.passed, result.ev, result.floorEV, result.exploitability);
writeFileSync('river.rfp', result.bytes);
const packed = unpackRiverPolicy(game.spot, readFileSync('river.rfp'));
console.table(packed.strategy(game.root).slice(0, 3));

const report = evaluateArena(game, [{name: 'Source', strategy: game.strategy}, packed]);
console.log(report.matrix[1][0], report.profiles[1]);
```

## What the guarantee covers

The encoder evaluates the actual decoded policy over every compatible weighted deal in the configured betting tree. Each seat must clear two separate thresholds.

1. Earn at least the chosen fraction of its source EV against the original opponent.
2. Preserve the same fraction of its original guaranteed EV against a new best response.

For signed values the allowed shortfall is `(1 − retain) × abs(original)`. The default is 0.99. The two selected seats are decoded together and checked again. Each candidate is assessed against the uncompressed source opponent, so the two reported EVs can sum to more or less than the pot. The guarantee applies to the tested bytes and the exact spot. A syntactically valid edited file must be evaluated again.

A 1% allowance on 50 chips is 0.5 chip. That much can exceed the entire edge of the uncompressed strategy. Use the full solver when small competitive differences matter. The engine never substitutes these compressed policies into the solver benchmarks.

## Reproduction

Run `node --import tsx scripts/packed-study.mjs` after `npm ci`. The [12 saved games](packed-study.ndjson) use a separate seed of 531128, three weighted range templates, 500 accelerated river iterations and a 100-chip pot. Each record includes the original profile, file size, selected representations and exact replay. The average gap rose from 0.01265 to 0.24757 chips. All 24 seats passed both targets. The lowest fixed-opponent retention was 99.57% and the lowest floor retention was 99.01%.

| Data across all games | Bytes |
| --- | ---: |
| Dense float64 strategy tables | 1,132,368 |
| Group maps, action tables and seat tags | 20,516 |
| Game identifiers and ordered range metadata | 16,408 |
| All 12 complete RFP1 files | 36,924 |

The files were **30.7× smaller** than the source probability tables alone. This comparison includes headers on the compressed side. It measures stored bytes. The decoder materializes the strategy for evaluation and can use more working memory. The [MIT comparison](mit11.md) tested additional representations, a different panel and a different byte accounting method.

## Design and limits

- The encoder groups hands by their action probabilities multiplied by the player's own prior reach. It considers all opponent branches. Initial weights include the private hand weight and compatible opposing mass. Averaging those weighted action sequences before normalizing preserves the relative contribution of hands reaching a decision.
- Weighted k-means uses deterministic starting centers. The encoder tests group budgets of 4, 8, 16, 32, 64, 128 and 256 in ascending order where smaller than the hand count. Each seat keeps the first passing candidate smaller than its full-precision data. It can use a direct byte table or retain the exact original rows when grouping is unsafe. There is no proof of minimum size.
- Each byte row distributes 255 units by largest remainder. A very low-frequency action can disappear. The [pruning experiment](mit11.md) shows why this can improve the direct result and still cost more to a best response.
- The RFP1 header binds board, ordered private hands, exact weights, stack, pot and betting menus to the supplied spot. Each hand occupies 12 bits plus a weight index, for two bytes total with up to 16 distinct weights and four otherwise. A little-endian seat tag selects float64 rows (0), a byte group map followed by grouped byte rows (1–256), or direct byte rows (257). The decoder checks the header, bounds, row sums and trailing bytes. It does not authenticate the file.
- This API is exported from the Node and browser-bundler entry point. It covers solved rivers. The existing JSON playbook and Python optimizer remain separate.
