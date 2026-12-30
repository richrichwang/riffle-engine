# Cold river solves at full 512-step work

**215/216 fresh native processes completed in under 50 ms.** Every one of the 36 games ran three times per load. All 512 updates ran before each return. The returned policies, EV, floor EV and exploitability exactly matched Riffle 1.7 at the same work, including any earlier checkpoint selected by its safeguard. Mean exploitability was 1.0193 basis points of the pot. The goal applies to these small river games. It cannot be guaranteed for other trees, devices or process stalls.

| Path | Load | Under 50 ms | Median ms | p95 ms | Maximum ms |
|---|---|---:|---:|---:|---:|
| 1.7 JS | plain | 36/36 | 27.02 | 39.49 | 44.89 |
| 1.7 JS | loaded | 20/36 | 48.24 | 79.55 | 85.07 |
| 1.8 JS | plain | 35/36 | 23.87 | 37.17 | 54.12 |
| 1.8 JS | loaded | 25/36 | 39.25 | 80.05 | 82.45 |
| New native, initial | plain | 108/108 | 11.53 | 19.53 | 38.53 |
| New native, initial | loaded | 106/108 | 24.49 | 43.07 | 67.53 |
| 1.8 native | plain | 108/108 | 11.44 | 15.11 | 30.34 |
| 1.8 native | loaded | 107/108 | 24.07 | 36.04 | 117.32 |

The late call was the second loaded run of game 39. Its other loaded calls took 30.59 and 36.04 ms. The spike is consistent with host contention. These wall times alone cannot identify its cause.

## What changed

A cold WebAssembly call used to create an array entry and call JavaScript for every byte of the embedded module. Native base64 decoding reduced the plain median setup time from 8.30 to 4.90 ms. First-use compilation, training and scheduling remain substantial. The [paired JS observations](fresh18wasm.ndjson) exclude process start and package import. Import alone took a median 30–33 ms across the four conditions. The median first call fell from 27.02 to 23.87 ms plain and from 48.24 to 39.25 ms loaded.

The new native path avoids launching a JavaScript runtime for each solve. Within each seat update the opponent's strategy is fixed. The [native sweep](fresh18.hpp) computes reaches in tree order, groups terminal actions into batches and updates regrets in reverse order. The AVX build evaluates four independent branches in parallel, preserving the order of hand additions within each. Other targets use two lanes. Larger games use the shared recursive kernel. On this Linux build, the serializer uses round-trip floating-point conversion and writes a complete decision at a time. The clock continues through every row of the full JSON policy.

The [native archive](fresh18.ndjson) includes both the recursive implementation before optimization (`before`) and the released executable (`samples`). The two versions were measured at different times, so these latency changes include host variation. An earlier direct CLI pilot also had two late loaded calls in 108, on different boards. A separate first-call JS pilot under heavier host contention met 50 ms on only 29/72 calls on 1.8 and 17/72 on 1.7. The budget remains sensitive to scheduling.

## Run a new process for each game

Build once on Linux or macOS using Node and a C++17 GCC or Clang compiler. The [build helper](native.ts) refuses to overwrite an existing output. Rebuild older binaries. On x86-64, the local compiler uses `-march=native`. Rebuild when changing machines because the available CPU instructions can differ. No Node runtime is required to run the resulting CLI.

```sh
node --input-type=module -e "import {buildNative} from '@riffle/engine/native'; buildNative('./solve')"
./solve --fresh 'Qs 8s 9h Qh As' 'AA:0.5,KK,JJ,AKs:0.5,QJs,76s,KJo:0.25' \
  'QQ,99,66,AQs,KQs:0.5,JTs:0.25,54s,KTo:0.5' 100 250 0.4,0.75 0.75,1.5 0.5,1 1
```

