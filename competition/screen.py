"""DEVELOPMENT screening of competition policies. Not the confirmation, never evidence for promotion.

    python3 competition/screen.py run CACHE --books DIR --generator-seed G --first 0 --count 20 \\
        --policy match=match --policy ens=ensemble --policy q0=candidate \\
        --book q0:RIFFLE_CANDIDATE=q0.h4.bin --env q0:RIFFLE_LEAD_PROTECTION=0 \\
        --opponents 4 5 dev-sizes dev-click dev-toss dev-medley --log dev.ndjson --work WORK --jobs 4
    python3 competition/screen.py summary dev.ndjson [--json FILE]
    python3 competition/screen.py shortlist STAGE1_LOG [--top 4] [--json FILE]
    python3 competition/screen.py select STAGE2_LOG --stage1 STAGE1_LOG [--json FILE]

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

THE RULE IN FORCE for this campaign is riffle-dev-select/2, in two stages, as frozen in
the campaign file S6-development (SHA-256 aa76c5da054ee43b39530d3fc2a077236fc6c068fa4cfdc9f54e8189de2fde10)
before any screening match. `shortlist` and `select` apply it. Generator seed 20261231.
  The matrix: 14 policies (match; match, ensemble, candidate and candidate-priced without
    lead protection; ensemble, candidate and candidate-priced at the exact fallback and at
    translation bounds 150 and 400), one book for the candidate modes, opponents 4, 5 and
    the four scripted ones, 1,000 hands a match. FROZEN below holds it.
  Stage 1: development seeds 0..19. Among the non-incumbent policies that satisfy (a) and
    (b) on stage-1 data, rank by match-score gain over the incumbent pooled over the public
    opponents, unrounded; ties by the pooled public chip-rate difference, then by the
    simplicity order of rule 1. The first four advance to stage 2; fewer than four
    qualifying means all that qualify advance. Stage-1 results select nothing else.
    `shortlist` prints that ranking and the `run` command for stage 2.
  Stage 2: development seeds 20..59, the incumbent and the shortlist, same books and
    switches, same opponents. A policy is eligible when all of these hold:
    a. at least nine in ten of the planned seeds are usable for the policy and the
       incumbent: every match of both on that seed, against every opponent and from both
       seats, in the log once, on matched deals, with a chip result;
    b. none of the policy's matches in stage 1 or stage 2 records a failure of the policy:
       timeout, illegal action, crash, hidden-state violation or inactive policy;
    c. its chip-rate difference to the incumbent pooled over the public opponents, as a
       point estimate, is at least -3 bb/100;
    d. against no single opponent, public or scripted, is its match score more than 10
       points below the incumbent's.
    (a), (c), (d) and the ranking read the stage-2 log only; (b) reads both logs.
    Ranking as in stage 1. The first eligible policy is selected if its gain is above
    zero. Otherwise none is selected, the incumbent stays, no confirmation is run and the
    section 6 row is recorded as: no candidate, default retained.
  `select` refuses, deciding nothing, when stage 2's policies are not exactly the
  incumbent plus the stage-1 shortlist with identical books and switches, when either
  log has a planned match without a row, when the seeds of either log are not those
  development seeds of the generator seed, or when the two logs differ in opponents,
  hands per match or book digests. Both commands refuse a stage-1 log that is not the
  frozen matrix or whose seeds are not the frozen ones, or that lacks a planned match.
  A refusal prints REFUSED and the reasons on standard error and exits with status 3.
  --other-matrix drops the matrix check alone and heads the output NOT THE FROZEN RULE.

Rule riffle-dev-select/1 below is NOT in force. `summary` still applies it, for reference.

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

RULE = "riffle-dev-select/1"                                # shown by `summary` for reference; not in force
RULE2 = "riffle-dev-select/2"                               # in force: `shortlist`, then `select`
# The numbers of the campaign file S6-development, frozen before any screening match.
FROZEN = dict(id="S6-development", sha256="aa76c5da054ee43b39530d3fc2a077236fc6c068fa4cfdc9f54e8189de2fde10",
              generator_seed=20261231, stage1=(0, 20), stage2=(20, 40), top=4,
              chip_floor=-3,        # (c): pooled public chip-rate difference, point estimate, at least this, bb/100
              opponent_drop=10,     # (d): no single opponent more than this many points below the incumbent
              # The stage-1 matrix: opponents, hands per match, the one book, and each policy as
              # (mode, lead protection, translation bound, whether it loads the book).
              matrix=dict(
                  opponents=("4", "5", "dev-sizes", "dev-click", "dev-toss", "dev-medley"), hands=1000,
                  book="02f58eaeca99675e58dbf54e0c4a4c8997b17c2a7f09ec7808564947b6a2b0eb",
                  policies={"match": ("match", True, 0, False), "match-nolp": ("match", False, 0, False),
                            "ens": ("ensemble", True, 0, False), "ens-t150": ("ensemble", True, 150, False),
                            "ens-t400": ("ensemble", True, 400, False), "ens-nolp": ("ensemble", False, 0, False),
                            "cand": ("candidate", True, 0, True), "cand-t150": ("candidate", True, 150, True),
                            "cand-t400": ("candidate", True, 400, True), "cand-nolp": ("candidate", False, 0, True),
                            "candp": ("candidate-priced", True, 0, True),
                            "candp-t150": ("candidate-priced", True, 150, True),
                            "candp-t400": ("candidate-priced", True, 400, True),
                            "candp-nolp": ("candidate-priced", False, 0, True)}))
OTHER_MATRIX = ("NOT THE FROZEN RULE: --other-matrix was given, so stage 1 was not checked against the frozen matrix "
                "of policies, opponents, hands and book.")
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
                rule_in_force=RULE2, selection_is_reference_only=True,
                selection=select(policies, incumbent, comparisons, opponents, final=len(have) >= planned))


IN_FORCE = (f"RULE IN FORCE: {RULE2}, in two stages (campaign file {FROZEN['id']}). Use `screen.py shortlist` on "
            f"the stage-1 log and `screen.py select` on the stage-2 log. Rule {RULE} in section 4 is shown for "
            "reference only and selects nothing.")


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
             IN_FORCE, "",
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
    lines += ["", f"## 4. Rule {RULE}, for reference only: NOT IN FORCE (DEVELOPMENT)", "", IN_FORCE, ""]
    if not choice["final"]:
        lines.append("NOT FINAL: planned matches have no row yet. The rule is applied to what is there only to "
                     "show its working.")
    lines.append("Ranking of eligible policies: " + (", ".join(
        f"{i}. {label} ({paired.show(summary['comparisons'][label]['groups']['public']['score']['mean_exact'])} points)"
        for i, label in enumerate(choice["ranking"], 1)) or "none is eligible") + ".")
    for label, reasons in choice["excluded"].items():
        lines.append(f"- {label} is not eligible: {'; '.join(reasons)}")
    if choice["selected"] and choice["final"]:
        lines.append(f"\nRule 1 would select: {choice['selected']}. Not a selection: rule 2 decides.")
    elif choice["selected"]:
        lines.append(f"\nRule 1 would select on the rows so far: {choice['selected']}. Not a selection.")
    elif not choice["final"]:
        lines.append("\nRule 1 would select nothing on the rows so far. Not a selection.")
    else:
        lines.append(f"\nRule 1 would select none: no policy eligible under it has a gain above zero. "
                     "Not a selection: rule 2 decides.")
    lines.append("\nThis is a development reading on development seeds. It supports no claim about playing strength.")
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


# ---- Rule riffle-dev-select/2: the stage-1 shortlist and the stage-2 selection ------------

class Refused(ValueError):
    """The logs are not what the frozen rule takes. Nothing is ranked or decided."""


def departures(design, matrix):
    """Ways a stage-1 design differs from the frozen matrix. Books are compared by digest, switches by effect."""
    out, policies = [], design["policies"]
    if sorted(design["opponents"]) != sorted(matrix["opponents"]):
        out.append(f"opponents {' '.join(design['opponents'])}, not {' '.join(matrix['opponents'])}")
    if design["hands"] != matrix["hands"]:
        out.append(f"{design['hands']} hands per match, not {matrix['hands']:,}")
    extra, absent = sorted(set(policies) - set(matrix["policies"])), sorted(set(matrix["policies"]) - set(policies))
    if extra:
        out.append("policies that are not frozen: " + ", ".join(extra))
    if absent:
        out.append("frozen policies that are absent: " + ", ".join(absent))
    for label, (mode, lead, bound, book) in matrix["policies"].items():
        policy = policies.get(label)
        if policy is None:
            continue
        found = (policy["mode"], *paired.strategy_of(policy).values())
        if found != (mode, lead, bound) or set(policy["env"]) - {"RIFFLE_LEAD_PROTECTION", "RIFFLE_TRANSLATE_BP"}:
            out.append(f"{label} is not the frozen policy of that name: its mode or switches differ")
        if sorted(b["sha256"] for b in policy["books"].values()) != [matrix["book"]] * book:
            out.append(f"{label} does not load " + ("exactly the frozen book" if book else "no book, as frozen"))
    return out


def stage_of(header, items, which, spec):
    """One stage's log, checked against the frozen design of that stage. Refused says why not."""
    design = header["design"]
    if which == 1 and spec.get("matrix"):
        differs = departures(design, spec["matrix"])
        if differs:
            raise Refused("stage 1 is not the frozen matrix: " + "; ".join(differs))
    first, count = spec["stage1" if which == 1 else "stage2"]
    wanted = seed_lists.development(spec["generator_seed"], count, first)
    if design["seeds"] != wanted:
        raise Refused(f"stage {which}: the log's seeds are not development seeds {first}..{first + count - 1} of "
                      f"generator seed {spec['generator_seed']}")
    policies, opponents = design["policies"], design["opponents"]
    try:
        incumbent = incumbent_of(policies)
    except ValueError as error:
        raise Refused(f"stage {which}: {error}") from None
    rows = [row for _, row in items if isinstance(row, dict) and row.get("type") == "match"]
    have = {(row.get("mode"), row.get("opponent"), row.get("seed"), row.get("seat")) for row in rows}
    planned = {(label, o, s, t) for label in policies for o in opponents for s in wanted for t in (0, 1)}
    if planned - have:
        raise Refused(f"stage {which}: {len(planned - have):,} of {len(planned):,} planned matches have no row")
    fingerprint = header.get("fingerprint") if isinstance(header.get("fingerprint"), dict) else {}
    return dict(which=which, design=design, policies=policies, opponents=opponents, seeds=wanted, incumbent=incumbent,
                public=[o for o in opponents if not local.is_local(o)], hands=design["hands"], planned=len(planned),
                rows=len(rows), fingerprint=fingerprint, code=fingerprint.get("code"),
                kernel=(fingerprint.get("kernel") or {}).get("sha256"))


