// node --import tsx scripts/native-bot.mjs /path/to/status3Bot.js
// Load only the reviewed version of the JsPoker entry. No vendored bot code.
import { createHash } from 'node:crypto';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { cardName } from '../shared/analyzer.ts';
import { evaluateArena } from '../research/solver/arena.ts';
import { toSpot } from '../research/solver/lab.ts';
import { buildNative, solveRiverBatchNative } from '../research/solver/native.ts';
import { distillPlaybook, playbookPolicy } from '../research/solver/playbook.ts';

const sha256 = 'eb0bcd7423f83b1b4e0179f97c0568b017dbdb84bedae3b539e2215f822f6abc';
if (!process.argv[2])
  throw Error('Supply the local status3Bot.js from the commit in native-bot.md');
const source = readFileSync(process.argv[2]);
assert.equal(createHash('sha256').update(source).digest('hex'), sha256, 'Unexpected bot version');
// Separate context for this legacy script's implicit globals. Only load trusted source.
const context = { module: { exports: {} } };
runInNewContext(source.toString('utf8'), context);
const bot = context.module.exports();
assert.equal(bot.info.name, 'status3Bot');
const [settings, , ...panel] = readFileSync(
  new URL('../research/solver/native-results.ndjson', import.meta.url),
  'utf8',
)
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line));
const bigBlind = 20,
  stack = 200,
  pot = 100;
const bets = [0.2, 0.5, 1, 2];
const spots = panel.map(({ range, board }) => {
  const template = settings.templates.find((t) => t.name === range);
  return toSpot({
    board,
    oop: template.oop,
    ip: template.ip,
    pot,
    stack,
    betSizes: [bets, bets],
    raiseSizes: [2],
    maxRaises: 1,
  });
});

// Translate each permissible public state and acting hand. The original code
// does not observe any of our hidden hands. Reject unmappable bet outputs.
function botRows(game) {
  const community = game.spot.board.map(cardName);
  const tables = [];
  let calls = 0;
  function visit(node, paid) {
    if (node.kind !== 'decision') return;
    const p = node.player;
    const call = paid[1 - p] - paid[p];
    assert.ok(call >= 0);
    const players = paid.map((amount, position) => ({
      position,
      blind: position ? bigBlind / 2 : bigBlind,
      wagered: pot / 2 + amount,
      chips: stack - amount,
      state: amount === stack ? 'allIn' : 'active',
    }));
    tables[node.id] = game.hands[p].map((hand) => {
      const self = { ...players[p], cards: hand.map(cardName) };
      const requested = bot.update({ self, players, community, state: 'river', betting: { call } });
      calls++;
      assert.ok(Number.isInteger(requested) && requested >= 0);
      const chips = Math.min(self.chips, requested);
      const action =
        chips < call
          ? 'fold'
          : chips === call
            ? call
              ? 'call'
              : 'check'
            : (call ? 'raise to ' : 'bet ') + (chips + paid[p]);
      const a = node.actions.indexOf(action);
      assert.ok(a >= 0, 'Unmatched action ' + action);
      return node.actions.map((_, i) => Number(i === a));
    });
    node.children.forEach((child, i) => {
      if (child.kind !== 'decision') return;
      const next = [...paid];
      const action = node.actions[i];
      if (action !== 'check') next[p] = Number(action.split(' ').at(-1));
      visit(child, next);
    });
  }
  visit(game.root, [0, 0]);
  return { calls, strategy: (d) => tables[d.id] };
}

const dir = mkdtempSync(join(tmpdir(), 'riffle-bot-'));
try {
  const binary = buildNative(join(dir, 'solver'));
  const games = solveRiverBatchNative(spots, 500, { binary, threads: 4, averaging: 'balanced' });
  for (const [i, game] of games.entries()) {
    const { calls, strategy } = botRows(game);
    const plans = [0, 1].map((seat) => {
      const { book, certificate } = distillPlaybook(game, { seat, retain: 0.99 });
      assert.ok(certificate.pass);
      return {
        policy: playbookPolicy(game, JSON.parse(JSON.stringify(book))),
        groups: book.rules.length,
        floorEV: certificate.floorEV,
      };
    });
    const { profiles, matrix, hands, deals } = evaluateArena(game, [
      { name: 'Riffle', strategy: game.strategy },
      { name: 'Compressed', strategy: (d) => plans[d.player].policy.strategy(d) },
      { name: 'status3Bot', strategy },
      // Analytic equivalent of the vanilla MIT reference skeleton.
      {
        name: 'Check-call',
        strategy: (d) =>
          game.hands[d.player].map(() =>
            d.actions.map((a) => Number(a === 'check' || a === 'call')),
          ),
      },
    ]);
    assert.equal(deals, panel[i].deals);
    assert.deepEqual(hands, panel[i].hands);
    for (let p = 0; p < 2; p++)
      assert.ok(Math.abs(profiles[1].floorEV[p] - plans[p].floorEV) < 1e-7);
    console.log(
      JSON.stringify({
        board: panel[i].board,
        range: panel[i].range,
        hands,
        deals,
        calls,
        groups: plans.map((p) => p.groups),
        gap: profiles.map((p) => p.exploitability),
        riffle: matrix[0][2],
        compressed: matrix[1][2],
        riffleVsCall: matrix[0][3],
        compressedVsCall: matrix[1][3],
      }),
    );
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