The arguments after `--fresh` are the five-card board, OOP range, IP range, pot, effective stack, two bet fraction menus in seat order, raise fraction menu, raise cap and optional iterations. Use whole positive chip amounts up to one billion, standard cards such as As or Td, and decimal sizes separated by commas. Use `-` for an empty menu. The [parser](fresh18.hpp) accepts hand classes, plus ranges, spans, exact cards, weights, percentages and `random`. It expands both ranges in input order, removes blockers, ranks hands, builds the legal tree and runs the same two-seat tapered schedule as WebAssembly. All scoring uses the [shared C++ kernel](wasm/river.cpp). The build embeds the 512 discount triples calculated by the compiling Node runtime. These numbers are independent of every game. Additional iterations beyond 512 use the system math library, where rounding can differ from JavaScript.

Node callers can launch the same fresh process with a text game. Use a trusted, locally compiled binary. Arguments include the board and ranges and can be visible to local process monitors.

```js
import { solveFreshRiverNative } from '@riffle/engine/native';

const game = {
  board: 'Qs 8s 9h Qh As', pot: 100, stack: 250,
  oop: 'AA:0.5,KK,JJ,AKs:0.5,QJs,76s,KJo:0.25',
  ip: 'QQ,99,66,AQs,KQs:0.5,JTs:0.25,54s,KTo:0.5',
  betSizes: [[0.4, 0.75], [0.75, 1.5]], raiseSizes: [0.5, 1], maxRaises: 1,
};
const result = solveFreshRiverNative(game, { binary: './solve' });
console.log(result.elapsedMs, result.solution.exploitability, result.opening);
```

The wrapper blocks until the process exits. Its `iterations` option takes priority over `game.iterations`, defaulting to 512. It returns a full JSON profile with hand lists and each decision's action line, player, legal actions and rows in that player's hand order. There is no clock-based early stop. Measured deadlines can be missed. Use [solveFreshRiver](fresh17.md) for the in-process WebAssembly API with a soft time limit, or [the batch API](native.md) for explicit numeric ranges and additional wager paths.

## Method

The [runner](../../scripts/fresh18.mjs) uses all 36 weighted games from [the small-tree panel](small15.ndjson). Each has 1,026–2,244 padded hand-action cells. We pinned each arm to one logical CPU on a shared AMD EPYC 9V74. Loaded adds one continuously busy worker pinned to the same CPU. The native release runs were sequential on CPU 6. The initial native and JS comparisons ran plain and loaded arms concurrently on separate cores. Node was 24.24.0 and GCC was 14.2.0. Percentiles use nearest ranks. No game, iteration, policy or strategy was cached.

Every arm executed exactly 512 updates with the tapered schedule and the usual safeguard. The best checkpoint can precede step 512. The harness checks every legal action, private hand, strategy row, selected checkpoint, EV, best-response floor and gap against 1.7, then independently verifies the reference's exploitability by enumerating compatible private deals in the arena. These checks happen outside the timers. A second benchmark reruns the JavaScript calls in separate new Node processes with package import outside the timer, measuring the entire first call. It alternates which version runs first, forces the minimum and maximum to 512 and provides a generous internal timeout so late calls also return a strategy.

## Reproduce from the source checkout

Choose available CPUs in place of 6, 7 and 8. The reporter reads the committed results by default. These commands save new observations separately.

```sh
npm ci
npm run build
work=$(mktemp -d)
tar -xzf downloads/riffle-engine-1.7.0.tgz -C "$work"
node --input-type=module -e "import {buildNative} from './build/river/research/solver/native.js'; buildNative(process.argv[1])" "$work/solve"
for mode in plain loaded; do
  taskset -c 6 node scripts/fresh18.mjs native "$mode" "$work/package" build/river "$work/solve" > "$work/native-$mode"
done
python3 scripts/fresh18report.py "$work/native-plain" "$work/native-loaded"
kind=wasm
taskset -c 7 node scripts/fresh18.mjs "$kind" plain "$work/package" build/river "$work/solve" > "$work/$kind-plain" &
taskset -c 8 node scripts/fresh18.mjs "$kind" loaded "$work/package" build/river "$work/solve" > "$work/$kind-loaded" &
wait
python3 scripts/fresh18report.py "$work/$kind-plain" "$work/$kind-loaded"
```
