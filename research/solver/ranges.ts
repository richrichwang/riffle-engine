import { cardId, combosOf, expandRange, RANKS } from '../../shared/analyzer.js';
import type { Hand, WeightedHand } from './river.js';

const isClass = (s: string) =>
  /^[2-9TJQKA]{2}[so]?$/.test(s) &&
  RANKS.indexOf(s[0]) >= RANKS.indexOf(s[1]) &&
  (s[0] !== s[1] || s.length === 2);

function classes(text: string): string[] {
  const parts = text.split('-');
  if (parts.length === 1) {
    const base = text.replace(/\+$/, '');
    if (isClass(base)) return [text];
  }
  if (parts.length === 2 && parts.every(isClass)) {
    const [a, b] = parts;
    const pair = a[0] === a[1] && b[0] === b[1];
    const side = a[0] === b[0] && a[0] !== a[1] && b[0] !== b[1] && a.slice(2) === b.slice(2);
    if (pair || side) {
      const lo = Math.min(RANKS.indexOf(a[1]), RANKS.indexOf(b[1]));
      const hi = Math.max(RANKS.indexOf(a[1]), RANKS.indexOf(b[1]));
      return [...RANKS.slice(lo, hi + 1)].map((r) => (pair ? r + r : a[0] + r + a.slice(2)));
    }
  }
  throw new Error('Invalid range entry "' + text + '". Try AA, A5s-A2s, AsKd or 88+:50%.');
}

/** Parse hand classes, spans and exact combos. A later entry replaces the earlier
 * weight of that exact combo. Zero weight removes it. Board blockers always win. */
export function rangeFromText(text: string, board: number[]): WeightedHand[] {
  const dead = new Set(board);
  const entries = new Map<number, WeightedHand>();
  for (const segment of text.split(',')) {
    const token = segment.trim();
    if (!token) continue;
    const [body, suffix, ...rest] = token.split(':').map((s) => s.trim());
    let weight = 1;
    if (suffix !== undefined) {
      const percent = suffix.endsWith('%');
      const raw = suffix.replace(/%$/, '');
      weight = Number(raw) / (percent ? 100 : 1);
      if (rest.length || !/^(?:\d*\.)?\d+$/.test(raw) || !(weight >= 0 && weight <= 1))
        throw new Error(
          'Invalid range weight "' + token + '". Use a fraction from 0 to 1 or a percentage.',
        );
    }
    const add = (a: number, b: number) => {
      if (a === b) throw new Error('Invalid range entry "' + token + '". Repeated card.');
      if (dead.has(a) || dead.has(b)) return;
      const hand: Hand = a < b ? [a, b] : [b, a];
      const key = hand[0] * 52 + hand[1];
      if (weight === 0) entries.delete(key);
      else entries.set(key, { hand, weight });
    };
    if (/^(?:[2-9TJQKA][shdc]){2}$/.test(body)) {
      add(cardId(body.slice(0, 2)), cardId(body.slice(2)));
      continue;
    }
    if (body === 'random') {
      for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) add(a, b);
      continue;
    }
    for (const entry of classes(body)) {
      const base = entry.replace(/\+$/, '');
      const plus = entry.endsWith('+') ? '+' : '';
      const terms =
        base.length === 2 && base[0] !== base[1] ? [base + 's' + plus, base + 'o' + plus] : [entry];
      for (const name of expandRange(terms.join(',')))
        for (const [a, b] of combosOf(name, dead)) add(a, b);
    }
  }
  return [...entries.values()];
}
