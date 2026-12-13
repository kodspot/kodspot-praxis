import { describe, expect, it } from 'vitest';
import { fromServer, mergeAnswer, rowStatus, type ServerLine } from './record-lines.ts';

const server = (id: string, ingredientName: string, quantity: number, version = 1): ServerLine => ({
  id,
  ingredientId: `item-${id}`,
  ingredientName,
  request: null,
  quantity,
  baseQuantity: quantity,
  unitId: 'g',
  miseEnPlace: null,
  isManual: true,
  version,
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
});
