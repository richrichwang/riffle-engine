import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {buildPreflop,solvePreflop,type PreflopSpot} from './index.js';

const three: PreflopSpot = {
  stacks:[35,80,60],
  raisesTo:[5,13],
  ranges:['random:20%,22+,A2s+,K6s+,Q8s+,87s,A4o+,K9o+',
          'random:35%,22+,A2s+,K4s+,Q7s+,J8s+,T8s+,A3o+,K8o+',
          'random:10%,33+,A2s+,K9s+,Q9s+,J9s+,T9s,98s,A8o+,KTo+'],
  deals:6_000_000, responseDeals:1_000_000, testDeals:500_000,
  seed:22031, maxRaises:2
};
const six: PreflopSpot = {
  stacks:[44,22,60,60,35,60],
  raisesTo:[6,16],
  ranges:Array(6).fill('random'),
  deals:8_000_000, responseDeals:500_000, testDeals:400_000,
  seed:22032, maxRaises:2,quantize:true
};
const nine: PreflopSpot = {
  stacks:[14,16,20,22,24,18,26,17,30],
  raisesTo:[],
  ranges:Array(9).fill('random'),
  deals:2_000_000,responseDeals:100_000,testDeals:100_000,
  seed:22033,maxRaises:1,quantize:true
};

const tmp=mkdtempSync(join(tmpdir(),'riffle-preflop-'));
try {
  const binary=buildPreflop(join(tmp,'run'));
  const specs = process.argv.includes('--rejection') ?
    [six,nine].map(x=>({...x,directUniform:false})) :
    [three,{...three,quantize:true},six,nine];
  for (const input of specs) {
    const start = performance.now();
    const {policies,...metrics} = solvePreflop(input,binary);
    const elapsedMs = performance.now()-start;
    const {seat,actions,hands} = policies[0];
    const examples = Object.fromEntries(['AA','AKs','T9s','72o'].map(h=>[h,hands[h]]));
    console.log(JSON.stringify({input,elapsedMs,metrics,root:{seat,actions,examples}}));
  }
} finally {
  rmSync(tmp,{recursive:true,force:true});
}
