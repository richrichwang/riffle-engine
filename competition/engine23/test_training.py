"""Test the real training, serialization, lineage, promotion, and paired-evaluation binaries."""
import hashlib
import json
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile

bin_dir = Path(sys.argv[1]).resolve()
HERE = Path(__file__).resolve().parent
# Regret rule, cell precision, trainer, packer. `make all long plain` builds them.
VARIANTS = (('floored', 'compact', 'train', 'pack'), ('signed', 'compact', 'train-plain', 'pack'),
            ('floored', 'double', 'train-long', 'pack-long'),
            ('signed', 'double', 'train-long-plain', 'pack-long'))
RULES, PRECISIONS = ('floored', 'signed'), ('compact', 'double')
# The pooled 3,221,225,472-deal predecessor that legacy.py writes from train22/trained.rfl.
POOLED = '5513757c0c8332690da9dce259ea745de342d0b0e72dac7547a7c1e3ec2fe9dd'


def run(tool, *args, fail=False):
    """Last JSON line of a tool. `fail` is True or text the refusal must contain."""
    r = subprocess.run([bin_dir / tool, *map(str, args)], text=True, capture_output=True)
    if fail:
        assert r.returncode == 1 and r.stderr.strip(), (tool, args, r)
        assert fail is True or fail in r.stderr, (tool, args, r.stderr)
        return
    assert r.returncode == 0, (tool, args, r.stderr)
    return [json.loads(line) for line in r.stdout.splitlines()][-1]


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def layout(path):
    """Parse a checkpoint here, without the engine, from the layout in lineage.hpp."""
    b = path.read_bytes()
    meta = struct.unpack_from('<12Q', b)
    assert meta[0] == 0x3332454c46464952
    out = dict(version=meta[1], settings=meta[2:], rule=None, declared=None, segments=[])
    start = 96
    if meta[1] == 2310:
        magic, out['rule'], out['precision'], out['declared'], count = struct.unpack_from('<5Q', b, 96)
        assert magic == 0x564f525046464952
        out['segments'] = [struct.unpack_from('<6Q32s48s', b, 136+128*i) for i in range(count)]
        start = 136+128*count+8
    else:
        assert meta[1] in (2301, 2303)
        out['precision'] = int(meta[1] == 2303)
    size = meta[7]*(128 if out['precision'] else 64)
    assert len(b) == start+size+8
    out['cells'] = hashlib.sha256(b[start:start+size]).hexdigest()
    return out


def state(path):
    """All that learning reads or writes: settings, counters and every cell. Not the lineage."""
    x = layout(path)
    return x['settings'], x['precision'], x['cells']


def describe(path):
    """`train --describe`, checked field by field against the bytes."""
    d, x = run('train', '--describe', path), layout(path)
    assert d['sha256'] == digest(path) and d['version'] == x['version']
    assert (d['seed'], d['hands'], d['resolution'], d['cluster'], d['population'], d['rows']) == x['settings'][:6]
    assert d['precision'] == PRECISIONS[x['precision']] and len(d['history']) == len(x['segments'])
    if x['version'] != 2310:
        assert d['rule'] == 'unrecorded' and d['ruleSource'] == 'none'
        return d
    assert d['rule'] == RULES[x['rule']] and d['ruleSource'] == ('trainer', 'declared')[x['declared']]
    for seg, (first, last, threads, ranks, kind, precision, parent, revision) in zip(d['history'], x['segments']):
        assert (seg['first'], seg['last'], seg['threads'], seg['ranks']) == (first, last, threads, ranks)
        assert seg['kind'] == ('async', 'adopted', 'sync')[kind] and seg['precision'] == PRECISIONS[precision]
        assert seg['parent'] == (parent.hex() if any(parent) else None)
        assert seg['revision'] == revision.rstrip(b'\0').decode()
    return d


def spans(d):
    return [(s['first'], s['last'], s['threads'], s['kind'], s['precision'], s['parent']) for s in d['history']]


