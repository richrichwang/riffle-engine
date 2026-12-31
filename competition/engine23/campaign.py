"""Run resumable training in stages and evaluate each exported average against its predecessor."""
import argparse
import fcntl
import hashlib
import json
from pathlib import Path
import struct
import subprocess

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def signature(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def run(*args):
    print('Running', *args, flush=True)
    result = subprocess.run(list(map(str, args)), stdout=subprocess.PIPE, check=True, text=True)
    print(result.stdout, end='', flush=True)
    return json.loads(result.stdout.strip().splitlines()[-1])


def atomic(path, value):
    staging = path.with_suffix('.part')
    staging.write_text(json.dumps(value, indent=2, sort_keys=True)+'\n')
    staging.replace(path)


def describe(path):
    with path.open('rb') as stream:
        magic, version, seed, deals, scale, mode, guests, _ = struct.unpack('<8Q', stream.read(64))
        stream.seek(96)
        mark, rule, precision = struct.unpack('<3Q', stream.read(24))
    if magic == 0x3332454c46464952 and version in (2301, 2303):
        raise ValueError('this snapshot does not record its regret rule: run train --migrate on it first')
    if magic != 0x3332454c46464952 or version != 2310 or mark != 0x564f525046464952:
        raise ValueError('start with an asynchronous checkpoint or a distributed --export')
    # The campaign trains with the floored double-precision binaries.
    if rule:
        raise ValueError('this checkpoint holds signed regrets: the campaign trainers keep floored regrets')
    return dict(start=deals, seed=seed, resolution=scale, cluster=mode, population=guests), bool(precision)


def campaign(args):
    d, build = args.run.resolve(), args.build.resolve()
    resume = args.resume.resolve() if args.resume else None
    config, double = describe(resume) if resume else (dict(start=0, seed=231217, cluster=0, resolution=2, population=15), True)
    # A compact source continues in double precision only on request.
    if args.widen == double:
        raise ValueError('--widen is for a compact --resume checkpoint, and such a checkpoint requires it')
    if args.widen and args.backend != 'async':
        raise ValueError('widen with the asynchronous trainer first: train-long --migrate FILE --from-precision compact --out NEW')
    for key in ('seed','cluster','resolution','population'):
        value = getattr(args, key)
        if value is not None:
            if resume and config[key] != value:
                raise ValueError(f'cannot change {key} when resuming')
            config[key] = value
    if args.targets != sorted(set(args.targets)) or args.targets[0] <= config['start'] or args.targets[-1]>10**15:
        raise ValueError('use increasing, cumulative targets above the start counter')
    if args.backend in ('multi','target') and config['cluster']:
        raise ValueError('GPU mode requires the fast abstraction')
    if args.backend not in ('mpi','multi') and args.ranks != 1:
        raise ValueError('multiple ranks need an MPI build')
    if not (1 <= args.threads <= 256 and 2 <= args.pairs <= 10**10 and args.ranks>=1):
        raise ValueError('invalid resources or evaluation size')
    dist = args.backend != 'async'
    prefix = ['mpiexec','-n',args.ranks] if args.backend in ('mpi','multi') else []
    train = build/'distributed'/'long'/args.backend if dist else build/'train-long'
    pack, arena = build/'pack-long',build/'arena'
    key = dict(**config, input=signature(resume) if resume else None,
               trainer=signature(train), packer=signature(pack), evaluator=signature(arena),
               backend=args.backend, pairs=args.pairs)
    # The compiled artifacts contain the feature parameters. A binary change
    # must start a new campaign using an explicit compatible source checkpoint.
    manifest = d/'campaign.json'
    if manifest.exists():
        if json.loads(manifest.read_text()) != key:
            raise ValueError('campaign mismatch, check build, resume source, pairs and backend')
    else:
        if any(p.name!='.lock' for p in d.iterdir()):
            raise ValueError('choose an empty output directory')
        atomic(manifest,key)
    last = config['start']
    prior = None
    if resume:
        prior = d/f'{last}.bin'
        run(pack,resume,prior)
    finished = sorted(int(p.stem) for p in d.glob('[0-9]*.json'))
    if args.targets[:len(finished)] != finished:
        raise ValueError('keep prior targets when extending a campaign')
    for target in args.targets:
        state, policy, entry = [d/f'{target}.{suffix}' for suffix in ('state','bin','json')]
        if entry.exists():
            old = json.loads(entry.read_text())
            if old['state'] != signature(state) or old['policy'] != signature(policy):
                raise ValueError('saved campaign stage is damaged')
        else:
            widen = ['--from-precision', 'compact'] if args.widen and last == config['start'] else []
            cli = ['--resume', resume, *widen] if resume else [
                item for name in ('seed','resolution','cluster','population')
                for item in ('--'+name,config[name])]
            source = state
            if dist:
                source = d/f'{target}.export'
                cli += ['--export',source]
            stats = run(*prefix,train,*cli,'--threads',args.threads,'--hands',target,'--out',state)
            if stats['hands'] != target or stats['start'] != last:
                raise ValueError('trajectory counter mismatch')
            if args.backend in ('target','multi') and stats['backend'] != 'device':
                raise ValueError('hardware accelerator required')
            meta = run(pack,source,policy)
            if meta['hands'] != target:
                raise ValueError('policy counter mismatch')
            score = None
            if prior:
                score = run(arena,policy,prior,args.pairs,args.threads,target+7123456)
                if score['candidate'] != target or score['rival'] != last:
                    raise ValueError('evaluation checkpoint mismatch')
            atomic(entry,dict(state=signature(state), policy=signature(policy),
                              training=stats, serving=meta, evaluation=score))
        resume, prior, last = state, policy, target


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('run',type=Path)
    p.add_argument('--build',type=Path,default=ROOT/'build'/'engine23')
    p.add_argument('--backend', choices=('async','cpu','mpi','target','multi'),default='async')
    p.add_argument('--resume',type=Path)
    p.add_argument('--targets',nargs='+',type=int,required=True)
    p.add_argument('--threads',type=int,default=1)
    p.add_argument('--ranks',type=int,default=1)
    p.add_argument('--pairs',type=int,default=50_000_000)
    p.add_argument('--widen',action='store_true',help='continue a compact --resume checkpoint in double precision')
    for field in ('seed','resolution','cluster','population'):
        p.add_argument('--'+field,type=int)
    args = p.parse_args()
    args.run.mkdir(parents=True,exist_ok=True)
    with (args.run/'.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX | fcntl.LOCK_NB)
        campaign(args)
