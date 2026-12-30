// A fresh sampled solve of the river teaching example at
// https://blog.gtowizard.com/exploitative-dynamics/ . Score all compatible
// private deals without calling any Riffle hand evaluator or replay routine.
import { solveTable,type TableSpot } from '../table23/index.js';
import assert from 'node:assert/strict';

const idle={sizes:[],includeAllIn:false,maxRaises:0};
const game:TableSpot={
 board:'2s 2h 2d 2c 3s',pot:100,stacks:[100,100],ranges:['44+','JJ-77'],
 preflop:idle,flop:idle,turn:idle,river:{sizes:[1],maxRaises:1,checkOnly:[1]},
 deals:Number(process.argv[3]??2000000),testDeals:50000,seed:230498,
 histories:['*'],encoding:'exact'
};
const {policies,...stats}=solveTable(game,process.argv[2]);
const ip=policies.filter(p=>p.seat===0),oop=policies.filter(p=>p.seat===1);
assert.equal(ip.length,66);
assert.equal(oop.length,30);
assert.equal(stats.saturatedVisits,0);
for(const p of ip){assert.equal(p.history,'X');assert.deepEqual(p.actions,['X','R100']);}
for(const p of oop){assert.equal(p.history,'X/R100');assert.deepEqual(p.actions,['F','C']);}
const rank=(s:string)=>'23456789TJQKA'.indexOf(s[0]);
const cards=(s:string)=>[s.slice(0,2),s.slice(2,4)];
function score(reference:boolean) {
 let count=0,ev=0,upper=0,lower=0;
 const fold=oop.map(()=>0),call=oop.map(()=>0);
 let bluff=0,value=0,check=0;
 for(const p of ip) {
   const r=rank(p.bucket),v=r>=rank('J'),b=r<rank('7');
   const bet=reference?(v?1:b?2/3:0):p.strategy[1];
   if(b)bluff+=bet;
   else if(v)value+=bet;
   else check+=1-bet;
   let evCheck=0,evBet=0;
   for(const [j,q] of oop.entries()) {
     if(cards(q.bucket).some(c=>cards(p.bucket).includes(c)))continue;
     ++count;
     const callP=reference?({J:1,T:.808,'9':.324,'8':.216,'7':.152} as Record<string,number>)[q.bucket[0]]:q.strategy[1];
     const outcome=Math.sign(r-rank(q.bucket));
     const checked=50+50*outcome,called=50+150*outcome;
     evCheck+=checked;
     evBet+=100*(1-callP)+callP*called;
     fold[j]+=100*bet;call[j]+=called*bet;
   }
   ev+=evBet*bet+evCheck*(1-bet);
   upper+=Math.max(evBet,evCheck);
   lower+=evCheck*(1-bet);
 }
 lower+=fold.reduce((s,f,j)=>s+Math.min(f,call[j]),0);
 assert.equal(count,1830);
 assert(lower<=ev+1e-8 && ev<=upper+1e-8);
 return {count,ipEV:ev/count,ipFloor:lower/count,ipCeiling:upper/count,gap:(upper-lower)/(2*count),
   lowPairBet:bluff/18,middlePairCheck:check/24,highPairBet:value/24};
}
const teaching=score(true),sampled=score(false);
assert.ok(Math.abs(teaching.ipEV-123900/1830)<1e-9 && teaching.gap<1e-9);
console.log(JSON.stringify({game,stats,teaching,sampled}));