def restart(d, args, rule, precision, trainer, packer):
    """One worker: three processes reproduce one process, and the file records how it was made."""
    part, whole, a, b = (d/f'{trainer}.{name}' for name in ('part', 'whole', 'a.bin', 'b.bin'))
    first = run(trainer, *args, '--out', part, '--hands', 2048)
    assert 0 < first['populationDeals'] < 2048 and first['live'] > 0
    assert (first['rule'], first['precision'], first['threads'], first['segments']) == (rule, precision, 1, 1)
    run(trainer, '--resume', part, '--out', part, '--hands', 4096, '--cluster', 1, fail='resume preserves')
    stages = [digest(part)]
    for target in (3072, 4096):
        assert run(trainer, '--resume', part, '--out', part, '--hands', target)['start'] == target-1024
        stages.append(digest(part))
    run(trainer, *args, '--out', whole, '--hands', 4096)
    assert state(part) == state(whole)
    one, three = describe(whole), describe(part)
    assert one['state'] == three['state'] and one['sha256'] != three['sha256']
    for seen in (one, three):
        assert (seen['rule'], seen['ruleSource'], seen['precision']) == (rule, 'trainer', precision)
    assert spans(one) == [(0, 4096, 1, 'async', precision, None)]
    assert spans(three) == [(0, 2048, 1, 'async', precision, None),
                            (2048, 3072, 1, 'async', precision, stages[0]),
                            (3072, 4096, 1, 'async', precision, stages[1])]
    revisions = {s['revision'] for s in one['history']+three['history']}
    assert revisions == {first['revision']} and first['revision']
    x, y = run(packer, part, a), run(packer, whole, b)
    assert x['served'] > 0 and digest(a) == digest(b) == x['policy'] == y['policy']
    assert (x['checkpoint'], x['segments'], y['checkpoint'], y['segments']) == (stages[2], 3, digest(whole), 1)
    assert (x['rule'], x['ruleSource'], x['precision']) == (rule, 'trainer', precision)
    a.unlink()
    b.unlink()
    return part, whole


def rules_and_precisions(d, made):
    """A resume never changes the regret rule, and changes precision only when told to."""
    for rule, precision, trainer, _ in VARIANTS:
        other = RULES[rule == 'floored']
        refused = made[other, precision][1]
        before = digest(refused)
        run(trainer, '--resume', refused, '--out', d/'bad', '--hands', 5000, fail=f'holds {other} regrets')
        run(trainer, '--resume', refused, '--out', refused, '--hands', 5000, fail=f'holds {other} regrets')
        assert digest(refused) == before and not (d/'bad').exists()
        compact, double = made[rule, 'compact'][1], made[rule, 'double'][1]
        if precision == 'compact':
            run(trainer, '--resume', double, '--out', d/'bad', '--hands', 5000, fail='double precision')
            run(trainer, '--resume', compact, '--out', d/'bad', '--hands', 5000,
                '--from-precision', 'compact', fail='--from-precision')
            continue
        run(trainer, '--resume', compact, '--out', d/'bad', '--hands', 5000, fail='--from-precision compact')
        run(trainer, '--resume', double, '--out', d/'bad', '--hands', 5000,
            '--from-precision', 'compact', fail='--from-precision')
        run(trainer, '--resume', compact, '--out', d/'bad', '--hands', 5000, '--from-precision', 'double', fail=True)
        run(trainer, '--resume', made[other, 'compact'][1], '--out', d/'bad', '--hands', 5000,
            '--from-precision', 'compact', fail=f'holds {other} regrets')
        run(trainer, '--seed', 2500, '--out', d/'bad', '--hands', 5000, '--from-precision', 'compact', fail=True)
        assert not (d/'bad').exists()
        # Stated, the widening works, is repeatable and stays on record.
        wide, again, moved = d/'wide', d/'again', d/'moved'
        run(trainer, '--resume', compact, '--out', wide, '--hands', 5000, '--from-precision', 'compact')
        run(trainer, '--migrate', compact, '--out', moved, '--from-precision', 'compact')
        assert state(moved)[0] == state(compact)[0] and state(moved)[1] == 1
        run(trainer, '--resume', moved, '--out', again, '--hands', 5000)
        assert state(wide) == state(again)
        seen = describe(wide)
        assert (seen['rule'], seen['ruleSource'], seen['precision']) == (rule, 'trainer', 'double')
        assert spans(seen) == [(0, 4096, 1, 'async', 'compact', None),
                               (4096, 5000, 1, 'async', 'double', digest(compact))]
        assert spans(describe(again))[1] == (4096, 5000, 1, 'async', 'double', digest(moved))
        for path in (wide, again, moved):
            path.unlink()


