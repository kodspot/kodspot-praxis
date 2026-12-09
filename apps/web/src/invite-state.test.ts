import { describe, expect, it } from 'vitest';
import { inviteTrouble } from './invite-state.ts';

describe('the invite badge', () => {
  it('names a failed or bounced invite, and one marked as spam, and nothing else', () => {
    expect(inviteTrouble('failed')).toBe('notDelivered');
    expect(inviteTrouble('bounced')).toBe('notDelivered');
    expect(inviteTrouble('complained')).toBe('spam');
    expect(['queued', 'sent', null].map(inviteTrouble)).toEqual([null, null, null]);
  });
});
