"""DEVELOPMENT only: two Riffle modes against each other in the pinned engine.

    python3 competition/search25/duel.py run CACHE --modes search match --seeds 11 12 --out LOG
    python3 competition/search25/duel.py summary LOG

Each seed is one deal sequence played twice with the seats swapped, so both
modes hold every hand once. One NDJSON row per match: chips are the first
mode's. A timeout or an illegal action of either bot stops that match and is
written as a failure row. Run it with no RIFFLE_ variable set, or with the
switches of the search mode only: both bots read the same environment.

`summary` gives the first mode's chip rate with a 95% t interval over whole
seeds and its match score. The harness around this is match.py's.
"""

import argparse
import json
from pathlib import Path
import statistics as stats
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

T95 = {1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365, 8: 2.306, 9: 2.262, 10: 2.228,
       11: 2.201, 12: 2.179, 13: 2.160, 14: 2.145, 15: 2.131, 16: 2.120, 17: 2.110, 18: 2.101, 19: 2.093,
       20: 2.086, 24: 2.064, 29: 2.045, 39: 2.023, 59: 2.001, 99: 1.984}


def play(match, engine, root, modes, seed, seat):
    """One match. Seat 0 means the first mode starts as the small blind."""
    import pkrbot
    original = pkrbot.Deck
    match.seed_decks(match.seed_for(seed, "deals"))
    try:
        game = engine.Game()
        with (match.launch(engine, root, "A", "riffle", modes[0], match.seed_for(seed, "hero")) as first,
              match.launch(engine, root, "B", "riffle", modes[1], match.seed_for(seed, "opponent")) as second):
            players = [first, second] if not seat else [second, first]
            for _ in range(engine.NUM_ROUNDS):
                game.log.clear()
                game.run_round(players)
                if first.bankroll + second.bankroll:
                    raise RuntimeError("non-zero-sum hand")
                players.reverse()
            return dict(modes=list(modes), seed=seed, seat=seat, chips=first.bankroll, hands=engine.NUM_ROUNDS,
                        seconds=[round(engine.STARTING_GAME_CLOCK - p.game_clock, 4) for p in (first, second)],
                        actions=[dict(p.actions) for p in (first, second)])
    finally:
        pkrbot.Deck = original


def run(args):
    import match
    done = set()
    if args.out.exists():
        done = {(row["seed"], row["seat"]) for row in map(json.loads, args.out.read_text().splitlines())}
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        match.prepare(args.cache, [], stage=root)
        match.build(root, args.modes)
        sys.path.insert(0, str(root / "0"))
        import engine
        for seed in args.seeds:
            for seat in (0, 1):
                if (seed, seat) in done:
                    continue
                try:
                    row = play(match, engine, root, args.modes, seed, seat)
                except Exception as error:      # a failure is a result here, not a reason to lose the log
                    row = dict(modes=list(args.modes), seed=seed, seat=seat, failure=f"{type(error).__name__}: {error}")
                with args.out.open("a") as log:
                    log.write(json.dumps(row, separators=(",", ":")) + "\n")
                print(json.dumps(row, separators=(",", ":")), flush=True)


def summarise(rows):
    failures = [row for row in rows if "failure" in row]
    by_seed = {}
    for row in rows:
        if "failure" not in row:
            by_seed.setdefault(row["seed"], {})[row["seat"]] = row
    whole = {seed: pair for seed, pair in by_seed.items() if len(pair) == 2}
    matches = [row for pair in whole.values() for row in pair.values()]
    # Big blinds per 100 hands: chips / 2 per big blind, per (hands / 100).
    rates = [sum(row["chips"] for row in pair.values()) / 2 / sum(row["hands"] for row in pair.values()) * 100
             for pair in whole.values()]
    out = dict(modes=rows[0]["modes"] if rows else None, seeds=len(whole), matches=len(matches),
               failures=len(failures), failure_detail=[row["failure"] for row in failures][:5])
    if matches:
        wins = sum((row["chips"] > 0) + .5 * (row["chips"] == 0) for row in matches)
        out.update(match_score=wins / len(matches), bb_per_100=stats.mean(rates),
                   clock_mean=[stats.mean(row["seconds"][i] for row in matches) for i in (0, 1)],
                   clock_worst=[max(row["seconds"][i] for row in matches) for i in (0, 1)])
    if len(rates) > 1:
        freedom = len(rates) - 1
        t = T95.get(freedom) or T95[max(k for k in T95 if k <= freedom)]
        half = t * stats.stdev(rates) / len(rates) ** .5
        out.update(sd_over_seeds=stats.stdev(rates), interval_95=[out["bb_per_100"] - half, out["bb_per_100"] + half])
    return out


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    one = commands.add_parser("run")
    one.add_argument("cache", type=Path)
    one.add_argument("--modes", nargs=2, required=True)
    one.add_argument("--seeds", nargs="+", type=int, required=True)
    one.add_argument("--out", type=Path, required=True)
    two = commands.add_parser("summary")
    two.add_argument("log", type=Path, nargs="+")
    args = parser.parse_args(argv)
    if args.command == "run":
        return run(args)
    rows = [json.loads(line) for path in args.log for line in path.read_text().splitlines()]
    print("DEVELOPMENT, not evidence")
    print(json.dumps(summarise(rows), indent=1))


if __name__ == "__main__":
    main()
