# A separate equilibrium check

We can compare two trained policies and still miss a problem both solvers share. This test solves the same river game with a linear program using SciPy and HiGHS. It uses neither solver’s regret updates, averaging schedule or value estimates. The same public tree and cards define the game. The peer adapter checks hand ranks, actions, terminal payoffs, ranges and weights before we compare results.

## What the reference measures

For each seat and each private hand, the realization plan starts with mass one. At every decision the outgoing actions sum to the last sequence mass of that same player and hand. This keeps the player from responding differently to two indistinguishable opponent hands. The payoff matrix A weights each terminal outcome by its compatible private deal probability. Blocked pairs contribute nothing.

The two sets of flow constraints are Ex = e and Fy = f, with nonnegative plans x and y. The OOP linear program maximizes fᵀv subject to Ex = e and Fᵀv ≤ Aᵀx. We solve the IP game separately with −Aᵀ and check that the game values agree. The matrix uses centered payoffs, so the reported OOP chip value adds half the pot back. Converting a zero-mass sequence to uniform actions is immaterial to the fixed strategy’s realization plan.

A separate replay evaluates the two LP policies, computes best responses and checks the chip EV and exploitability within 10⁻⁷ chips. This is a numerical reference over a finite game. Multiple equilibrium policies can have the same value but behave differently when an opponent makes mistakes.

## Eight fixtures

At 500 iterations, reported numbers are in chips for a 100-chip pot. The first fixture uses 85 hands per seat. Other fixtures use smaller ranges to keep the reference problem manageable. The LP includes each seat’s private combos in its constraints. Its cost grows quickly with both ranges and tree size.

| Policy | Mean paired edge vs the LP policy | Mean exploitability |
| --- | ---: | ---: |
| Riffle adaptive | −0.000575 | 0.004219 |
| Riffle adaptive with a 0.0025-chip budget | −0.000508 | 0.004559 |
| Riffle cubic | −0.000316 | 0.005227 |
| Riffle recent | −0.000095 | 0.007107 |
| poker-flopsolve 0.5.0 f64 | −0.000157 | 0.014949 |

The defensive adaptive strategy had the smallest mean exploitability in this table, yet lost more to the LP opponent than the peer on seven of eight boards. The recent average performed better in that matchup and left more room for a different opponent to exploit it. A single all-in case contributes most of the peer’s mean exploitability. The [individual results](lp.ndjson) include both seats’ worst-case losses relative to the LP value.

## Reproduce

After `npm ci`, use Python 3 with NumPy and SciPy. These are only for this audit. The recorded run used Python 3.12 and SciPy 1.17.0. HiGHS versions can select different optimal policies, so compare the game value and best-response bounds first.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install numpy scipy==1.17.0
PYTHON=.venv/bin/python npm run --silent bench:lp
```
