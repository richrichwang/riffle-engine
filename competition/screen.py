"""DEVELOPMENT screening of competition policies. Not the confirmation, never evidence for promotion.

    python3 competition/screen.py run CACHE --books DIR --generator-seed G --first 0 --count 20 \\
        --policy match=match --policy ens=ensemble --policy q0=candidate \\
        --book q0:RIFFLE_CANDIDATE=q0.h4.bin --env q0:RIFFLE_LEAD_PROTECTION=0 \\
        --opponents 4 5 dev-sizes dev-click dev-toss dev-medley --log dev.ndjson --work WORK --jobs 4
    python3 competition/screen.py summary dev.ndjson [--json FILE]

`run` plays any number of labelled policies against the public opponents and the
scripted development opponents (dev24/opponents.py) on development deal seeds,
with the confirmation runner's machinery: one process per match, one row per
match including failures, resumable. Every row and the log's header carry stage
"development". No registered plan accepts such a log: a plan's seeds, stage and
hash all differ, and the confirmation refuses scripted opponents.

The seeds are development seeds FIRST .. FIRST+COUNT-1 of one generator seed
(seeds.py). That stream cannot contain a confirmation seed of the same generator,
so use here the generator seed the confirmation plan will be written with.

--policy LABEL=MODE names a policy, --book LABEL:VARIABLE=FILE gives it a book from
the --books directory (pinned by the digest found there on the first run) and
--env LABEL:NAME=VALUE a strategy switch: RIFFLE_LEAD_PROTECTION=0 or
RIFFLE_TRANSLATE_BP=<bound>. Rerun the same command to resume: a changed policy,
book, switch, opponent, seed list or code revision is a refusal.

`summary` reads the log and prints, all labelled DEVELOPMENT:
  1. the policies and what each froze: mode, planned book or the shipped book its bot loaded, switches;
  2. every policy against every opponent: record, match score, chip rate with a 95%
     interval over whole seeds, failures, table lookups with off-tree and unvisited
     counts from the live log, clock, elapsed time and peak memory;
  3. every policy against the incumbent, by the paired analysis the confirmation
     uses (paired.py: whole deal seeds, 20,000 bootstrap draws, unrounded comparisons);
  4. the selection, by the rule below.

Selection rule riffle-dev-select/1, fixed before any screening result existed.
The incumbent is the policy with mode match and no book or switch. "Public" are
the pinned opponents in the log (4 and 5), "all" adds the scripted ones.
  A policy is eligible when all of these hold:
    a. at least nine in ten of the planned seeds are usable for it and the incumbent.
       A seed is usable when every match on it of both, against every opponent and from
       both seats, is in the log once, on matched deals, with a chip result. Other seeds
       are left out of that policy's comparison, as the confirmation analysis does;
    b. none of its matches records a failure of the policy: no timeout, illegal action,
       crash, hidden-state violation or inactive policy, against any opponent;
    c. its chip-rate difference to the incumbent, pooled over the public opponents, has
       a 95% lower bound above -3 bb/100;
    d. against no opponent, public or scripted, does its match score fall more than
       5 points below the incumbent's.
  Eligible policies are ranked by match-score gain over the incumbent pooled over the
  public opponents, unrounded. Ties go to the higher pooled public chip-rate difference,
  then to the simpler policy: match before ensemble before candidate before candidate-priced, the
  exact fallback before translation and a smaller bound before a larger one, lead
  protection on before off, then the label in alphabetical order.
  The first policy is selected if its gain is above zero. Otherwise none is selected:
  the incumbent stays and there is nothing to confirm.
  Nothing is selected from a log in which a planned match has no row yet.
"""

import argparse
from collections import Counter
from fractions import Fraction
import json
from pathlib import Path
import statistics
import sys

import confirm
from dev24 import opponents as local
import paired
import seeds as seed_lists

RULE = "riffle-dev-select/1"
USABLE = Fraction(9, 10)                                    # rule a: share of planned seeds that must be usable
SIMPLER = ("match", "ensemble", "candidate", "candidate-priced")     # tie-break order of modes