def measured(items, label, view, draws, seed, each=False):
    """One policy against the incumbent on the seeds usable for both, by the frozen definition:
    every match of both on the seed, against every opponent and from both seats, in the log once,
    on matched deals, with a chip result."""
    incumbent, opponents, seeds = view["incumbent"], view["opponents"], view["seeds"]
    book = paired.audit(items, label, incumbent, opponents, seeds)
    matches = book["matches"]
    usable = [s for s in book["clean"]
              if all(type(matches[mode, o, s, t]["chips"]) is int
                     for mode in (label, incumbent) for o in opponents for t in (0, 1))]
    groups = {}
    if len(usable) >= 2:
        named = [("public", view["public"])] + [(o, [o]) for o in opponents] * each
        groups = {name: paired.compare(matches, label, incumbent, group, usable, draws, seed, legacy=False)
                  for name, group in named if group}
    return dict(usable=len(usable), seeds=len(seeds), enough=len(usable) >= USABLE * len(seeds),
                issues=len(book["issues"]), failures=book["failures"][label], groups=groups,
                other_failures=sum(len(found) for who, found in book["failures"].items() if who != label))


def kinds(failures):
    return ", ".join(f"{n} {kind}" for kind, n in sorted(Counter(kind for kind, _ in failures).items()))


