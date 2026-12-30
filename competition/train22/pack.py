"""Encode an average policy with a conservative per-hand best-response loss budget."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import struct
import zlib

VERSION = 2202
PREF = 1755
TOSS0 = 16 * PREF
POST0 = TOSS0 + 1920
ROWS = POST0 + 3 * 5 * 16 * 96
HEAD = struct.Struct('<10Q')
ROW = struct.Struct('<12d')
INFO = struct.Struct('<8sIQQd')
MAGIC = b'RFLPOL22'


def arity(key):
    if TOSS0 <= key < POST0:
        return 3
    kind = key // PREF if key < TOSS0 else (key - POST0) // 96
    return (2, 3, 4, 2, 2, 3, 4, 4)[kind % 8]


def checkpoint(path):
    data = Path(path).read_bytes()
    if len(data) != HEAD.size + ROWS * ROW.size + 8:
        raise ValueError('wrong checkpoint size')
    meta = HEAD.unpack_from(data)
    if meta[:3] != (0x524946464c453232, VERSION, ROWS):
        raise ValueError('wrong checkpoint schema')
    fnv = 14695981039346656037
    for c in data[:-8]:
        fnv = ((fnv ^ c) * 1099511628211) & 0xffffffffffffffff
    if fnv != int.from_bytes(data[-8:], 'little'):
        raise ValueError('checkpoint checksum mismatch')
    probs = []
    for key in range(ROWS):
        n = arity(key)
        row = ROW.unpack_from(data, HEAD.size + key * ROW.size)
        a = row[4:4+n]
        if not all(math.isfinite(v) for v in row) or min(row[:8]) < 0 or any(row[4+n:8]):
            raise ValueError('invalid checkpoint row')
        s = sum(a)
        probs.append(tuple(p/s for p in a) if s else None)
    return meta, probs


def dist(p, q):
    return .5 * sum(abs(a-b) for a, b in zip(p, q))


def encode(p, eps):
    if p is None:
        return b'\x00'
    n = len(p)
    if dist(p, [1/n]*n) <= eps:
        return b'\x01'
    j = max(range(n), key=p.__getitem__)
    if 1-p[j] <= eps:
        return bytes([2+j])
    # Search increasing integer widths. Largest remainder minimizes L1 for
    # a fixed denominator. The final probability follows from normalization.
    for bits in range(6, 31):
        den = (1 << bits) - 1
        raw = [a*den for a in p]
        q = [int(a) for a in raw]
        for i in sorted(range(n), key=lambda k: q[k]-raw[k])[:den-sum(q)]:
            q[i] += 1
        if dist(p, [v/den for v in q]) <= eps:
            payload = sum(v << (bits*k) for k, v in enumerate(q[:-1]))
            return bytes([bits]) + payload.to_bytes(((n-1)*bits+7)//8, 'little')
    return bytes([31]) + struct.pack('<'+'d'*n, *p)


def unpack(blob):
    if len(blob) < INFO.size + 32 or hashlib.sha256(blob[:-32]).digest() != blob[-32:]:
        raise ValueError('invalid policy digest')
    magic, version, hands, size, bound = INFO.unpack_from(blob)
    if (magic, version) != (MAGIC, VERSION) or size > 33*ROWS or not 0 <= bound <= 800:
        raise ValueError('wrong policy format')
    decoder = zlib.decompressobj()
    data = decoder.decompress(blob[INFO.size:-32], size+1)
    if len(data) != size or not decoder.eof or decoder.unused_data:
        raise ValueError('policy length mismatch')
    pos, rows = 0, []
    for key in range(ROWS):
        n = arity(key)
        if pos >= size:
            raise ValueError('truncated row')
        tag = data[pos]
        pos += 1
        if tag == 0:
            rows.append(None)
            continue
        if tag == 1:
            p = [1/n]*n
        elif tag < 2+n:
            p = [float(i==tag-2) for i in range(n)]
        elif 6 <= tag <= 30:
            den, count = (1 << tag)-1, ((n-1)*tag+7)//8
            q = int.from_bytes(data[pos:pos+count], 'little')
            a = [(q >> (i*tag)) & den for i in range(n-1)]
            p = [v/den for v in a+[den-sum(a)]]
            pos += count
        elif tag == 31:
            p = struct.unpack_from('<'+'d'*n, data, pos)
            pos += 8*n
        else:
            raise ValueError('invalid row tag')
        if any(not 0 <= a <= 1 for a in p) or abs(sum(p)-1)>1e-12:
            raise ValueError('invalid probability')
        rows.append(p)
    if pos != size:
        raise ValueError('policy length mismatch')
    return hands, bound, rows


def pack(src, dst, budget=.1):
    if not 0 <= budget <= 800:
        raise ValueError('use a loss budget between 0 and 800 chips')
    meta, rows = checkpoint(src)
    # At most two decisions per seat on each of four betting streets
    # and one discard. The spread of terminal utilities is 800 chips.
    eps = budget / (9*800)
    coded = [encode(p, eps) for p in rows]
    data = b''.join(coded)
    packet = INFO.pack(MAGIC, VERSION, meta[4], len(data), budget) + zlib.compress(data, 9)
    blob = packet + hashlib.sha256(packet).digest()
    hands, limit, decoded = unpack(blob)
    tv = [0.]*5
    for i, (p,q) in enumerate(zip(rows,decoded)):
        if (p is None) != (q is None):
            raise ValueError('coverage changed')
        if p is not None:
            j = 0 if i<TOSS0 else 1 if i<POST0 else 2+(i-POST0)//(5*16*96)
            tv[j] = max(tv[j], dist(p,q))
    upper = min(800, 800*(2*sum(tv)-tv[1]))
    if upper > limit + 1e-10:
        raise ValueError('failed decoded policy certificate')
    Path(dst).write_bytes(blob)
    return dict(hands=hands, trainedRows=sum(p is not None for p in rows),
                rawDoubleBytes=ROWS*32, fileBytes=len(blob), bytecodeBytes=len(data),
                requestedChips=budget, maxTV=tv, worstFloorLossChips=upper,
                pureRows=sum(2 <= r[0] <= 5 for r in coded),
                sha256=hashlib.sha256(blob).hexdigest())


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('checkpoint', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--loss', type=float, default=.1)
    args = parser.parse_args()
    if args.checkpoint.resolve() == args.output.resolve():
        parser.error('choose a separate policy path')
    print(json.dumps(pack(args.checkpoint, args.output, args.loss)))
