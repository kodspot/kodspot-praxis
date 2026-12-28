import { expect, it } from 'vitest';
import {
  can,
  DEFAULT_ROLES,
  GRANTABLE,
  hasPermission,
  setResourceRule,
  type RequestUser,
} from './access.ts';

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

// SECURITY.md section 4 ("Default permissions by role") and section 12 describe exactly this. A
// change here widens or narrows what every college's people may do: change the table there and
// Kishan's approval with it (audit A81).
it('pins the default roles and what a principal may grant', () => {
  const roles = Object.fromEntries(
    Object.entries(DEFAULT_ROLES).map(([key, role]) => [key, role.permissions.toSorted()]),
  );
  expect(roles).toEqual({
    principal: [
      'academic.manage',
      'academic.read',
      'announcements.publish',
      'attendance.manage',
      'audit.read',
      'catalogue.courses',
      'catalogue.edit',
      'catalogue.read',
      'consent.record',
      'functions.manage',
      'functions.permit',
      'functions.read',
      'people.manage',
      'people.read',
      'permissions.manage',
      'profile.read',
      'records.read',
      'reports.read',
      'rights.manage',
      'rights.raise',
      'sessions.manage',
      'sessions.read',
      'settings.manage',
      'showcase.pick',
      'showcase.read',
      'stores.manage',
      'stores.read',
    ],
    professor: [
      'academic.read',
      'attendance.manage',
      'catalogue.edit',
      'catalogue.read',
      'functions.read',
      'people.read',
      'profile.read',
      'records.read',
      'records.review',
      'rights.raise',
      'sessions.manage',
      'sessions.read',
      'showcase.pick',
    ],
    student: [
      'attendance.scan',
      'catalogue.read',
      'functions.read',
      'journal.export',
      'profile.read',
      'records.read',
      'records.share',
      'records.write',
      'rights.raise',
      'sessions.read',
      'showcase.read',
    ],
    stores_manager: [
      'catalogue.read',
      'profile.read',
      'rights.raise',
      'stores.manage',
      'stores.read',
    ],
    chef: ['catalogue.read', 'functions.read', 'profile.read', 'rights.raise'],
    super_admin: ['profile.read'],
  });
  expect(GRANTABLE.toSorted()).toEqual([
    'catalogue.edit',
    'functions.manage',
    'functions.read',
    'stores.manage',
    'stores.read',
  ]);
});