def order(policies, comparisons, labels):
    """Rank by pooled public match-score gain, then pooled public chip-rate difference, then simplicity."""
    def key(label):
        pooled = comparisons[label]["groups"]["public"]
        return (-pooled["score"]["mean_exact"], -pooled["chips"]["mean_exact"], simplicity(label, policies[label]))
    return sorted(labels, key=key)


def figures(result):
    """The pooled public numbers of one comparison, or None where they cannot be computed."""
    pooled = result["groups"].get("public")
    return dict(gain=pooled and pooled["score"]["mean_exact"], gain_interval=pooled and (
                    pooled["score"]["low"], pooled["score"]["high"]),
                chips=pooled and pooled["chips"]["mean_exact"], chips_interval=pooled and (
                    pooled["chips"]["low"], pooled["chips"]["high"]),
                usable=result["usable"], seeds=result["seeds"], failures=kinds(result["failures"]) or None,
                failure_count=len(result["failures"]), other_failure_rows=result["other_failures"])


def shortlist(header, items, spec=FROZEN, top=None, draws=paired.DRAWS, seed=paired.SEED):
    """The stage-1 shortlist of the frozen file: conditions (a) and (b), ranked, the first `top`."""
    top = spec["top"] if top is None else top
    view = stage_of(header, items, 1, spec)
    policies, incumbent = view["policies"], view["incumbent"]
    comparisons = {label: measured(items, label, view, draws, seed) for label in policies if label != incumbent}
    table, excluded = {}, {}
    for label, result in comparisons.items():
        reasons = []
        if not result["enough"]:
            reasons.append(f"a: {result['usable']} of {result['seeds']} seeds usable, fewer than nine in ten")
        if result["failures"]:
            reasons.append("b: " + kinds(result["failures"]))
        if not reasons and "public" not in result["groups"]:
            reasons.append("no public opponent to rank on")
        table[label] = figures(result)
        if reasons:
            excluded[label] = reasons
    ranking = order(policies, comparisons, [label for label in comparisons if label not in excluded])
    chosen = ranking[:top]
    return dict(stage="development", rule=f"{spec['id']} stage-1 shortlist", frozen=spec["sha256"], top=top,
                frozen_top=spec["top"], frozen_matrix=bool(spec.get("matrix")), incumbent=incumbent, name=view["design"]["name"],
                design_sha256=header["plan"]["sha256"], code=view["code"], kernel=view["kernel"],
                seeds=len(view["seeds"]), planned=view["planned"], public=view["public"], opponents=view["opponents"],
                policies=policies, table=table, ranking=ranking, excluded=excluded, shortlisted=chosen,
                bootstrap=dict(draws=draws, seed=seed),
                command=stage2_command(view["design"], incumbent, chosen, spec) if chosen else None)


