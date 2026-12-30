"""Reconstruct both paired scorecards using only the Python standard library."""
from itertools import product
import json
import math
from pathlib import Path
import sys

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from report import summarize


def verify(path):
    rows = [json.loads(line) for line in Path(path).read_text().splitlines()]
    keys = set(product(range(22101,22105), ('4','5'), ('match','reply','line','horizon','blend'), (0,1)))
    digests = {}
    for r in rows:
        key = tuple(r[f] for f in ('seed','opponent','mode','seat'))
        keys.remove(key)
        assert len(bytes.fromhex(r['deals'])) == 32
        assert digests.setdefault(r['seed'],r['deals']) == r['deals']
        assert r['hands'] == 1000 == sum(entry['hands'] for entry in r['half_stack'].values())
        assert r['chips'] == sum(entry['chips'] for entry in r['half_stack'].values())
        assert 0 < r['seconds'][0] < 50 and 0 < r['seconds'][1] < 40
        m = r['metrics']
        assert 0 < m['peak_kib'] < 10**9 / 1024
        assert ('belief' in m) == (r['mode'] in ('line','horizon','blend'))
        assert ('horizon' in m) == (r['mode'] in ('horizon','blend'))
        if 'belief' in m:
            b = m['belief']
            assert 0 < b['reveals'] <= r['actions'][1]['D']
            assert 0 < b['evaluations'] <= sum(r['actions'][0].values())
            assert 0 < b['likelihood_terms']
            for metric in ('line_bits','prior_bits'):
                assert math.isfinite(b[metric]) and b[metric] > 0
            observed, raw = b['observed'], r['actions'][1]
            assert observed.get('call',0) == raw.get('C',0)
            assert observed.get('fold',0) == raw.get('F',0)
            assert sum(observed.get(k,0) for k in ('small','medium','large')) == raw.get('R',0)
            # Each discard also incurs a forced protocol check by the other
            # player. It is excluded from both the model and the action audit.
            assert observed.get('check',0) == raw.get('K',0) - raw['D']
        if r['mode'] == 'blend':
            lower, upper = sorted((b['prior_bits'], b['line_bits']))
            expected = lower+1-math.log2(1+2**(lower-upper))
            assert abs(expected-b['mixture_bits']) < 1e-7
        if 'horizon' in m:
            h = m['horizon']
            assert 0 <= h['changed'] <= h['tests'] <= b['evaluations']
    assert not keys and len(set(digests.values())) == 4
    summarize(rows)
    print('Peak Riffle RSS (MiB)', round(max(r['metrics']['peak_kib'] for r in rows)/1024,2))
    for name in ('4','5'):
        for mode in ('line','horizon','blend'):
            group = [r['metrics'] for r in rows if r['opponent']==name and r['mode']==mode]
            terms = sum(b['belief']['likelihood_terms'] for b in group)
            observations = sum(sum(b['belief']['observed'].values()) for b in group)
            count = sum(b['belief']['reveals'] for b in group)
            prior, line = (sum(b['belief'][k] for b in group)/count for k in ('prior_bits','line_bits'))
            print(f'{name} {mode} | {terms} factors | {observations} actions | {count} reveals '
                  f'| prior {prior:.4f}, posterior {line:.4f}, gain {prior-line:+.4f} bits/reveal')
            if mode == 'blend':
                loss = sum(m['belief']['mixture_bits'] for m in group)
                optimum = sum(min(m['belief']['line_bits'],m['belief']['prior_bits']) for m in group)
                print(f'Blend costs {loss/count:.4f} bits per reveal. Total excess {loss-optimum:.4f} bits in {len(group)} matches.')
            if mode in ('horizon','blend'):
                tests = sum(m['horizon']['tests'] for m in group)
                changed = sum(m['horizon']['changed'] for m in group)
                print(f'{changed} changed decisions in {tests} fold/call tests.')


if __name__ == '__main__':
    verify(sys.argv[1] if len(sys.argv)>1 else Path(__file__).with_name('matches.ndjson'))
