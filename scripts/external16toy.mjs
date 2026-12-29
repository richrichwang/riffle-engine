// A published teaching equilibrium on a board with four deuces.
// See https://blog.gtowizard.com/exploitative-dynamics/ ("Demonstration").
// The public article gives aggregate percentages. This is one suit-symmetric
// realization with the exact 2/3 bluff rate, not a commercial engine export.
import { cardId, cardName } from '../shared/analyzer.ts';
import { rangeFromText } from '../research/solver/river.ts';
import { compareExternal } from '../research/solver/external16.ts';
const game = {
  board: '2s 2h 2d 2c 3s',
  pot: 100,
  stack: 100,
  oop: 'JJ-77',
  ip: '44+',
  betSizes: [[], [1]],
  raiseSizes: [],
  maxRaises: 0,
};
const cards = game.board.split(' ').map(cardId);
function mixes(range, frequency) {
  return rangeFromText(range, cards).map(({ hand }) => {
    const id = hand.map(cardName).join('');
    const p = frequency(id[0]);
    return [id, 1 - p, p];
  });
}
const profile = {
  format: 'riffle-full-policy-1',
  source: 'GTO Wizard river teaching example, symmetric completion',
  game,
  nodes: [
    {
      board: game.board,
      player: 1,
      line: ['check'],
      actions: ['check', 'bet 100'],
      rows: mixes(game.ip, (r) => ('AKQJ'.includes(r) ? 1 : '456'.includes(r) ? 2 / 3 : 0)),
    },
    {
      board: game.board,
      player: 0,
      line: ['check', 'bet 100'],
      actions: ['fold', 'call'],
      rows: mixes(game.oop, (r) => ({ J: 1, T: 0.808, 9: 0.324, 8: 0.216, 7: 0.152 })[r]),
    },
  ],
};
switch (process.argv[2]) {
  case 'game':
    console.log(JSON.stringify(game));
    break;
  case 'profile':
    console.log(JSON.stringify(profile));
    break;
  default:
    console.log(JSON.stringify(compareExternal(game, profile, 5000), null, 2));
}
