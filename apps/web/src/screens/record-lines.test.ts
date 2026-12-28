import { describe, expect, it } from 'vitest';
import {
  fromServer,
  linesFrom,
  mergeAnswer,
  missingForSubmit,
  rowStatus,
  type ServerLine,
} from './record-lines.ts';

const server = (id: string, ingredientName: string, quantity: number, version = 1): ServerLine => ({
  id,
  ingredientId: `item-${id}`,
  ingredientName,
  request: null,
  quantity,
  baseQuantity: quantity,
  baseUnitId: 'g',
  unitId: 'g',
  miseEnPlace: null,
  isManual: true,
  version,
  rate: null,
  unpriced: false,
  amountPaise: null,
});

describe('mergeAnswer', () => {
  const rice = fromServer(server('a', 'Rice', 200), 0);
  const dal = fromServer(server('b', 'Dal', 100), 1);
  const salt = fromServer(server('c', 'Salt', 5), 2);

  it('matches by id, so a line removed elsewhere drops without shifting the rest', () => {
    const shown = [rice, dal, salt];
    const out = mergeAnswer(shown, shown, [server('a', 'Rice', 200), server('c', 'Salt', 5)]);
    expect(out.map((l) => [l.id, l.ingredientName])).toEqual([
      ['a', 'Rice'],
      ['c', 'Salt'],
    ]);
  });

  it("shows another device's edit on a line not changed here, so the next save keeps it", () => {
    const shown = [rice, salt];
    const [first] = mergeAnswer(shown, shown, [
      server('a', 'Rice', 250, 2),
      server('c', 'Salt', 5),
    ]);
    expect(first?.quantity).toBe(250);
    expect(first?.version).toBe(2);
    expect(first?.edited).toBe(false);
  });

  it('keeps a change made here while the save was on its way, for the next save', () => {
    const typed = { ...rice, quantity: 300, edited: true };
    const [first] = mergeAnswer(
      [typed, salt],
      [rice, salt],
      [server('a', 'Rice', 250, 2), server('c', 'Salt', 5)],
    );
    expect(first?.quantity).toBe(300);
    expect(first?.edited).toBe(true);
    expect(first?.version).toBe(2);
  });

  it('keeps a line added here after the save was sent', () => {
    const added = { ...fromServer(server('d', 'Ghee', 10), 3), version: undefined, edited: true };
    const out = mergeAnswer([rice, added], [rice], [server('a', 'Rice', 200)]);
    expect(out.map((l) => l.id)).toEqual(['a', 'd']);
  });

  it('leaves a name being retyped alone', () => {
    const retyping = { ...rice, ingredientName: '' };
    const [first] = mergeAnswer([retyping], [retyping], [server('a', 'Rice', 200, 2)]);
    expect(first?.ingredientName).toBe('');
    expect(first?.savedName).toBe('Rice');
  });

  it('returns the same objects when the answer changes nothing', () => {
    const shown = [rice, salt];
    const out = mergeAnswer(shown, shown, [server('a', 'Rice', 200), server('c', 'Salt', 5)]);
    expect(out[0]).toBe(rice);
    expect(out[1]).toBe(salt);
  });
});

describe('mergeAnswer and a row moved during the save', () => {
  it("keeps the version it was sent with, so the next save cannot undo another phone's edit", () => {
    const sent = fromServer(server('a', 'Rice', 200, 1), 0);
    const moved = { ...sent, touched: true };
    const [line] = mergeAnswer([moved], [sent], [server('a', 'Rice', 260, 2)]);
    expect(line?.version).toBe(1);
    expect(line?.edited).toBe(false);
  });
  it('takes the new version for a row not touched here', () => {
    const sent = fromServer(server('a', 'Rice', 200, 1), 0);
    const [line] = mergeAnswer([sent], [sent], [server('a', 'Rice', 260, 2)]);
    expect(line).toMatchObject({ version: 2, quantity: 260 });
  });
});

describe('mergeAnswer and "Use suggested"', () => {
  it("takes the server's word on whether a line was changed by hand, once it has the line", () => {
    const taken = { ...fromServer(server('a', 'Rice', 260), 0), followPax: true, edited: true };
    const followed = { ...server('a', 'Rice', 200, 2), isManual: false };
    const [line] = mergeAnswer([taken], [taken], [followed]);
    expect(line?.isManual).toBe(false);
    expect(line?.followPax).toBe(false);
    expect(line?.quantity).toBe(200);
  });
  it('keeps a change made here while the save was out', () => {
    const sent = { ...fromServer(server('a', 'Rice', 260), 0), followPax: true, edited: true };
    const typedAgain = { ...sent, quantity: 300, isManual: true, followPax: false };
    const [line] = mergeAnswer(
      [typedAgain],
      [sent],
      [{ ...server('a', 'Rice', 200, 2), isManual: false }],
    );
    expect(line?.isManual).toBe(true);
    expect(line?.followPax).toBe(false);
    expect(line?.quantity).toBe(300);
  });
});

