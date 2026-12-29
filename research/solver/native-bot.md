# A published bot against the full and compressed strategies

On 16 heads-up river subgames, Riffle earned **7.077 chips above half the pot** against the original [status3Bot](https://github.com/mdp/JsPoker/blob/86f90f13ca3f87447f26b76e0fcaff10d0f500df/players/status3Bot.js). The compressed policy earned **6.986 chips**. Both recorded positive paired EV on all 16 spots.

[JsPoker's challenge results](https://github.com/mdp/JsPoker/tree/86f90f13ca3f87447f26b76e0fcaff10d0f500df) list status3Bot first. It is a historical rule-based entry designed for multi-player tournament play. This study isolates its river decisions in a standard heads-up game. It omits earlier streets, tournament elimination, stack changes between hands and the original field. The separate check-call control reproduces the rule in the [MIT Pokerbots vanilla starter](https://github.com/mitpokerbots/engine/blob/569415deb85853ebd058d42ee2b6151e4bffc3fa/python_skeleton/player.py). The starter is an example. No MIT title winner played this test.

## What compression cost

| Policy | Edge vs status3Bot | Edge vs check-call | Own exploitability |
| --- | ---: | ---: | ---: |
| Riffle full | +7.0771 | +6.9667 | 0.0187 |
| Riffle compressed | +6.9861 | +6.9837 | 0.5041 |

All numbers use chips per 100-chip pot. Each spot is weighted equally. Paired edge is the mean of the two seats' EVs against a fixed opponent, less 50 chips. Exploitability measures the average gain available to an exact best response in this tree. In the [raw records](native-bot.ndjson), the gap order is full, compressed, status3Bot and check-call.

The test compressed 12,224 seat-specific hand instances into 402 groups, about **30.4 hands per group**. This counts groups of hands sharing action plans. File size also depends on hand labels, action menus and probabilities. All 32 seat plans cleared the 99% targets for EV against the original opponent and for EV against a fresh best response. The harness serialized and read back every plan before playing it.

Neither external policy guided compression. Against status3Bot the compressed strategy retained **99.84% of mean gross EV** (56.9861 / 57.0771) and **98.71% of the edge** (6.9861 / 7.0771). Its lowest individual seat retention was 99.34% on the medium 2s Qc 6s Jh Kc case. Against check-call the lowest was 99.13%. This is observed performance against those policies. A 99% certificate does not guarantee 99% of the incremental profit against every new opponent. The higher exploitability shows what a stronger adversary could target.

## How to reproduce it

The test uses the [native panel](native-results.ndjson) for its two weighted range templates and eight boards, covering 2,350,091 legal private hand pairs. For this challenge both seats have 200 chips behind and have put in 50 each. Blinds are 10 and 20. OOP is the big blind in position index 0. The opening menu is 20, 50, 100 or 200 chips with a single all-in raise. The short stack lets the bot use its own wagers including over-stack requests, which are capped at the available chips. Any unrepresentable action fails the run. These choices define the subgame and can affect relative strength.

The adapter sends the published JavaScript entry only its hand, the board and relevant public betting information. It called the unmodified decision routine 97,792 times, once for each acting hand at each public decision, including lines the bot would seldom reach. Riffle used the balanced schedule at 500 iterations. Both opposing policies take part in the same exact two-seat replay. Check-call is evaluated directly by selecting check whenever legal and call otherwise.

From the source checkout with dependencies installed, download and inspect the pinned external source before running. The adapter checks the SHA-256 of the reviewed bytes and executes the local copy. The third-party source stays outside Riffle.

```sh
curl -fL https://raw.githubusercontent.com/mdp/JsPoker/86f90f13ca3f87447f26b76e0fcaff10d0f500df/players/status3Bot.js -o /tmp/status3Bot.js
node --import tsx scripts/native-bot.mjs /tmp/status3Bot.js > replay.ndjson
```
