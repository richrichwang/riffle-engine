import { execFileSync } from 'node:child_process';
import { linkSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cardId } from '../../shared/analyzer.js';
import { rangeFromText } from '../solver/ranges.js';

export interface Menu {
  /** Raise-to chips before the flop, fractions of pot after calling on later streets. */
  sizes: number[];
  maxRaises?: number;
  includeAllIn?: boolean;
  /** On postflop streets, which seats must check before the first bet? */
  checkOnly?: number[];
}
export interface TableSpot {
  /** Original stacks for a preflop solve. For a postflop start give the remaining stacks. */
  stacks: number[];
  /** SB, BB, UTG ... BTN. At two seats the button is the SB. */
  ranges: string[];
  blinds?: [number,number];
  ante?: number;
  /** Optional 3–5 public cards. Postflop starts require a positive dead pot. */
  board?: string;
  pot?: number;
  /** All seats have the same action menu on a street, subject to legal prices and stacks. */
  preflop: Menu;
  flop: Menu;
  turn: Menu;
  river: Menu;
  rake?: { rate:number; cap:number; noFlopNoDrop?:boolean };
  /** Mutually exclusive with rake or a postflop start. Payouts in finishing order,
   * bounties in seat order. All amounts share a single currency. */
  tournament?: { payouts:number[]; bounties?:number[] };
  encoding?: 'exact'|'compact';
  deals: number;
  testDeals?: number;
  /** Evaluate two simple unilateral replacements for every seat on this many test deals. */
  deviationDeals?: number;
  seed?: number;
  maxRows?: number;
  /** Optional additional pooled action estimates for held-out misses, 0 by default. */
  poolRows?: number;
  /** Export eligible fallback estimates separately from the primary policies. */
  exportPool?: boolean;
  /** '' is the root, '*' requests every trained row. Actions are slash-separated. */
  histories?: string[];
}

export interface TablePolicy {
  history: string;
  seat: number;
  street: number;
  bucket: string;
  actions: string[];
  updates: number;
  strategy: number[];
}
interface PairedGain {
  control: number;
  pooled: number;
  delta: number;
  pairedSE: number;
}
export interface TableResult {
  pool?: {
    rows: number;
    rejectedUpdates: number;
    policies?: {key: string; samples: number; strategy: number[]}[];
    pressure?: PairedGain;
    passive?: PairedGain;
    streets: {controlQueries: number; controlHits: number; controlFallback: number; fallbackHits: number}[];
  };
  encoding:'exact'|'compact';
  deals:number;
  testDeals:number;
  deviationDeals:number;
  seed:number;
  maxRows:number;
  trainSeconds:number;
  trainAttempts:number;
  trainingLeaves:number;
  saturatedVisits:number;
  rows:number;
  peakKiB?: number;
  fee:number;
  policies:TablePolicy[];
  seats:{
    ev:number; se:number; netChips:number; bounty:number; initialIcm?:number;
    passiveGain?:number; passiveSE?:number; pressureGain?:number; pressureSE?:number;
  }[];
  streets:{rows:number; trainVisits:number; queries:number; hits:number}[];
}

export function buildTable(output:string):string {
  const target=resolve(output);
  const work=mkdtempSync(join(dirname(target),'.table23-'));
  const exe=join(work,'solver');
  try {
    execFileSync(process.env.CXX || 'c++',[
      '-std=c++17','-O3','-ffp-contract=off',
      fileURLToPath(new URL('./solve.cpp',import.meta.url)),
      fileURLToPath(new URL('../../competition/equity.cpp',import.meta.url)),'-o',exe
    ]);
    linkSync(exe,target);
    return target;
  } finally {
    rmSync(work,{recursive:true,force:true});
  }
}

