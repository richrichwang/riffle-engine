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

A pair of playbooks is **certified** only when two separately written evaluators each pass all five rules on their own numbers, count the same bytes, and differ by at most 0.00001 of pot in every value. The difference is reported. It is a tripwire and gives no slack on any limit.

The size ratio divides the bytes of the two full-policy files by the bytes of the two playbook files. Both use the unchanged `riffle-1` schema; the full policy has one unrounded rule per reachable hand. A game that is not certified ships the full policies and counts as 1×. That covers a rejected export, a failed or crashed one, one that runs past the time limit, and one where either seat's export is itself a full policy.

### Reading a file

Every file must be **canonical**: its bytes are exactly the compact JSON of its own parse (`JSON.stringify(JSON.parse(text))`), and its keys are exactly the schema's at every level. Spaces, line breaks, extra fields, padded numbers such as `0.250` or `1.0`, escaped letters and repeated keys are all refused. Refused files get no certificate and no ratio. Key order and rule order are free, because neither changes a length or a value.

A stored row becomes probabilities by one rule, `decodeRow` in [certify.ts](certify.ts):

- **`denominator` above zero.** Every weight is an integer from 0 to the denominator and the weights sum to exactly the denominator. Action *a* is played with probability weight / denominator.
- **`denominator` zero.** Every weight is a number from 0 to 1. Add the weights left to right in double precision to get *s*. The row is valid only when *s* is within 10⁻¹² of one. Action *a* is played with probability weight / *s*.

So a row that sums to exactly one is played as written, and any other accepted row is rescaled. No probability is left over or assumed. Both evaluators score the decoded rows. Decimal numbers rarely sum to exactly one: 45,117 of the 167,975 baseline rows of the development panel do not, by at most 4.4 × 10⁻¹⁶. Scoring the decoded rows instead of the stored ones moved no development value by more than 1.5 × 10⁻¹⁶ of pot. `lookupPlaybook` in [playbook.ts](playbook.ts) returns weight / denominator and leaves the division by *s* to the caller.

```sh
node --import tsx scripts/playbook-explain.mjs                      # example spot: export, certify, explain
node --import tsx scripts/playbook-explain.mjs spot.json out        # your spot, files written to out/
node --import tsx scripts/playbook-verify.mjs out                   # re-score the five files with both evaluators
```

`playbook-verify.mjs` reads only the files. It exits 0 when the pair is certified, 1 when a rule fails and 2 when a file is refused.

The installed package does the same without a checkout: `riffle-engine --certify [spot.json] --out folder`, `--check folder` and `--explain folder` ([certified.ts](certified.ts)) call the search and the certificate above unchanged, and a Python checker that shares no code with the engine ships beside them. The [quick start](../../docs/quickstart.md) has the commands.

## Two evaluators

[certify.ts](certify.ts) threads the fixed seat's reach down the tree and lets the opponent choose per private hand after summing over the hidden hands. It reuses the solver's tree builder and showdown sweeps.

[certifyPlain.ts](certifyPlain.ts) imports nothing from the repository. It rebuilds the tree from the decision lists in the files, checks every action against no-limit rules (a raise repeats the last increase unless it is all in), ranks hands with its own evaluator and sums over every pair of private hands. It has its own check that files are canonical, its own reading of a stored row and its own copy of the five rules.

[certifyBoth.ts](certifyBoth.ts) runs the two and is the certificate that counts. The panel runner uses it on every game.

[The tests](certify.test.ts) check both evaluators against a four-hand game scored by a closed form with an exhaustive search over all 256 pure replies, and against each other on 24 small generated games with ties, blockers and raises. The largest disagreement is below 10⁻⁹ of pot. [More tests](certifyStrict.test.ts) take an honest export and show that each way of padding or disguising a file is refused by both evaluators.

## Panels

[riverPanel.ts](riverPanel.ts) makes panels from a seed. Categories are exclusive and assigned in this order: **paired** (two board cards share a rank), **flush** (otherwise three share a suit), **connected** (otherwise three ranks fit in five consecutive ranks, ace high or low), **other**. Within each category the generator balances narrow and wide ranges for both seats, three stack depths and four betting menus, two of which allow two or three raises. Every range has unequal weights and suit-specific entries. A board is rejected when it is suit-equivalent to a board already in the panel or on the exclusion list.

The [exclusion list](riverPanel-old.json) holds 1,995 suit-canonical boards: five-card boards written in tracked text files at `62b1839`, plus the first 64 boards of the old seeded draw for each literal seed in `scripts/`. The final panel also excludes the development boards.

The list is not complete. An independent review found one old board that it misses: `2h3d5h8s9s`, written without spaces in `competition/winners/classic/Calculator.java`, lines 55 to 58. The list and both panels were left as generated. That board's suit-canonical form is not a board of the development panel or of the final panel.

```sh
node --import tsx scripts/river-panel.mjs dev                        # 48 games, seed 20261230
node --import tsx scripts/river-panel.mjs check dev research/solver/riverPanel-dev.json
node --import tsx scripts/river-panel.mjs check final river-final-100.json   # structure only
```

`check` regenerates the panel, requires the file to match byte for byte and repeats the structural validation.

