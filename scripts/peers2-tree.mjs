// Riffle's betting tree in a form two other solvers can be fed and checked against.
// See research/solver/peers2.md.
//
//   node --import tsx scripts/peers2-tree.mjs prepare TREES.json OUT [--ids A,B] [--texas-plain]
//
// prepare  For every tree: Riffle's own street-menu tree (research/solver/river.ts
//          `buildTree`, the code the solver itself uses) written out as
//          - listing: every decision and every end of the abstract tree, one text line each;
//          - lines:   every bet and raise as the path that leads to it, parents first;
//          - hands:   both ranges hand by hand, as Riffle's range parser reads them;
//          Written to OUT/prep/ID.json, and the same tree as a TexasSolver tree file to
//          OUT/prep/ID.texas.json (scripts/peers2-texas.mjs). Nothing is solved.
//
// Text of one listing line:
//   decision  "path|player|actions|oop ip"
//   fold      "path|fold P|oop ip"          P folded
//   showdown  "path|showdown|oop ip"
// The path is the actions from the root, comma-separated, with "/" where a card is dealt.
// Amounts in "bet N" and "raise to N" are chips put in on the current street, as Riffle
// prints them. "oop ip" are the chips each seat has put in since the start of the tree.
// Actions are listed fold, check, call, then wagers by size.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = fileURLToPath(import.meta.url);
const REPO = resolve(HERE, '../..');
const here = (file) => import(pathToFileURL(resolve(REPO, file)).href);
export const menusOf = (c) => (c.turn ? [c, c.turn, c.river] : [c, c.river]);
const amountOf = (label) => Number(label.split(' ').at(-1));
const rank = (label) => (label === 'fold' ? -3 : label === 'check' ? -2 : label === 'call' ? -1 : amountOf(label));

/** The four workers, clocks and update counts every tree is run at here, whatever the file says. */
export function protocolOf(tree) {
  const flop = tree.config.board.trim().split(/\s+/).length === 3;
  return { threads: 4, iterations: flop ? 32 : 48, budgetMs: flop ? 3000 : 1000 };
}

/** Riffle's abstract tree: listing, wager lines and a nested copy with chips at every node. */
export async function abstractTree(config) {
  const { cardId } = await here('shared/analyzer.ts');
  const { buildTree, rangeFromText } = await here('research/solver/river.ts');
  const c = config;
  const menus = menusOf(c);
  const cards = c.board.trim().split(/\s+/).map(cardId);
  assert.equal(menus.length, 6 - cards.length, 'menus do not match the board');
  const ranges = [c.oop, c.ip].map((text) => rangeFromText(text, cards));
  const street = (s, base) => buildTree({ ...menus[s], board: cards, pot: c.pot + 2 * base, stack: c.stack - base, ranges }).root;
  const listing = [], lines = [];
  const counts = menus.map(() => 0);
  let ends = 0;
  // `chips` are totals since the start; `base` is what both had in when this street began.
  function walk(node, s, base, chips, path) {
    assert.equal(node.kind, 'decision');
    counts[s]++;
    const order = node.actions.map((label, i) => i).sort((a, b) => rank(node.actions[a]) - rank(node.actions[b]));
    const labels = order.map((i) => node.actions[i]);
    assert.equal(new Set(labels).size, labels.length);
    listing.push(`${path.join(',')}|${node.player}|${labels.join(',')}|${chips.join(' ')}`);
    const out = { player: node.player, street: s, chips: [...chips], actions: labels, children: [] };
    for (const i of order) {
      const label = node.actions[i], child = node.children[i];
      const after = [...chips];
      const next = [...path, label];
      if (label === 'fold') {
        assert.equal(child.kind, 'fold');
        assert.equal(child.folder, node.player);
        assert.equal(child.loss, c.pot / 2 + chips[node.player]);
        listing.push(`${next.join(',')}|fold ${node.player}|${after.join(' ')}`);
        ends++;
        out.children.push({ end: 'fold', folder: node.player, chips: after });
        continue;
      }
      if (label === 'check' || label === 'call') after[node.player] = after[1 - node.player];
      else {
        assert.ok(/^(bet|raise to) \d+$/.test(label), 'unexpected action ' + label);
        after[node.player] = base + amountOf(label);
        assert.ok(after[node.player] > after[1 - node.player] && after[node.player] <= c.stack);
        lines.push(next.filter((x) => x !== '/'));
      }
      if (child.kind === 'decision') {
        out.children.push(walk(child, s, base, after, next));
        continue;
      }
      assert.equal(child.kind, 'showdown');
      assert.equal(after[0], after[1]);
      assert.equal(child.amount, c.pot / 2 + base + (after[0] - base), 'showdown amount');
      if (s < menus.length - 1 && after[0] < c.stack) {
        next.push('/');
        out.children.push({ deal: true, chips: after, child: walk(street(s + 1, after[0]), s + 1, after[0], after, next) });
      } else {
        listing.push(`${next.join(',')}|showdown|${after.join(' ')}`);
        ends++;
        // An all-in before the river: the remaining cards are dealt with no more betting.
        out.children.push({ end: 'showdown', chips: after, runout: menus.length - 1 - s });
      }
    }
    return out;
  }
  const root = walk(street(0, 0), 0, 0, [0, 0], []);
  return { listing, lines, counts, ends, root, ranges, cards };
}