function checked(value:number,lo:number,hi:number,name:string,whole=true) {
  if(!Number.isFinite(value) || value<lo || value>hi || (whole && !Number.isInteger(value)))
    throw new RangeError('Invalid '+name);
  return value;
}
function flag(x:boolean|undefined) {
  if(x!==undefined && typeof x!=='boolean') throw new TypeError('Expected boolean');
  return Number(x??true);
}
function prepare(s:TableSpot) {
  if (!Array.isArray(s.stacks) || !Array.isArray(s.ranges)) throw new Error('Specify stacks and ranges');
  const n=checked(s.stacks.length,2,9,'seat count');
  if(s.ranges.length!==n)throw new Error('Need one range per seat');
  const blinds=s.blinds??[1,2];
  if(!Array.isArray(blinds)||blinds.length!==2)throw new Error('Expected small and big blinds');
  const bb=checked(blinds[1],1,1e6,'big blind');
  const sb=checked(blinds[0],1,bb,'small blind');
  const ante=checked(s.ante??0,0,1e6,'ante');
  const tokens=s.board?.trim().split(/\s+/).filter(Boolean)??[];
  if(!tokens.every(t=>/^[2-9TJQKA][cdhs]$/.test(t)))throw new Error('Invalid public card');
  const board=tokens.map(cardId);
  const street=[0,3,4,5].indexOf(board.length);
  if(street<0||new Set(board).size!==board.length)throw new Error('Invalid board');
  const pot=checked(s.pot??0,street?1:0,street?1e7:0,'pot');
  if(street && ante)throw new Error('Ante only at preflop start');
  const fee=s.rake??{rate:0,cap:0};
  const rate=checked(fee.rate,0,1,'rake',false);
  if(rate===1)throw new Error('Rake must leave a positive payout');
  const cap=checked(fee.cap,0,1e7,'rake cap',false);
  const t=s.tournament;
  if(t) {
    if(street || s.rake)throw new Error('Tournament requires preflop and no cash rake');
    if(!Array.isArray(t.payouts) || !t.payouts.length || t.payouts.length>n ||
       !(t.payouts[0]>0) || (t.bounties!==undefined && (!Array.isArray(t.bounties)||t.bounties.length!==n)))
      throw new Error('Invalid payouts or bounty vector');
    t.payouts.forEach((z,j)=>checked(z,0,j===0?1e9:t.payouts[j-1],'payout',false));
  }
  const encoding=s.encoding??'compact';
  if(!['exact','compact'].includes(encoding))throw new Error('Unknown encoding');
  const input=[n,sb,bb,ante,street,pot,rate,cap,flag(fee.noFlopNoDrop),Number(!!t),
               Number(encoding==='exact'),...board];
  for(let p=0;p<n;++p) {
    input.push(checked(s.stacks[p],1,1e6,'stack'));
    if(t)input.push(t.payouts[p]??0,checked(t.bounties?.[p]??0,0,1e9,'bounty',false));
  }
  for(const [round,m] of [s.preflop,s.flop,s.turn,s.river].entries()) {
    if(!Array.isArray(m?.sizes)||m.sizes.length>8)throw new Error('Expected a menu for each street');
    const checks=m.checkOnly??[];
    if(!Array.isArray(checks) || (round===0 && checks.length) || new Set(checks).size!==checks.length)
      throw new Error('Invalid checkOnly seats');
    const mask=checks.reduce((acc,p)=>acc|(1<<checked(p,0,n-1,'seat')),0);
    input.push(checked(m.maxRaises??2,0,8,'maxRaises'),flag(m.includeAllIn),mask,m.sizes.length);
    let prev=0;
    for(const size of m.sizes) {
      if(size<=prev)throw new Error('Sizes must increase');
      prev=checked(size,0,round===0?1e6:20,'size',round===0);
      input.push(size);
    }
  }
  for(const r of s.ranges) {
    const entries=rangeFromText(r,board);
    if(!entries.length) throw new Error('Empty range after blockers');
    input.push(entries.length);
    for(const {hand:[a,b],weight} of entries)input.push(a,b,weight);
  }
  const deals=checked(s.deals,n,1e9,'deals');
  const testDeals=checked(s.testDeals??10000,2,1e9,'testDeals');
  const deviationDeals=checked(s.deviationDeals??0,0,testDeals,'deviationDeals');
  if(deviationDeals===1)throw new Error('At least two paired deviation deals required');
  const seed=checked(s.seed??23,0,2147483647,'seed');
  const maxRows=checked(s.maxRows??300000,1,1e6,'maxRows');
  const poolRows=checked(s.poolRows??0,0,100000,'poolRows');
  const exportPool=flag(s.exportPool??false);
  if(exportPool && !poolRows)throw new Error('exportPool requires a positive poolRows');
  if(poolRows && (encoding==='exact' || t || rate))
    throw new Error('Pooling requires compact, unraked cash play');
  const histories=s.histories??[''];
  if(!Array.isArray(histories) || histories.length>5000 ||
     (histories.includes('*') && histories.length!==1) ||
     histories.some(h=>typeof h!=='string'||h.length>3600 ||
       (h!=='' && h!=='*' && !h.split('/').every(a=>/^(X|C|F|R[1-9]\d{0,6})$/.test(a)))))
    throw new Error('Invalid histories');
  input.push(deals,testDeals,deviationDeals,maxRows,seed,histories.length);
  const text=input.join(' ')+'\n'+histories.map(h=>h||'-').join('\n')+'\n'+
    (poolRows ? poolRows+(exportPool ? ' 1':'')+'\n' : '');
  return {text,info:{deals,testDeals,deviationDeals,maxRows,seed,encoding}};
}

/** Encode one input for the native CLI, including blocked, weighted ranges. */
export function tableInput(spot:TableSpot):string {
  return prepare(spot).text;
}

/** Local CPU experiment. Run only a trusted binary built from these sources. */
export function solveTable(spot:TableSpot,binary:string):TableResult {
  const {text,info}=prepare(spot);
  const body=JSON.parse(execFileSync(resolve(binary),[],{
    input:text,encoding:'utf8',maxBuffer:64*1024*1024,stdio:['pipe','pipe','pipe']
  }));
  return {...body,...info};
}