def stage2_command(design, incumbent, chosen, spec):
    """The screen.py run command for stage 2. CACHE, BOOKS, STAGE2_LOG and WORK are for the caller to fill in."""
    first, count = spec["stage2"]
    out = ["python3", "competition/screen.py", "run", "CACHE", "--books", "BOOKS",
           "--generator-seed", str(spec["generator_seed"]), "--first", str(first), "--count", str(count),
           "--hands", str(design["hands"])]
    for label in [incumbent, *chosen]:
        policy = design["policies"][label]
        out += ["--policy", f"{label}={policy['mode']}"]
        for variable, book in sorted(policy["books"].items()):
            out += ["--book", f"{label}:{variable}={book['file']}"]
        for name, value in sorted(policy["env"].items()):
            out += ["--env", f"{label}:{name}={value}"]
    return out + ["--opponents", *design["opponents"], "--name", "development stage 2", "--log", "STAGE2_LOG",
                  "--work", "WORK"]


def describe(policy):
    switches = paired.strategy_of(policy)
    books = ", ".join(f"{b['file']} {b['sha256'][:12]}" for b in policy["books"].values()) or "-"
    return (f"{policy['mode']} | {books} | {'on' if switches['lead_protection'] else 'off'} | "
            f"{switches['translate_bp']}")