/** Both ranges as [name, weight] rows, cards in Riffle's names, e.g. "AsKs". */
export async function seatsOf(ranges) {
  const { cardName } = await here('shared/analyzer.ts');
  return ranges.map((range) => range.map(({ hand, weight }) => [hand.map(cardName).join(''), weight]));
}

/** The request scripts/peers2/pfs-adapter reads. `states` are full paths with cards, as the shared evaluator names them. */
export function pfsRequest(prep, { iterations = 0, budgetMs = 0, threads = 4, compress = false, tree = false, hold = 0, exportFile = '-', treeFile = '-', states = [] }) {
  const out = [prep.board, [prep.pot, prep.stack, iterations, budgetMs, threads, Number(compress), Number(tree), hold].join(' '), exportFile, prep.oop, prep.ip, treeFile];
  for (const seat of prep.hands) out.push(String(seat.length), ...seat.map(([name, weight]) => `${name} ${weight}`));
  out.push(String(prep.lines.length), ...prep.lines.map((line) => line.join(',')));
  out.push(String(states.length), ...states.map((path) => path.join(',')));
  assert.ok(out.every((x) => !/[\r\n\0]/.test(x)));
  return out.join('\n') + '\n';
}

export async function prepare(tree, { compensate = true } = {}) {
  const c = tree.config;
  const t = await abstractTree(c);
  if (tree.shape?.decisions) assert.deepEqual(t.counts, tree.shape.decisions, 'decision counts differ from the tree file');
  if (tree.shape?.showdownLines !== undefined) assert.equal(t.listing.filter((x) => x.includes('|showdown|')).length, tree.shape.showdownLines);
  const hands = await seatsOf(t.ranges);
  if (tree.shape?.hands) assert.deepEqual(hands.map((x) => x.length), tree.shape.hands);
  const { texasTree } = await import('./peers2-texas.mjs');
  const texas = texasTree(c, t, { compensate });
  return {
    id: tree.id, street: tree.street, board: c.board.trim().split(/\s+/).join(' '), pot: c.pot, stack: c.stack, oop: c.oop, ip: c.ip,
    protocol: protocolOf(tree), configSha256: createHash('sha256').update(JSON.stringify(c)).digest('hex'),
    decisions: t.counts, ends: t.ends, hands, lines: t.lines, listing: t.listing,
    texas: { nodes: texas.nodes, compensated: texas.compensated }, texasTree: texas.tree,
  };
}

if (process.argv[1] === HERE) {
  const [command, file, out, ...rest] = process.argv.slice(2);
  if (command !== 'prepare' || !file || !out) {
    console.error('Usage: node --import tsx scripts/peers2-tree.mjs prepare TREES.json OUT [--ids A,B] [--texas-plain]');
    process.exit(2);
  }
  const ids = rest.includes('--ids') ? new Set(rest[rest.indexOf('--ids') + 1].split(',')) : null;
  const data = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(data.format, 1);
  mkdirSync(join(out, 'prep'), { recursive: true });
  for (const tree of [...data.panel, ...(data.reserve ?? [])]) {
    if (ids && !ids.has(tree.id)) continue;
    const { texasTree, ...prep } = await prepare(tree, { compensate: !rest.includes('--texas-plain') });
    writeFileSync(join(out, 'prep', tree.id + '.json'), JSON.stringify(prep) + '\n');
    writeFileSync(join(out, 'prep', tree.id + '.texas.json'), JSON.stringify(texasTree) + '\n');
    console.log(`${tree.id} ${prep.board.padEnd(11)} decisions ${prep.decisions.join('/')} ends ${prep.ends} wager lines ${prep.lines.length} hands ${prep.hands.map((x) => x.length).join('x')} texas tree nodes ${prep.texas.nodes}`);
  }
}
