import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { plainMessage } from './index.ts';

const first = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues[0]?.message;

describe('plain messages (Kishan, 15 Dec 2026)', () => {
  it('says what is wrong in plain words', () => {
    expect(plainMessage).toBeTypeOf('function');
    expect(first(z.string().trim().min(1), '')).toBe('Required.');
    expect(first(z.string().max(3), 'abcd')).toBe('Use at most 3 characters.');
    expect(first(z.number().int().min(1), 0)).toBe('Must be 1 or more.');
    expect(first(z.number().max(12), 13)).toBe('Must be 12 or less.');
    expect(first(z.number(), Number.NaN)).toBe('Enter a number.');
    expect(first(z.object({ a: z.string() }), {})).toBe('Required.');
    expect(first(z.email(), 'nope')).toBe('Enter a valid email address.');
    expect(first(z.iso.date(), '')).toBe('Required.');
    expect(first(z.iso.date(), '2026-13-40')).toBe('Enter a date.');
    expect(first(z.uuid(), 'x')).toBe('Choose one from the list.');
    expect(first(z.enum(['a', 'b']), 'c')).toBe('Choose one of the options.');
  });

  it('keeps a message written on the schema', () => {
    expect(first(z.string().min(1, 'Name it.'), '')).toBe('Name it.');
    expect(first(z.string().regex(/^a$/, { message: 'Only a.' }), 'b')).toBe('Only a.');
  });
});
