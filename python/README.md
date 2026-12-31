# Riffle for Python

Install Python 3.10 or later and Node.js 24.2 or later. The wheel bundles the same JavaScript and WebAssembly as the heads-up CLI. You do not need npm, a compiler or network access to run it. Set `RIFFLE_NODE` to the Node executable if it is outside your PATH.

Download the [wheel](../downloads/riffle_engine-3.0.0-py3-none-any.whl) and run these commands from the download folder in a Python environment.

```sh
python -m pip install --no-index ./riffle_engine-3.0.0-py3-none-any.whl
python -c 'import riffle_engine as r; print(r.solve_river(r.example())["exploitability"])'
```

For [multiway research](../research/table23/README.md), use the Node package with a C++17 compiler. The [source repository](../README.md) also contains the separate competition agent, trained models, checkpoints and benchmarks.

```python
import json
from pathlib import Path
import riffle_engine as riffle

spot = riffle.example("playbook")
spot.update(seat=0, retain=0.99)
plan = riffle.compress(spot)
print(plan["ruleCount"], plan["certificate"])
path = Path("river-book.json")
path.write_text(json.dumps(plan["book"], separators=(",", ":")))
print(riffle.verify(spot, json.loads(path.read_text())))
print(riffle.solve_river(spot)["floorEV"])
print(riffle.solve_preflop(10)["jamFrequency"])
print(riffle.run("chart", {"stackBB": 10, "maxLossBB": 0.005})["jam"])
```

`run(mode, config=None, timeout=None)` sends one JSON request over stdin to a local Node subprocess. If config is omitted the bundled example runs. Use `example(mode)` to inspect input fields. Available user modes are `solve`, `playbook`, `verify`, `compress`, `preflop`, `chart`, `track`, `wide`, `wide-turn`, `river`, `turn`, `flop`, `arena`, `sizing`, `menu` and `opponent`. A full wide solve may take minutes. The first nine are described in the [engine guide](../research/solver/README.md). The subprocess runs offline. Keep tracker snapshots private.

## Certified playbooks

`certify(config=None, folder="riffle-playbooks")` solves one river spot and writes a pair of playbooks with the files needed to check them. `verify_files(folder)` repeats the check in Python with numpy and without the engine; `python3 -m riffle_engine.verify folder` is the same check as a command. `check(folder)` and `explain(folder)` run the engine's own two evaluators and print the rules. The [quick start](../docs/quickstart.md) walks through all four.

## Minimum protected river rules

Install SciPy 1.11 or later to enable this optional feature. The optimization uses the same adaptive strategy as the portable plan. It can run for minutes on a single river and needs substantial memory on larger ranges.

```sh
python -m pip install 'scipy>=1.11'
```

```python
import riffle_engine as riffle

spot = riffle.example()
answer = riffle.minimum_rules(spot, time_limit=180)
print(answer["lowerBound"], answer["ruleCount"], answer["minimumProven"])
print(answer["certificate"])
```

A proof refers to contiguous river hand groups in showdown order with one common mixed plan throughout the tree. See [the formulation](../research/solver/playbook.md). HiGHS uses floating-point feasibility tolerances. The Python caller exports the plan and the Node engine performs a new best-response evaluation on the serialized result. If no feasible candidate is available or that replay fails, the SDK raises an error. A timeout can produce a verified feasible strategy with an unresolved minimum. The model refuses more than two million private-pair × decision entries before building the sparse program. Use `compress` for larger games.

## Rebuild from source

From the repository root run `npm ci`, `npm run build`, `npm run python:pack`, `npm run test:wheel` and `npm run test:python` in a POSIX shell. The wheel is written to `build/`. The wheel test installs it offline in a temporary directory. Optional optimizer tests require SciPy. Each invocation starts a subprocess, so use the JavaScript API for repeated operations on a single live tree.

## Version 1.7

Packed prediction starts multi-action flops with a balanced opening. Use `openingPrior="uniform"` for the previous initialization. Add `smallSums=True` to a full wide WebAssembly game to reduce peak memory with 16-bit river strategy totals. Check the reported exploitability because rounding can affect the final average. The fresh river deadline API is available directly from the Node package. Starting a Python subprocess adds time outside that API.

## Version 1.6

On full trees with multiple sizes or raises, wide flops use `packedPredictive` and turns use `compact`. Both use two 32-bit words per training cell. The packed schedule rounds regrets and forecasts to 16 bits each. Set `averaging="predictive"` for the full-precision 1.5 schedule, or `averaging="refined"` for 1.4. Use `trainingBudgetMs` for a soft clock covering setup and training through a complete update. Final scoring and export take additional time.

For timed rivers, pass `timeBudgetMs` and an optional `minIterations` in the input. These times exclude starting the Python and Node processes. The call can fail if the minimum is missed. See the [clock report](../research/solver/clock16.md).

`solve_river` defaults to `"tapered"`. It selects the safer average per seat on small games and uses the 1.4 predictive schedule on larger games. Use `"predictive"` to force 1.4 on all games, `"stable"` for v1.3 or `"refined"` for v1.2. The result distinguishes the work performed in `iterations` from the selected `policyIteration`. Select `"accelerated"` for v1.1 behavior or `"adaptive"` for v1.0. Playbooks keep their adaptive source.

For a constrained counterstrategy, use this local example. The gain is predicted against the fitted opponent. The floor is checked against a best response in the specified game.

```python
import riffle_engine as riffle
spot = riffle.example("exploit")
response = riffle.exploit_river(dict(spot, riskBudget=0.25, search="frontier"))
print(response["modelGain"], response["safety"])
```

Use `wide-turn` to train from a four-card board. The example includes a raise and a specific river in `line`. The returned `selected` object gives the strategy at that decision. The wide solvers use a soft time limit.

```python
import riffle_engine as riffle

turn = riffle.run("wide-turn", riffle.example("wide-turn"))
print(turn["runoutsEvaluated"], turn["selected"]["actions"])

spot = riffle.example("wide")
spot.update(iterations=10000, timeBudgetMs=20000, samples=48)
result = riffle.run("wide", spot)
print(result["iterations"], result["exploitability"], result["timingMs"])
```

The clock is soft and finishes the current iteration and final evaluation. The Python process starts a local Node runtime outside that clock. The new RFP1 binary codec is in the JavaScript API.
