#!/bin/bash
# Timed fresh-user check of the packaged playbook workflow.
#
#   scripts/usability-check.sh <artifact folder> <output folder>
#
# The artifact folder holds one riffle-engine-*.tgz and one riffle_engine-*.whl
# (from `npm run solver:pack` and `python3 scripts/wheel.py`). Nothing else from
# the repository is used. The check runs in a new container of the image named
# by RIFFLE_IMAGE (default riffle-campaign:1) with no network and two CPUs. The
# artifacts are mounted read-only and this script is passed on standard input,
# so the container never sees a checkout.
#
#   scripts/usability-check.sh --inside <artifact folder> <output folder>
#
# runs the same steps in the current environment instead (Node, npm, Python
# with numpy and pip must be present; it installs the wheel into that Python).
#
# Steps: install the Node package, solve and export the bundled example spot,
# check the files with the Python checker, print the rules, repeat for a spot
# written here, show that four kinds of tampered file fail, then do the same
# through the wheel. One row per step goes to <output folder>/steps.tsv:
# step, seconds, exit code, expected exit code, ok or FAIL. A step is ok when
# it ends with the expected exit code and prints the expected line. The last
# row is the total. Exit code 1 when any step is not ok or the total is above
# RIFFLE_USABILITY_LIMIT seconds (default 300).
set -u