def labelled(items, what):
    """LABEL:NAME=VALUE arguments as {label: {name: value}}."""
    out = {}
    for item in items or []:
        label, sep, rest = item.partition(":")
        name, eq, value = rest.partition("=")
        if not (sep and eq and label and name and value) or name in out.setdefault(label, {}):
            raise ValueError(f"{what} takes LABEL:NAME=VALUE once per name, not {item!r}")
        out[label][name] = value
    return out


def design(args):
    modes = confirm.pairs(args.policy, "--policy")
    books, env = labelled(args.book, "--book"), labelled(args.env, "--env")
    strangers = sorted((set(books) | set(env)) - set(modes))
    if strangers:
        raise ValueError(f"--book or --env names a label without a --policy: {', '.join(strangers)}")
    if len(modes) < 2:
        raise ValueError("screening compares at least two policies")
    policies = {label: dict(mode=mode, env=env.get(label, {}),
                            books={variable: confirm.book_entry(args.books / file)
                                   for variable, file in sorted(books.get(label, {}).items())})
                for label, mode in modes.items()}
    for label, policy in policies.items():
        try:
            paired.strategy_of(policy)
        except ValueError as error:
            raise ValueError(f"policy {label}: {error}") from None
    incumbent_of(policies)
    for name in args.opponents:
        if local.is_local(name):
            local.digest(name)      # ValueError for a name that is not one of the scripted opponents
    if len(set(args.opponents)) != len(args.opponents):
        raise ValueError("an opponent is named twice")
    chosen = seed_lists.development(args.generator_seed, args.count, args.first)
    held_back = set(seed_lists.take(args.generator_seed, "confirmation", seed_lists.RESERVED))
    if set(chosen) & held_back:
        raise ValueError("a development seed equals a confirmation seed")   # seeds.py makes this impossible
    return confirm.screen_design(args.name, policies, args.opponents, chosen, args.hands)


# ---- Summary -----------------------------------------------------------------------------

def load(path):
    """A development log's header and its (origin, row) items. ValueError for anything else."""
    items = paired.read([path])
    header = items[0][1] if items and isinstance(items[0][1], dict) else {}
    if header.get("type") != "header" or header.get("stage") != "development" or "design" not in header:
        raise ValueError(f"{path} is not a development screening log")
    return header, items


def incumbent_of(policies):
    plain = [label for label, policy in policies.items()
             if policy["mode"] == "match" and not policy["env"] and not policy["books"]]
    if len(plain) != 1:
        raise ValueError("the screen needs exactly one policy with mode match and no book or switch")
    return plain[0]


