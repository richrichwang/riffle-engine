import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

type Score = {
  name: string;
  ev: number;
  gap: number;
  exponents?: number[];
  iterations: number;
  policyIteration?: number;
  clockMs: number;
  ms: number;
  error: number;
  edges: number[];
  seats: [number, number][];
};
type RecordRow = {
  name: string;
  board: string;
  round: number;
  deals: number;
  hands: number[];
  scores: Score[];
  tree: { decisions: number; terminals: number; infosets: number };
  changes?: {
    vs: string;
    byNode: Record<string, number>;
    byAction: Record<string, [number, number]>;
  }[];
  attribution: { name: string; vs: string; totals: Record<string, number> }[];
};

function read(file: string) {
  const [header, ...records] = readFileSync(new URL(file + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s));
  return { header, rows: records as RecordRow[] };
}
function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-8, 'Expected ' + expected + ', got ' + actual);
}
const total = (v: number[]) => v.reduce((a, b) => a + b, 0);

test('River comparisons preserve v1.1 baselines and all two-seat EV identities', () => {
  const original = read('river11-fixed');
  const seen = new Set<string>();
  for (const size of ['old', 'large']) {
    const large = size === 'large';
    const fixtureCount = large ? 12 : 24;
    const fixed = read('river12-' + size + '-fixed');
    const timed = read('river12-' + size + '-time');
    const diagnostic = read('river12-' + size + '-unguarded');
    assert.equal(timed.header.safeguard, true);
    assert.ok(!diagnostic.header.safeguard);
    assert.deepEqual(timed.header.templates, fixed.header.templates);
    assert.deepEqual(diagnostic.header.templates, fixed.header.templates);
    for (const { header, rows } of [fixed, timed, diagnostic]) {
      const names: string[] = header.names;
      const clock = rows !== fixed.rows;
      const rounds = clock ? 3 : 1;
      assert.equal(header.seed, large ? 2183421 : 9011267);
      assert.equal(header.budgetMs, clock ? (large ? 1000 : 160) : null);
      assert.equal(header.rounds, rounds);
      assert.equal(rows.length, fixtureCount * rounds);
      assert.deepEqual(names, ['accelerated', 'refined', 'f32', 'f64', 'numpy']);
      for (const [i, r] of rows.entries()) {
        const base = fixed.rows[i % fixtureCount];
        assert.equal(r.board, base.board);
        assert.equal(r.name, base.name);
        assert.equal(r.round, 1 + Math.floor(i / fixtureCount));
        assert.deepEqual(r.tree, base.tree);
        assert.equal(r.deals, base.deals);
        assert.equal(r.tree.decisions, (large ? [156, 96, 126] : [14, 12, 14])[i % 3]);
        assert.equal(r.tree.terminals, 2 * r.tree.decisions - 3);
        assert.equal(r.tree.infosets, (r.tree.decisions / 2) * total(r.hands));
        if (!clock) {
          const key = r.board.split(' ').sort().join('');
          assert.ok(!seen.has(key));
          seen.add(key);
        }
        assert.deepEqual(
          r.scores.map((s) => s.name),
          names,
        );
        assert.deepEqual(r.scores[0].exponents, [4, 4]);
        assert.deepEqual(r.scores[1].exponents, [5, 5]);
        for (const [a, s] of r.scores.entries()) {
          if (clock) assert.ok(s.clockMs >= header.budgetMs);
          else assert.equal(s.iterations, 1000);
          assert.ok(s.ms >= s.clockMs && s.iterations > 0);
          assert.ok(s.error < (s.name === 'f32' ? 1e-5 : 1e-8));
          if (s.name === 'refined' && header.safeguard) {
            const t = s.policyIteration!;
            assert.ok(
              t === s.iterations ||
                (t >= 1024 && t < s.iterations && Number.isInteger(Math.log2(t))),
            );
          }
          if (!large && !clock && s.name !== 'refined') {
            const prior = original.rows[i];
            assert.equal(prior.board, r.board);
            const old = prior.scores.find((v) => v.name === s.name)!;
            close(s.ev, old.ev);
            close(s.gap, old.gap);
            close(s.edges[2], old.edges[original.header.names.indexOf('f32')]);
          }
          for (const [b, other] of r.scores.entries()) {
            close(s.edges[b], -other.edges[a]);
            close(s.edges[b], (total(s.seats[b]) - 100) / 2);
            close(s.seats[b][0] + other.seats[a][1], 100);
            assert.ok(s.edges[b] >= -s.gap - 1e-8 && s.edges[b] <= other.gap + 1e-8);
          }
        }
        for (const { name, vs, totals } of r.attribution) {
          close(
            total(Object.values(totals)),
            r.scores[names.indexOf(name)].edges[names.indexOf(vs)],
          );
          if (large) assert.ok('vs raise 3' in totals);
        }
        if (!clock) assert.equal(r.changes?.length, 2);
        for (const d of r.changes ?? []) {
          const p = names.indexOf(d.vs);
          const gain = r.scores[1].edges[p] - r.scores[0].edges[p];
          close(total(Object.values(d.byNode)), gain);
          close(total(Object.values(d.byAction).map((x) => x[0])), gain);
          close(total(Object.values(d.byAction).map((x) => x[1])), 0);
        }
      }
    }
  }
});
