import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test,after } from 'node:test';
import { buildTable,solveTable,type TableSpot } from './index.js';

const dir=mkdtempSync(join(tmpdir(),'table-'));
after(()=>rmSync(dir,{force:true,recursive:true}));
const binary=buildTable(join(dir,'run'));
const run=(s:TableSpot)=>solveTable(s,binary);
const open={sizes:[.5],includeAllIn:false,maxRaises:1};
const idle={sizes:[],includeAllIn:false,maxRaises:0};
const sample:TableSpot={stacks:[25,45,30],ranges:['JJ+,AKs','99+,KTs+,54s:50%','22+,ATo+'],
  deals:12000,testDeals:2000,deviationDeals:200,
  preflop:{sizes:[5],includeAllIn:false,maxRaises:1},flop:open,turn:open,river:open,
  histories:['*']};
const equal=(x:number,y:number)=>assert.ok(Math.abs(x-y)<1e-7,x+' vs '+y);

test('all-street policies, coverage and deterministic diagnostics',()=>{
 const a=run(sample),b=run({...sample,histories:[]});
 assert.equal(a.saturatedVisits,0);
 assert.deepEqual(a.seats,b.seats);
 assert.deepEqual(a.streets,b.streets);
 assert.equal(a.policies.length,a.rows);
 assert.equal(b.policies.length,0);
 for(const r of a.streets)assert.ok(r.queries>0 && r.hits>0 && r.hits<=r.queries);
 for(const row of a.policies) {
   assert.equal(row.strategy.length,row.actions.length);
   assert.ok(row.strategy.every(p=>p>=0 && p<=1));
   assert.ok(row.updates>0);
   equal(row.strategy.reduce((x,y)=>x+y),1);
 }
 assert.ok(a.seats.every(s=>Number.isFinite(s.pressureGain)&&Number.isFinite(s.passiveSE)));
 equal(a.seats.reduce((n,r)=>n+r.ev,0),0);
 assert.ok(a.policies.some(p=>p.history==='C/C/X' && p.street===1 && p.seat===0));
});
test('postflop exact mode separates private cards, ignores blockers, weights unblocked deals',()=>{
 const fixed:TableSpot={...sample,stacks:[90,80,60],pot:100,board:'As Ad 7h 5h 2c',
   ranges:['AhAc:0.25,KhKc,AsKd','QsQc','Kc8h,JsJd'],encoding:'exact',river:idle,
   testDeals:50000,deals:3,deviationDeals:0};
 const a=run(fixed);
 // AA is always the winner against QQ and K8/JJ and KK always beats QQ and JJ.
 equal(a.seats[0].ev,100);equal(a.seats[1].ev,0);
 // Replace QQ with another KK to create a tie only in the KK-JJ branch.
 const b=run({...fixed,ranges:[fixed.ranges[0],'KdKs',fixed.ranges[2]]});
 // 1/3 AA (blocking weights .25+.25), 2/3 KK (weight 1), fixed board, no bets.
 assert.ok(Math.abs(b.seats[0].ev-200/3)<.6);
 equal(b.seats[0].ev+b.seats[1].ev,100);
 const r=run({...fixed,river:open,deals:1000,testDeals:50,histories:['']});
 assert.equal(r.policies.length,2);
 assert.ok(r.policies.every(p=>p.street===3 && p.seat===0 && p.bucket.endsWith('@AsAd7h5h2c')));
});
test('the doomed caller folds facing a known winner',()=>{
 const s=run({...sample,stacks:[50,50],pot:50,board:'2c 3c 4c 5c 7d',ranges:['AcAh','KdKs'],
   river:{sizes:[1],maxRaises:1,checkOnly:[1]},encoding:'exact'});
 const call=s.policies.find(p=>p.history==='X/R50')!;
 assert.deepEqual(call.actions,['F','C']);
 assert.ok(call.strategy[0]>.99);
 // Betting the nuts weakly dominates checking. Against folds either gets the pot.
 assert.ok(s.seats[0].ev>=50);
});
test('winner-take-all knockout pays immediate bounty and exact ICM change',()=>{
 const s=run({...sample,stacks:[1,1,1],ante:1,ranges:['random','random','random'],
   tournament:{payouts:[120],bounties:[15,25,30]},histories:[]});
 assert.equal(s.rows,0);
 assert.ok(s.seats.every(p=>p.initialIcm===40));
 equal(s.seats.reduce((x,p)=>x+p.ev-p.bounty,0),0);
 assert.ok(s.seats.reduce((x,p)=>x+p.bounty,0)>40);
});
test('rake, nine seats, ante, memory limit, uniform fallback and finite chip balance',()=>{
 const s=run({...sample,stacks:Array(9).fill(100),ranges:Array(9).fill('random'),
   rake:{rate:.05,cap:3},maxRows:50,ante:1,deals:300,testDeals:100,deviationDeals:0});
 assert.equal(s.rows,50);assert.ok(s.saturatedVisits>0);
 assert.ok(s.fee>0 && s.fee<=3);
 assert.ok(s.streets.some(r=>r.hits<r.queries));
 equal(s.seats.reduce((n,p)=>n+p.ev,0)+s.fee,0);
});
test('invalid inputs fail early and impossible ranges fail closed',()=>{
 for(const change of [
  {ranges:['AcAh','AcKs','ThTs']},{board:'As As Qc',pot:50},{board:'As Ks 2d'},
  {stack:[],pot:3},{rake:{rate:-.01,cap:5}},{rake:{rate:.02,cap:5},tournament:{payouts:[90,40]}},
  {tournament:{payouts:[25,50]}},{tournament:{payouts:[40],bounties:[25,50]}},
  {river:{sizes:[1,.5]}},{turn:{sizes:[.3],checkOnly:[3]}},{histories:['R10\nX']},
  {preflop:{sizes:[.5]}},{deviationDeals:1},{deals:0}
 ])assert.throws(()=>run({...sample,...change}));
});

