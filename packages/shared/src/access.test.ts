import { expect, it } from 'vitest';
import { can, hasPermission, setResourceRule, type RequestUser } from './access.ts';

const user = (permissions: string[]): RequestUser => ({
  id: 'u1',
  tenantId: 't1',
  email: 'synthetic@example.com',
  name: 'Synthetic Person',
  roles: [],
  permissions: new Set(permissions),
  mustChangePassword: false,
  mfaStepUpRequired: false,
  mfaEnrolmentRequired: false,
  strongAuthAt: null,
  passkeyAuthAt: null,
  sessionId: 's1',
});

it('refuses without the permission, and refuses a record-level rule called without its record', () => {
  setResourceRule('profile.read', (u, record) => record.ownerId === u.id);
  const editor = user(['profile.read']);
  expect(can(null, 'profile.read', { ownerId: 'u1' })).toBe(false);
  expect(can(user([]), 'profile.read', { ownerId: 'u1' })).toBe(false);
  expect(can(editor, 'profile.read', { ownerId: 'u1' })).toBe(true);
  expect(can(editor, 'profile.read', { ownerId: 'someone-else' })).toBe(false);
  expect(can(editor, 'profile.read')).toBe(false);
  // The route-level check ignores records.
  expect(hasPermission(editor, 'profile.read')).toBe(true);
});
