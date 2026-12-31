# Development screening: scripted opponents and the matrix

Everything in this folder is for development screening. None of it takes part in a confirmation, and a result against these opponents says nothing about playing strength.

## Scripted opponents

`opponents.py` holds four small bots for the pinned MIT Pokerbots 2026 engine. They exist to show a policy bet sizes and discards that the public opponents and the trained betting tree do not.

| Name | What is unusual |
|---|---|
| `dev-sizes` | Bets and raises off the menu: slivers of the pot, odd fractions, overbets up to several pots |
| `dev-click` | Raises the legal minimum whenever it may, many times in one street |
| `dev-toss` | Half-pot and pot bets, but discards its highest card unless that card pairs |
| `dev-medley` | Each hand draws one of the three betting styles and one of four discard rules |

Each is deterministic given the seed the runner starts it with, reads no clock, and uses a coarse rank count of its own cards. The code was written for this folder. A bot's digest is the SHA-256 of its name, a newline and `opponents.py`; `python3 competition/dev24/opponents.py digests` prints them, and the screen writes them into its log header and into every row.

`confirm.py` accepts these names only in stage `development`. A plan that lists one is refused.

```sh
python3 competition/dev24/test_opponents.py                  # stand-in rules: legal, deterministic, as described
python3 competition/dev24/test_opponents.py --engine CACHE   # the same in the pinned engine, under the runner's audit
```

## The screening matrix

`matrix.py` writes the command line for `screen.py`: `match` (the incumbent), `ensemble`, and `candidate` and `candidate-priced` with each signed book, each at the exact fallback and at each bounded translation, each with lead protection on and off. Two books give 42 policies. Against opponents 4 and 5 and the four scripted opponents, from both seats, on 20 development seeds, that is 10,080 matches.

```sh
python3 competition/dev24/matrix.py CACHE --books DIR --book q0.h4.bin --book q15.h4.bin \
    --generator-seed G --log dev.ndjson --work WORK --jobs 4
python3 competition/screen.py summary dev.ndjson --json dev.json
```

Use the generator seed the confirmation plan will be written with: the development stream of a generator seed cannot contain one of its confirmation seeds. Add `--list` to print the policies and the count without playing. Rerun the same command to resume.

The summary reports every policy against every opponent and every policy against `match` by the paired analysis of `paired.py`. It also applies selection rule `riffle-dev-select/1`, for reference only: that rule is not in force.

## The selection in force: two stages, rule `riffle-dev-select/2`

The campaign froze its development selection in the file `S6-development` (SHA-256 `aa76c5da…de10`) before any screening match. The rule is restated at the top of `screen.py`, and two commands apply it:

```sh
python3 competition/screen.py shortlist STAGE1_LOG --json shortlist.json     # after stage 1: seeds 0..19
python3 competition/screen.py select STAGE2_LOG --stage1 STAGE1_LOG --json selection.json   # after stage 2: seeds 20..59
```

`shortlist` ranks the stage-1 policies that have enough usable seeds and no failure of their own, marks the first four, and prints the `screen.py run` command for stage 2. `select` checks each stage-2 policy against the four conditions of the rule and prints the decision, which may be that none is selected and `match` stays. Both refuse a stage-1 log that is not the frozen matrix of policies, opponents, hands and book, a log with a planned match that has no row, and a log with other seeds than the stage's. `select` also refuses a stage 2 that is not the incumbent plus the shortlist with the same books and switches, opponents and hands per match. A refusal exits with status 3 and decides nothing.

`python3 competition/test_screen.py` checks both commands on made-up logs.

## Strategy switches

| Variable | Values | Meaning |
|---|---|---|
| `RIFFLE_LEAD_PROTECTION` | unset or `1`, `0` | `0` turns lead protection off: the player no longer folds every hand once its lead exceeds the blinds it can still lose. Modes without lead protection ignore it. |
| `RIFFLE_TRANSLATE_BP` | unset or `0`, `1`..`5000` | Exact fallback, or bounded translation of an off-tree price by at most that many basis points |

A policy entry in a plan or a screen design freezes both. The runner gives a bot no `RIFFLE_` variable beyond its entry, records in every row what the bot read (`strategy`), and fails a match whose bot read anything else.
