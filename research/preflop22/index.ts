import { execFileSync } from 'node:child_process';
import { linkSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cardName, handClass } from '../../shared/analyzer.js';
import { rangeFromText } from '../solver/ranges.js';

export interface PreflopSpot {
  /** Stack before posting, in seat order SB, BB, UTG, ..., BTN. Heads-up SB is BTN. */
  stacks: number[];
  ranges: string[];
  blinds?: [number,number];
  /** Total preflop commitments in chips. The engine filters illegal raises per node. */
  raisesTo: number[];
  includeAllIn?: boolean;
  maxRaises?: number;
  /** Total accepted training deals, one traverser per deal. */
  deals: number;
  /** Additional deals per seat to fit a unilateral deviation against the frozen policy. */
  responseDeals?: number;
  /** Independent deals for paired value and deviation measurement. */
  testDeals?: number;
  seed?: number;
  snapshotStride?: number;
  /** Auto groups suit-equivalent holdings only when every seat's weights are suit symmetric. */
  buckets?: 'auto'|'combo'|'class';
  /** Freeze to 255 probability units per row before opponent-response training and evaluation. */
  quantize?: boolean;
  /** Deal full-uniform ranges without rejection after weighted seats. Defaults to true. */
  directUniform?: boolean;
  /** Root is ''. Public actions use F, X, C and R followed by chips. '*' exports all nodes. */
  histories?: string[];
}

export interface PreflopPolicy {
  history: string;
  seat: number;
  actions: string[];
  hands: Record<string,{ visits:number; strategy:number[] }>;
}
export interface PreflopResult {
  peakKiB?: number;
  decisions: number;
  terminals: number;
  infosets: number;
  unvisited: number;
  actionSlots: number;
  maxRoundingTV: number;
  trainAttempts: number;
  trainNodeVisits: number;
  trainSeconds: number;
  snapshots: number;
  seats: {ev:number;se:number;deviationGain?:number;deviationSE?:number}[];
  policies: PreflopPolicy[];
  buckets: 'combo'|'class';
  combos: number[];
  deals: number;
  responseDeals: number;
  testDeals: number;
  quantized: boolean;
  seed: number;
}

function bounded(x:number, lo:number, hi:number, name:string) {
  if (!Number.isInteger(x) || x < lo || x > hi) throw new RangeError('Invalid ' + name);
  return x;
}

export function buildPreflop(output:string):string {
  const path = resolve(output);
  const folder = mkdtempSync(join(dirname(path),'.preflop-'));
  const exe = join(folder,'preflop');
  try {
    execFileSync(process.env.CXX || 'c++', [
      '-std=c++17','-O3','-ffp-contract=off',
      fileURLToPath(new URL('./solve.cpp', import.meta.url)),
      fileURLToPath(new URL('../../competition/equity.cpp', import.meta.url)),
      '-o',exe
    ]);
    linkSync(exe,path);
    return path;
  } finally {
    rmSync(folder,{force:true,recursive:true});
  }
}

