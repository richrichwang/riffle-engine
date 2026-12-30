"""Run isolated seed blocks with a shared compiled kernel, using the official wire protocol."""
import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
from importlib import metadata
import json
from pathlib import Path
import shutil
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import match
import report


def block(cache, kernel, seed, modes, opponents, directory):
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        match.prepare(cache, opponents, stage=root)
        shutil.copy(kernel, root / 'equity.so')
        (root / 'measure').touch()
        sys.path.insert(0, str(root / '0'))
        try:
            import engine
            rows = []
            digest = None
            start = seed % len(modes)
            for mode in modes[start:] + modes[:start]:
                for opp in opponents:
                    for seat in (0, 1):
                        row = match.play(engine, root, opp, mode, seed, seat, True)
                        metrics = root / 'metrics.json'
                        row['metrics'] = json.loads(metrics.read_text())
                        metrics.unlink()
                        if digest and digest != row['deals']:
                            raise RuntimeError('duplicate hand sequence mismatch')
                        digest = row['deals']
                        rows.append(row)
            body = ''.join(json.dumps(row, separators=(',', ':'))+'\n' for row in rows)
            stage = directory / f'{seed}.part'
            stage.write_text(body)
            stage.replace(directory / f'{seed}.ndjson')
            return seed, len(rows)
        finally:
            sys.path.pop(0)
            for name in ('engine', 'config'):
                sys.modules.pop(name, None)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--seed', type=int, default=23400)
    parser.add_argument('--pairs', type=int, default=6)
    parser.add_argument('--jobs', type=int, default=3)
    parser.add_argument('--ids', nargs='+', choices=list('12345'), default=['4', '5'])
    parser.add_argument('--modes', nargs='+', choices=report.MODES,
                        default=['match', 'legacy', 'calibrated', 'cluster-safe', 'priced'])
    args = parser.parse_args()
    if args.jobs < 1 or args.pairs < 1 or metadata.version('pkrbot') != '1.0.4':
        parser.error('positive workers and pairs, pkrbot==1.0.4 required')
    args.directory.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory() as tmp:
        kernel = Path(tmp) / 'equity.so'
        match.build(Path(tmp), args.modes)
        with ProcessPoolExecutor(args.jobs) as pool:
            futures = [pool.submit(block, args.cache, kernel, seed, args.modes, args.ids, args.directory)
                       for seed in range(args.seed, args.seed + args.pairs)]
            for future in as_completed(futures):
                print(*future.result(), flush=True)
