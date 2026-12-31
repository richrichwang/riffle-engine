# Protected playbooks: a few rules with an absolute price

A playbook replaces one probability row per hand with a few shared rules. The [earlier study](playbook.md) accepted a rule set when it kept 99% of two values. That allowed a small exploitability to grow about fortyfold: recomputing [its 12 recorded games](playbook-study.ndjson) gives 3,233,806 / 135,821 bytes = 23.81× and a mean exploitability of 0.01135 before and 0.49605 after, per 100 chips of pot. None of the 12 stays within 0.10.

This page describes a stricter certificate, a search that is built for it, and what both did on a 48-game development panel. The sealed 100-game final panel has not been solved, compressed or scored.

## What a certificate says

A certificate is computed from five files and nothing else: the game, one full-precision policy per seat and one playbook per seat. All amounts are chips. A seat's value is its share of the starting pot.

| Rule | Requirement |
| --- | --- |
| Solved | Exploitability of the two full policies is at most 0.0005 × pot. |
| Value | Each playbook, against the full opponent, earns at least V − 0.01 × abs(V), where V is what the full policy earns there. |
| Floor | Each playbook, against a best response computed for it, earns at least F − 0.01 × abs(F), where F is the full policy's own best-response floor. |
| Absolute | Each seat's floor falls by at most 0.001 × pot. |
| Pair | Exploitability of the two playbooks, (pot − floor₀ − floor₁) / 2, rises by at most 0.001 × pot. |

Comparisons use no tolerance. A baseline of zero allows no loss. The full policies and the playbooks go through the same reader, the same tree and the same evaluator. A playbook must list exactly the legal decisions and actions of the game and cover every reachable hand once.

The size ratio divides the bytes of the two full-policy files by the bytes of the two playbook files. Both use the unchanged `riffle-1` schema; the full policy has one unrounded rule per reachable hand. A game whose export is rejected, fails or runs past the time limit ships the full policies and counts as 1×.

```sh
node --import tsx scripts/playbook-explain.mjs                      # example spot: export, certify, explain
node --import tsx scripts/playbook-explain.mjs spot.json out        # your spot, files written to out/
node --import tsx scripts/playbook-verify.mjs out --plain           # re-score the five files; exit 0 only if verified
```

`playbook-verify.mjs` reads only the files. With `--plain` it also runs the second evaluator below and requires agreement within 0.00001 of pot.

## Two evaluators

[certify.ts](certify.ts) threads the fixed seat's reach down the tree and lets the opponent choose per private hand after summing over the hidden hands. It reuses the solver's tree builder and showdown sweeps.

[certifyPlain.ts](certifyPlain.ts) imports nothing from the repository. It rebuilds the tree from the decision lists in the files, checks every action against no-limit rules (a raise repeats the last increase unless it is all in), ranks hands with its own evaluator and sums over every pair of private hands.

[The tests](certify.test.ts) check both against a four-hand game scored by a closed form with an exhaustive search over all 256 pure replies, and against each other on 24 small generated games with ties, blockers and raises. The largest disagreement is below 10⁻⁹ of pot. The panel runner also runs the plain evaluator on every game.

## Panels

[riverPanel.ts](riverPanel.ts) makes panels from a seed. Categories are exclusive and assigned in this order: **paired** (two board cards share a rank), **flush** (otherwise three share a suit), **connected** (otherwise three ranks fit in five consecutive ranks, ace high or low), **other**. Within each category the generator balances narrow and wide ranges for both seats, three stack depths and four betting menus, two of which allow two or three raises. Every range has unequal weights and suit-specific entries. A board is rejected when it is suit-equivalent to a board already in the panel or on the exclusion list.

The [exclusion list](riverPanel-old.json) holds 1,995 suit-canonical boards: every five-card board written in a tracked text file at `62b1839`, plus the first 64 boards of the old seeded draw for each literal seed in `scripts/`. The final panel also excludes the development boards.

```sh
node --import tsx scripts/river-panel.mjs dev                        # 48 games, seed 20261230
node --import tsx scripts/river-panel.mjs check dev research/solver/riverPanel-dev.json
node --import tsx scripts/river-panel.mjs check final river-final-100.json   # structure only
```

`check` regenerates the panel, requires the file to match byte for byte and repeats the structural validation. The runner refuses a panel named `final`.

## The search

[smallest.ts](smallest.ts) starts from the full policy and keeps a candidate only when it passes the per-seat rules above, scored by the certificate's evaluator on the numbers a reader recovers from the file.

