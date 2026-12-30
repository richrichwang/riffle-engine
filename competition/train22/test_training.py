"""Run with python3 competition/train22/test_training.py [PATH_TO_TRAIN]."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import pack

exe = Path(sys.argv.pop(1)).resolve() if len(sys.argv)>1 else None
here = Path(__file__).resolve().parent


class Trainer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.root = Path(cls.tmp.name)
        cls.exe = exe or cls.root/'train'
        if exe is None:
            subprocess.run(['g++','-std=c++17','-ffp-contract=off','-O3','-fopenmp',
                            str(here/'train.cpp'),'-o',str(cls.exe)], check=True)
        cls.cp = cls.root/'reference'
        cls.log = json.loads(subprocess.check_output([cls.exe,'--threads','2','--hands','262144',
                            '--batch','65536','--out',cls.cp], text=True))
        cls.header, cls.rows = pack.checkpoint(cls.cp)

    def launch(self,*args):
        return subprocess.run([self.exe, *args], text=True, capture_output=True,
                             env=dict(os.environ,OMP_WAIT_POLICY='passive'))

    def test_trajectory_accounting(self):
        self.assertEqual(self.header[4:9], tuple(self.log[k] for k in
                         ['hands','epoch','nodes','showdowns','discards']))
        self.assertEqual(self.log['epoch'],4)
        self.assertLessEqual(self.log['showdowns']*2,self.log['discards'])
        self.assertLessEqual(self.log['discards'],self.log['hands']*2)
        self.assertEqual(self.log['discards']%2,0)
        self.assertLessEqual(self.log['nodes'],self.log['hands']*18)
        self.assertTrue(all(any(self.rows[j:k]) for j,k in [
            (0,pack.TOSS0),(pack.TOSS0,pack.TOSS0+960),(pack.TOSS0+960,pack.POST0),
            *((j,j+7680) for j in range(pack.POST0,pack.ROWS,7680))]))

    def test_sparse_deltas_match_dense(self):
        out=self.root/'compact'
        self.launch('--out',out,'--hands','262144','--threads','2','--batch','65536',
                    '--layout','sparse').check_returncode()
        self.assertEqual(out.read_bytes(),self.cp.read_bytes())
        # Include a partial final batch and idle workers.
        for layout in ('dense','sparse'):
            self.launch('--out',self.root/layout,'--hands','8193','--threads','3',
                        '--batch','4096','--layout',layout).check_returncode()
        self.assertEqual((self.root/'dense').read_bytes(),(self.root/'sparse').read_bytes())

    def test_resumption_identical(self):
        out = self.root/'resume'
        self.launch('--out',out,'--hands','131072','--threads','2','--batch','65536').check_returncode()
        self.launch('--resume',out,'--out',out,'--hands','262144','--threads','2').check_returncode()
        self.assertEqual(out.read_bytes(),self.cp.read_bytes())

    def test_reject_corrupt_and_bad_requests(self):
        out=self.root/'truncated'
        out.write_bytes(self.cp.read_bytes()[:-1])
        for args in [('--threads','0'),('--threads','257'),('--layout','bad'),('--seed','0'),('--batch','0'),
                     ('--resume',out),('--resume',self.cp,'--seed','1'),('--resume',self.cp,'--batch','1')]:
            p=self.launch('--out',self.root/'bad','--hands','524288',*args)
            self.assertNotEqual(p.returncode,0)
            self.assertFalse((self.root/'bad').exists())
        data = bytearray(self.cp.read_bytes())
        data[1024] ^= 1
        out.write_bytes(data)
        with self.assertRaises(ValueError):
            pack.checkpoint(out)
        self.assertNotEqual(self.launch('--out',out,'--resume',out,'--hands','524288').returncode,0)

    def test_certification_and_reload(self):
        for budget in (0., .1, 10.):
            out=self.root/'packed'
            result=pack.pack(self.cp,out,budget)
            hands,bound,rows=pack.unpack(out.read_bytes())
            self.assertEqual(hands,262144)
            self.assertEqual(bound,budget)
            self.assertLessEqual(result['worstFloorLossChips'],budget+1e-10)
            for p,q in zip(self.rows,rows):
                self.assertEqual(p is None,q is None)
                if p:
                    self.assertAlmostEqual(sum(q),1.)
                    self.assertLessEqual(sum(abs(x-y) for x,y in zip(p,q))*3600,budget+1e-10)
            broken = bytearray(out.read_bytes())
            broken[-35] ^= 1
            with self.assertRaises(ValueError):
                pack.unpack(broken)


if __name__ == '__main__':
    unittest.main(verbosity=2)