def span(mean, ends, digits=2):
    if mean is None:
        return "n/a"
    return f"{paired.show(mean, digits)} [{paired.show(ends[0], 1)}, {paired.show(ends[1], 1)}]"


def render_shortlist(result):
    code = result["code"] or {}
    lines = [f"# DEVELOPMENT stage-1 shortlist of \"{result['name']}\": not a confirmation, not evidence for promotion",
             "", f"Frozen rule: {result['rule']} (SHA-256 {result['frozen'][:16]}). Design {result['design_sha256'][:16]}, "
             f"code {str(code.get('revision'))[:12]}, kernel {str(result['kernel'])[:12]}. {result['seeds']} development "
             f"seeds, {result['planned']:,} planned matches, every one with a row.",
             f"Incumbent {result['incumbent']}. Gain is match score in percentage points and chip difference is bb/100, "
             f"both against the incumbent on identical deals, pooled over the public opponents "
             f"{' and '.join(result['public'])}, with 95% intervals over whole seeds "
             f"({result['bootstrap']['draws']:,} draws). Ranking uses the unrounded point estimates.", ""]
    if result["top"] != result["frozen_top"]:
        lines += [f"NOT THE FROZEN RULE: --top {result['top']} was given. The frozen shortlist takes the first "
                  f"{result['frozen_top']}, and `select` will refuse any other.", ""]
    if not result["frozen_matrix"]:
        lines += [OTHER_MATRIX, ""]
    lines += ["| Rank | Policy | Mode | Book | Lead protection | Translation bp | Usable seeds | Own failures | "
              "Public score gain | Public chip difference | Stage 2 |", "|---:|---|---|---|---|---:|---:|---|---:|---:|---|"]

    def row(rank, label, verdict):
        f = result["table"][label]
        return (f"| {rank} | {label} | {describe(result['policies'][label])} | {f['usable']}/{f['seeds']} | "
                f"{f['failures'] or 'none'} | {span(f['gain'], f['gain_interval'])} | "
                f"{span(f['chips'], f['chips_interval'])} | {verdict} |")

    for rank, label in enumerate(result["ranking"], 1):
        lines.append(row(rank, label, "SHORTLISTED" if label in result["shortlisted"] else "no"))
    for label, reasons in result["excluded"].items():
        lines.append(row("-", label, "no: fails " + "; ".join(reasons)))
    lines += ["", f"Shortlisted for stage 2 ({len(result['shortlisted'])}): "
              + (", ".join(result["shortlisted"]) or "none") + "."]
    if result["command"]:
        lines += ["", "Stage 2 (fill in CACHE, BOOKS, STAGE2_LOG and WORK; the name is free; add --jobs and --live-dir "
                  "as for stage 1, they are not part of the design):", "", "    " + shell(result["command"])]
    else:
        lines += ["", "No policy satisfies (a) and (b), so there is no stage 2 and nothing to select: the incumbent "
                  f"{result['incumbent']} stays, no confirmation is run and the section 6 row is recorded as: "
                  "no candidate, default retained."]
    lines += ["", "Stage-1 results select nothing else. This is a development reading and supports no claim about "
              "playing strength."]
    return "\n".join(lines)


