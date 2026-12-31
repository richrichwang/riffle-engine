#!/usr/bin/env python3
"""Independent check of a folder of certified river playbooks.

  python3 -m riffle_engine.verify <folder> [--json] [--files-only]     installed wheel
  python3 verify.py <folder> [--json] [--files-only]                  copy in the Node package

The folder holds game.json, full0.json, full1.json, book0.json and book1.json.
Nothing here runs or imports the engine. The betting tree, the hand ranking,
the decoder and the best response come from third.py, the evaluator written
for the independent review of the certificate. It needs numpy and nothing else.
This file adds the reading rules a certificate assumes and the verdict:

  - every file is canonical: its bytes are the compact JSON a JavaScript
    reader would write back, with exactly the schema's keys;
  - every stored row is valid: whole weights that sum to the denominator, or,
    when the denominator is zero, weights from 0 to 1 that sum to one within 1e-12;
  - each full policy is one unrounded rule per reachable hand;
  - the five limits hold on the numbers computed here.

When certificate.json is present its SHA-256 list must name these five files
and its numbers must agree with the ones computed here within 0.00001 of pot.
--files-only skips that comparison.

Exit code 0: verified. 1: a limit fails, or the files are not the ones
certificate.json names. 2: a file is refused or cannot be read.

Rows are scored as stored (weight / denominator, or the weight itself). The
engine's certificate divides an unrounded row by its sum first. The two differ
by at most 1e-12 of a probability.
"""
import hashlib
import json
import math
import sys
from decimal import Decimal
from pathlib import Path

try:  # installed wheel: the reviewer's evaluator is packaged beside this file
    from . import third
except ImportError:
    try:  # Node package: verify/verify.py with verify/third.py next to it
        import third
    except ImportError:  # source checkout
        import importlib.util

        _path = Path(__file__).resolve().parents[2] / "research/solver/review/third.py"
        _spec = importlib.util.spec_from_file_location("riffle_review_third", _path)
        third = importlib.util.module_from_spec(_spec)
        _spec.loader.exec_module(third)

NAMES = ("game", "full0", "full1", "book0", "book1")
GAME_KEYS = ["format", "board", "pot", "stack", "betSizes", "raiseSizes", "maxRaises", "ranges"]
BOOK_KEYS = ["format", "board", "seat", "pot", "stack", "denominator", "decisions", "rules"]
ROW_SUM_WINDOW = 1e-12
AGREEMENT = 1e-5
LIMITS = dict(solved=0.0005, relative=0.01, absolute=0.001)


class Refused(Exception):
    """A file that gets no verdict."""


def js_number(value):
    """The text JavaScript writes for the double nearest to `value`."""
    try:
        x = float(value)
    except OverflowError:
        raise Refused("a number is too large")
    if math.isnan(x) or math.isinf(x):
        raise Refused("a number is not finite")
    if x == 0:
        return "0"
    sign, digits, exponent = Decimal(repr(abs(x))).as_tuple()
    digits = list(digits)
    while len(digits) > 1 and digits[-1] == 0:
        digits.pop()
        exponent += 1
    text = "".join(map(str, digits))
    k = len(text)
    n = k + exponent  # the value is 0.text x 10^n
    if k <= n <= 21:
        out = text + "0" * (n - k)
    elif 0 < n <= 21:
        out = text[:n] + "." + text[n:]
    elif -6 < n <= 0:
        out = "0." + "0" * (-n) + text
    else:
        e = n - 1
        out = text[0] + ("." + text[1:] if k > 1 else "") + "e" + ("+" if e > 0 else "-") + str(abs(e))
    return ("-" if x < 0 else "") + out


def compact(value):
    """Compact JSON as JavaScript's JSON.stringify writes it."""
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, (int, float)):
        return js_number(value)
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, list):
        return "[" + ",".join(compact(v) for v in value) + "]"
    if isinstance(value, dict):
        return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + compact(v)
                              for k, v in value.items()) + "}"
    raise Refused("unsupported value")


def _refuse_constant(name):
    raise Refused("a number is not finite")


def read_canonical(path, what):
    """Parse a file whose bytes must be the compact JSON of their own parse."""
    try:
        raw = Path(path).read_bytes()
    except OSError as error:
        raise Refused("%s cannot be read (%s)" % (what, error.strerror or error))
    try:
        text = raw.decode("utf-8")
        value = json.loads(text, parse_constant=_refuse_constant)
    except Refused as error:
        raise Refused("%s is not JSON: %s" % (what, error))
    except (UnicodeDecodeError, ValueError, RecursionError):
        raise Refused(what + " is not JSON")
    try:
        same = compact(value).encode("utf-8") == raw
    except (Refused, UnicodeEncodeError, RecursionError):
        same = False
    if not same:
        raise Refused(what + " is not in canonical form: its bytes differ from the compact "
                      "JSON of its own parse")
    return value, raw


def has_exactly(value, keys):
    return isinstance(value, dict) and sorted(value) == sorted(keys)


