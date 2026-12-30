import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function read(name: string) {
  return readFileSync(new URL(name + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x));
}
test('Matched memory panel keeps all boards, updates and both queryable profiles', () => {
  const data = read('memory17');
  const panel = read('stable16').filter((r) => r.mode === 'fixed');
  const counts = read('memory17layout');
  assert.equal(data.length, 4 * panel.length);
  assert.equal(counts.length, panel.length);
  for (const { name, config, stable } of panel) {
    const c = counts.find((r) => r.name === name);
    const [peer, old, release, small] = ['peer', '1.6.0', '1.7.0', 'small'].map((v) =>
      data.find((r) => r.name === name && r.version === v),
    );
    for (const r of [peer, old, release, small]) {
      assert.equal(r.board, config.board);
      assert.equal(r.steps, 3);
      assert.equal(r.representatives, stable.representatives);
      assert.equal(r.representatives, c.representatives.at(-1));
      if (r !== small) assert.equal(r.trainingBytes, 2 * r.policyBytes);
      assert.ok(Number.isFinite(r.ev) && Number.isFinite(r.gap) && r.gap >= 0);
      assert.ok(r.bytes > 0);
      assert.equal(r.cpu, peer.cpu);
      assert.equal(r.node, peer.node);
      let previous = 0;
      const stages = ['base', 'ready', 'solved', 'scored', 'returned', 'held'];
      if (r === release || r === small) stages.push('released', 'detached');
      for (const key of stages) {
        const vector = r.phases[key];
        assert.equal(vector.length, 4);
        assert.ok(vector.every((x: number) => Number.isFinite(x) && x >= 0));
        assert.ok(vector[0] >= previous && vector[1] > 0);
        previous = vector[0];
      }
    }
    // Independently enumerated suit orbits, live hands and padding predict the
    // exact number of bytes required by the two training vectors in every game.
    assert.equal(old.trainingBytes, stable.trainingBytes);
    assert.equal(peer.trainingBytes, c.leaders + c.forcedPeer);
    assert.equal(old.trainingBytes, c.leaders + c.extraTurns + c.privateAliases + c.riverPadding);
    assert.equal(
      release.trainingBytes,
      c.leaders + c.extraTurns + c.preRiverAliases + c.leaderPadding,
    );
    assert.equal(release.riverPolicyBytes, c.riverCells * 4);
    assert.equal(small.trainingBytes, release.trainingBytes - c.riverCells * 2);
    assert.equal(small.policyBytes, release.policyBytes - c.riverCells * 2);
    assert.ok(c.preRiverAliases <= c.privateAliases);
  }
});
