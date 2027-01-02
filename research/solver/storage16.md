# 16-bit storage for the native solver (`compact16`)

Opt-in. The default storage (`compact`) and its results are unchanged, to the last digit.

    solveWideNative({ ...spot, storage: 'compact16' }, { binary, threads: 4 })

or `--wide-compact16` (and `--wide-compact16-damped`) on the native binary. On full-size flop
trees it needs about 0.59 of the default's memory and each update takes longer; the measured
figures are below.

## What is stored

Nearly all of a flop solve's memory is river decisions: every decision once per river board,
with a row per hand. Bytes per hand for a decision with *a* actions:

| | Regrets | Averages | Current policy | Two actions | Three actions |
|---|---|---|---|---|---|
| `float32` | 4a | 4a | 4a | 24 | 36 |
| `compact` (default) | 4a | 4(a-1) | 2(a-1) | 14 | 24 |
| `compact16` | 2a | 2(a-1) | 2(a-1) | 8 | 14 |

plus eight bytes per decision and board for two scales, one for the regrets and one for the
averages: the largest magnitude over the hands and actions. Flop and turn decisions, one or two percent
of the total, stay in 32 bits.

An update opens one decision into 32-bit floats, runs the same arithmetic as the other modes,
and closes it again. After training, the normalized average replaces the current policy.

## Rounding

Closing multiplies by the scale, adds an offset between 0 and 1, and rounds down. The offset
steps through the unit interval from update to update (by the golden ratio) and differs between
hands and columns. It is fixed by the update number, so a solve repeats exactly, with any
number of workers.

Rounding to nearest is simpler and was tried. It loses every change smaller than half a unit,
every time, and late in a solve most changes are that small. On one development turn tree
(two sizes and raises, one worker), exploitability in % of pot:

| Updates | `compact` | `compact16` | the same, rounding to nearest |
|---|---|---|---|
| 256 | 0.0638 | 0.0641 | 0.0678 |
| 1,024 | 0.0061 | 0.0071 | 0.0207 |

The rows of a decision are padded to whole vectors and the padding holds stale values. They
are cleared before a scale is taken; an early version did not, and its results depended on them.

## Checks

`research/solver/compact16Native.test.ts`: storage and value against `compact` on a flop and a
turn, exact repeats, the same result with one and three workers (Linux), continued progress at
1,500 updates, rebuilt averages against `compact`, and a tree that the default is refused for
under a storage limit. The AVX2 and SSE builds were run on a development turn tree under
Rosetta: the default's output is the same as before the change, and `compact16` converges as
on arm64. They were not timed on an Intel machine.

## Measured

Not run yet. Development figures (three medium development trees, four workers, a machine in
use): peak memory 0.59 of the default's, 13 to 17% more time per update, exploitability after
the same number of updates within 2%. The comparison on fresh trees is planned and its trees
are frozen.
