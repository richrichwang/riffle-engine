// Supply a v1.9.0 executable or a 2.0 binary with --compact. Controls use the same forecast, priors,
// iteration count and weighted inputs as the original wide turn tests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const rows = readFileSync(new URL('../research/solver/stable18.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s))
  .filter((r) => r.mode === 'fixed');
const [binary, mode] = process.argv.slice(2);
assert.ok(binary && (!mode || mode === '--compact'));
function run(id, retentionRamp, iterations) {
  const c = rows[id].config;
  // Use the v1.9 protocol even when running from a v2 checkout.
  const request = [
    4,
    c.board,
    c.oop,
    c.ip,
    c.pot,
    c.stack,
    iterations,
    0,
    1,
    1,
    1,
    0.1,
    1.5,
    5,
    retentionRamp,
    0,
  ];
  for (const m of [c, c.river]) {
    request.push(
      m.betSizes[0].join(','),
      m.betSizes[1].join(','),
      m.raiseSizes.join(','),
      m.maxRaises,
    );
  }
  request.push(0);
  const text = execFileSync(binary, ['--wide'], {
    input: request.join('\n') + '\n',
    encoding: 'utf8',
  });
  const { storage, ev, floorEV, exploitability } = JSON.parse(text);
  assert.equal(storage, mode ? 'compact' : undefined);
  console.log(JSON.stringify({ id, retentionRamp, iterations, ev, floorEV, exploitability }));
}
const ramps = mode ? [8, 12, 16, 24, 32] : [16, 24, 48, 64, 12, 96, 8, 4, 2, 32];
for (const id of [2, 7, 9]) {
  for (const ramp of ramps) run(id, ramp, 56);
}
if (!mode) {
  for (const ramp of [8, 32]) {
    for (const steps of [16, 32, 48, 64, 80, 112]) run(7, ramp, steps);
  }
}