test('bounded fallback is held out, paired, and leaves primary rows unchanged',()=>{
  const small={...sample,stacks:[40,45,50,55,60,65,70,75,80],ranges:Array(9).fill('random'),
    deals:4000,testDeals:2000,deviationDeals:500,maxRows:15000,histories:['']};
  const baseline=run(small);
  const candidate=run({...small,poolRows:5000,exportPool:true});
  assert(!baseline.pool);
  assert.deepEqual(candidate.policies,baseline.policies);
  assert.equal(candidate.trainingLeaves,baseline.trainingLeaves);
  assert.equal(candidate.saturatedVisits,baseline.saturatedVisits);
  const pool=candidate.pool!;
  assert.equal(pool.rows,5000);
  assert(pool.rejectedUpdates>0);
  assert(pool.policies!.length>0 && pool.policies!.length<=5000);
  for(const r of pool.policies!) {
    assert(r.samples>=2 && r.key.split('/').length===8+r.strategy.length);
    assert(r.strategy.every(v=>v>=0 && v<=1));
    equal(r.strategy.reduce((a,b)=>a+b,0),1);
  }
  for(const [i,x] of pool.streets.entries()) {
    const c=baseline.streets[i], p=candidate.streets[i];
    assert.equal(c.rows,p.rows);
    assert.equal(c.trainVisits,p.trainVisits);
    assert.equal(x.controlQueries,c.queries);
    assert.equal(x.controlHits,c.hits);
    assert(x.controlHits+x.controlFallback<=x.controlQueries);
    assert(p.hits+x.fallbackHits<=p.queries);
  }
  assert(pool.streets[3].controlFallback>0);
  for(const mode of ['pressure','passive'] as const) {
    const gain=pool[mode]!;
    assert(gain.pairedSE>=0);
    const mean=(s:typeof baseline)=>s.seats.reduce((v,p)=>v+p[mode==='pressure'?'pressureGain':'passiveGain']!,0)/9;
    equal(gain.control,mean(baseline));
    equal(gain.pooled,mean(candidate));
    equal(gain.delta,gain.pooled-gain.control);
  }
  for(const x of [{poolRows:-1},{poolRows:100001},{exportPool:true},
      {poolRows:100,rake:{rate:.02,cap:3}},{poolRows:100,tournament:{payouts:[3,2]}}])
    assert.throws(()=>run({...small,...x}));
  assert.throws(()=>run({...small,poolRows:100,encoding:'exact'}));
});