def is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def check_game(g):
    if not has_exactly(g, GAME_KEYS):
        raise Refused("game file keys differ from the schema")
    sizes = g["betSizes"]
    ok = (
        g["format"] == "riffle-river-game-1"
        and isinstance(g["board"], list) and len(g["board"]) == 5
        and all(isinstance(c, str) for c in g["board"])
        and is_number(g["pot"]) and g["pot"] > 0
        and is_number(g["stack"]) and g["stack"] > 0
        and isinstance(sizes, list) and len(sizes) == 2
        and all(isinstance(s, list) and all(is_number(v) and v > 0 for v in s) for s in sizes)
        and isinstance(g["raiseSizes"], list) and all(is_number(v) and v > 0 for v in g["raiseSizes"])
        and isinstance(g["maxRaises"], int) and not isinstance(g["maxRaises"], bool)
        and g["maxRaises"] >= 0
        and isinstance(g["ranges"], list) and len(g["ranges"]) == 2
        and all(isinstance(r, list) and all(
            isinstance(e, list) and len(e) == 2 and isinstance(e[0], str) and is_number(e[1])
            and e[1] >= 0 for e in r) for r in g["ranges"])
    )
    if not ok:
        raise Refused("game file is not a river game")


def check_book(b, seat, what):
    """Schema and row rules of one riffle-1 file. Returns True for a full policy."""
    if not has_exactly(b, BOOK_KEYS):
        raise Refused(what + " keys differ from the schema")
    den = b["denominator"]
    if b["format"] != "riffle-1" or b["seat"] != seat or isinstance(b["seat"], bool):
        raise Refused(what + " is not a riffle-1 file for seat %d" % seat)
    if not isinstance(den, int) or isinstance(den, bool) or den < 0:
        raise Refused(what + " has an invalid denominator")
    decisions, rules = b["decisions"], b["rules"]
    if not isinstance(decisions, list) or not isinstance(rules, list) or not rules:
        raise Refused(what + " has no decisions or no rules")
    for d in decisions:
        if not has_exactly(d, ["line", "actions"]) or not all(
                isinstance(d[k], list) and all(isinstance(s, str) for s in d[k])
                for k in ("line", "actions")):
            raise Refused(what + " has an invalid decision")
    for rule in rules:
        if not has_exactly(rule, ["hands", "rows"]):
            raise Refused(what + " rule keys differ from the schema")
        hands, rows = rule["hands"], rule["rows"]
        if (not isinstance(hands, list) or not hands or not all(isinstance(h, str) for h in hands)
                or not isinstance(rows, list) or len(rows) != len(decisions)):
            raise Refused(what + " has an incomplete rule")
        for row, d in zip(rows, decisions):
            if not isinstance(row, list) or len(row) != len(d["actions"]):
                raise Refused(what + " has a row of the wrong length")
            total = 0
            for v in row:
                if not is_number(v) or v < 0 or v > (den or 1):
                    raise Refused(what + " has invalid action weights")
                if den and not isinstance(v, int):
                    raise Refused(what + " has invalid action weights")
                total += v  # left to right, as the decoder's rule says
            if den:
                if total != den:
                    raise Refused(what + " has weights that do not sum to the denominator")
            elif not abs(total - 1) <= ROW_SUM_WINDOW:
                raise Refused(what + " has weights that do not sum to one")
    return den == 0 and all(len(rule["hands"]) == 1 for rule in rules)