def shell(command):
    import shlex
    return " ".join(shlex.quote(word) for word in command)


def select2(stage1, stage2, spec=FROZEN, draws=paired.DRAWS, seed=paired.SEED):
    """Rule riffle-dev-select/2 on a stage-2 log and the stage-1 log behind it. Refused when they do not fit."""
    (header1, items1), (header2, items2) = stage1, stage2
    one, two = stage_of(header1, items1, 1, spec), stage_of(header2, items2, 2, spec)
    short = shortlist(header1, items1, spec, spec["top"], draws, seed)
    incumbent, chosen = one["incumbent"], short["shortlisted"]
    wrong = []
    if two["opponents"] != one["opponents"]:
        wrong.append(f"the opponents differ: {' '.join(one['opponents'])} in stage 1, {' '.join(two['opponents'])} "
                     "in stage 2")
    if two["hands"] != one["hands"]:
        wrong.append(f"the hands per match differ: {one['hands']} in stage 1, {two['hands']} in stage 2")
    for part, what in (("opponents", "scripted opponent digests"), ("shipped", "digests of the shipped books")):
        if (one["fingerprint"].get(part) or {}) != (two["fingerprint"].get(part) or {}):
            wrong.append(f"the {what} differ between the two logs")
    extra = sorted(set(two["policies"]) - {incumbent, *chosen})
    absent = sorted({incumbent, *chosen} - set(two["policies"]))
    if extra or absent:
        wrong.append("stage 2's policies are not the incumbent plus the stage-1 shortlist ("
                     + ", ".join([incumbent, *chosen]) + ")" + (": not shortlisted " + ", ".join(extra)) * bool(extra)
                     + (": absent " + ", ".join(absent)) * bool(absent))
    for label in two["policies"]:
        if label not in one["policies"]:
            continue
        old, new = one["policies"][label], two["policies"][label]
        if {v: b["sha256"] for v, b in old["books"].items()} != {v: b["sha256"] for v, b in new["books"].items()} \
                or (one["fingerprint"].get("books") or {}).get(label) != (two["fingerprint"].get("books") or {}).get(label):
            wrong.append(f"the book digests of {label} differ between the two logs")
        elif old != new:
            wrong.append(f"{label} is not the stage-1 policy of that name: its mode, books or switches differ")
    if wrong:
        raise Refused("; ".join(wrong))
    table, comparisons, eligible = {}, {}, []
    for label in two["policies"]:
        if label == incumbent:
            continue
        result = comparisons[label] = measured(items2, label, two, draws, seed, each=True)
        earlier = paired.audit(items1, label, incumbent, one["opponents"], one["seeds"])["failures"][label]
        groups = result["groups"]
        chips = groups["public"]["chips"]["mean_exact"] if "public" in groups else None
        each = {o: groups[o]["score"]["mean_exact"] if o in groups else None for o in two["opponents"]}
        worst = min((o for o in each if each[o] is not None), key=lambda o: each[o], default=None)
        conditions = dict(
            a=dict(holds=result["enough"], text=f"{result['usable']} of {result['seeds']} seeds usable"),
            b=dict(holds=not earlier and not result["failures"],
                   text=f"stage 1: {kinds(earlier) or 'none'}; stage 2: {kinds(result['failures']) or 'none'}"),
            c=dict(holds=chips is not None and chips >= spec["chip_floor"],
                   text="not computable" if chips is None else f"{paired.show(chips)} bb/100"),
            d=dict(holds=None not in each.values() and all(v >= -spec["opponent_drop"] for v in each.values()),
                   text="not computable" if worst is None else f"lowest {paired.show(each[worst])} against {worst}"))
        table[label] = dict(figures(result), stage1_failures=kinds(earlier) or None, by_opponent=each,
                            conditions=conditions, eligible=all(c["holds"] for c in conditions.values()))
        if table[label]["eligible"]:
            eligible.append(label)
    ranking = order(two["policies"], comparisons, eligible)
    best = ranking[0] if ranking else None
    selected = best if best and table[best]["gain"] > 0 else None
    return dict(stage="development", rule=RULE2, frozen_id=spec["id"], frozen=spec["sha256"],
                frozen_matrix=bool(spec.get("matrix")), incumbent=incumbent,
                stage1=dict(name=one["design"]["name"], design_sha256=header1["plan"]["sha256"], code=one["code"],
                            kernel=one["kernel"], seeds=len(one["seeds"]), planned=one["planned"],
                            shortlisted=chosen),
                stage2=dict(name=two["design"]["name"], design_sha256=header2["plan"]["sha256"], code=two["code"],
                            kernel=two["kernel"], seeds=len(two["seeds"]), planned=two["planned"]),
                same_code=one["code"] == two["code"] and one["kernel"] == two["kernel"],
                public=two["public"], opponents=two["opponents"], policies=two["policies"], table=table,
                limits=dict(usable=USABLE, chip_floor=spec["chip_floor"], opponent_drop=spec["opponent_drop"]),
                bootstrap=dict(draws=draws, seed=seed), ranking=ranking,
                excluded={label: [k for k, c in row["conditions"].items() if not c["holds"]]
                          for label, row in table.items() if not row["eligible"]},
                selected=selected,
                decision=(f"selected for confirmation: {selected}" if selected else
                          "none selected: the incumbent stays, no confirmation is run and the section 6 row is "
                          "recorded as: no candidate, default retained"))


