import { resolve } from 'node:path';
import { solveTable, type Menu, type TableSpot } from './index.js';

const binary=resolve(process.argv[2]);
const open:Menu={sizes:[0.5],maxRaises:1,includeAllIn:false};
const raises:Menu={sizes:[0.5,1],maxRaises:2,includeAllIn:true};
const shared:TableSpot={
  stacks:[40,60,100],ranges:['random','random','random'],
  preflop:{sizes:[5],maxRaises:1,includeAllIn:false},flop:open,turn:open,river:open,
  deals:100000,testDeals:20000,deviationDeals:3000,seed:230093,histories:[],maxRows:600000,
};
function study(id:string,spot:TableSpot) {
  const result=solveTable(spot,binary);
  console.log(JSON.stringify({id,spot,result}));
}
study('weighted-river',{...shared,board:'Qs Jh 2h 9d Tc',pot:24,encoding:'exact',
  ranges:['99+,A9s+,KJs+,54s:0.2','88+,JTs+,QJs,AJ+:0.55','66+,A5s-A2s,ATs+,KQs:0.8'],
  river:raises,deals:180000});
study('three-cash',{...shared,rake:{rate:0.05,cap:2}});
study('three-icm-ko',{...shared,ante:1,tournament:{payouts:[100,45],bounties:[20,10,5]},
  preflop:{sizes:[5],maxRaises:1,includeAllIn:true},deals:40000});
for(const n of [6,9]) for(const deals of [20000,200000])
  study('cash-'+n+'-'+deals,{...shared,stacks:Array.from({length:n},(_,p)=>40+p*5),
    ranges:Array(n).fill('random'),deals});
