"""Run the exact reduced-support best-response audit with two policy tables."""
from pathlib import Path
import struct
import subprocess
import sys
from pack import arity, unpack, checkpoint

executable,state,policy=map(Path,sys.argv[1:])
h,raw=checkpoint(state)
count,_,encoded=unpack(policy.read_bytes())
assert count==h[4]
blob=bytearray()
for table in (raw,encoded):
    for key,row in enumerate(table):
        k=arity(key)
        p=row or (1/k,)*k
        assert len(p)==k
        blob.extend(struct.pack('<4d',*p,*([0.]*(4-k))))
subprocess.run([executable.resolve()],input=blob,check=True)