def versus(rows, label, opponent, seeds, draws, seed):
    """One policy against one opponent, from its own rows alone."""
    mine = [row for row in rows if row.get("mode") == label and row.get("opponent") == opponent]
    parsed = [paired.parse(row)[0] for row in mine]
    record = Counter(match["score"] for match in parsed)
    failures = Counter(f"{by} {kind}" for row in mine for by, kind in paired.failures_or_none(row))
    live = [row["live"] for row in mine if isinstance(row.get("live"), dict)]
    outcomes = Counter()
    for item in live:
        outcomes.update(item.get("outcomes") or {})
    chips = {}
    for match in parsed:
        if type(match["chips"]) is int and type(match["seed"]) is int:
            chips.setdefault(match["seed"], []).append(match["chips"])
    totals = [sum(chips[s]) for s in seeds if len(chips.get(s, ())) == 2]
    rate = interval = None
    if len(totals) >= 2:       # over the seeds that have both seats; the Matches column shows what is missing
        unit = 2 * paired.PER_MATCH
        rate = Fraction(sum(totals), len(totals) * unit)
        interval = tuple(x / unit for x in paired.bootstrap(totals, draws, seed))
    clock = [match["seconds"][0] for match in parsed if match["seconds"]]
    wall = [match["wall"] for match in parsed if match["wall"] is not None]
    peak = [match["peak"] for match in parsed if match["peak"] is not None]
    locked = [row["strategy"].get("locked_hands") for row in mine if isinstance(row.get("strategy"), dict)]
    return dict(matches=len(mine), planned=2 * len(seeds), record=(record[2], record[1], record[0]),
                score=100 * Fraction(sum(m["score"] for m in parsed), 2 * len(parsed)) if parsed else None,
                chip_rate=rate, chip_interval=interval, failures=dict(sorted(failures.items())),
                decisions=sum(item.get("decisions") or 0 for item in live),
                lookups=sum(item.get("lookups") or 0 for item in live),
                off_tree=outcomes["off_tree"] + outcomes["rejected"],
                unvisited=outcomes["unvisited"] + outcomes["translated_unvisited"],
                translated=outcomes["translated"] + outcomes["translated_unvisited"] + outcomes["rejected"],
                switches=sum(item.get("switches") or 0 for item in live),
                locked_hands=sum(x for x in locked if type(x) is int),
                clock_mean=statistics.mean(clock) if clock else None, clock_max=max(clock, default=None),
                wall_mean=statistics.mean(wall) if wall else None, wall_total=sum(wall),
                peak_kib=max(peak, default=None))


def against(items, label, incumbent, opponents, seeds, public, draws, seed):
    """One policy against the incumbent: the confirmation's paired analysis on development rows."""
    book = paired.audit(items, label, incumbent, opponents, seeds)
    clean, matches = book["clean"], book["matches"]
    scripted = [o for o in opponents if o not in public]
    groups = {}
    if len(clean) >= 2:
        named = [("public", public), ("scripted", scripted), *((o, [o]) for o in opponents)]
        groups = {name: paired.compare(matches, label, incumbent, group, clean, draws, seed, legacy=False)
                  for name, group in named if group}
    return dict(issues=book["issues"], clean=len(clean), seeds=len(seeds), groups=groups,
                complete=len(clean) >= USABLE * len(seeds),
                own_failures=book["failures"][label], other_failures=sum(
                    len(found) for who, found in book["failures"].items() if who != label))


def simplicity(label, policy):
    switches = paired.strategy_of(policy)
    mode = policy["mode"]
    return (SIMPLER.index(mode) if mode in SIMPLER else len(SIMPLER), switches["translate_bp"],
            not switches["lead_protection"], label)


def select(policies, incumbent, comparisons, opponents, final=True):
    """Apply rule riffle-dev-select/1. Returns the ranking, the reasons and the selected label or None."""
    ranking, excluded = [], {}
    for label, result in comparisons.items():
        reasons = []
        pooled = result["groups"].get("public")
        if not result["complete"]:
            reasons.append(f"a: {result['clean']} of {result['seeds']} seeds usable, fewer than nine in ten "
                           f"({len(result['issues'])} integrity issues)")
        if result["own_failures"]:
            kinds = Counter(kind for kind, _ in result["own_failures"])
            reasons.append("b: " + ", ".join(f"{n} {kind}" for kind, n in sorted(kinds.items())))
        if pooled is None:
            reasons.append("c: no public opponent or fewer than two usable seeds")
        elif pooled["chips"] is None:
            reasons.append("c: a match has no chip result")
        elif not pooled["chips"]["low"] > paired.CHIP_MARGIN:
            reasons.append(f"c: chip-rate lower bound {paired.show(pooled['chips']['low'])} bb/100 is not above "
                           f"{paired.CHIP_MARGIN}")
        fell = [f"{o} {paired.show(result['groups'][o]['score']['mean_exact'])}" for o in opponents
                if o in result["groups"] and result["groups"][o]["score"]["mean_exact"] < -paired.OPPONENT_DROP]
        if fell:
            reasons.append("d: fell by more than 5 points against " + ", ".join(fell))
        if reasons:
            excluded[label] = reasons
        else:
            ranking.append((-pooled["score"]["mean_exact"], -pooled["chips"]["mean_exact"],
                            simplicity(label, policies[label]), label))
    ranking = [item[-1] for item in sorted(ranking)]
    best = ranking[0] if ranking else None
    selected = best if best and comparisons[best]["groups"]["public"]["score"]["mean_exact"] > 0 else None
    return dict(rule=RULE, incumbent=incumbent, ranking=ranking, excluded=excluded, selected=selected, final=final)


