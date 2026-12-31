// Riffle's betting tree as a TexasSolver tree file. See research/solver/peers2.md.
//
// TexasSolver's console builds its tree from bet-size settings: it has no command for the
// raise limit, rounds sizes its own way and sizes raises by another formula than Riffle. So
// the tree is not described to it in settings at all. It is written out node by node in the
// tree-file layout that TexasSolver's own loader reads (`GameTree(file, deck)`, the layout of
// its resources/gametree files), and scripts/peers2/texas-driver lists the loaded tree back
// for comparison with Riffle's.
//
// Seats: TexasSolver's player 0 is in position, player 1 out of position; Riffle's seat 0 is
// out of position. Amounts in "bet_N" and "raise_N" are the chips the action adds.
// Payoffs are net of what a seat had put in before the tree starts (half the pot each), as
// TexasSolver's own builder writes them.
//
// One correction is built in. Where a card is dealt, TexasSolver weights every runout by
// 1 / (52 - board cards - 2), in its solver and in its best response alike, while each pair
// of hands has only 52 - board cards - 4 runouts. Every payoff after a dealt card is
// therefore worth (48 - b) / (50 - b) of its face value to it. `compensate` scales the
// payoffs after each dealt card by the inverse, so that the game it solves and reports on is
// the game Riffle solves. The audit of scripts/peers2-run.py shows which of the two matches.
import assert from 'node:assert/strict';

const ROUNDS = ['flop', 'turn', 'river'];
/** What a payoff after a card dealt onto `b` board cards must be multiplied by. */
export const dealFactor = (b) => (50 - b) / (48 - b);

export function texasTree(config, abstract, { compensate = true } = {}) {
  const first = config.board.trim().split(/\s+/).length;
  const half = config.pot / 2;
  const round = (cards) => ROUNDS[cards - 3];
  const potOf = (chips) => config.pot + chips[0] + chips[1];
  let nodes = 0;
  const showdown = (chips, cards, scale) => {
    assert.equal(chips[0], chips[1]);
    nodes++;
    const [oop, ip] = chips.map((x) => (half + x) * scale);
    // Keyed by the winner; each row is [in position, out of position].
    return { meta: { round: 'river', pot: potOf(chips), node_type: 'Showdown', payoffs: { 0: [oop, -oop], 1: [-ip, ip], tie: [0, 0] } } };
  };
  function decision(node, cards, scale) {
    nodes++;
    const seat = node.player;
    const actions = [], children = [];
    node.actions.forEach((label, i) => {
      const child = node.children[i];
      const added = child.chips[seat] - node.chips[seat];
      if (label === 'fold') {
        const loss = (half + node.chips[seat]) * scale;
        nodes++;
        actions.push('fold');
        // `player` of an end is the seat that wins it.
        children.push({ meta: { round: round(cards), pot: potOf(node.chips), player: seat === 0 ? 0 : 1, node_type: 'Terminal', payoff: seat === 0 ? [loss, -loss] : [-loss, loss] } });
        return;
      }
      actions.push(label === 'check' || label === 'call' ? label : (label.startsWith('bet') ? 'bet_' : 'raise_') + added);
      if (child.deal) {
        nodes++;
        const next = compensate ? scale * dealFactor(cards) : scale;
        children.push({ meta: { round: round(cards + 1), pot: potOf(child.chips), node_type: 'Chance' }, children: [decision(child.child, cards + 1, next)] });
      } else if (child.end === 'showdown') {
        // All in before the river: the rest of the board is dealt with no more betting.
        let inner = scale;
        for (let k = 0; k < child.runout; k++) if (compensate) inner *= dealFactor(cards + k);
        let out = showdown(child.chips, cards + child.runout, inner);
        for (let k = child.runout; k > 0; k--) {
          nodes++;
          out = { meta: { round: round(cards + k), pot: potOf(child.chips), node_type: 'Chance' }, children: [out] };
        }
        children.push(out);
      } else children.push(decision(child, cards, scale));
    });
    return { meta: { round: round(cards), player: 1 - seat, pot: potOf(node.chips), node_type: 'Action' }, children_actions: actions, children };
  }
  const root = decision(abstract.root, first, 1);
  return { tree: { root }, nodes, compensated: compensate };
}