def verify_folder(folder, files_only=False):
    """Check one folder. Returns a dict with `exit` (0, 1 or 2) and the numbers."""
    folder = Path(folder)
    try:
        raw = {}
        parsed = {}
        for name in NAMES:
            what = "game.json" if name == "game" else name + ".json"
            parsed[name], raw[name] = read_canonical(folder / (name + ".json"), what)
        check_game(parsed["game"])
        full_policy = {}
        for name in NAMES[1:]:
            full_policy[name] = check_book(parsed[name], int(name[-1]), name + ".json")
        for p in (0, 1):
            if not full_policy["full%d" % p]:
                raise Refused("full%d.json is not one unrounded rule per reachable hand" % p)
        for name in NAMES[1:]:
            if any(parsed[name][key] != parsed["game"][key] for key in ("board", "pot", "stack")):
                raise Refused(name + ".json does not match game.json (board, pot or stack)")
        try:
            out = third.evaluate(folder)
        except Exception as error:  # the evaluator's own checks of cards, tree, hands and coverage
            raise Refused("the evaluator refused the files: " + (
                str(error) or "a check of the cards, the betting tree or the hand lists failed"))
    except Refused as error:
        return dict(exit=2, verified=False, refused=str(error), dir=str(folder))
    pot = out["pot"]
    sha = dict(
        game=hashlib.sha256(raw["game"]).hexdigest(),
        full=[hashlib.sha256(raw["full%d" % p]).hexdigest() for p in (0, 1)],
        book=[hashlib.sha256(raw["book%d" % p]).hexdigest() for p in (0, 1)],
    )
    failed = []
    if not out["solvedOK"]:
        failed.append("the full policies are not solved to 0.05 per 100 of pot")
    if not out["pairOK"]:
        failed.append("the pair's exploitability rises by more than 0.10 per 100 of pot")
    for s in out["seats"]:
        if not s["valueOK"]:
            failed.append("seat %d keeps less than 99%% of its value against the full opponent" % s["seat"])
        if not s["floorOK"]:
            failed.append("seat %d keeps less than 99%% of its best-response floor" % s["seat"])
        if not s["absoluteOK"]:
            failed.append("seat %d's floor falls by more than 0.10 per 100 of pot" % s["seat"])
    record = None
    if not files_only and (folder / "certificate.json").exists():
        record = dict(present=True, sameFiles=False, worstDifferenceOfPot=None, agrees=False)
        try:
            theirs = json.loads((folder / "certificate.json").read_text(encoding="utf-8"))["certificate"]
            changed = [n + ".json" for n in NAMES if (
                theirs["sha256"]["game"] if n == "game" else theirs["sha256"][n[:4]][int(n[-1])]
            ) != (sha["game"] if n == "game" else sha[n[:4]][int(n[-1])])]
            record["sameFiles"] = not changed
            record["changed"] = changed
            worst = 0.0
            for p in (0, 1):
                for key in ("baseValue", "baseFloor", "value", "floor"):
                    worst = max(worst, abs(out["seats"][p][key] - theirs["seats"][p][key]))
            record["worstDifferenceOfPot"] = worst / pot
            record["agrees"] = worst <= AGREEMENT * pot
        except (ValueError, KeyError, TypeError, IndexError):
            record["unreadable"] = True
        if record.get("unreadable"):
            failed.append("certificate.json cannot be read")
        elif not record["sameFiles"]:
            failed.append("certificate.json names different bytes for " + ", ".join(record["changed"]))
        elif not record["agrees"]:
            failed.append("the numbers differ from certificate.json by more than 0.00001 of pot")
    full = [full_policy["book0"], full_policy["book1"]]
    return dict(
        exit=1 if failed else 0,
        verified=not failed,
        failed=failed,
        dir=str(folder),
        pot=pot,
        limits=LIMITS,
        fullPolicy=full,
        ratio=out["ratio"],
        bytes=out["bytes"],
        fullBytes=out["fullBytes"],
        baseExploitability=out["baseExploitability"],
        exploitability=out["exploitability"],
        increase=out["increase"],
        seats=[{k: s[k] for k in ("seat", "baseValue", "baseFloor", "value", "floor", "floorDrop",
                                  "valueOK", "floorOK", "absoluteOK", "rules", "denominator",
                                  "bytes", "fullBytes")} for s in out["seats"]],
        sha256=sha,
        certificate=record,
    )


def report(r):
    """A few lines for a person."""
    if r["exit"] == 2:
        return "REFUSED: " + r["refused"] + "."
    pot = r["pot"]
    per100 = lambda v: "%.4f" % (v / pot * 100)
    lines = []
    if r["verified"]:
        lines.append("VERIFIED: every limit holds on numbers computed here from the five files.")
        if any(r["fullPolicy"]):
            lines.append("  Note: a seat's file is the full strategy, not a shorter playbook.")
    else:
        lines.append("NOT VERIFIED: " + "; ".join(r["failed"]) + ".")
    lines.append("  size: %d bytes against %d (%.2fx)" % (r["bytes"], r["fullBytes"], r["ratio"]))
    lines.append("  exploitability per 100 of pot: full strategy %s, these files %s, rise %s (limit 0.1000)" % (
        per100(r["baseExploitability"]), per100(r["exploitability"]), per100(r["increase"])))
    for s in r["seats"]:
        lines.append("  seat %d: %d rules; against the full opponent %.4f (full %.4f); "
                     "against a best response %.4f (full %.4f, fell %.4f, may fall %.4f)" % (
                         s["seat"], s["rules"], s["value"], s["baseValue"], s["floor"],
                         s["baseFloor"], s["floorDrop"], LIMITS["absolute"] * pot))
    c = r["certificate"]
    if c and c.get("unreadable"):
        lines.append("  certificate.json: cannot be read")
    elif c:
        lines.append("  certificate.json: %s; largest difference from its numbers %.1e of pot" % (
            "names these five files (SHA-256)" if c["sameFiles"]
            else "names different bytes for " + ", ".join(c["changed"]),
            c["worstDifferenceOfPot"]))
    return "\n".join(lines)


def main(argv=None):
    args = list(sys.argv[1:] if argv is None else argv)
    as_json = "--json" in args
    files_only = "--files-only" in args
    folders = [a for a in args if not a.startswith("--")]
    if len(folders) != 1 or any(a not in ("--json", "--files-only") for a in args if a.startswith("--")):
        print("usage: verify <folder> [--json] [--files-only]", file=sys.stderr)
        return 2
    result = verify_folder(folders[0], files_only)
    print(json.dumps(result) if as_json else report(result))
    return result["exit"]


if __name__ == "__main__":
    sys.exit(main())