def summarise(header, items, draws=paired.DRAWS, seed=paired.SEED):
    design = header["design"]
    policies, opponents, seeds = design["policies"], design["opponents"], design["seeds"]
    incumbent = incumbent_of(policies)
    public = [o for o in opponents if not local.is_local(o)]
    rows = [row for _, row in items if isinstance(row, dict) and row.get("type") == "match"]
    cells = {label: {o: versus(rows, label, o, seeds, draws, seed) for o in opponents} for label in policies}
    comparisons = {label: against(items, label, incumbent, opponents, seeds, public, draws, seed)
                   for label in policies if label != incumbent}
    planned = len(policies) * len(opponents) * len(seeds) * 2
    loaded = {label: set() for label in policies}       # the books each policy's bot reported, planned or shipped
    for row in rows:
        live = row.get("live") if isinstance(row.get("live"), dict) else {}
        if row.get("mode") in loaded:
            loaded[row["mode"]].update((str(p.get("file")), str(p.get("sha256"))) for p in live.get("policies") or []
                                       if isinstance(p, dict))
    have = {(row.get("mode"), row.get("opponent"), row.get("seed"), row.get("seat")) for row in rows}
    return dict(stage="development", name=design["name"], design_sha256=header["plan"]["sha256"],
                code=header["fingerprint"].get("code"), kernel=header["fingerprint"].get("kernel", {}).get("sha256"),
                scripted=header["fingerprint"].get("opponents") or {}, policies=policies, opponents=opponents,
                public=public, seeds=seeds, hands=design["hands"], incumbent=incumbent,
                loaded={label: sorted(found) for label, found in loaded.items()},
                planned=planned, played=len(rows),
                bootstrap=dict(draws=draws, seed=seed), cells=cells, comparisons=comparisons,
                selection=select(policies, incumbent, comparisons, opponents, final=len(have) >= planned))


def interval(block, digits=1):
    if block is None:
        return "n/a"
    return (f"{paired.show(block['mean_exact'], digits)} [{paired.show(block['low'], digits)}, "
            f"{paired.show(block['high'], digits)}]")


def number(value, digits=1, scale=1):
    return "n/a" if value is None else f"{float(value) / scale:.{digits}f}"


