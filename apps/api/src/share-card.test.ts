// The share-card queue (ADR-0020): two at a time, a short line behind them, and nothing made for a
// student who has gone.
import { describe, expect, it } from 'vitest';
import { CardsBusy, createLimiter } from './share-card.ts';

const later = () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { done: promise, finish: () => resolve() };
};

describe('the card queue', () => {
  it('runs two at once, keeps a short line, and turns away the rest', async () => {
    const limit = createLimiter(2, 1);
    const [a, b, c] = [later(), later(), later()];
    const started: string[] = [];
    const run = (name: string, gate: { done: Promise<void> }) =>
      limit(
        async () => {
          started.push(name);
          await gate.done;
          return name;
        },
        () => false,
      );
    const first = run('a', a);
    const second = run('b', b);
    const third = run('c', c);
    await expect(run('d', later())).rejects.toBeInstanceOf(CardsBusy);
    await Promise.resolve();
    expect(started).toEqual(['a', 'b']);
    a.finish();
    expect(await first).toBe('a');
    c.finish();
    await expect(third).resolves.toBe('c');
    expect(started).toEqual(['a', 'b', 'c']);
    b.finish();
    await expect(second).resolves.toBe('b');
  });

  it('makes nothing for a request whose student has gone by its turn', async () => {
    const limit = createLimiter(1, 5);
    const gate = later();
    let made = 0;
    const busy = limit(
      async () => {
        await gate.done;
        return 'first';
      },
      () => false,
    );
    let gone = false;
    const waiting = limit(
      async () => {
        made += 1;
        return 'second';
      },
      () => gone,
    );
    gone = true;
    gate.finish();
    await busy;
    await expect(waiting).resolves.toBeNull();
    expect(made).toBe(0);
  });
});
