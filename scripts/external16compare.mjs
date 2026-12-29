import { readFileSync } from 'node:fs';
import { compareExternal } from '../research/solver/external16.ts';
const [gameFile, profileFile, steps] = process.argv.slice(2);
if (!steps) throw Error('Supply game.json profile.json iterations');
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
console.log(
  JSON.stringify(compareExternal(read(gameFile), read(profileFile), Number(steps)), null, 2),
);
