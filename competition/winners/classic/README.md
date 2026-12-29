# MIT Pokerbots 2017 · offline Discard Hold'em

[Results and limitations](../../../research/solver/champions14classic.md) · [Published player](https://github.com/Fro116/Pokerbots/tree/dca4164f64aedc99954c1122bd651829a1cdcaef)

This directory contains Riffle's variant player, a local packet transport, an equity compatibility layer and measurement tools. No opponent files, game engine, strategy tables or native libraries are included. The evidence checks need only Python 3.10+.

From the repository root, run the checks and summarize all three experiments.

```sh
cd competition/winners/classic
r=../../../research/solver/champions14classic
python3 -B check.py -v
python3 audit.py "$r.ndjson"
python3 audit.py "$r-control.ndjson" "$r-adjusted.ndjson"
python3 audit.py "$r-panel.ndjson"
```

## Replay

Running the benchmark executes third-party Java code. Use a disposable Linux environment with a JDK 21 compiler, about 1.5 GB free memory, 1 GB free disk space and no credentials. Inspect the pinned inputs before execution. File hashes identify the version. They do not guarantee safety. Keep the cache and logs outside this repository. The first command below downloads the four inputs once and verifies their SHA-256 digests. It never launches Java. Alternatively, place matching files in the cache manually using the names in [run.py](run.py).

```sh
cache=/tmp/pokerbots17-cache
python3 run.py "$cache" --fetch-only
```

Disconnect networking for the remaining steps. Each invocation uses a fresh temporary working directory, checks all digests, extracts six named tables, compiles the two original Java files with our three local sources and runs equity tests. A fresh JVM starts each leg. These commands assume new log directories.

```sh
python3 run.py "$cache" --logs /tmp/p17-main > /tmp/main.ndjson
python3 run.py "$cache" --seed 17101 --pairs 10 --logs /tmp/p17-control > /tmp/control.ndjson
python3 run.py "$cache" --seed 17101 --pairs 10 --logs /tmp/p17-adjusted --adjusted > /tmp/adjusted.ndjson
cmp /tmp/main.ndjson "$r.ndjson"
cmp /tmp/control.ndjson "$r-control.ndjson"
cmp /tmp/adjusted.ndjson "$r-adjusted.ndjson"
python3 diagnose.py /tmp/p17-main/log.*
python3 diagnose.py --per-leg /tmp/p17-main/log.* > /tmp/main-river.csv
cmp /tmp/main-river.csv "$r-river.csv"
for kind in control adjusted; do
    python3 diagnose.py --per-leg /tmp/p17-"$kind"/log.* > /tmp/"$kind"-river.csv
    cmp /tmp/"$kind"-river.csv "$r-$kind-river.csv"
done
python3 paths.py /tmp/p17-control /tmp/p17-adjusted > /tmp/p17-paths.csv
cmp /tmp/p17-paths.csv "$r-paths.csv"
python3 run.py "$cache" --seed 17201 --pairs 90 --adjusted > /tmp/panel.ndjson
cmp /tmp/panel.ndjson "$r-panel.ndjson"
```

The independent panel used six concurrent JVMs, one pinned core each, and 768 MB heaps. The replay command above runs serially with a 950 MB heap. The engine does not condition actions on a time budget. Use `--pairs 1` for a short replay. The first two lines must match the corresponding release file. The script uses the original policy unless `--adjusted` is supplied. The Java property `riffle.legacy` selects the original policy. The challenger applies additional river pressure above 20 chips. The `--logs` flag records both players' traffic for offline diagnosis. Only the Riffle side enters [diagnose.py](diagnose.py). After the match, [paths.py](paths.py) compares both players’ actions in the two holdout runs. No logged information feeds either agent.

## Provenance

- Player, card representation, and data come from [Fro116's published implementation](https://github.com/Fro116/Pokerbots/tree/dca4164f64aedc99954c1122bd651829a1cdcaef/player/javabot_1). The bot calls its native equity dependency exclusively on complete boards against eight explicit ranges. [Calculator.java](Calculator.java) enumerates compatible combinations with split ties and discarded-card removal. It also supplies a seeded random stream to the original player's calls to `Math.random`.
- [Duel.java](Duel.java) supplies the perspective-specific packet transport to the two agents. It invokes the archived Java engine's Table, action parser, payout logic and evaluator. The [ereide](https://github.com/ereide/Pokerbots2017/blob/d1d7eac49972bc2d56835d0a075e5ba5c2821829/Engine/engine_2017.jar), [miloknowles](https://github.com/miloknowles/pokerbots2017/blob/2edff4fcdc3fff6e8928157c9a2a3b0f13cc9679/engine.jar) and [sebLopezCot](https://github.com/sebLopezCot/SPAM_pokerbot_2017/blob/9674d106e9830b8ea02745d7d8ec57f188a79a1d/engine_2017.jar) competitor archives had identical engine bytes. The SHA-256 is `7742ae7832d03cdb38057242456eb1cf523ec0580fafedea68978a1c5f3b2357`.
- [Riffle.java](Riffle.java) adapts the range weighting, public pressure model and paired discard sampling of Riffle's [competition agent](../../player.py) to two-card Discard Hold'em. Its thresholds and game-specific transitions are original to this experiment.