describe('rowStatus', () => {
  it('says saved only once the server answered for the line', () => {
    expect(rowStatus({ edited: false }, 'saving', false)).toBe('saved');
    expect(rowStatus({ edited: true }, 'saved', false)).toBe('waiting');
    expect(rowStatus({}, 'saved', false)).toBe('waiting');
  });
  it('follows the sheet while the line waits, and names a refused line', () => {
    expect(rowStatus({ edited: true }, 'saving', false)).toBe('saving');
    expect(rowStatus({ edited: true }, 'offline', false)).toBe('offline');
    expect(rowStatus({ edited: true }, 'failed', false)).toBe('failed');
    expect(rowStatus({ edited: false }, 'saved', true)).toBe('problem');
  });
  it('is not saved while a row moved here waits for the server', () => {
    const row = { isManual: true, baseQuantity: null };
    expect(rowStatus({ ...row, edited: false, touched: true }, 'offline', false)).toBe('offline');
    expect(rowStatus({ ...row, edited: false, touched: true }, 'saved', false)).toBe('waiting');
    expect(rowStatus({ ...row, edited: false, touched: false }, 'offline', false)).toBe('saved');
  });
  it('waits with a pax change only on the rows that follow the pax', () => {
    const follows = { edited: false, isManual: false, baseQuantity: 250 };
    const byHand = { edited: false, isManual: true, baseQuantity: 30 };
    expect(rowStatus(follows, 'offline', false, true)).toBe('offline');
    expect(rowStatus(byHand, 'offline', false, true)).toBe('saved');
    expect(rowStatus(follows, 'saved', false, false)).toBe('saved');
  });
});

describe('costing on the phone (Phase 15b)', () => {
  const rate = { pricePaise: 9500, quantity: 200, unitId: 'g', source: 'blinkit' };
  const priced = { ...server('a', 'Rice', 200), rate, amountPaise: 9500 };

  it("takes the server's rate for a line not changed here, and keeps one changed here", () => {
    const shown = fromServer(server('a', 'Rice', 200), 0);
    const [taken] = mergeAnswer([shown], [shown], [priced]);
    expect(taken).toMatchObject({ rate, amountPaise: 9500 });
    const mine = { ...shown, rate: { ...rate, pricePaise: 9900 }, edited: true };
    const [kept] = mergeAnswer([mine], [shown], [priced]);
    expect(kept?.rate?.pricePaise).toBe(9900);
    // The amount is always the server's: it is worked out there.
    expect(kept?.amountPaise).toBe(9500);
  });

  it("restores a table an older app kept: no rate field keeps the server's, a null stays null", () => {
    const [old] = linesFrom(
      [{ id: 'a', ingredientName: 'Rice', quantity: 200, unitId: 'g' }],
      [{ ...priced, unpriced: true }],
    );
    expect(old).toMatchObject({ rate, unpriced: true, amountPaise: 9500 });
    const [cleared] = linesFrom(
      [
        {
          id: 'a',
          ingredientName: 'Rice',
          quantity: 200,
          unitId: 'g',
          rate: null,
          unpriced: false,
        },
      ],
      [{ ...priced, unpriced: true }],
    );
    expect(cleared).toMatchObject({ rate: null, unpriced: false });
  });

  it('fills what a record kept by an app from before costing lacks', () => {
    const old = server('a', 'Rice', 200);
    for (const key of ['rate', 'unpriced', 'amountPaise']) Reflect.deleteProperty(old, key);
    const line = fromServer(old, 0);
    expect(line).toMatchObject({ rate: null, unpriced: false, amountPaise: null });
  });
});

describe('missingForSubmit (audit A20)', () => {
  const salt = { ...fromServer(server('s', 'Salt', 5), 0), quantity: null };
  const rice = fromServer(server('r', 'Rice', 250), 1);
  const blank = { ...fromServer(server('b', '', 1), 2), ingredientName: ' ', quantity: null };
  it('finds what the server would refuse a submit for', () => {
    expect(missingForSubmit('food_production', '', [])).toEqual(['method', 'lines']);
    expect(missingForSubmit('food_production', 'Cook.', [rice, salt])).toEqual(['quantity']);
    expect(missingForSubmit(undefined, 'Cook.', [rice])).toEqual([]);
  });
  it('leaves out an empty row, and needs no ingredient for an activity', () => {
    expect(missingForSubmit('food_production', 'Cook.', [rice, blank])).toEqual([]);
    expect(missingForSubmit('activity', 'Laid the table.', [])).toEqual([]);
    expect(missingForSubmit('activity', '  ', [])).toEqual(['method']);
  });
});
