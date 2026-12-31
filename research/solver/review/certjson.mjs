// node --import tsx certjson.mjs <wt> <dir>...  -> one JSON line per dir with both of the worker's evaluators
import { join } from 'node:path';
const [wt, ...dirs] = process.argv.slice(2);
const { certify } = await import(join(wt, 'research/solver/certify.ts'));
const { certifyPlain } = await import(join(wt, 'research/solver/certifyPlain.ts'));
for (const dir of dirs) {
  const files = { game: join(dir, 'game.json'), full: [join(dir, 'full0.json'), join(dir, 'full1.json')], book: [join(dir, 'book0.json'), join(dir, 'book1.json')] };
  const c = certify(files), s = certifyPlain(files);
  console.log(JSON.stringify({ dir, pot: c.pot, verified: c.verified, seats: c.seats.map(({ baseValue, baseFloor, value, floor }) => ({ baseValue, baseFloor, value, floor })), plain: s.seats.map(({ baseValue, baseFloor, value, floor }) => ({ baseValue, baseFloor, value, floor })) }));
}