if [ "${1:-}" != "--inside" ]; then
  [ $# -eq 2 ] || { echo "usage: $0 <artifact folder> <output folder>" >&2; exit 2; }
  art=$(cd "$1" && pwd) || exit 2
  mkdir -p "$2" && out=$(cd "$2" && pwd) || exit 2
  image=${RIFFLE_IMAGE:-riffle-campaign:1}
  { echo "host load before: $(uptime)"; } > "$out/host.txt"
  docker run --rm -i --network none --cpus 2 \
    -e RIFFLE_USABILITY_LIMIT="${RIFFLE_USABILITY_LIMIT:-300}" \
    -v "$art:/artifacts:ro" -v "$out:/out" "$image" \
    bash -c 'cat > /tmp/usability-check.sh && bash /tmp/usability-check.sh --inside /artifacts /out' < "$0"
  rc=$?
  echo "host load after: $(uptime)" >> "$out/host.txt"
  exit $rc
fi

[ $# -eq 3 ] || { echo "usage: $0 --inside <artifact folder> <output folder>" >&2; exit 2; }
art=$2
out=$3
limit=${RIFFLE_USABILITY_LIMIT:-300}
tgz=$(ls "$art"/riffle-engine-*.tgz 2>/dev/null | head -1)
whl=$(ls "$art"/riffle_engine-*.whl 2>/dev/null | head -1)
[ -f "$tgz" ] && [ -f "$whl" ] || { echo "Expected one .tgz and one .whl in $art" >&2; exit 2; }
mkdir -p "$out/logs"
tsv=$out/steps.tsv
printf 'step\tseconds\texit\texpected\tresult\n' > "$tsv"
work=$(mktemp -d "${TMPDIR:-/tmp}/riffle-fresh-XXXXXX")
cd "$work" || exit 2
failed=0

now() {
  if [ -n "${EPOCHREALTIME:-}" ]; then echo "${EPOCHREALTIME/,/.}"; else python3 -c 'import time; print("%.6f" % time.time())'; fi
}
since() { awk -v a="$1" -v b="$(now)" 'BEGIN { printf "%.2f", b - a }'; }
# step <name> <expected exit code> <expected output> <command...>
# The command must end with that exit code and, unless the pattern is empty,
# print a line that matches it. Output goes to logs/<name>.log.
step() {
  local name=$1 want=$2 pattern=$3
  shift 3
  local t0 rc result=ok
  t0=$(now)
  ( "$@" ) > "$out/logs/$name.log" 2>&1 < /dev/null
  rc=$?
  [ "$rc" = "$want" ] || result=FAIL
  [ -z "$pattern" ] || grep -Eq -- "$pattern" "$out/logs/$name.log" || result=FAIL
  [ "$result" = ok ] || failed=1
  printf '%s\t%s\t%s\t%s\t%s\n' "$name" "$(since "$t0")" "$rc" "$want" "$result" >> "$tsv"
  echo "$name: exit $rc (expected $want${pattern:+, output matching \"$pattern\"}) $result"
}
sha() { if command -v sha256sum > /dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }

start=$(now)
{
  echo "date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "system: $(uname -srm)"
  echo "cpus visible: $(getconf _NPROCESSORS_ONLN 2>/dev/null)"
  [ -r /sys/fs/cgroup/cpu.max ] && echo "cgroup cpu.max: $(cat /sys/fs/cgroup/cpu.max)"
  [ -r /proc/loadavg ] && echo "load at start: $(cat /proc/loadavg)"
  [ -r /proc/net/route ] && echo "ipv4 routes: $(awk 'NR > 1' /proc/net/route | wc -l | tr -d ' ') (0 means no network)"
  echo "node: $(node --version 2>&1)"
  echo "npm: $(npm --version 2>&1)"
  echo "python: $(python3 --version 2>&1)"
  echo "numpy: $(python3 -c 'import numpy; print(numpy.__version__)' 2>&1)"
  echo "artifacts:"
  sha "$tgz" "$whl"
} > "$out/environment.txt"

# --- Node package -----------------------------------------------------------
step node-install 0 '' npm install "$tgz"
step node-export-example 0 '^Certified: two playbooks' npx riffle-engine --certify --out example
verifier=node_modules/@riffle/engine/verify/verify.py
step node-verify-example 0 '^VERIFIED: ' python3 "$verifier" example
step node-explain-example 0 '^Seat 1: [0-9]+ rules for' npx riffle-engine --explain example
step node-recheck-example 0 '^CERTIFIED ' npx riffle-engine --check example

cat > spot.json <<'EOF'
{
  "board": "Qs Jh 6d 3c 2h",
  "pot": 60,
  "stack": 180,
  "oop": "AA, KK, QQ, JJ, AQ, KQ, QJ, QT, JT, T9s, 98s, AKs, AJs, A5s, 66, 33",
  "ip": "QQ, JJ, 66, 33, 22, AQ, KQ, QJs, JTs, KJ, AJ, T9s, 98s, 87s, AK, A4s, A5s",
  "betSizes": [[0.33, 0.75], [0.5, 1]],
  "raiseSizes": [1],
  "maxRaises": 1
}
EOF
step node-export-own-spot 0 '^Certified: two playbooks' npx riffle-engine --certify spot.json --out mine
step node-verify-own-spot 0 '^VERIFIED: ' python3 "$verifier" mine
step node-explain-own-spot 0 '^Seat 1: [0-9]+ rules for' npx riffle-engine --explain mine

# --- Tampered files must fail -------------------------------------------------
# 1. A worse strategy: every rule of seat 0 always takes its first action.
#    certificate.json is removed, so only the recomputation can catch it.
tamper_strategy() {
  cp -r example bad-strategy && rm bad-strategy/certificate.json && python3 - <<'EOF'
import json
path = "bad-strategy/book0.json"
book = json.load(open(path))
one = book["denominator"] or 1
for rule in book["rules"]:
    rule["rows"] = [[one] + [0] * (len(row) - 1) for row in rule["rows"]]
open(path, "w").write(json.dumps(book, separators=(",", ":")))
EOF
}
# 2. One unit of weight moved inside one row: still a valid file, but not the
#    bytes that were certified.
tamper_weight() {
  cp -r example bad-weight && python3 - <<'EOF'
import json
path = "bad-weight/book1.json"
book = json.load(open(path))
for rule in book["rules"]:
    for row in rule["rows"]:
        give = [a for a, v in enumerate(row) if v > 0]
        take = [a for a, v in enumerate(row) if v < book["denominator"]]
        if give and take and give[0] != take[-1]:
            row[give[0]] -= 1
            row[take[-1]] += 1
            open(path, "w").write(json.dumps(book, separators=(",", ":")))
            raise SystemExit(0)
raise SystemExit("no row to change")
EOF
}
# 3. A padded baseline: the full policy pretty-printed, which would inflate the ratio.
tamper_format() {
  cp -r example bad-format && rm bad-format/certificate.json && python3 - <<'EOF'
import json
path = "bad-format/full0.json"
text = open(path).read()
open(path, "w").write(json.dumps(json.loads(text), indent=1))
EOF
}
# 4. A different game under the same playbooks: the pot is changed.
tamper_game() {
  cp -r example bad-game && rm bad-game/certificate.json && python3 - <<'EOF'
path = "bad-game/game.json"
text = open(path).read()
assert text.count('"pot":100,') == 1
open(path, "w").write(text.replace('"pot":100,', '"pot":101,'))
EOF
}
step tamper-prepare 0 '' eval 'tamper_strategy && tamper_weight && tamper_format && tamper_game'
step tamper-strategy-python 1 '^NOT VERIFIED: .*seat 0' python3 "$verifier" bad-strategy
step tamper-strategy-engine 1 '^NOT CERTIFIED: ' npx riffle-engine --check bad-strategy
step tamper-weight-python 1 '^NOT VERIFIED: .*certificate.json names different bytes for book1.json' python3 "$verifier" bad-weight
step tamper-format-python 2 '^REFUSED: full0.json is not in canonical form' python3 "$verifier" bad-format
step tamper-format-engine 2 '^REFUSED: .*canonical form' npx riffle-engine --check bad-format
step tamper-game-python 2 '^REFUSED: .*does not match game.json' python3 "$verifier" bad-game
step tamper-game-engine 2 '^REFUSED: ' npx riffle-engine --check bad-game

# --- Wheel --------------------------------------------------------------------
step wheel-install 0 '' python3 -m pip install --no-index "$whl"
step wheel-export-example 0 '^Certified: two playbooks' python3 -m riffle_engine --certify --out wheel-example
step wheel-verify-example 0 '^VERIFIED: ' python3 -m riffle_engine.verify wheel-example
step wheel-explain-example 0 '^Seat 1: [0-9]+ rules for' python3 -m riffle_engine --explain wheel-example
step wheel-tamper-strategy 1 '^NOT VERIFIED: .*seat 0' python3 -m riffle_engine.verify bad-strategy
step wheel-api 0 '^ratio ' python3 -c '
import riffle_engine as r
record = r.certify(folder="wheel-api")
assert record["status"] == "verified" and record["countedRatio"] > 1, record["status"]
assert r.verify_files("wheel-api")["exit"] == 0
assert r.check("wheel-api")["certified"] is True
assert "Rule 1" in r.explain("wheel-api")
print("ratio", record["countedRatio"])
'
# The two routes run the same engine, so they should write the same five files.
same_files() {
  for name in game full0 full1 book0 book1; do cmp "example/$name.json" "wheel-example/$name.json" || return 1; done
}
step routes-agree 0 '' same_files

total=$(since "$start")
result=ok
awk -v t="$total" -v l="$limit" 'BEGIN { exit !(t <= l) }' || { result=FAIL; failed=1; }
printf 'total\t%s\t-\tat most %s s\t%s\n' "$total" "$limit" "$result" >> "$tsv"
[ -r /proc/loadavg ] && echo "load at end: $(cat /proc/loadavg)" >> "$out/environment.txt"
# Keep what the user would have seen and the files that were checked.
for dir in example mine wheel-example; do
  mkdir -p "$out/files/$dir" && cp "$dir"/*.json "$out/files/$dir/" 2>/dev/null
done
echo
cat "$tsv"
if [ "$failed" = 0 ]; then echo "PASS: fresh-user path finished in $total s (limit $limit s)."; else echo "FAIL: see $tsv and $out/logs."; fi
exit "$failed"
