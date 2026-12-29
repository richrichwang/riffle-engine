// Kuhn poker solved with counterfactual regret minimization (CFR).
// Three cards (J, Q, K as 0, 1, 2), one card each, ante 1, one bet of 1.
import { normalize, regretMatching } from './regret.js';

export type InfoNode = { regretSum: number[]; strategySum: number[] };
/** Information set key -> [P(pass), P(bet)]. */
export type Strategy = Record<string, number[]>;

const TERMINAL = ['pp', 'bp', 'bb', 'pbp', 'pbb'];
export const P1_KEYS = ['J', 'Q', 'K', 'Jpb', 'Qpb', 'Kpb'];
export const P2_KEYS = ['Jp', 'Qp', 'Kp', 'Jb', 'Qb', 'Kb'];
const DEALS = [0, 1, 2].flatMap((a) => [0, 1, 2].filter((b) => b !== a).map((b) => [a, b]));

export const isTerminal = (history: string) => TERMINAL.includes(history);

/** Player 1's payoff at a terminal history. p = pass (check or fold), b = bet (bet or call). */
export function payoff(card1: number, card2: number, history: string): number {
  if (history === 'bp') return 1; // player 2 folded
  if (history === 'pbp') return -1; // player 1 folded
  const sign = card1 > card2 ? 1 : -1;
  return history === 'pp' ? sign : 2 * sign; // showdown for the antes, or for antes plus bets
}

/** What the acting player can see: their own card and the betting. */
export const infosetKey = (card: number, history: string) => 'JQK'[card] + history;

/**
 * One CFR walk of one deal. Returns the expected payoff to player 1 from this history on.
 * reach1 and reach2 are each player's own probability of playing to this point.
 */
function cfr(
  nodes: Map<string, InfoNode>,
  strategies: Map<string, number[]>,
  cards: number[],
  history: string,
  reach1: number,
  reach2: number,
): number {
  if (isTerminal(history)) return payoff(cards[0], cards[1], history);
  const player = history.length % 2;
  const key = infosetKey(cards[player], history);
  let node = nodes.get(key);
  if (node === undefined) {
    node = { regretSum: [0, 0], strategySum: [0, 0] };
    nodes.set(key, node);
  }
  // Every visit to an information set within one iteration must use the same strategy.
  let strategy = strategies.get(key);
  if (strategy === undefined) {
    strategy = regretMatching(node.regretSum);
    strategies.set(key, strategy);
  }
  const actionValue = [0, 0];
  let nodeValue = 0;
  for (let a = 0; a < 2; a++) {
    actionValue[a] = cfr(
      nodes,
      strategies,
      cards,
      history + 'pb'[a],
      player === 0 ? reach1 * strategy[a] : reach1,
      player === 1 ? reach2 * strategy[a] : reach2,
    );
    nodeValue += strategy[a] * actionValue[a];
  }
  const sign = player === 0 ? 1 : -1; // values are player 1's, so flip them for player 2
  const opponentReach = player === 0 ? reach2 : reach1;
  const ownReach = player === 0 ? reach1 : reach2;
  for (let a = 0; a < 2; a++) {
    // Regret: weighted by the OPPONENT's reach. Average: weighted by the player's OWN reach.
    node.regretSum[a] += opponentReach * sign * (actionValue[a] - nodeValue);
    node.strategySum[a] += ownReach * strategy[a];
  }
  return nodeValue;
}

export function train(iterations: number): Map<string, InfoNode> {
  const nodes = new Map<string, InfoNode>();
  for (let t = 0; t < iterations; t++) {
    const strategies = new Map<string, number[]>();
    for (const deal of DEALS) cfr(nodes, strategies, deal, '', 1, 1);
  }
  return nodes;
}

/** The answer: each information set's strategy sum, normalized. */
export function averageStrategy(nodes: Map<string, InfoNode>): Strategy {
  const out: Strategy = {};
  for (const [key, node] of nodes) out[key] = normalize(node.strategySum);
  return out;
}

/** Expected payoff to player 1 when both players follow the table. */
export function gameValue(strategy: Strategy): number {
  const walk = (cards: number[], history: string, probability: number): number => {
    if (isTerminal(history)) return probability * payoff(cards[0], cards[1], history);
    const s = strategy[infosetKey(cards[history.length % 2], history)];
    return (
      walk(cards, history + 'p', probability * s[0]) +
      walk(cards, history + 'b', probability * s[1])
    );
  };
  return DEALS.reduce((sum, deal) => sum + walk(deal, '', 1 / DEALS.length), 0);
}

/**
 * Best responses by trying all 2^6 = 64 deterministic strategies for each player.
 * Exploitability is 0 exactly when the table is a Nash equilibrium.
 */
export function exploitability(strategy: Strategy) {
  let br1 = -Infinity;
  let br2 = -Infinity;
  for (let code = 0; code < 64; code++) {
    const try1 = { ...strategy };
    const try2 = { ...strategy };
    for (let k = 0; k < 6; k++) {
      const bet = (code >> k) & 1;
      try1[P1_KEYS[k]] = [1 - bet, bet];
      try2[P2_KEYS[k]] = [1 - bet, bet];
    }
    br1 = Math.max(br1, gameValue(try1));
    br2 = Math.max(br2, -gameValue(try2));
  }
  return { br1, br2, nashConv: br1 + br2, exploitability: (br1 + br2) / 2 };
}
