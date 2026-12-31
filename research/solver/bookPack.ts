// A plain packed binary form of a 'riffle-1' playbook, used to report sizes
// next to the JSON figures. Like the JSON file it omits the game: a decoder
// needs the decision list of the same river game.
//
//   bytes 0-3   'RFB1'
//   4           seat
//   5-8         denominator, uint32 little endian (0: rows are float64)
//   9-10        number of rules, uint16
//   11-12       number of hands, uint16
//   then        for each rule, every row cell in order: uint16 when the
//               denominator is at most 65535, otherwise float64
//   then        for each hand: card pair as uint16 (high card id x 52 + low
//               card id) and its rule index as uint8, or uint16 above 256 rules
import { cardId, cardName } from '../../shared/analyzer.js';
import type { Playbook } from './playbook.js';

export function packBook(book: Playbook): Uint8Array {
  const den = book.denominator;
  const exact = den > 0 && den <= 65535;
  const cells = book.rules.reduce((s, r) => s + r.rows.reduce((t, row) => t + row.length, 0), 0);
  const hands = book.rules.reduce((s, r) => s + r.hands.length, 0);
  const wide = book.rules.length > 256;
  const bytes = new Uint8Array(13 + cells * (exact ? 2 : 8) + hands * (wide ? 4 : 3));
  const view = new DataView(bytes.buffer);
  bytes.set([82, 70, 66, 49, book.seat]);
  view.setUint32(5, den, true);
  view.setUint16(9, book.rules.length, true);
  view.setUint16(11, hands, true);
  let at = 13;
  for (const rule of book.rules)
    for (const row of rule.rows)
      for (const v of row) {
        if (exact) view.setUint16(at, v, true);
        else view.setFloat64(at, v, true);
        at += exact ? 2 : 8;
      }
  book.rules.forEach((rule, index) => {
    for (const name of rule.hands) {
      view.setUint16(at, cardId(name.slice(0, 2)) * 52 + cardId(name.slice(2)), true);
      if (wide) view.setUint16(at + 2, index, true);
      else bytes[at + 2] = index;
      at += wide ? 4 : 3;
    }
  });
  return bytes;
}

/** Inverse of packBook, given the unpacked fields that describe the game. */
export function unpackBook(
  bytes: Uint8Array,
  game: Pick<Playbook, 'format' | 'board' | 'pot' | 'stack' | 'decisions'>,
): Playbook {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 13 || bytes[0] !== 82 || bytes[1] !== 70 || bytes[2] !== 66 || bytes[3] !== 49)
    throw new Error('Not a packed playbook.');
  const seat = bytes[4];
  if (seat !== 0 && seat !== 1) throw new Error('Invalid seat.');
  const den = view.getUint32(5, true),
    count = view.getUint16(9, true),
    hands = view.getUint16(11, true);
  const exact = den > 0 && den <= 65535,
    wide = count > 256;
  const width = game.decisions.reduce((s, d) => s + d.actions.length, 0);
  if (bytes.length !== 13 + count * width * (exact ? 2 : 8) + hands * (wide ? 4 : 3))
    throw new Error('Packed playbook has the wrong length for this game.');
  let at = 13;
  const rules: Playbook['rules'] = [];
  for (let r = 0; r < count; r++)
    rules.push({
      hands: [],
      rows: game.decisions.map((d) =>
        d.actions.map(() => {
          const v = exact ? view.getUint16(at, true) : view.getFloat64(at, true);
          at += exact ? 2 : 8;
          return v;
        }),
      ),
    });
  for (let h = 0; h < hands; h++) {
    const code = view.getUint16(at, true);
    const index = wide ? view.getUint16(at + 2, true) : bytes[at + 2];
    at += wide ? 4 : 3;
    if (index >= count || code >= 52 * 52) throw new Error('Invalid packed hand.');
    rules[index].hands.push(cardName(Math.floor(code / 52)) + cardName(code % 52));
  }
  return { ...game, seat, denominator: den, rules };
}