1. Pool hands whose own action sequences are identical. Rows at decisions a hand never reaches do not count.
2. Order merges of pools by the mass that must move between action sequences, times the gap in showdown equity. Pooled rows keep the group's total frequency on every sequence.
3. For pure rows and one, two and three decimal digits, find the coarsest passing cut of that order.
4. Try cuts at 40%, 60% and 80% of that size. Replay the best response against the full policy and the candidate, attribute the loss to rules, and split or add a digit to the rules that lose most until the candidate passes or stops being smaller.
5. Try single extra merges, cheapest first.

It returns the best verified file, the next simplification that failed with the limit it broke, the changes in the opponent's best response that punish it, and the hands that pay most. The label is `smallest found`. It is `minimum` only when the file is exactly as short as the schema allows: one rule listing every hand with one-character weights.

The example spot shows why the absolute rule matters. For the first seat, merging `As7s Ac7c` into the rule for aces and `7s6s 7c6c` gives up 0.15 chips against the solved opponent, well inside 1%. A best response takes 0.16, above the 0.10 allowance, by calling instead of raising with six ace-king hands after the pot-sized bet. Keeping the two rules apart leaves a loss of 0.095.

## Development panel

48 games, solve target 0.0004 × pot, 20 s search limit per seat, one process. [protected-dev.ndjson](protected-dev.ndjson) holds the baseline and round 2 records, [protected-dev-rounds.ndjson](protected-dev-rounds.ndjson) rounds 1 and 3.

| Method | Two verified playbooks | At 5× or better | At 10× or better | Median ratio, failures as 1× | Smallest ratio | Bytes shipped | Rules |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Current exporter (`distillPlaybook`, 99% only) | 1 | 1 | 1 | 1.00 | 1.00 | 10,144,368 | 787 attempted |
| Round 1: similarity order, two digits, coarsest cut | 48 | 48 | 47 | 19.13 | 8.74 | 435,527 | 2,012 |
| Round 2: steps 1 to 5 above | 48 | 48 | 48 | 22.23 | 13.11 | 378,472 | 1,231 |
| Round 3: round 2, then re-solved rows | 48 | 48 | 48 | 22.23 | 13.63 | 374,505 | 1,153 |

The full policies total 10,256,091 bytes.

The current exporter's files were 22.79× smaller at the median, but 47 of 48 pairs broke the absolute and pair limits, with a median exploitability rise of 0.47% of pot. Those 47 games ship full policies.

Round 3 treats a coarser partition as an abstraction in which the seat sees only its rule, picks rows for it by 1,000 iterations of discounted regret minimization, and then rounds and scores the result like any other candidate. It made 24 of 48 games smaller and none larger, but saved only 1.05% of the bytes and left the median unchanged. Under load its largest export took 40 s where round 2 took 5 s, and both seats of one game used their whole 20 s. It is kept as an option (`round: 3`) and is not the default. In a check on one game (`dev-other-03`, limit 0.15 chips), rows re-solved with 300 iterations for a seven-rule cut lost 0.31 to a best response where pooled rows lost 0.26; with 2,000 iterations one seat passed at seven rules (0.11) and the other still failed (0.20).

Round 2 shipped 13.1% fewer bytes than round 1 and round 3 1.05% fewer than round 2. Three rounds is the limit set for this work, so the search stops here.

For round 2:

- Every certified pair holds all five rules. The largest seat drop is 0.0999% of pot and the largest pair rise 0.0995%. The lowest value retention is 99.75% and the lowest floor retention 99.50%.
- Full policies average 0.0321% of pot in exploitability (largest 0.0394%). Shipped pairs average 0.1208% (largest 0.1378%).
- The smallest ratio is 13.11×. By ranges: narrow against narrow has median 15.04×, wide against wide 31.08×.
- A seat has a median of 11 rules for a median of 242 hands; the most is 45.
- gzip of the same files: median ratio 23.04×, smallest 7.89×. [Packed binary](bookPack.ts): median 20.63×, smallest 10.50×.
- The second evaluator agreed on all 48 games; the largest difference is 5 × 10⁻¹⁴ of pot.
- Shipped bytes are 1.36× the schema's lower bound in aggregate. A file cannot be shorter than its hand list, so fewer rules could remove at most 27% of the shipped bytes.

## Limits

- **Timing is not yet evidence.** Every run above shared the machine with eight training processes. Under that load the largest round 2 export took between 4.8 s and 6.7 s across three runs, against the 60 s limit. The largest time to parse and validate one playbook was 1.8 ms in one run and 26.7 ms in another, and the largest mean lookup 0.10 ms and 0.32 ms. These need a rerun on an idle machine.
- **No minimality claim.** Two of 96 seat exports reached the schema's lower bound and are minima. The other 94 are the smallest found.
- **Scope.** The certificate covers the exact weighted game and betting tree in the game file. It says nothing about other bet sizes, other ranges or opponents outside the tree.
- **Development data.** These 48 games were used to build the search. They are not the acceptance test.
