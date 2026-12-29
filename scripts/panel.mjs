// Stylized, mixed-frequency starting ranges. Each seat's last matching entry wins.
import { cardName } from '../shared/analyzer.ts';
export const templates = [
  {
    name: 'BB vs BTN',
    pot: 100,
    stack: 200,
    bets: [0.5, 1, 1.5],
    raises: [1],
    cap: 1,
    oop: '22+,A2s+,K2s+,Q3s+,J4s+,T6s+,96s+,85s+,74s+,64s+,53s+,43s,A2o+,K8o+,Q9o+,J9o+,T8o+,98o,JJ+:0.25,AQs+:0.25,AKo:0.25,KQs:0.5,A2o:0.5',
    ip: '22+,A2s+,K2s+,Q5s+,J7s+,T7s+,97s+,86s+,75s+,64s+,54s,A2o+,K8o+,Q9o+,J9o+,T9o,A2o:0.5,K8o:0.5,64s:0.5',
  },
  {
    name: '3-bet',
    pot: 100,
    stack: 125,
    bets: [0.25, 0.75, 1.25],
    raises: [1],
    cap: 1,
    oop: '77+,A8s+,A2s:0.5,A3s:0.5,A4s,A5s,K9s+,QTs+,JTs,T9s,98s:0.5,87s:0.5,AJo+,KQo,ATo:0.5,KJo:0.5',
    ip: '44+,A8s+,A5s,A4s,K9s+,Q9s+,J9s+,T8s+,98s,87s,76s,65s,AJo+,KQo,AA:0.25,KK:0.25,AKs:0.25,AKo:0.5,44:0.5',
  },
  {
    name: 'BB vs CO',
    pot: 100,
    stack: 300,
    bets: [0.5, 1, 2],
    raises: [1.5],
    cap: 1,
    oop: '22+,A2s+,K4s+,Q7s+,J7s+,T7s+,97s+,86s+,75s+,64s+,54s,A8o+,K9o+,QTo+,JTo,TT+:0.25,AQs+:0.25,AKo:0.25',
    ip: '22+,A2s+,K6s+,Q8s+,J8s+,T8s+,97s+,87s,76s,65s,54s:0.5,A8o+,KTo+,QTo+,JTo,22:0.5,33:0.5',
  },
];
export function panel(seed = 973411, repeats = 4) {
  const games = [];
  for (let j = 0; j < repeats; j++)
    for (const template of templates) {
      const deck = Array.from({ length: 52 }, (_, i) => cardName(i)),
        cards = [];
      for (let k = 0; k < 5; k++) {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        cards.push(deck.splice(Math.floor((seed / 2 ** 32) * deck.length), 1)[0]);
      }
      games.push({ ...template, board: cards.join(' ') });
    }
  return games;
}
