// Re-score an exported pair of playbooks from the files alone.
//   node --import tsx scripts/playbook-verify.mjs <dir>
// <dir> holds game.json, full0.json, full1.json, book0.json and book1.json.
// Both evaluators always run. Exit code 0 only when the pair is certified:
// each evaluator passes every rule on its own numbers, they count the same
// bytes, and they agree within 0.00001 of pot. A file that is not canonical
// JSON with exactly the schema's keys is refused: exit code 2, no ratio.
import { join } from 'node:path';
import { certifyBoth } from '../research/solver/certifyBoth.ts';

const [dir] = process.argv.slice(2);
const files = {
  game: join(dir, 'game.json'),
  full: [join(dir, 'full0.json'), join(dir, 'full1.json')],
  book: [join(dir, 'book0.json'), join(dir, 'book1.json')],
};
let pair;
try {
  pair = certifyBoth(files);
} catch (error) {
  console.log(JSON.stringify({ certified: false, refused: String(error.message ?? error) }, null, 1));
  process.exit(2);
}
console.log(JSON.stringify(pair, null, 1));
process.exit(pair.certified ? 0 : 1);
