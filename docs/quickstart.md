# Quick start: solve a river spot, export certified playbooks, check them yourself

This takes one heads-up river spot from nothing installed to a pair of playbooks (one per seat), an independent check of the files, and the rules in words. It needs no checkout of the repository and no network.

## What you need

| | Needed | Tested with |
| --- | --- | --- |
| Node.js | 24.2 or later, with the npm it ships with | 24.22.1 (npm 11.19.1) |
| Python | 3.10 or later with numpy, and pip for the wheel | 3.12.3 with numpy 2.3.5 (Linux arm64); 3.14.2 with numpy 2.4.1 (macOS arm64) |
| Files | `riffle-engine-<version>.tgz`, or `riffle_engine-<version>-py3-none-any.whl`, built from a revision that contains this page | |

Either file is enough, and both routes use Node and Python: Node runs the engine and Python runs the independent check. Neither file has dependencies to download: the Node package has none, and the wheel carries the same engine and runs it with your Node. No compiler is used. The independent check is plain Python with numpy. The versions in the left column are the ones the packages declare; only the versions on the right, on Linux arm64 and macOS arm64, were run.

Build the two files from a checkout with `npm ci`, `npm run solver:pack` and `python3 scripts/wheel.py`; they are written to `build/`. The 3.0.0 files in `downloads/` were built before this workflow existed and do not contain it.

## With the Node package

Run these in an empty folder that holds the `.tgz`.

```sh
npm install ./riffle-engine-3.0.0.tgz
npx riffle-engine --certify --out example
python3 node_modules/@riffle/engine/verify/verify.py example
npx riffle-engine --explain example
```

1. `npm install` unpacks the package into `node_modules`. `npx riffle-engine` then runs the installed command; it downloads nothing.
2. `--certify` solves the bundled example spot, searches for the smallest playbook it can certify for each seat, and writes the folder `example`. Exit code 0 means certified.
3. `verify.py` recomputes every number from the files with separate code and prints `VERIFIED`, `NOT VERIFIED` or `REFUSED`.
4. `--explain` prints what the rules cost and then each rule: its hands and what they do at each decision.

For your own spot, write a file like this and pass it before `--out`. Use a new folder for each export.

```json
{
  "board": "Qs Jh 6d 3c 2h",
  "pot": 60,
  "stack": 180,
  "oop": "AA, KK, QQ, JJ, AQ, KQ, QJ, QT, JT, T9s, 98s, AKs, AJs, A5s, 66, 33",
  "ip": "QQ, JJ, 66, 33, 22, AQ, KQ, QJs, JTs, KJ, AJ, T9s, 98s, 87s, AK, A4s, A5s",
  "betSizes": [[0.33, 0.75], [0.5, 1]],
  "raiseSizes": [1],
  "maxRaises": 1
}
```

```sh
npx riffle-engine --certify spot.json --out mine
python3 node_modules/@riffle/engine/verify/verify.py mine
npx riffle-engine --explain mine
```

`oop` is the range of seat 0, who acts first, and `ip` the range of seat 1. `stack` is the chips each seat has behind. Bet sizes are fractions of the pot, one list per seat; raise sizes are fractions of the pot after calling. A weight is written `AKs:0.5`.

## With the Python wheel

```sh
python3 -m pip install --no-index ./riffle_engine-3.0.0-py3-none-any.whl
python3 -m riffle_engine --certify --out example
python3 -m riffle_engine.verify example
python3 -m riffle_engine --explain example
```

`python3 -m riffle_engine` passes its arguments to the same command line and runs it with the `node` on your PATH, or the one named by `RIFFLE_NODE`. From Python:

```python
import riffle_engine as riffle

record = riffle.certify(folder="example")        # or riffle.certify(spot, "mine")
print(record["status"], record["countedRatio"])
print(riffle.verify_files("example")["verified"])
print(riffle.explain("example"))
```

From JavaScript, `import { exportCertified, checkCertified, explainCertified } from '@riffle/engine/certified'`.

## What is in the folder

| File | Content |
| --- | --- |
| `game.json` | Board, pot, stack, bet menu and both ranges. |
| `full0.json`, `full1.json` | The solved strategy of each seat, one unrounded row per hand. |
| `book0.json`, `book1.json` | The playbook of each seat: a few rules, each a list of hands and one row of weights per decision. |
| `certificate.json` | What the export measured, with the SHA-256 of the five files above. No check takes a number from it. |

Send all six files to share a result. Anyone can repeat the check from the first five.

## What the check establishes

All amounts are chips; a seat's value is its share of the starting pot.

- The full strategies are solved: an opponent who plays a best response gains at most 0.05 per 100 chips of pot.
- Each playbook keeps at least 99% of what the full strategy earns against the full opposing strategy, and at least 99% of what it earns against a best response.
- Against a best response each playbook earns at most 0.10 per 100 of pot less than the full strategy, and the exploitability of the pair rises by at most the same amount.
- Every file is compact JSON with exactly the expected fields, so the byte counts behind the size ratio cannot be padded.

`verify.py` computes these with its own betting tree, hand ranking and best response (`third.py`, beside it, written for the independent review of the certificate). It imports nothing from the engine. When `certificate.json` is present it also requires that file's SHA-256 list to name the five files and its numbers to agree within 0.00001 of pot; `--files-only` judges the five files alone. `--json` prints the numbers.

| Exit code | `verify.py` | `riffle-engine --check <folder>` (the engine's own two evaluators) |
| --- | --- | --- |
| 0 | verified | certified |
| 1 | a limit fails, or the files are not the ones `certificate.json` names | a limit fails |
| 2 | a file is refused: not compact JSON, wrong fields, invalid rows, or not this game | the same |

## When an export is not certified

`--certify` exits with code 1 and says why. The folder then holds the full strategy for both seats in place of playbooks (ratio 1.00), and `--explain` says so. This happens when the solve does not reach its target, when no smaller plan passes in time, or when the two exports together take more than 60 seconds.

The search for each seat stops at a wall-clock deadline of 20 seconds (`RIFFLE_SEAT_MS`, in milliseconds). On a busy machine a search that reaches the deadline can return a larger playbook than on a quiet one; the command says when that happened. The solve target is 0.04 per 100 of pot with at most 50,000 iterations. The `iterations`, `targetExploitability`, `seat` and `retain` fields of other commands are not used here.

## How long it takes

Measured in a container limited to two CPUs on a busy 10-core Apple M4 (Linux arm64, Node 24.22.1), so these are upper bounds. Installing either file took about a second. Exporting the example spot (85 hands per seat) or the spot above (100 and 104 hands) took about a second each, and each Python check well under a second. Each of the 48 games of the development panel (57 to 889 hands per seat) took under 10 seconds for solve, search and certificate, with a median of about 1 second, and no search reached its deadline. The Python check of each took under 10 seconds, with a median under half a second.

`scripts/usability-check.sh <folder with the two files> <output folder>` repeats this whole page in a new container with no network, times each step, and also confirms that four kinds of tampered file fail.
