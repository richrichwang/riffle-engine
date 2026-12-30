import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {solvePreflop,buildPreflop,type PreflopSpot} from './index.js';

const dir = mkdtempSync(join(tmpdir(),'preflop-check-'));
after(()=>rmSync(dir,{recursive:true,force:true}));
const binary = buildPreflop(join(dir,'run'));
const sample:PreflopSpot = {stacks:[20,40,12],ranges:['QQ+,AKs','99+,AJ+,KQs:60%','55+,A8s+,T9s:0.25'],
  raisesTo:[4,9],maxRaises:2,histories:['*'],deals:30000,responseDeals:3000,testDeals:10000};

test('Every policy has a normalized legal distribution and assets conserve chips',()=>{
  const result = solvePreflop(sample,binary);
  assert.equal(result.buckets,'class');
  assert.equal(result.policies.length,result.decisions);
  assert.ok(Math.abs(result.seats.reduce((t,p)=>t+p.ev,0))<1e-9);
  assert.ok(result.seats.every(p=>Number.isFinite(p.deviationGain)&&p.deviationSE!>=0));
  const root=result.policies.find(u=>u.history==='')!;
  assert.deepEqual(root.actions,['F','C','R4','R9','R12']);
  assert.equal(root.seat,2);
  assert.equal(Object.values(root.hands).reduce((x,r)=>x+r.visits,0),10000);
  assert.deepEqual(result.policies.find(u=>u.history==='C/C')!.actions,['X','R4','R9','R40']);
  assert.deepEqual(result.policies.find(u=>u.history==='R4/R9')!.actions,['F','C']);
  for(const u of result.policies) for(const row of Object.values(u.hands)){
    assert.equal(row.strategy.length,u.actions.length);
    assert.ok(row.strategy.every(x=>x>=0 && x<=1));
    assert.ok(Math.abs(row.strategy.reduce((x,y)=>x+y,0)-1)<1e-9);
  }
});
test('Byte quantization precedes scoring and leaves the identical training traversal',()=>{
  const a=solvePreflop(sample,binary);
  const b=solvePreflop({...sample,quantize:true},binary);
  const c=solvePreflop({...sample,quantize:true},binary);
  assert.equal(a.trainAttempts,b.trainAttempts);
  assert.equal(a.trainNodeVisits,b.trainNodeVisits);
  assert.deepEqual(b.policies,c.policies);
  assert.deepEqual(b.seats,c.seats);
  assert.ok(b.maxRoundingTV>0 && b.maxRoundingTV<.01);
  for (const u of b.policies) for (const row of Object.values(u.hands)){
    assert.equal(row.strategy.reduce((n,x)=>n+Math.round(x*255),0),255);
    assert.ok(row.strategy.every(x=>Math.abs(x*255-Math.round(x*255))<1e-8));
  }
});
test('Short heads-up all-in recovers easy pure fold and call, no money in impossible response',()=>{
  const result=solvePreflop({stacks:[5,2],ranges:['AcAd,7s2c','AhAs'],deals:50000,
    testDeals:100000,responseDeals:100000,raisesTo:[]},binary);
  assert.equal(result.buckets,'combo');
  assert.deepEqual(result.policies[0].actions,['F','C']);
  assert.ok(result.policies[0].hands['7s2c'].strategy[0]>.95);
  assert.ok(result.policies[0].hands['AcAd'].strategy[1]>.95);
  assert.equal(result.seats[1].deviationGain,0);
  assert.ok(Math.abs(result.seats[0].ev+.5)<.04);
});
test('All-in blinds go straight to showdown with the exact asymmetric range, all seats paid',()=>{
  const result=solvePreflop({stacks:[1,1],ranges:['AsAd','7h2c'],deals:10,
    testDeals:50000,raisesTo:[]},binary);
  assert.equal(result.decisions,0);
  assert.deepEqual(result.policies,[]);
  assert.ok(result.seats[0].ev>.70 && result.seats[0].ev<.84);
  assert.equal(result.seats[0].ev,-result.seats[1].ev);
  assert.equal(result.seats[0].deviationGain,undefined);
});
test('Input, tree, suit symmetry, blocker and query validation',()=>{
  for (const input of [{...sample,stacks:[1]}, {...sample,ranges:['AsAh','AcAh','AKs']},
    {...sample,buckets:'class' as const,ranges:['AsAh','QQ+','AKs']},
    {...sample,raisesTo:[4,4]}, {...sample,histories:['R7']},
    {...sample,histories:['C X']}, {...sample,stacks:[1,2,3.5]},
    {...sample,ranges:['AA','KK','JJ:0%']}]) assert.throws(()=>solvePreflop(input,binary));
  assert.throws(()=>buildPreflop(binary));
});