def render(summary):
    policies, opponents, public = summary["policies"], summary["opponents"], summary["public"]
    incumbent, choice = summary["incumbent"], summary["selection"]
    code = summary["code"] or {}
    lines = [f"# DEVELOPMENT screen \"{summary['name']}\": not a confirmation, not evidence for promotion", "",
             f"Design {summary['design_sha256'][:16]}, code {str(code.get('revision'))[:12]}"
             + (" (uncommitted tree)" if code.get("dirty") else "") + f", kernel {str(summary['kernel'])[:12]}. "
             f"{len(summary['seeds'])} development seeds x {len(opponents)} opponents x 2 seats x {len(policies)} "
             f"policies = {summary['planned']:,} matches of {summary['hands']:,} hands; {summary['played']:,} have a row.",
             f"Public opponents: {', '.join(public) or 'none'}. Scripted development opponents: "
             + (", ".join(f"{name} ({digest[:12]})" for name, digest in summary["scripted"].items()) or "none") + ".",
             f"Intervals: bootstrap of whole deal seeds, {summary['bootstrap']['draws']:,} draws, "
             f"random.Random({summary['bootstrap']['seed']}), two-sided 95% percentile.", "",
             "## 1. Policies (DEVELOPMENT)", "",
             "| Label | Mode | Books | Lead protection | Translation bound (bp) |", "|---|---|---|---|---:|"]
    for label, policy in policies.items():
        switches = paired.strategy_of(policy)
        books = ", ".join(f"{b['file']} {b['sha256'][:12]}" for b in policy["books"].values()) or ", ".join(
            f"{file} {digest[:12]} (shipped with the code)" for file, digest in summary["loaded"][label]) or "none"
        lines.append(f"| {label}{' (incumbent)' if label == incumbent else ''} | {policy['mode']} | {books} | "
                     f"{'on' if switches['lead_protection'] else 'off'} | {switches['translate_bp']} |")
    lines += ["", "## 2. Every policy against every opponent (DEVELOPMENT)", "",
              "| Policy | Opponent | Matches | W/D/L | Score % | Chip rate bb/100 [95%] | Failures | Lookups | "
              "Off-tree | Unvisited | Translated | Switches | Locked hands | Clock mean/max s | Wall mean s | "
              "Peak MiB |", "|---|---|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for label in policies:
        for o in opponents:
            c = summary["cells"][label][o]
            chips = "n/a" if c["chip_rate"] is None else (
                f"{paired.show(c['chip_rate'], 1)} [{paired.show(c['chip_interval'][0], 1)}, "
                f"{paired.show(c['chip_interval'][1], 1)}]")
            failed = ", ".join(f"{n} {kind}" for kind, n in c["failures"].items()) or "none"
            lines.append(f"| {label} | {o} | {c['matches']}/{c['planned']} | {'/'.join(map(str, c['record']))} | "
                         f"{number(c['score'])} | {chips} | {failed} | {c['lookups']:,} | {c['off_tree']:,} | "
                         f"{c['unvisited']:,} | {c['translated']:,} | {c['switches']:,} | {c['locked_hands']:,} | "
                         f"{number(c['clock_mean'])}/{number(c['clock_max'])} | {number(c['wall_mean'])} | "
                         f"{number(c['peak_kib'], 1, 1024)} |")
    lines += ["", f"## 3. Every policy against the incumbent {incumbent}, paired on identical deals (DEVELOPMENT)", "",
              "Match-score gain in percentage points and chip-rate difference in bb/100, each with its 95% interval. "
              "\"Public\" pools " + (" and ".join(public) or "nothing") + ", as the confirmation would.", "",
              "| Policy | Seeds | Public score gain | Public chip rate | " + " | ".join(f"vs {o} score" for o in opponents)
              + " | Scripted score gain | Scripted chip rate | Own failures | Other failure rows | Eligible |",
              "|---|---:|---:|---:|" + "---:|" * len(opponents) + "---:|---:|---:|---:|---|"]
    for label, result in summary["comparisons"].items():
        g = result["groups"]
        get = lambda name, field: interval(g[name][field]) if name in g else "n/a"      # noqa: E731
        each = " | ".join(paired.show(g[o]["score"]["mean_exact"], 1) if o in g else "n/a" for o in opponents)
        lines.append(f"| {label} | {result['clean']}/{result['seeds']} | {get('public', 'score')} | "
                     f"{get('public', 'chips')} | {each} | {get('scripted', 'score')} | {get('scripted', 'chips')} | "
                     f"{len(result['own_failures'])} | {result['other_failures']} | "
                     f"{'no' if label in choice['excluded'] else 'yes'} |")
    lines += ["", f"## 4. Selection by rule {RULE} (DEVELOPMENT)", ""]
    if not choice["final"]:
        lines.append("NOT FINAL: planned matches have no row yet. The rule is applied to what is there only to "
                     "show its working.")
    lines.append("Ranking of eligible policies: " + (", ".join(
        f"{i}. {label} ({paired.show(summary['comparisons'][label]['groups']['public']['score']['mean_exact'])} points)"
        for i, label in enumerate(choice["ranking"], 1)) or "none is eligible") + ".")
    for label, reasons in choice["excluded"].items():
        lines.append(f"- {label} is not eligible: {'; '.join(reasons)}")
    if choice["selected"] and choice["final"]:
        lines.append(f"\nSelected for confirmation: {choice['selected']}.")
    elif choice["selected"]:
        lines.append(f"\nWould be selected on the rows so far: {choice['selected']}. Not a selection.")
    elif not choice["final"]:
        lines.append("\nNothing would be selected on the rows so far. Not a selection.")
    else:
        lines.append(f"\nSelected for confirmation: none. No eligible policy has a gain above zero; {incumbent} stays.")
    lines.append("\nThis is a development reading on development seeds. It selects what to confirm and supports "
                 "no claim about playing strength.")
    return "\n".join(lines)


def plain(value):
    """JSON form: fractions as floats, tuples as lists."""
    if isinstance(value, Fraction):
        return float(value)
    if isinstance(value, dict):
        return {str(k): plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    return value


def summary_main(argv):
    parser = argparse.ArgumentParser(prog="screen.py summary", description="Print the DEVELOPMENT summary of a log.")
    parser.add_argument("log", type=Path)
    parser.add_argument("--json", type=Path, help="also write the unrounded results here")
    args = parser.parse_args(argv)
    try:
        summary = summarise(*load(args.log))
    except (ValueError, OSError) as error:
        parser.error(str(error))
    print(render(summary))
    if args.json:
        args.json.write_text(json.dumps(plain(summary), indent=1) + "\n")
    return 0 if summary["selection"]["final"] else 1


def main(argv=None):
    argv = sys.argv[1:] if argv is None else list(argv)
    if argv[:1] == ["summary"]:
        return summary_main(argv[1:])
    if argv[:1] == ["run"]:
        argv = argv[1:]
    parser = argparse.ArgumentParser(prog="screen.py run", description=__doc__.splitlines()[0])
    parser.add_argument("cache", type=Path, help="the verified MIT cache (sources.py)")
    parser.add_argument("--books", type=Path, required=True)
    parser.add_argument("--generator-seed", type=int, required=True)
    parser.add_argument("--first", type=int, default=0, help="index of the first development seed")
    parser.add_argument("--count", type=int, required=True, help="how many development seeds")
    parser.add_argument("--policy", action="append", metavar="LABEL=MODE", required=True)
    parser.add_argument("--book", action="append", metavar="LABEL:VARIABLE=FILE")
    parser.add_argument("--env", action="append", metavar="LABEL:NAME=VALUE")
    parser.add_argument("--opponents", nargs="+", default=["4", "5"])
    parser.add_argument("--hands", type=int, default=paired.HANDS)
    parser.add_argument("--name", default="development screen")
    parser.add_argument("--log", type=Path, required=True)
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--jobs", type=int, default=1)
    parser.add_argument("--limit", type=int)
    parser.add_argument("--live-dir", type=Path)
    parser.add_argument("--allow-dirty", action="store_true")
    args = parser.parse_args(argv)
    try:
        plan = design(args)
    except (ValueError, OSError) as error:
        parser.error(str(error))

    def say(text):
        print("DEVELOPMENT " + text, file=sys.stderr, flush=True)

    try:
        fingerprint = confirm.verify(plan, args.cache, args.books, args.allow_dirty)
        summary = confirm.run(plan, fingerprint, args.log, args.work, args.cache, args.books, args.jobs,
                              args.limit, args.live_dir, say=say)
    except confirm.Refusal as refusal:
        print(f"REFUSED: {refusal}", file=sys.stderr)
        return 3
    others = [label for label in plan["labels"] if label != "match"]
    if "match" in plan["labels"] and not summary["remaining"]:
        say(f"summary and selection: python3 competition/screen.py summary {args.log}")
        say("one pair in full: python3 competition/paired.py " + str(args.log)
            + "".join(f" --pair {label} match" for label in others))
    return 0 if not summary["remaining"] else 4


if __name__ == "__main__":
    sys.exit(main())
