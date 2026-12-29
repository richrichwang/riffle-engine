import { templates } from './panel.mjs';
const range = (i) => ({ oop: templates[i].oop, ip: templates[i].ip });
const menu = (bets, raiseSizes, maxRaises = 1) => ({
  betSizes: [bets, bets],
  raiseSizes,
  maxRaises,
});
const large = menu([0.25, 0.5, 0.75, 1, 1.5], [0.5, 1], 2);
const capped = menu([0.5, 1], [0.5]);
const jam = 64; // greater than the stack-to-pot ratio at every street
export const cases = {
  turn: { ...range(1), board: 'Qh 7h 4s 9s', pot: 256, stack: 1536, ...large, river: large },
  flop: {
    ...range(1),
    board: 'Kd 9d 5c',
    pot: 256,
    stack: 256,
    ...capped,
    turn: capped,
    river: capped,
  },
  'rust-turn': {
    board: 'Jc 7c 2d Ts',
    pot: 256,
    stack: 2048,
    ...range(2),
    ...menu(
      [0.25, jam],
      [0.5, 0.625, 0.75, 0.875, 1, 1.125, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, jam],
    ),
    river: menu([0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 1, 1.25, 1.5, 2, jam], [jam]),
  },
  'rust-flop': {
    board: 'As 9s 6s',
    pot: 256,
    stack: 768,
    oop: 'TT+,AQs+,AJs:0.5,AKo:0.5,KQs',
    ip: '99+,AJs+,KQs:0.5,AKo:0.5',
    ...menu([0.25, 0.5, 0.75, 1, 1.5], [jam]),
    turn: menu([0.25, 0.5, 0.75], [jam]),
    river: menu([0.5, jam], [0.5, 0.75, 1]),
  },
};
// Additional locked boards for a separate three-way test. Each timed run
// uses the same 20 second setup + training clock across all three engines.
const medium = {
  oop: '88+,ATs+,A5s:0.5,A4s:0.5,KTs+,QTs+,JTs,T9s,98s:0.5,AQo+,KQo:0.5',
  ip: '77+,ATs+,A5s,A4s,KTs+,QTs+,JTs,T9s,98s,87s:0.5,AQo+,KQo:0.5,KK+:0.5',
};
cases['rust-a-turn'] = { ...cases['rust-turn'], ...medium, board: 'Ah 8d 6h 4s' };
cases['rust-b-turn'] = { ...cases['rust-turn'], ...range(1), board: 'Tc 9h 8s 7d' };
cases['rust-a-flop'] = {
  ...cases['rust-flop'],
  board: 'Ks Td 7s',
  oop: 'TT+,AQs+,KQs:0.5',
  ip: '99+,AJs+,KQs:0.5',
};
cases['rust-b-flop'] = { ...cases['rust-flop'], board: '5d 6d 7d', stack: 1024 };
export const budget = (name) =>
  /^rust-[ab]-/.test(name)
    ? { iterations: name.endsWith('flop') ? 32 : 56, budgetMs: 20000 }
    : name.endsWith('flop')
      ? { iterations: 32, budgetMs: 45000 }
      : { iterations: 56, budgetMs: 30000 };
export const upstream = '1a5b8bc75efbc004779bc3af0e44186a972b4d79';