def migration(d, made):
    """A snapshot from before lineage is taken over only under a stated rule."""
    for rule, precision, trainer, packer in VARIANTS:
        whole = made[rule, precision][1]
        old, new, more, direct, ahead, a, b = (d/n for n in ('old', 'new', 'more', 'direct', 'ahead', 'a.bin', 'b.bin'))
        made_old = run('test_snapshot', whole, old)
        assert made_old['version'] == (2303 if precision == 'double' else 2301)
        seen = describe(old)
        assert (seen['rule'], seen['ruleSource'], seen['history'], seen['precision']) == ('unrecorded', 'none', [], precision)
        want = 'does not record its regret rule'
        run(trainer, '--resume', old, '--out', d/'bad', '--hands', 5000, fail=want)
        run(packer, old, d/'bad', fail=want)
        run(trainer, '--migrate', old, '--out', d/'bad', fail='--legacy-rule')
        run(trainer, '--migrate', old, '--out', d/'bad', '--legacy-rule', 'plain', fail='floored or signed')
        other = RULES[rule == 'floored']
        run(trainer, '--migrate', old, '--out', d/'bad', '--legacy-rule', other, fail=f'holds {other} regrets')
        run(trainer, '--resume', old, '--out', d/'bad', '--hands', 5000, '--legacy-rule', other, fail=f'holds {other} regrets')
        run(trainer, '--migrate', old, '--out', old, '--legacy-rule', rule, fail=True)
        run(trainer, '--migrate', old, '--out', d/'bad', '--legacy-rule', rule, '--hands', 5000, fail=True)
        run(trainer, '--migrate', whole, '--out', d/'bad', '--legacy-rule', rule, fail='records its regret rule')
        run(trainer, '--resume', whole, '--out', d/'bad', '--hands', 5000, '--legacy-rule', rule, fail='records its regret rule')
        run(trainer, '--seed', 2500, '--out', d/'bad', '--hands', 5000, '--legacy-rule', rule, fail=True)
        wrong = [v[2] for v in VARIANTS if v[0] == rule and v[1] != precision][0]
        run(wrong, '--migrate', old, '--out', d/'bad', '--legacy-rule', rule,
            fail='double precision' if precision == 'double' else '--from-precision compact')
        assert not (d/'bad').exists()
        # Declared, it becomes a current checkpoint holding the same cells.
        report = run(trainer, '--migrate', old, '--out', new, '--legacy-rule', rule)
        seen = describe(new)
        assert report == seen and state(new) == state(whole)
        assert (seen['rule'], seen['ruleSource'], seen['precision']) == (rule, 'declared', precision)
        assert spans(seen) == [(0, 4096, 0, 'adopted', precision, digest(old))]
        x, y = run(packer, new, a), run(packer, whole, b)
        assert digest(a) == digest(b) and (x['rule'], x['ruleSource']) == (rule, 'declared')
        # Training continues from it exactly as from the checkpoint it came from.
        run(trainer, '--resume', new, '--out', more, '--hands', 5000)
        run(trainer, '--resume', old, '--out', direct, '--hands', 5000, '--legacy-rule', rule)
        run(trainer, '--resume', whole, '--out', ahead, '--hands', 5000)
        assert state(more) == state(direct) == state(ahead)
        assert spans(describe(more)) == [(0, 4096, 0, 'adopted', precision, digest(old)),
                                         (4096, 5000, 1, 'async', precision, digest(new))]
        assert spans(describe(direct)) == [(0, 4096, 0, 'adopted', precision, digest(old)),
                                           (4096, 5000, 1, 'async', precision, digest(old))]
        assert describe(more)['ruleSource'] == describe(direct)['ruleSource'] == 'declared'
        for path in (old, new, more, direct, ahead, a, b):
            path.unlink()
    # A compact snapshot may be declared and widened in one step.
    old, new = d/'old', d/'new'
    run('test_snapshot', made['signed', 'compact'][1], old)
    run('train-long-plain', '--migrate', old, '--out', new, '--legacy-rule', 'signed', '--from-precision', 'compact')
    assert spans(describe(new)) == [(0, 4096, 0, 'adopted', 'compact', digest(old))]
    assert state(new)[1] == 1 and describe(new)['rule'] == 'signed'
    old.unlink()
    new.unlink()


