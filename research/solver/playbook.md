# Keep the strategy small and check what it costs

The same 85-hand river spot yields very different answers to “How many rules do I need?” Each group shares a complete plan across all of that seat’s river decisions. EVs below are expected chips in a 100-chip pot. The opponent can see public actions and learn the entire policy. It cannot see the player's private cards.

| Method | Groups | EV vs original opponent | EV vs best response |
| --- | ---: | ---: | ---: |
| Original | 85 | 42.0284 | 42.0280 |
| Minimum pure, fixed opponent only | 2 | 41.6084 | 19.8785 |
| Protected, adjacent splits | 7 | 41.9381 | 41.9224 |
| Portable JSON, integer percentages | 6 | 41.9406 | 41.8342 |
| Minimum mixed, consecutive groups | 5 | 41.7314 | 41.6212 |

The two 99% targets are **41.6081** and **41.6077**. The pure strategy fails the second one. The five-group mixed strategy clears both. A mixed-integer optimization with SciPy HiGHS ruled out four consecutive groups in this game. The [saved result](https://github.com/richrichwang/riffle-engine/blob/v1.0.0/research/solver/minimum.json) contains the policy, solver status and EV checks. Replay verifies a plan's performance. Proving minimality requires rerunning the optimization.

## Play the export

```sh
npx riffle-engine --compress --html rules.html
npx riffle-engine --playbook --example > spot.json
npx riffle-engine --playbook spot.json > result.json
```

Open the **Compress** tab and choose **Playbook**. Click **Save playbook** to download only the policy. The JSON command returns a larger object with `book`, `certificate`, sizes and a trace of all tested merges and rounding grids. The example policy uses 1,434 bytes. The same format with one unrounded policy per hand uses 26,421 bytes.

```js
import { runPlaybook, lookupPlaybook, auditPlaybook, solveConfig, cardId } from '@riffle/engine';
import spot from '@riffle/engine/compress-example.json' with { type: 'json' };

const result = runPlaybook(spot);
const book = JSON.parse(JSON.stringify(result.book));
const hand = ['Qs', 'Qh'].map(cardId);
console.log(lookupPlaybook(book, hand, []));
console.log(lookupPlaybook(book, hand, ['check', 'bet 100']));
console.log(auditPlaybook(solveConfig(spot), book, 0.99));
```

Use `distillPlaybook(solution, {seat, retain})` with an existing solve. `playbookPolicy(solution, book)` reconstructs that seat's policy for Arena and fills the other seat from the solution. When evaluating two books use each policy only for its own seat, as in [the study script](https://github.com/richrichwang/riffle-engine/blob/v1.0.0/scripts/playbook-study.mjs).

Every row contains weights ordered by the corresponding decision's actions. Divide each weight by `denominator`, or use unrounded probabilities when it is zero. Unrounded numbers need not sum to exactly one; [protected.md](protected.md#reading-a-file) gives the exact rule a certificate assumes. Use the full mix each time. Replacing it with the most frequent action changes the strategy. The file contains no training tables. Retain the original range and solve settings separately to repeat the test. The CLI command `--verify` accepts `{"config": ..., "book": ...}` and reconstructs the adaptive solution used by `--playbook`. A different legal range or baseline changes the comparison. Use the JS API for a different reference solver.

## How the searches differ

1. [Pure and protected strategies](compression.md) start in showdown order with ties broken by ascending card pair. The pure optimization finds the fewest consecutive deterministic groups against a fixed opponent. Protected splits pool sequence reach, then check the fixed opponent and a new best response.
2. The portable search starts from the protected groups. It tries merging similar strategies, even across distant hand strengths. It ranks pairs by the increase in weighted variance of action sequence probabilities and accepts only passing merges. It tries at most 160 merges and skips this phase above 180 initial groups. It tests frequency denominators 1, 2, 3, 4, 5, 8, 10, 20, 50, 100 and 1,000, then full precision. Largest remainders fill the last probability units. The coarsest passing grid wins. Identical plans share one entry. Finally a separate Arena evaluation reads the serialized policy, checks coverage and probabilities, and recomputes both values. This search has no minimum-size guarantee.
3. The optional [Python optimizer](https://github.com/richrichwang/riffle-engine/blob/v1.0.0/python/README.md) uses one binary boundary variable between each pair of adjacent hands. With no boundary, every own action sequence must have the same realization probability for both hands. Flow constraints preserve legal contingent play. A linear constraint checks EV against the solved opponent. The dual of the opponent's sequence-form best response enforces the floor against every legal counterstrategy. The objective minimizes boundaries. HiGHS can prove a minimum **within this consecutive mixed-plan language**. On timeout the SDK labels a verified incumbent unproven and includes a lower bound, or raises if no valid plan is available. Limits and floating-point tolerances apply.

## Wider ranges

In [12 weighted river fixtures](playbook-study.ndjson), both seats passed both 99% tests after export. The search replaced **7,622 hand instances with 359 plans**, down from 597 protected groups. The combined JSON shrank from 3,233,806 to 135,821 bytes, about **23.8×**. Four seats needed unrounded probabilities. Each file was compared to the same schema with a separate full-precision rule for each reachable hand. This compares uncompressed JSON text. It says nothing about ratios against packed binary arrays or gzip.

The lowest fixed-opponent retention was 99.37%. The lowest best-response retention was 99.00007%. Yet average exploitability climbed from 0.01135 to 0.49605 chips per 100-chip pot. A relative budget on the pot share can cover a large increase in an initially small gap. Against a [separate published bot](native-bot.md), the plans retained 99.84% of gross EV but 98.71% of the extra profit above half the pot. These are different quantities. The tests apply to the full weighted game, without a per-hand or unseen-opponent guarantee.

The target for any baseline is `baseline − (1 − retain) × abs(baseline)`. Zero therefore allows no deterioration. The preflop [jam and call chart](preflop.md) uses an absolute loss budget in BB instead.
