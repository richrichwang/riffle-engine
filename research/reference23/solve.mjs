import {buildNative,solveWideNative} from './research/solver/native.ts';
import {cardId,cardName} from './shared/analyzer.ts';
import {rangeFromText} from './research/solver/ranges.ts';
import {readFileSync,existsSync} from 'fs';
const dir=process.env.RIFFLE_TEST_DIR+'/';
const binary=buildNative(dir+'solver');
const edge=JSON.parse(readFileSync('research/solver/open19-games.json'))[0];
const pio=JSON.parse(readFileSync('research/solver/external16.json'));
for(const [g,n] of [[edge,60],[pio,220]]){
try{
const {policies,...r}=solveWideNative({...g,budgetMs:0,iterations:n},{binary,threads:9});
const board=g.board.split(' ').map(cardId);
const [left,right]=[g.oop,g.ip].map(s=>rangeFromText(s,board));
const key=h=>h.map(cardName).sort().join('');
const id=s=>[s.slice(0,2),s.slice(2)].sort().join('');
const root=policies[0];
if(n===220) console.error(JSON.stringify(root)); const probs=new Map(root.rows.map(([h,...p])=>[id(h),p]));
let mass=0,bet=0;
for(const {hand,weight} of left) {
 const m=right.filter(r=>!r.hand.some(x=>hand.includes(x))).reduce((x,r)=>x+r.weight,0)*weight;
 mass+=m;bet+=m*(1-probs.get(key(hand))[0]);
}
console.log(JSON.stringify({board:g.board,pot:g.pot,actions:root.actions,openingBet:bet/mass,...r}));
}catch(e){throw e;}
}