The final panel is sealed. [playbook-seal.mjs](../../scripts/playbook-seal.mjs) refuses a panel whose file has the [recorded SHA-256](riverPanel-seal.json), that is named `final`, or that shares any board with the final panel, so a renamed or partial copy is refused too. Opening it takes `RIFFLE_OPEN_FINAL=once`, the exact sealed bytes and a `.sha256` record beside the file with the same hash. The first opening writes a record beside the panel; after that only the same output directory may be resumed.

The runner's summary is taken against the panel file. It prints the denominator and stops with an error when any game of the panel has no result.

## The search

[smallest.ts](smallest.ts) starts from the full policy and keeps a candidate only when it passes the per-seat rules above, scored by the certificate's evaluator on the weights as stored in the files. The certificate then scores the decoded rows from disk, which can differ in the last digits, and only the certificate decides.

1. Pool hands whose own action sequences are identical. Rows at decisions a hand never reaches do not count.
2. Order merges of pools by the mass that must move between action sequences, times the gap in showdown equity. Pooled rows keep the group's total frequency on every sequence.
3. For pure rows and one, two and three decimal digits, find the coarsest passing cut of that order.
4. Try cuts at 40%, 60% and 80% of that size. Replay the best response against the full policy and the candidate, attribute the loss to rules, and split or add a digit to the rules that lose most until the candidate passes or stops being smaller.
5. Try single extra merges, cheapest first.

It returns the best verified file, the next simplification that failed with the limit it broke, the changes in the opponent's best response that punish it, and the hands that pay most. The label is `smallest found`. It is `minimum` only when the file is exactly as short as the schema allows: one rule listing every hand with one-character weights.

The example spot shows why the absolute rule matters. For the first seat, merging `As7s Ac7c` into the rule for aces and `7s6s 7c6c` gives up 0.15 chips against the solved opponent, well inside 1%. A best response takes 0.16, above the 0.10 allowance, by calling instead of raising with six ace-king hands after the pot-sized bet. Keeping the two rules apart leaves a loss of 0.095.

## Development panel

48 games, solve target 0.0004 × pot, 20 s search limit per seat, one process. [protected-dev.ndjson](protected-dev.ndjson) holds the baseline and round 2 records, [protected-dev-rounds.ndjson](protected-dev-rounds.ndjson) rounds 1 and 3. The table and the list below it were measured with the first version of the certificate; the rerun under the stricter one follows them.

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

### Rerun under the stricter certificate

The certificate and the runner were tightened after an independent review: canonical files, the row rule above, a verdict from each evaluator, 1× for any full-policy seat, and the seal and summary checks. The search was not changed. The development panel was then run again with the default search. [protected-dev-strict.ndjson](protected-dev-strict.ndjson) holds the records.

- All 48 games are certified: both evaluators pass every rule on their own numbers in every game. The median ratio is 22.23× and the smallest 13.11×, as before. No seat returned a full policy.
- The closest seat is 1.0 × 10⁻⁶ of pot inside the absolute limit under either evaluator. The two evaluators differ by at most 5 × 10⁻¹⁴ of pot.
- 239 of the 240 files have the SHA-256 recorded for round 2. The one that differs is the second seat's playbook of `dev-paired-05`. The machine was far busier during this run, that search reached its 20 s deadline, and it returned a plan with 40 rules where the recorded one has 39 (43.84× against 44.30× for the game). It is certified. Running that game again with the same settings gave all five recorded files byte for byte.
- So the output of a search that reaches its deadline depends on the load. Two seats reached it in this run and none in the round 2 run above. The final panel should be run on an idle machine, and the summary lists every seat that hit its deadline.
- Five seat exports carry no rejected simplification. The recorded reasons: two are proven minima, one reached the deadline, and for two no tested simplification of the final plan failed.

## Limits

- **Timing is not yet evidence.** Every run above shared the machine with eight training processes. Under that load the largest round 2 export took between 4.8 s and 6.7 s across three runs, against the 60 s limit. The largest time to parse and validate one playbook was 1.8 ms in one run and 26.7 ms in another, and the largest mean lookup 0.10 ms and 0.32 ms. In the rerun under the stricter certificate the machine was busier still and the largest export took 31 s. These need a rerun on an idle machine.
- **The baseline's number text drives the ratio.** The plan defines the baseline as one full-precision row per reachable hand, and that is what is measured. The independent review points out what follows from it, and these are the reviewer's figures, not reproduced here: 83.2% of baseline bytes are number text, at 19.5 characters per number, and 17.1% of the numbers are nonzero values below 10⁻⁶. Against the same shipped playbooks, a baseline rounded to 6 decimals gives a median ratio of 9.71× (smallest 5.69×, 48 of 48 at 5× or better), and one rounded to 3 decimals gives 6.88× (smallest 3.86×, 42 of 48 at 5× or better). The 22.23× median is honest under the plan's definition. It would not reach 10× against a 6-decimal baseline.
- **The search deadline is wall-clock time.** A search that reaches its deadline returns the best plan found so far, which can depend on how busy the machine is. Each seat's record says whether the deadline was hit.
- **No minimality claim.** Two of 96 seat exports reached the schema's lower bound and are minima. The other 94 are the smallest found.
- **Scope.** The certificate covers the exact weighted game and betting tree in the game file. It says nothing about other bet sizes, other ranges or opponents outside the tree.
- **Development data.** These 48 games were used to build the search. They are not the acceptance test.
