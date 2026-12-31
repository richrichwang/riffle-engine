// Re-score an exported pair of playbooks from the files alone.
//   node --import tsx scripts/playbook-verify.mjs <dir> [--plain]
// <dir> holds game.json, full0.json, full1.json, book0.json and book1.json.
// Exit code 0 only when every rule of the certificate holds. --plain also runs
// the slow second evaluator and requires agreement within 0.00001 of pot.
import { join } from 'node:path';
import { certify } from '../research/solver/certify.ts';
import { certifyPlain } from '../research/solver/certifyPlain.ts';

const [dir, flag] = process.argv.slice(2);
const files = {
  game: join(dir, 'game.json'),
  full: [join(dir, 'full0.json'), join(dir, 'full1.json')],
  book: [join(dir, 'book0.json'), join(dir, 'book1.json')],
};
const certificate = certify(files);
let agrees = true;
if (flag === '--plain') {
  const second = certifyPlain(files);
  let worst = 0;
  for (const p of [0, 1])
    for (const key of ['baseValue', 'baseFloor', 'value', 'floor'])
      worst = Math.max(worst, Math.abs(second.seats[p][key] - certificate.seats[p][key]));
  agrees = worst <= 1e-5 * certificate.pot;
  certificate.secondEvaluator = { worstDifferenceOfPot: worst / certificate.pot, agrees };
}
console.log(JSON.stringify(certificate, null, 1));
process.exit(certificate.verified && agrees ? 0 : 1);
