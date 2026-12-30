"""Public history, blocker correction and full-game rollback tests."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import numpy as np

from .engine import HERE, Tree, CALL
from .flop import resolve_flop, cumulative_lines

binary=Path(sys.argv.pop(1)) if __name__=='__main__' and len(sys.argv)>1 else None


def future(*args):
    pot,stack=args[-2:]
    return Tree(pot,stack,[(stack,),(0,stack)])


def checkdown(*args):
    return Tree(*args[-2:],[])


class Cases(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if binary:
            cls.file=binary
        else:
            tmp=tempfile.TemporaryDirectory()
            cls.addClassCleanup(tmp.cleanup)
            cls.file=Path(tmp.name)/'flop'
            subprocess.run(['g++','-std=c++17','-O2','-pthread','-ffp-contract=off',
                            HERE/'flop.cpp','-o',cls.file],check=True)
        cls.board='As 2h Th'
        cls.r=[{'KdKs':.9,'AhAd':1.,'8c9d':.3},{'KdKs':.1,'9c9h':1.,'QcQd':.7}]
        cls.tree=Tree(100,150,[(40,120),(0,40)])

    def run_game(self,line,**kwargs):
        return resolve_flop(self.file,self.board,self.r,self.tree,line,future,future,
                            steps=5,**kwargs)

    def test_cumulative_commitments(self):
        paths=cumulative_lines(self.tree,future,future)
        self.assertIn((40,120,120,120,150),paths)
        self.assertIn((40,40,40,40,40,150),paths)
        self.assertIn((0,40,40,150),paths)
        self.assertTrue(all(tuple(sorted(p))==p and max(p)<=150 for p in paths))

    def test_checkdown_and_blocked_combos(self):
        ranges=[{'JsTs':1.},{'JsTs':1.,'QdQc':.2}]
        g=resolve_flop(self.file,'As Ks Qs',ranges,Tree(100,150,[]),(0,),checkdown,checkdown,
                       steps=1,rare=0)
        self.assertEqual(g['reason'],'common')
        self.assertEqual(g['boards'],[1,49,2352])
        self.assertAlmostEqual(g['reach'],1.)
        self.assertAlmostEqual(g['base']['ev0'],100.,places=4)
        self.assertAlmostEqual(g['base']['gap'],0.,places=4)
        self.assertEqual(g['result'],g['base'])

    def test_observation_and_reach(self):
        g=self.run_game((0,62),extensions=[(150,)],refine=12,noise=.01,tolerance=0.,
                        queries=[('check',),('check','bet 62','call','5c'),
                                 ('check','bet 62','call','5c','check','check','Jd')])
        self.assertEqual(g['reason'],'expanded')
        a,b,c,d,e=g['policies']
        self.assertEqual(b['actions'],['fold','call','raise to 150'])
        self.assertEqual(c['actions'],['check','bet 40','bet 62'])
        self.assertEqual(d['actions'],e['actions'])
        self.assertEqual(e['actions'],['check','bet 88'])
        for query in g['policies']:
            for _,*probs in query['rows']:
                self.assertAlmostEqual(sum(probs),1.,places=6)
        # Reconstruct reach independently from the returned prefix policies.
        raw=[]
        for i,(model,action) in enumerate(((a,'check'),(c,'bet 62'))):
            q=np.array([x[1+model['actions'].index(action)] for x in model['rows']])
            raw.append(q)
            soft=(q*.99+.01/len(model['actions']))*list(self.r[i].values())
            np.testing.assert_allclose(list(g['posterior'][i].values()),soft/soft.sum())
        mass=np.outer(*[list(r.values()) for r in self.r])
        mass[0,0]=0  # KdKs cannot be dealt twice
        reach=(mass*np.outer(*raw)).sum()/mass.sum()
        self.assertAlmostEqual(g['reach'],reach,places=9)
        self.assertGreater(g['snapshotBytes'],0)
        for i,use in enumerate(g['accepted']):
            expected=g['candidate' if use else 'base']['floor'][i]
            self.assertAlmostEqual(expected,g['result']['floor'][i],places=7)
            self.assertGreaterEqual(expected,g['base']['floor'][i])

    def test_common_and_rejected_rare(self):
        common=self.run_game((40,),rare=0)
        z=self.run_game((40,),rare=1,refine=1,tolerance=0,noise=1)
        self.assertEqual(common['reason'],'common')
        self.assertEqual(z['reason'],'rare')
        self.assertEqual(z['base'],common['base'])
        self.assertEqual(z['policies'][0],common['policies'][0])
        self.assertIn(False,z['accepted'])
        for i,ok in enumerate(z['accepted']):
            if not ok:
                self.assertEqual(z['base']['floor'][i],z['result']['floor'][i])
        self.assertLessEqual(z['result']['gap'],z['base']['gap']+1e-8)

    def test_errors(self):
        for path in [(),(0,0),(40,60),(40,CALL),(151,)]:
            with self.assertRaises(ValueError):
                self.run_game(path)
        with self.assertRaises(ValueError):
            self.run_game((40,),queries=[('check\ncall',)])
        with self.assertRaises(ValueError):
            self.run_game((40,),noise=0)
        with self.assertRaises(ValueError):
            cumulative_lines(self.tree,lambda *args:self.tree,future)
        with self.assertRaises(ValueError):
            resolve_flop(self.file,self.board,[{'KdKs':1.}]*2,self.tree,(0,),
                         checkdown,checkdown,steps=1)


if __name__=='__main__':
    unittest.main()
