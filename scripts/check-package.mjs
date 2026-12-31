// Offline consumer test. Build the tarball first using npm run solver:pack.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
const tmp = mkdtempSync(join(tmpdir(), 'riffle-consumer-'));
const options = { cwd: tmp, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 };
const node = (...args) => execFileSync(process.execPath, args, options);
const source = JSON.parse(readFileSync('package.json', 'utf8'));
const { version } = source;
try {
  writeFileSync(
    join(tmp, 'package.json'),
    JSON.stringify({ name: 'consumer', private: true, type: 'module' }),
  );
  execFileSync(
    process.execPath,
    [
      process.env.npm_execpath,
      'install',
      '--ignore-scripts',
      '--no-fund',
      '--no-audit',
      '--offline',
      resolve('build/riffle-engine-' + version + '.tgz'),
    ],
    options,
  );
  const pkg = join(tmp, 'node_modules/@riffle/engine');
  const manifest = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
  assert.equal(manifest.name, '@riffle/engine');
  assert.equal(manifest.version, version);
  assert.deepEqual(manifest.engines, source.engines);
  assert.equal(manifest.license, source.license);
  assert.equal(manifest.repository, source.repository);
  assert.equal(Object.keys(manifest.dependencies || {}).length, 0);
  for (const value of Object.values(manifest.exports)) {
    for (const path of typeof value === 'string' ? [value] : Object.values(value))
      assert.ok(readFileSync(join(pkg, path)).length, path);
  }
  copyFileSync('examples/compare.mjs', join(tmp, 'compare.mjs'));
  console.log(node('compare.mjs'));
  writeFileSync(
    join(tmp, 'clock.mjs'),
    `
    import assert from 'node:assert/strict';
    import {prepareRiverDeadline} from '@riffle/engine/deadline';
    import {compareExternal} from '@riffle/engine/compare';
    import {tableInput} from '@riffle/engine/table';
    import {toSpot,RiverTimeoutError,solveConfig,solveFreshRiver,prepareFreshRiver} from '@riffle/engine';
    import c from '@riffle/engine/example.json' with {type:'json'};
    assert.equal(typeof compareExternal,'function');
    assert.equal(typeof tableInput,'function');
    const options = {iterations:32,minIterations:32,timeBudgetMs:30000};
    const fresh = solveFreshRiver(c,options);
    const same = prepareFreshRiver(c).solve(options);
    assert.equal(fresh.source,'fresh');
    assert.equal(fresh.solution.iterations,32);
    assert.deepEqual(fresh.opening,same.opening);
    assert.throws(()=>solveConfig({...c,iterations:100,timeBudgetMs:1e-8}),RiverTimeoutError);
    const runner=await prepareRiverDeadline(toSpot(c));
    try {
      const result=await runner.solve(0.01);
      assert.equal(result.solution.exploitability,runner.baselineGap);
      assert.equal(result.solution.iterations,125);
      assert.equal(result.source,'deadline');
      assert.ok(result.solution.strategy(result.solution.root).length);
      const served=runner.serve(30000,500);
      assert.equal(served.source,'baseline');
      assert.ok(Object.isFrozen(served.opening) && Object.isFrozen(served.solution));
      assert.deepEqual(served.opening,served.solution.strategy(served.solution.root));
      const done=await served.refreshDone;
      assert.equal(done.iterations,500);
      assert.ok(runner.best().exploitability<=runner.baselineGap);
    } finally {await runner.close()}
    console.log('Deadline and external comparator imports passed');
  `,
  );
  console.log(node('clock.mjs'));
  const cli = join(pkg, manifest.bin['riffle-engine']);
  for (const mode of ['arena', 'menu', 'sizing', 'opponent', 'compress', 'turn', 'flop', 'river']) {
    const args = mode === 'river' ? [] : ['--' + mode];
    const example = node(cli, ...args, '--example');
    writeFileSync(join(tmp, mode + '.json'), example);
    const result = JSON.parse(node(cli, ...args, mode + '.json', '--json'));
    assert.ok(Number.isFinite(result.exploitability));
    assert.ok(result.iterations > 0);
    if (mode === 'opponent') assert.equal(result.config.history, undefined);
    console.log(mode, result.iterations, result.exploitability);
  }
  for (const mode of [
    'preflop',
    'chart',
    'playbook',
    'verify',
    'exploit',
    'solve',
    'wide',
    'wide-turn',
    'track',
  ]) {
    const input = JSON.parse(node(cli, '--' + mode, '--example'));
    if (mode === 'wide')
      Object.assign(input, { iterations: 1, samples: 48, oop: 'AA,TT,KQs', ip: 'JJ,AQs,98s' });
    writeFileSync(join(tmp, mode + '.json'), JSON.stringify(input));
    const data = JSON.parse(node(cli, '--' + mode, mode + '.json', '--json'));
    if (mode === 'verify') assert.ok(data.pass);
    else assert.ok(Number.isFinite(data.exploitability));
    if (mode === 'exploit') {
      assert.ok(data.safety.floorEV >= data.safety.minimum && data.modelGain > 0);
      assert.equal(data.history, undefined);
    }
    if (mode === 'playbook') assert.ok(data.certificate.pass);
    if (mode === 'wide') {
      assert.equal(data.selected.player, 1);
      assert.equal(data.backend, 'wasm');
      assert.equal(data.runoutsEvaluated, 2352);
    }
    if (mode === 'wide-turn') {
      assert.equal(data.averaging, 'compact');
      assert.equal(data.trainingBytes, 2 * data.policyBytes);
      assert.equal(data.selected.board.length, 5);
      assert.equal(data.selected.player, 0);
      assert.equal(data.backend, 'wasm');
      assert.equal(data.runoutsEvaluated, 48);
    }
    console.log(mode, 'ok');
  }
  writeFileSync(
    join(tmp, 'packed.mjs'),
    `
    import assert from 'node:assert/strict';
    import {solveConfig,packRiverPolicy,unpackRiverPolicy,evaluateArena} from '@riffle/engine';
    import spot from '@riffle/engine/compress-example.json' with {type:'json'};
    const s=solveConfig(spot);
    const result=packRiverPolicy(s);
    const packed=unpackRiverPolicy(s.spot,result.bytes);
    assert.ok(result.passed.every(Boolean));
    assert.deepEqual(evaluateArena(s,[packed]).profiles[0].floorEV,result.floorEV);
    console.log('Packed strategy round trip passed');
  `,
  );
  console.log(node('packed.mjs'));
  writeFileSync(
    join(tmp, 'native.mjs'),
    `
   import {buildNative,solveRiverBatchNative,solveFreshRiverNative,solveWideNative} from '@riffle/engine/native';
   import {buildTable,solveTable} from '@riffle/engine/table';
   import {toSpot,solveConfig} from '@riffle/engine';
   import spot from '@riffle/engine/compress-example.json' with {type:'json'};
   import assert from 'node:assert/strict';
   const binary=buildNative('./batch');
   const [a,b]=solveRiverBatchNative([toSpot(spot),toSpot(spot)],spot.iterations,{binary,threads:2,averaging:'tapered',targetExploitability:spot.targetExploitability});
   assert.deepEqual(a.ev,b.ev);assert.deepEqual(a.ev,solveConfig(spot).ev);
   const fresh = solveFreshRiverNative(spot,{ binary, iterations: 32 });
   const [ref] = solveRiverBatchNative([toSpot(spot)],32,{binary,averaging:'tapered'});
   assert.deepEqual(fresh.solution.ev,ref.ev);
   assert.deepEqual(fresh.opening,ref.strategy(ref.root));
   const menu={betSizes:[[.5],[1]],raiseSizes:[.5],maxRaises:1};
   const config={oop:'KK,AA',ip:'QQ,JJ',pot:100,stack:125,...menu,river:menu,iterations:5};
   for(const game of [{board:'Js 7s 4s',turn:menu},{board:'Js 7s 4s 9h'}]){
     const r=solveWideNative({...config,...game,inspect:[[],['check','check','Tc']]},{binary});
     assert.equal(r.iterations,5);
     assert.equal(r.storage,'compact');
     assert.ok(r.trackedBytes>=r.strategyBytes && r.strategyBytes>0);
     assert.deepEqual(r.policies[1].actions,['check','bet 50']);
     assert.ok(r.exploitability>0 && Math.abs(r.ev[0]+r.ev[1]-100)<1e-6);
   }
   console.log('Native consumer parity passed');
   const table = buildTable('./table');
   const post = {sizes:[0.5],maxRaises:1,includeAllIn:false};
   const result = solveTable({
     stacks:[40,60,100], ranges:['random','random','random'],
     preflop:{...post,sizes:[5]}, flop:post, turn:post, river:post,
     deals:300, testDeals:100, seed:23, maxRows:10000,
   },table);
   assert.equal(result.seats.length,3);
   assert.ok(Math.abs(result.seats.reduce((sum,seat)=>sum+seat.ev,0))<1e-6);
   assert.equal(result.streets.length,4);
   assert.ok(result.streets.every(street=>street.trainVisits>0));
   assert.ok(result.policies.length>0);
   console.log('Native three-seat solve passed');
  `,
  );
  if (process.platform !== 'win32' && process.env.RIFFLE_SKIP_NATIVE !== '1')
    console.log(node('native.mjs'));
  // Certified playbooks from the installed package alone: export, the
  // engine's own check, the rules in words, the API, and the Python checker
  // that ships beside the engine.
  const made = node(cli, '--certify', '--out', 'certified');
  assert.match(made, /^Certified: two playbooks/);
  assert.match(node(cli, '--check', 'certified'), /^CERTIFIED/);
  assert.match(node(cli, '--explain', 'certified'), /Seat 1: \d+ rules for/);
  writeFileSync(
    join(tmp, 'certified.mjs'),
    `
    import assert from 'node:assert/strict';
    import {readFileSync,writeFileSync} from 'node:fs';
    import {exportCertified,checkCertified,explainCertified} from '@riffle/engine/certified';
    import spot from '@riffle/engine/compress-example.json' with {type:'json'};
    const record=exportCertified(spot,'certified-api');
    assert.equal(record.status,'verified');
    assert.ok(record.countedRatio>5);
    for(const name of ['game','full0','full1','book0','book1'])
      assert.ok(readFileSync('certified-api/'+name+'.json').equals(readFileSync('certified/'+name+'.json')),name);
    assert.equal(checkCertified('certified-api').exit,0);
    assert.ok(explainCertified('certified-api').includes('Rule 1'));
    writeFileSync('certified-api/book0.json',readFileSync('certified-api/book0.json','utf8')+' ');
    assert.equal(checkCertified('certified-api').exit,2);
    console.log('Certified playbook export passed at '+record.countedRatio.toFixed(2)+'x');
  `,
  );
  console.log(node('certified.mjs'));
  for (const [packed, source] of [
    ['verify/third.py', 'research/solver/review/third.py'],
    ['verify/verify.py', 'python/riffle_engine/verify.py'],
    ['quickstart.md', 'docs/quickstart.md'],
  ])
    assert.ok(readFileSync(join(pkg, packed)).equals(readFileSync(source)), packed);
  const python = process.env.RIFFLE_PYTHON || 'python3';
  const run = (...args) => spawnSync(python, args, options);
  if (run('-c', 'import numpy').status !== 0)
    console.log('SKIPPED: the Python checker was not run (no ' + python + ' with numpy).');
  else {
    const checker = join(pkg, 'verify/verify.py');
    const good = run(checker, 'certified');
    assert.equal(good.status, 0, good.stdout + good.stderr);
    assert.match(good.stdout, /^VERIFIED/);
    assert.equal(run(checker, 'certified-api', '--files-only').status, 2);
    console.log('Python checker from the package passed');
  }
  node(cli, '--arena', '--html', 'offline.html');
  const html = readFileSync(join(tmp, 'offline.html'), 'utf8');
  assert.ok(html.includes('tabArena') && !html.includes('<!--RIFFLE_INPUT-->'));
  const types = join(pkg, manifest.exports['.'].types);
  assert.ok(readFileSync(types, 'utf8').includes('river.js'));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
