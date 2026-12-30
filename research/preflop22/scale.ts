// Replication panel. Preserve every setting except training count and RNG seed.
import { mkdtempSync,rmSync,readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {buildPreflop,solvePreflop,type PreflopSpot} from './index.js';

const originals = readFileSync(new URL('runs.ndjson',import.meta.url),'utf8').trim()
  .split('\n').map(row=>JSON.parse(row).input as PreflopSpot);
const tmp=mkdtempSync(join(tmpdir(),'riffle-preflop-scale-'));
try {
  const binary=buildPreflop(join(tmp,'run'));
  for (const [n,factor,seed] of [[9,10,22339],[6,5,22336]]) {
    const game = originals.find(x=>x.stacks.length===n)!;
    const input={...game,deals:game.deals*factor,seed};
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