def damaged_lineage(d, source):
    bad = d/'damaged'
    shutil.copy(source, bad)
    with bad.open('r+b') as f:
        f.seek(96+40+16)  # worker count of the first segment
        f.write(bytes([2]))
    assert layout(bad)['segments'][0][2] == 2
    run('train', '--describe', bad, fail='lineage')
    run('train', '--resume', bad, '--out', d/'bad', '--hands', 5000, fail='lineage')
    run('pack', bad, d/'bad', fail='lineage')
    assert not (d/'bad').exists()
    bad.unlink()


def pooled(d, policy, checkpoint):
    """The previous pooled policy has no header. Only the .old suffix selects its loader."""
    old, renamed, short, prior = d/'previous.old', d/'previous.bin', d/'short.old', d/'prior.bin'
    subprocess.run([sys.executable, HERE/'legacy.py', old], check=True)
    assert digest(old) == POOLED
    duel = run('arena', policy, old, 500, 1, 72345)
    assert duel['rival'] == 3221225472 and duel['rivalCluster'] == -1 and duel['pairs'] == 500
    assert duel['moves'][0] > 0 and duel['moves'][1] > 0
    assert duel == dict(run('arena', policy, old, 500, 1, 72345), seconds=duel['seconds'])
    shutil.copy(old, renamed)
    run('arena', policy, renamed, 500, 1, 72345, fail='invalid policy')
    short.write_bytes(old.read_bytes()[:-8])
    run('arena', policy, short, 500, 1, 72345, fail='invalid legacy input')
    run('arena', old, policy, 500, 1, 72345, fail='candidate must be a current policy')
    # Shrinking toward the pooled policy reads a checkpoint the way the packer does.
    mixed = run('transfer', checkpoint, old, 3000000, prior)
    assert mixed['hands'] == 4096 and mixed['prior'] == 3221225472 and mixed['pooled'] > 0
    assert run('arena', prior, old, 500, 1, 72345)['candidate'] == 4096
    run('test_snapshot', checkpoint, renamed)
    run('transfer', renamed, old, 3000000, prior, fail='does not record its regret rule')
    for path in (old, renamed, short, prior):
        path.unlink()


def multithread(d, args, openmp):
    """Needs a real OpenMP runtime. Scheduling-dependent, so only invariants are checked."""
    if not openmp:
        for _, _, trainer, _ in VARIANTS:
            run(trainer, *args, '--threads', 2, '--out', d/'bad', '--hands', 2048, fail='team unavailable')
        assert not (d/'bad').exists()
        return False
    for rule, precision, trainer, packer in VARIANTS:
        ck, policy = d/'team', d/'team.bin'
        single = run(trainer, *args, '--out', ck, '--hands', 32768)
        team = run(trainer, *args[:-2], '--threads', 2, '--out', ck, '--hands', 32768, '--every', 8192)
        assert team['threads'] == 2 and team['openmp'] == openmp and team['hands'] == 32768
        # Deals and guest draws depend on the hand number alone. Paths do not.
        assert team['populationDeals'] == single['populationDeals'] and team['live'] > 0
        assert team['show'] <= 32768 and team['discards'] <= 2*32768 and team['nodes'] >= 32768
        middle = digest(ck)
        more = run(trainer, '--resume', ck, '--threads', 4, '--out', ck, '--hands', 65536)
        assert more['threads'] == 4 and more['start'] == 32768
        seen = describe(ck)
        assert (seen['rule'], seen['precision']) == (rule, precision)
        assert spans(seen) == [(0, 32768, 2, 'async', precision, None),
                               (32768, 65536, 4, 'async', precision, middle)]
        last = run(trainer, '--resume', ck, '--threads', 1, '--out', ck, '--hands', 66000)
        assert last['populationDeals'] == run(trainer, *args, '--out', d/'one', '--hands', 66000)['populationDeals']
        assert [s[2] for s in spans(describe(ck))] == [2, 4, 1]
        assert run(packer, ck, policy)['served'] > 0
        tie = run('arena', policy, policy, 2000, 2, 72345)
        assert tie['wins'] == tie['losses'] == 0 and tie['bb100'] == 0
        for path in (ck, policy, d/'one'):
            path.unlink()
    return True


