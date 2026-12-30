"""Offline invariants. Compile the native kernel or pass its path explicitly."""
import subprocess
import sys
import unittest
import tempfile
from pathlib import Path

import numpy as np

from . import Tree,Solver,Predictor,resolve,resolve_turn,continuation,turn_search,WARM,CALL,FOLD
from .engine import HERE
from .oracle import lp
from .train import scenarios,as_text,held_turns,board_id
from ..value22 import Kernel
from ..value22.continuation import parse
from ..value22.oracle import turn_lp

library=Path(sys.argv.pop(1)) if __name__=='__main__' and len(sys.argv)>1 else None


class Cases(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if library:
            file=library
        else:
            tmp=tempfile.TemporaryDirectory()
            cls.addClassCleanup(tmp.cleanup)
            file=Path(tmp.name)/'river.so'
            subprocess.run(['g++','-std=c++17','-O3','-fPIC','-shared','-fvisibility=hidden',
                            '-ffp-contract=off',HERE/'tree.cpp',HERE.parents[1]/'competition/equity.cpp',
                            '-o',file],check=True)
        cls.solver=Solver(file)
        cls.old=Kernel(file)
        cls.net=Predictor()
        cls.board='Kh 8d 2s 4c'
        cls.final=cls.board+' 6d'
        cls.r=[{'AsAc':1.,'TdTh':.7,'TsQc':.5},{'KsQc':1.,'JsJd':1.,'AsAc':.1}]
        cls.t=Tree(100,200,[(0,30,80,200),(0,200),(50,150,200),(200,)])

    def test_legacy_check_shove(self):
        t=Tree(100,100,[(100,),(0,100)])
        ref=self.old.river(self.final,self.r,1.,steps=384)
        p=self.solver.solve(self.final,self.r,t,384)
        np.testing.assert_allclose(ref.mass,p.mass)
        np.testing.assert_allclose(ref.truth,p.ev,atol=1e-8)
        self.assertAlmostEqual(ref.gap,p.gap)
        value,y=lp(p)
        self.assertLess(abs(value-p.mass[:3]@p.ev[:3]),2*p.gap+1e-8)
        np.testing.assert_allclose(y,p.ev,atol=.00015)

    def test_tree_actions(self):
        self.assertEqual(self.t.actions[()],(0,50,200))
        self.assertEqual(self.t.actions[(0,30)],(FOLD,CALL,80))
        self.assertEqual(self.t.actions[(50,150)],(FOLD,CALL,200))
        other=Tree(100,200,[(0,50,150,200),(30,80,200)])
        self.assertFalse(np.array_equal(self.t.fingerprint,other.fingerprint))
        self.assertEqual(self.t.keys,Tree(100,200,reversed(self.t.lines)).keys)

    def test_bad_inputs(self):
        for line in [(-1,),(0,0),(100,150),(90,201),(25,50,51),(90.,)]:
            with self.assertRaises(ValueError):
                Tree(100,200,[line])
        for board in ('Kh 8d 2s 4c 2s',self.board):
            with self.assertRaises(ValueError):
                self.solver.solve(board,self.r,self.t)
        with self.assertRaises(ValueError):
            self.solver.solve(self.final,[{'AsAc':1}]*2,self.t)
        with self.assertRaises(ValueError):
            self.solver.solve(self.final,self.r,self.t,policy=np.zeros((len(self.t.keys),6)))

    def test_lp_bounds_and_replay(self):
        for b,r,t in list(scenarios(8,False))[1:4]:
            p=self.solver.solve(as_text(b),r,t,384)
            val,_=lp(p)
            self.assertLessEqual(p.floors[0]-1e-7,val)
            self.assertLessEqual(val,1-p.floors[1]+1e-7)
            self.assertAlmostEqual(p.mass@p.ev,1)
            self.assertAlmostEqual(p.mass@self.net.estimate(p),1)
            self.assertTrue(np.all(p.best>=p.ev-1e-9))
            same=self.solver.solve(as_text(b),r,t,policy=p.sigma)
            np.testing.assert_allclose(same.ev,p.ev,atol=1e-10)
            np.testing.assert_allclose(same.best,p.best,atol=1e-10)

    def test_river_safety(self):
        for mode,line,rare in [('common',(0,),0.),('rare',(50,),1.),('expanded',(0,73),0.)]:
            z=resolve(self.solver,self.final,self.r,self.t,line,rare=rare,
                      extensions=[(200,)] if mode=='expanded' else (),tolerance=0.)
            self.assertEqual(z.reason,mode)
            self.assertLessEqual(max(z.floor_loss),1e-7)
            if mode=='expanded':
                self.assertEqual(z.result.tree.actions[line],(FOLD,CALL,200))
            for seat in (0,1):
                self.assertAlmostEqual(sum(z.posterior[seat].values()),1)
            # Confirm a whole-branch change never touches any other row.
            for p in z.base.tree.paths:
                if p[:len(line)]!=line:
                    np.testing.assert_array_equal(z.base.block(p),z.result.block(p))

    def test_explicit_worst_proposal(self):
        b,r,t=next(scenarios(1,False))
        z=resolve(self.solver,as_text(b),r,t,(0,37),extensions=[(t.stack,)],
                  steps=128,refine=640,tolerance=.001)
        self.assertGreater((z.base.floors[0]-z.candidate.floors[0])*100,.1)
        self.assertFalse(z.accepted[0])
        self.assertLessEqual(max(z.floor_loss),.0010001)

    def test_fixed_call_reference(self):
        t=Tree(100,100,[(100,),(0,100)])
        s=continuation(self.solver,self.board,self.r,t)
        self.assertEqual(s['boards'],48)
        for seat in (0,1):
            y,mass=turn_lp(self.old,*parse(self.board,self.r,4),seat,1.)
            ix=slice(3) if seat==0 else slice(3,None)
            np.testing.assert_allclose(s['value'][ix]/100,y,atol=.0008)
            np.testing.assert_allclose(s['mass'][ix],mass,atol=1e-9)

    def test_turn_to_showdown(self):
        forced=lambda line,pot,stack:Tree(pot,stack,[])
        r=turn_search(self.solver,self.board,self.r,Tree(100,200,[]),forced,
                      net=self.net,updates=1)
        self.assertAlmostEqual(sum(r.chips),100)
        self.assertAlmostEqual(r.gap,0)
        np.testing.assert_allclose(r.chips,r.floor)
        x=continuation(self.solver,self.board,self.r,Tree(100,200,[]),net=self.net)
        self.assertAlmostEqual(x['value'][:3]@x['mass'][:3],r.chips[0])

    def test_full_turn_search(self):
        def future(line,pot,stack):
            return Tree(pot,stack,[(stack,),(0,stack)])
        t=Tree(100,200,[(40,90,200),(0,40,200)])
        r=turn_search(self.solver,self.board,self.r,t,future,
                      net=self.net,updates=4,refine=128)
        self.assertAlmostEqual(sum(r.chips),100)
        self.assertGreaterEqual(r.gap,0)
        self.assertEqual(set(r.histories),{(0,0),(40,CALL),(40,90,CALL),(40,90,200,CALL),
                                          (0,40,CALL),(0,40,200,CALL)})
        for path,probs in r.policy.items():
            self.assertEqual(probs.shape,(3,len(t.actions[path])))
            np.testing.assert_allclose(probs.sum(axis=1),1)
        self.assertNotEqual(r.histories[(40,CALL)]['posterior'],r.histories[(0,40,CALL)]['posterior'])
        self.assertEqual(r.histories[(40,CALL)]['pot'],180)
        with self.assertRaises(ValueError):
            turn_search(self.solver,self.board,self.r,t,lambda *args:Tree(1,1,[]))

    def test_turn_expansion(self):
        def future(line,pot,stack):
            return Tree(pot,stack,[(stack,),(0,stack)])
        t=Tree(100,200,[(30,90),(0,50,200)])
        r=resolve_turn(self.solver,self.board,self.r,t,(0,73),future,
                       net=self.net,extensions=[(200,)],updates=4,branch_updates=8,refine=128)
        self.assertEqual(r['reason'],'expanded')
        self.assertTrue(0<r['reach']<1)
        self.assertLessEqual(max(r['base'].floor-r['result'].floor),.0010001)
        self.assertEqual(r['result'].actions[(0,73)],(FOLD,CALL,200))
        self.assertEqual(r['branch'].histories[(0,73,CALL)]['pot'],246)
        self.assertNotIn((0,50),r['branch'].actions)
        with self.assertRaises(ValueError):
            turn_search(self.solver,self.board,self.r,t,future,fixed={})

    def test_turn_prediction_and_replay(self):
        t=Tree(100,200,[(50,200)])
        future=lambda p,pot,stack:Tree(pot,stack,[])
        r=turn_search(self.solver,self.board,self.r,t,future,predict=1.,updates=3)
        repeat=turn_search(self.solver,self.board,self.r,t,future,fixed=r.policy)
        np.testing.assert_allclose(r.chips,repeat.chips)
        np.testing.assert_allclose(r.floor,repeat.floor)

    def test_iso_exclusion(self):
        held={board_id(b) for b,_,_ in scenarios(120,False)}
        held.update(board_id(b+[c]) for b,*_ in held_turns() for c in range(52) if c not in b)
        for b,_,_ in scenarios(80):
            self.assertNotIn(board_id(b),held)


if __name__=='__main__':
    unittest.main(verbosity=2)