def render_select(result):
    one, two, opponents = result["stage1"], result["stage2"], result["opponents"]
    limits = result["limits"]
    lines = [f"# DEVELOPMENT selection by rule {result['rule']}: not a confirmation, not evidence for promotion", "",
             f"Frozen in {result['frozen_id']} (SHA-256 {result['frozen'][:16]}). Incumbent {result['incumbent']}.",
             f"Stage 1 \"{one['name']}\": design {one['design_sha256'][:16]}, code {str((one['code'] or {}).get('revision'))[:12]}, "
             f"kernel {str(one['kernel'])[:12]}, {one['seeds']} seeds, {one['planned']:,} matches, every one with a row. "
             f"Shortlist: {', '.join(one['shortlisted'])}.",
             f"Stage 2 \"{two['name']}\": design {two['design_sha256'][:16]}, code {str((two['code'] or {}).get('revision'))[:12]}, "
             f"kernel {str(two['kernel'])[:12]}, {two['seeds']} seeds, {two['planned']:,} matches, every one with a row."]
    if not result["frozen_matrix"]:
        lines.append(OTHER_MATRIX)
    if not result["same_code"]:
        lines.append("NOTE: the two stages record different code revisions or kernels. The frozen file allows a later "
                     "commit only if the player, engine23 and book-loading files are byte-identical; check that.")
    lines += ["", "Conditions (a), (c), (d) and the ranking read stage 2 only; (b) reads both stages. Gain is match score "
              "in percentage points and chips are bb/100, against the incumbent on identical deals, pooled over the "
              f"public opponents {' and '.join(result['public'])}; intervals are 95% over whole seeds "
              f"({result['bootstrap']['draws']:,} draws) and decide nothing.", "",
              f"| Policy | Mode | Book | Lead protection | Translation bp | (a) usable seeds, at least "
              f"{-(-limits['usable'].numerator * two['seeds'] // limits['usable'].denominator)} | (b) own failures | (c) public chip difference, "
              f"at least {limits['chip_floor']} | (d) lowest score difference, at least -{limits['opponent_drop']} | "
              "Eligible | Public score gain | Rank |", "|---|---|---|---|---:|---|---|---|---|---|---:|---:|"]

    def mark(condition):
        return f"{condition['text']}: {'holds' if condition['holds'] else 'FAILS'}"

    for label, row in result["table"].items():
        c = row["conditions"]
        rank = result["ranking"].index(label) + 1 if label in result["ranking"] else "-"
        lines.append(f"| {label} | {describe(result['policies'][label])} | {mark(c['a'])} | {mark(c['b'])} | "
                     f"{mark(c['c'])} | {mark(c['d'])} | {'yes' if row['eligible'] else 'NO'} | "
                     f"{span(row['gain'], row['gain_interval'])} | {rank} |")
    lines += ["", "Match-score difference to the incumbent against each opponent, percentage points, and the pooled "
              "public chip difference with its interval:", "",
              "| Policy | " + " | ".join(f"vs {o}" for o in opponents) + " | Public chip difference |",
              "|---|" + "---:|" * (len(opponents) + 1)]
    for label, row in result["table"].items():
        each = " | ".join("n/a" if row["by_opponent"][o] is None else paired.show(row["by_opponent"][o]) for o in opponents)
        lines.append(f"| {label} | {each} | {span(row['chips'], row['chips_interval'])} |")
    lines += ["", "Ranking of eligible policies: " + (", ".join(
        f"{i}. {label} ({paired.show(result['table'][label]['gain'])} points)"
        for i, label in enumerate(result["ranking"], 1)) or "none is eligible") + "."]
    for label, failed in result["excluded"].items():
        lines.append(f"- {label} is not eligible: fails " + ", ".join(f"({k})" for k in failed))
    if result["selected"]:
        lines += ["", f"DECISION: selected for confirmation: {result['selected']}."]
    else:
        why = "no policy is eligible" if not result["ranking"] else "no eligible policy has a gain above zero"
        lines += ["", f"DECISION: none selected ({why}). The incumbent {result['incumbent']} stays, no confirmation is "
                  "run and the section 6 row is recorded as: no candidate, default retained."]
    lines += ["", "This is a development reading on development seeds. It decides which single bot, if any, gets the "
              "one confirmation and supports no claim about playing strength."]
    return "\n".join(lines)


