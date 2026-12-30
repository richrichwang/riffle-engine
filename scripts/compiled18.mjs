// Fresh Node processes with a balanced Latin square for each board.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const [prev, current, name, id, round] = process.argv.slice(2);
const full = process.env.RIFFLE_STEPS === '32';
if (!id) {
  for (const [r, order] of (full ? ['CD', 'DC'] : ['ABDC', 'BCAD', 'CDBA', 'DACB']).entries())
    for (const v of order) {
      const child = spawnSync(
        process.execPath,
        ['--expose-gc', fileURLToPath(import.meta.url), prev, current, name, v, String(r)],
        { stdio: 'inherit' },
      );
      assert.equal(child.status, 0);
    }
} else {
  const load = (name) =>
    readFileSync(new URL('../research/solver/' + name + '.ndjson', import.meta.url), 'utf8')
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x));
  const { config } = load('stable16').find((x) => x.name === name && x.mode === 'fixed');
  assert.ok(config.turn);
  const steps = full ? 32 : load('stable16short').find((x) => x.name === name).steps;
  const dir = resolve('AB'.includes(id) ? prev : current);
  const v = JSON.parse(readFileSync(resolve(dir, 'package.json'))).version;
  assert.equal(v, 'AB'.includes(id) ? '1.7.0' : '1.8.0');
  const { solveWideFlop } = await import(
    pathToFileURL(resolve(dir, 'research/solver/wide.js')).href
  );
  const averaging = 'AC'.includes(id) ? 'compact' : 'packedPredictive';
  global.gc();
  const start = process.cpuUsage();
  const game = solveWideFlop({ ...config, backend: 'wasm', iterations: steps, averaging });
  const cpu = process.cpuUsage(start);
  const { setup, training, scoring, total } = game.timingMs;
  assert.equal(game.iterations, steps);
  console.log(
    JSON.stringify({
      name,
      v,
      id,
      round: +round,
      steps,
      averaging,
      smallSums: game.smallSums,
      setup,
      training,
      clock: setup + training,
      scoring,
      total,
      cpuMs: (cpu.user + cpu.system) / 1000,
      gap: game.exploitability,
    }),
  );
}
