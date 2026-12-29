export type Street = 'flop' | 'turn' | 'river';
export type Position = 'ip' | 'oop';
export type Facing = 'none' | 'bet' | 'raise';
type Action = 'check' | 'bet' | 'raise' | 'fold' | 'call';
export type Observation = {
  handId: string;
  player: string;
  street: Street;
  position: Position;
  facing: Facing;
  /** Opening bet / street pot, or raise increment / pot after the call. */
  facingSize: number;
  action: Action;
  /** Same units as facingSize. Zero for checks, folds and calls. */
  size: number;
};

export type CompletedHand = {
  handId: string;
  oop: string;
  ip: string;
  streets: { street: Street; pot: number; actions: string[] }[];
};
export type OpponentHistory = string | Observation[] | CompletedHand[];

const streets: Street[] = ['flop', 'turn', 'river'];
const fields = ['handId', 'player', 'street', 'position', 'facing', 'facingSize', 'action', 'size'];
const text = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
const fraction = (x: number) => Number.isFinite(x) && x > 0;
function validateObservation(x: Observation): Observation {
  if (
    !text(x.handId) ||
    !text(x.player) ||
    !streets.includes(x.street) ||
    !['ip', 'oop'].includes(x.position) ||
    !['none', 'bet', 'raise'].includes(x.facing) ||
    !(x.facing === 'none'
      ? x.facingSize === 0 && ['check', 'bet'].includes(x.action)
      : fraction(x.facingSize) && ['fold', 'call', 'raise'].includes(x.action)) ||
    !(['bet', 'raise'].includes(x.action) ? fraction(x.size) : x.size === 0)
  )
    throw new Error(
      'Expected an ID, player, street, position, wager and legal action. Use pot fractions with 0 for passive actions.',
    );
  const { handId, player, street, position, facing, facingSize, action, size } = x;
  return {
    handId: handId.trim(),
    player: player.trim(),
    street,
    position,
    facing,
    facingSize,
    action,
    size,
  };
}

export function wagerContext(line: readonly string[], pot: number) {
  let facing: Facing = 'none',
    facingSize = 0,
    committed = 0;
  for (const a of line) {
    if (a === 'check') continue;
    const amount = Number(a.split(' ').at(-1));
    facing = a.startsWith('bet ') ? 'bet' : 'raise';
    facingSize = (amount - committed) / (pot + 2 * committed);
    committed = amount;
  }
  return { facing, facingSize, committed };
}

function replay(h: CompletedHand) {
  if (
    !text(h.handId) ||
    !text(h.oop) ||
    !text(h.ip) ||
    h.oop.trim() === h.ip.trim() ||
    !Array.isArray(h.streets) ||
    !h.streets.length
  )
    throw new Error('Supply handId, two distinct players and completed postflop actions.');
  const records: Observation[] = [];
  let previous = -1,
    folded = false;
  for (const { street, pot, actions } of h.streets) {
    if (folded || streets.indexOf(street) <= previous || !fraction(pot) || !Array.isArray(actions))
      throw new Error('Expected ordered streets with a positive starting pot.');
    previous = streets.indexOf(street);
    let done = false,
      committed = 0,
      facing: Facing = 'none',
      facingSize = 0;
    for (const [i, a] of actions.entries()) {
      if (
        done ||
        typeof a !== 'string' ||
        !/^(?:check|fold|call|(?:bet|raise to) [0-9]+(?:\.[0-9]+)?)$/.test(a)
      )
        throw new Error(
          'Use complete action sequences, such as check, bet 50, raise to 150, call.',
        );
      const action = a.split(' ')[0] as Action;
      const aggressive = action === 'bet' || action === 'raise';
      const amount = aggressive ? Number(a.split(' ').at(-1)) : committed;
      const size = (amount - committed) / (pot + 2 * committed);
      records.push(
        validateObservation({
          handId: h.handId,
          player: i % 2 ? h.ip : h.oop,
          position: i % 2 ? 'ip' : 'oop',
          street,
          facing,
          facingSize,
          action,
          size,
        }),
      );
      if (aggressive) {
        facing = action;
        facingSize = size;
        committed = amount;
      }
      folded = action === 'fold';
      done = folded || action === 'call' || (i === 1 && action === 'check');
    }
    if (!done) throw new Error('Incomplete street. Include the closing check, call or fold.');
  }
  return records;
}

// Commas and double quotes in quoted aliases are allowed. One observation per line.
function csvFields(line: string) {
  const cells: string[] = [];
  let cell = '',
    quoted = false,
    closed = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (line[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === ',') {
      cells.push(cell.trim());
      cell = '';
      closed = false;
    } else if (c === '"' && !cell && !closed) quoted = true;
    else if (c === '"' || closed) throw new Error('Invalid CSV quotes.');
    else cell += c;
  }
  if (quoted) throw new Error('Unclosed CSV quotes.');
  cells.push(cell.trim());
  return cells;
}
function csv(s: string): Observation[] {
  const [header, ...lines] = s.split(/\r?\n/).filter((line) => line.trim().length);
  if (!header || csvFields(header).join(',') !== fields.join(','))
    throw new Error('Expected CSV header ' + fields.join(','));
  return lines.map((line, i) => {
    const values = csvFields(line);
    if (values.length !== fields.length || values.some((x) => !x))
      throw new Error('Missing CSV field on row ' + (i + 2));
    const row = Object.fromEntries(
      fields.map((name, k) => [
        name,
        name === 'size' || name === 'facingSize' ? Number(values[k]) : values[k],
      ]),
    );
    return row as Observation;
  });
}

/** Replay actions only. Cards and outcomes in historical hands never enter the model. */
export function parseOpponentHistory(input: OpponentHistory): Observation[] {
  let records: unknown = input;
  if (typeof input === 'string') {
    const raw = input.trim();
    records = raw.startsWith('[') || raw.startsWith('{') ? JSON.parse(raw) : csv(raw);
  }
  if (!Array.isArray(records))
    throw new Error('Expected an array of completed hands or observations.');
  return records.flatMap((r, i) => {
    try {
      if (!r || typeof r !== 'object') throw new Error('Invalid record.');
      return 'streets' in r ? replay(r) : [validateObservation(r)];
    } catch (err) {
      throw new Error('History record ' + (i + 1) + '. ' + (err as Error).message);
    }
  });
}

/** Bucket opening sizes and raise increments separately. */
export function sizeBand(x: number) {
  return x === 0
    ? 'none'
    : x <= 0.4
      ? 'small'
      : x <= 0.75
        ? 'medium'
        : x <= 1.15
          ? 'large'
          : 'overbet';
}