def rule2_main(command, argv):
    parser = argparse.ArgumentParser(prog=f"screen.py {command}", description=(
        "Print the stage-1 shortlist of the frozen development rule and the stage-2 command." if command == "shortlist"
        else f"Apply rule {RULE2} to a stage-2 log and the stage-1 log behind it."))
    parser.add_argument("log", type=Path, help="the stage-1 log" if command == "shortlist" else "the stage-2 log")
    if command == "shortlist":
        parser.add_argument("--top", type=int, default=FROZEN["top"], help="how many advance; the frozen rule says 4")
    else:
        parser.add_argument("--stage1", type=Path, required=True, help="the stage-1 log")
    parser.add_argument("--json", type=Path, help="also write the unrounded results here")
    parser.add_argument("--other-matrix", action="store_true",
                        help="do not require stage 1 to be the frozen matrix; the output then says it is not the frozen rule")
    args = parser.parse_args(argv)
    if command == "shortlist" and args.top < 1:
        parser.error("--top is at least 1")
    spec = dict(FROZEN, matrix=None) if args.other_matrix else FROZEN
    try:
        if command == "shortlist":
            result = shortlist(*load(args.log), spec=spec, top=args.top)
            text = render_shortlist(result)
        else:
            result = select2(load(args.stage1), load(args.log), spec=spec)
            text = render_select(result)
    except Refused as refusal:
        print(f"REFUSED: {refusal}", file=sys.stderr)
        return 3
    except (ValueError, OSError) as error:
        parser.error(str(error))
    print(text)
    if args.json:
        args.json.write_text(json.dumps(plain(result), indent=1) + "\n")
    return 0


def main(argv=None):
    argv = sys.argv[1:] if argv is None else list(argv)
    if argv[:1] == ["summary"]:
        return summary_main(argv[1:])
    if argv[:1] in (["shortlist"], ["select"]):
        return rule2_main(argv[0], argv[1:])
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
