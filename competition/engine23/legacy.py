"""Convert the archived Riffle 2026 policy to the same uint16 grid as current players."""
from pathlib import Path
import sys,struct
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'train22'))
from pack import unpack
h,_,p=unpack((Path(__file__).resolve().parents[1]/'train22/trained.rfl').read_bytes())
with open(sys.argv[1],'wb') as f:
    f.write(struct.pack('<Q',h))
    for row in p:
        a=[x*65535 for x in row] if row else []
        z=list(map(int,a))
        for i in sorted(range(len(z)),key=lambda k:z[k]-a[k])[:65535-sum(z)]:
            z[i]+=1
        assert sum(z) in (0,65535)
        f.write(struct.pack('<4H',*z,*([0]*(4-len(z)))))