function prepare(s: PreflopSpot) {
  if (!Array.isArray(s.stacks) || !Array.isArray(s.ranges) || !Array.isArray(s.raisesTo))
    throw new Error('Specify stacks, ranges and raisesTo');
  const n = bounded(s.stacks.length,2,9,'seat count');
  if (s.ranges.length !== n) throw new Error('Expected one range per seat');
  const blinds = s.blinds ?? [1,2];
  if (blinds.length !== 2) throw new Error('Provide small and big blinds');
  const bb = bounded(blinds[1],1,1e6,'big blind');
  const sb = bounded(blinds[0],1,bb,'small blind');
  const cap = bounded(s.maxRaises ?? 2,0,8,'raise cap');
  if (s.raisesTo.length > 8) throw new RangeError('At most eight explicit raises');
  let previous = 0;
  for (const z of s.raisesTo) previous = bounded(z,previous+1,1e6,'raise-to menu');
  const request = s.buckets ?? 'auto';
  if (!['auto','combo','class'].includes(request)) throw new RangeError('Invalid buckets');
  for (const option of [s.includeAllIn,s.quantize,s.directUniform])
    if (option !== undefined && typeof option !== 'boolean') throw new Error('Expected a boolean');
  let symmetric = true;
  const ranges = s.ranges.map((range) => {
    const groups = new Map<string,{count:number;weight:number}>();
    const hands = rangeFromText(range,[]);
    if (!hands.length) throw new Error('Each seat needs a non-empty range');
    const data = hands.map(({hand:[a,b], weight}) => {
      const cards = [cardName(b),cardName(a)];
      const name = handClass(cards);
      const group = groups.get(name) ?? {count:0,weight};
      group.count++;
      if (group.weight !== weight) symmetric = false;
      groups.set(name,group);
      return {a,b,name,combo:cards.join(''),weight};
    });
    for (const [name,g] of groups) {
      const expected = name.length===2 ? 6 : name.endsWith('s') ? 4 : 12;
      if (g.count !== expected) symmetric = false;
    }
    return data;
  });
  if (request === 'class' && !symmetric)
    throw new Error('Suit-asymmetric ranges require exact combos');
  const buckets: 'class'|'combo' = symmetric && request !== 'combo' ? 'class' : 'combo';
  const input = [[n,sb,bb,cap,Number(s.includeAllIn ?? true),s.raisesTo.length,...s.raisesTo].join(' ')];
  const labels:string[][] = [];
  for (let p=0; p<n; p++) {
    const stack = bounded(s.stacks[p],1,1e6,'stack');
    const ids = new Map<string,number>();
    input.push(stack+' '+ranges[p].length);
    for (const row of ranges[p]) {
      const name = buckets==='class' ? row.name : row.combo;
      if (!ids.has(name)) ids.set(name,ids.size);
      input.push([row.a,row.b,ids.get(name),row.weight].join(' '));
    }
    labels.push([...ids.keys()]);
  }
  const deals = bounded(s.deals,n,1e9,'training deals');
  const responseDeals = bounded(s.responseDeals ?? 0,0,1e9,'response deals');
  const testDeals = bounded(s.testDeals ?? 50000,2,1e9,'test deals');
  const stride = bounded(s.snapshotStride ?? Math.ceil(deals/64),1,1e9,'snapshot stride');
  const seed = bounded(s.seed ?? 1,0,0x7fffffff,'seed');
  const quantized = s.quantize ?? false;
  const queries = s.histories ?? [''];
  if (!Array.isArray(queries) || queries.length>50000 || new Set(queries).size!==queries.length ||
       (queries.includes('*') && queries.length!==1)) throw new Error('Invalid histories');
  input.push([deals,responseDeals,testDeals,stride,Number(s.directUniform ?? true),seed,Number(quantized),queries.length].join(' '));
  for (const h of queries) {
    if (typeof h !== 'string' || h.length>720 ||
        (h !== '' && h !== '*' && !h.split('/').every(a=>/^(?:F|X|C|R[1-9]\d{0,6})$/.test(a))))
       throw new Error('Invalid action history');
    input.push(h||'-');
  }
  return {input:input.join('\n'),labels,info:{buckets,combos:ranges.map(r=>r.length),
    deals,responseDeals,testDeals,quantized,seed}};
}

/** One fixed-menu preflop solve, followed by a five-card checkdown.
 * Use only a trusted, locally built executable. */
export function solvePreflop(spot:PreflopSpot, binary:string):PreflopResult {
  const {input,labels,info} = prepare(spot);
  const raw = JSON.parse(execFileSync(resolve(binary),[],{
    input,encoding:'utf8',maxBuffer:64 * 1024 * 1024,stdio:['pipe','pipe','pipe']
  }));
  type NativeRow = Omit<PreflopPolicy,'hands'> & {rows:number[][]};
  const policies = raw.policies.map(({history,seat,actions,rows}:NativeRow) => ({
    history,seat,actions,
    hands: Object.fromEntries(rows.map(([visits,...strategy],k) =>
      [labels[seat][k],{visits,strategy}]))
  }));
  return {...raw,...info,policies};
}