for mode in (0, 1, 2):
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp)
        policy, other = d/'deployed', d/'other'
        args = ['--cluster', mode, '--seed', 2500, '--resolution', 1, '--threads', 1]
        if not mode:
            for bad in (['--cluster', 3], ['--population', 100], ['--resolution', 3],
                        ['--threads', 0], ['--threads', 257], ['--hands', '-1']):
                run('train', '--out', d/'bad', '--hands', 5000, *bad, fail=True)
            assert not (d/'bad').exists()
        made = {(rule, precision): restart(d, args, rule, precision, trainer, packer)
                for rule, precision, trainer, packer in VARIANTS}
        # The two rules learn different tables from the same deals.
        for precision in PRECISIONS:
            assert state(made['floored', precision][1]) != state(made['signed', precision][1])
        ck, whole = made['floored', 'compact']
        meta = run('pack', ck, policy)
        assert meta['served'] > 0 and meta['extraLossChips'] < .12
        # The double packer reads compact cells. It writes the same policy.
        assert run('pack-long', ck, other)['precision'] == 'compact'
        assert digest(policy) == digest(other)
        assert run('pack', made['signed', 'compact'][0], other)['rule'] == 'signed'
        assert digest(policy) != digest(other)
        run('pack-long', ck, other)
        for threads in (1, 2):
            tie = run('arena', policy, other, 500, threads, 72345)
            assert tie['wins'] == tie['losses'] == 0 and tie['bb100'] == tie['se'] == 0
            assert tie['moves'][0] == tie['moves'][1] and tie['empty'][0] > 0
        if not mode:
            rules_and_precisions(d, made)
            migration(d, made)
            damaged_lineage(d, ck)
            pooled(d, policy, whole)
            threaded = multithread(d, args, run('train', *args, '--out', d/'probe', '--hands', 2048)['openmp'])
            (d/'probe').unlink()
        run('train-long', '--resume', ck, '--out', whole, '--hands', 5000, fail='--from-precision compact')
        run('train-long', '--resume', ck, '--out', whole, '--hands', 5000, '--from-precision', 'compact')
        run('train-long', '--resume', whole, '--out', whole, '--hands', 6000)
        run('pack', whole, other, fail='double precision')
        assert run('pack-long', whole, other)['hands'] == 6000
        assert run('arena', policy, other, 500, 1, 72345, 0)['se'] == 0
        for path in (ck, policy):
            with path.open('r+b') as f:
                f.seek(1200)
                before = f.read(1)
                f.seek(1200)
                f.write(bytes([before[0] ^ 1]))
        run('train', '--resume', ck, '--out', ck, '--hands', 5000, fail=True)
        run('train', '--describe', ck, fail=True)
        run('pack-long', ck, other, fail=True)
        run('arena', policy, other, 500, 1, 1000, fail=True)
print("All 3 feature modes passed restart, lineage, promotion, paired play and corruption tests"
      " in 4 builds (floored and signed regrets, compact and double cells).")
print("Rule, precision and legacy-snapshot refusals, declared migration and the .old loader passed.")
if threaded:
    print("Multithread smoke test passed with 2 and 4 workers.")
else:
    print("SKIPPED: multithread smoke test. These binaries have no OpenMP runtime, so no team of 2 ran.")
