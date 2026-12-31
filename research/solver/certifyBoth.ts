// The certificate that counts: two evaluators, each passing every rule alone.
//
// certify.ts and certifyPlain.ts read the same five files with separate code.
// A pair of playbooks is certified only when each evaluator's own numbers pass
// every limit, the two agree on the byte counts, and their eight values differ
// by at most 0.00001 of the pot. The size of that difference is reported; it is
// a diagnostic and a tripwire, not a tolerance on any limit.
import { certify, type Certificate, type CertificateFiles } from './certify.js';
import { certifyPlain } from './certifyPlain.js';

export const agreementLimit = 1e-5;
const numbers = ['baseValue', 'baseFloor', 'value', 'floor'] as const;

/** Combine two finished evaluations. Certified means each passes alone. */
export function combine(first: Certificate, second: ReturnType<typeof certifyPlain>) {
  let worst = 0;
  for (const p of [0, 1] as const)
    for (const key of numbers)
      worst = Math.max(worst, Math.abs(second.seats[p][key] - first.seats[p][key]));
  // Written so that a NaN anywhere counts as disagreement.
  const agrees = worst <= agreementLimit * first.pot;
  const sameBytes = second.bytes === first.bytes && second.fullBytes === first.fullBytes;
  const failed = [
    ...(first.verified === true ? [] : ['first evaluator: a limit fails']),
    ...(second.verified === true ? [] : ['second evaluator: a limit fails']),
    ...(agrees ? [] : ['the evaluators differ by more than 0.00001 of pot']),
    ...(sameBytes ? [] : ['the evaluators count different bytes']),
  ];
  return {
    format: 'riffle-certificate-pair-1' as const,
    certified: failed.length === 0,
    failed,
    pot: first.pot,
    ratio: first.ratio,
    first,
    second,
    agreement: { worstDifferenceOfPot: worst / first.pot, limitOfPot: agreementLimit, agrees },
  };
}
/** Read five files and score them twice. Throws on a malformed file. */
export function certifyBoth(files: CertificateFiles) {
  return combine(certify(files), certifyPlain(files));
}
export type PairCertificate = ReturnType<typeof certifyBoth>;
