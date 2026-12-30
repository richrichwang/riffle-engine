"""Run from this directory with python3 -B test_value.py path/to/river.so."""
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np

from continuation import Kernel, Net, decide, parse, project, turn
from train import as_text, key, excluded, leaves, turns
from oracle import exact_leaf, turn_lp

LIB = Path(sys.argv[1]) if __name__ == '__main__' and len(sys.argv)>1 else None


class TestValue(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.k = Kernel(LIB)
        cls.net = Net()
        cls.ranges = [{'AsAc':1., 'TdTh':.7, 'TsQc':.5}, {'KsQc':1.,'JsJd':1.,'AsAc':.1}]
        cls.b = 'Kh 8d 2s 4c'
        cls.r = cls.b+' 6d'

    def test_exact_blocked_river(self):
        leaf = self.k.river(self.r,self.ranges,1.,steps=384)
        # AsAc cannot face AsAc, TsQc cannot face KsQc.
        expected = np.array([2., .7*2.1, .5*1.1, 1.7,2.2,.12])/4.02
        np.testing.assert_allclose(leaf.mass,expected)
        exact = exact_leaf(self.k,*parse(self.r,self.ranges,5),1.)
        np.testing.assert_allclose(leaf.truth,exact,atol=.00015)
        self.assertLess(leaf.gap,1e-5)
        self.assertAlmostEqual(leaf.mass@leaf.truth,1)
        self.assertAlmostEqual(leaf.mass@self.net.values(leaf),1)

    def test_checkdown_and_fold(self):
        for b,expected in [(self.r,1.),('Ts Js Qs Ks As',.5),('7s 4d Kc 3d 2h',0.)]:
            r = [{'AhAd':1.},{'KhKd':1.}] if b.startswith('7s') else [{'AhAd':1.},{'QhQd':1.}]
            y = exact_leaf(self.k,*parse(b,r,5),.8)
            np.testing.assert_allclose(y,[expected,1-expected],atol=1e-7)
            np.testing.assert_allclose(self.k.river(b,r,.8,384).truth,y,atol=.00015)

    def test_invariant(self):
        ref = self.k.river(self.r,self.ranges,1.1)
        rev = [{k:7*r[k] for k in reversed(r)} for r in self.ranges]
        other = self.k.river('6d 2s 4c Kh 8d',rev,1.1)
        np.testing.assert_allclose(self.net.values(ref),
                                   self.net.values(other)[[2,1,0,5,4,3]],atol=1e-6)

    def test_exact_reach_turn(self):
        for seat in (0,1):
            v,_ = turn_lp(self.k,*parse(self.b,self.ranges,4),seat,1.)
            result = turn(self.k,self.b,self.ranges,seat,75,25,100,steps=512)
            self.assertEqual(result['river_boards'],48)
            values = np.array(list(result['ev_call_minus_fold'].values()))
            np.testing.assert_allclose(values,100*v-25,atol=.08)

    def test_margin_and_reload(self):
        q = (self.b,self.ranges,0,'AsAc',75,25,100)
        baseline = decide(self.k,self.net,*q,margin=0)
        fallback = decide(self.k,Net(),*q,margin=1)
        self.assertEqual(baseline['ev_call_minus_fold'],fallback['estimate_before_fallback'])
        self.assertFalse(baseline['resolved'])
        self.assertTrue(fallback['resolved'])
        self.assertEqual(fallback['action'],'call')
        expected = turn(self.k,self.b,self.ranges,0,75,25,100,steps=384)
        self.assertEqual(expected['ev_call_minus_fold']['AsAc'],fallback['ev_call_minus_fold'])
        with tempfile.TemporaryDirectory() as f:
            invalid = Path(f)/'bad.npz'
            np.savez(invalid,w0=np.zeros(3))
            with self.assertRaises((ValueError,KeyError)):
                Net(invalid)

    def test_close_call_refinement(self):
        ans = decide(self.k,self.net,self.b,self.ranges,0,'TdTh',95,5,100)
        self.assertTrue(ans['resolved'])
        self.assertLess(abs(ans['estimate_before_fallback']),3)
        self.assertLess(ans['ev_call_minus_fold'],0)
        self.assertEqual(ans['action'],'fold')

    def test_projection(self):
        for y in ([-2,1.2,3],[.85,.75,.79],[-1,0,0],[8,8,8]):
            mass = np.array([.25,.75,1])
            adjusted = project(y,mass,.25)
            self.assertAlmostEqual(adjusted@mass,1.)
            self.assertTrue(np.all((adjusted>=0)&(adjusted<=1.25)))

    def test_rejections(self):
        for r in ([{'AsAc':1.},{'AsAc':1.}],
                  [{'AsAc':1.,'AcAs':.4},{'KdKh':.3}],
                  [{'AsAc':1.},{'KhKs':1.}],
                  [{'AsAc':float('inf')},{'JsJh':1.}]):
            with self.assertRaises(ValueError):
                self.k.river(self.r,r,1.)
        for spr in (.1,2.5,float('nan')):
            with self.assertRaises(ValueError):
                self.k.river(self.r,self.ranges,spr)
        with self.assertRaises(ValueError):
            decide(self.k,self.net,self.b,self.ranges,0,'JhJs',75,25,100)
        with self.assertRaises(ValueError):
            turn(self.k,self.b,self.ranges,0,75,25,100,steps=3,net=self.net)

    def test_board_split(self):
        unavailable = excluded()
        self.assertTrue(all(key([*b,r]) in unavailable for b,*_ in turns()
                            for r in range(52) if r not in b))
        self.assertEqual(key([0,4,11,13,22]),key([6,2,9,15,20]))
        train = {key(b) for b,*_ in leaves(self.k,4,'train',32)}
        test = {key(b) for b,*_ in leaves(self.k,4,'test',32)}
        self.assertFalse(train & unavailable or test & unavailable or test & train)


if __name__ == '__main__':
    unittest.main(argv=sys.argv[:1],verbosity=2)
