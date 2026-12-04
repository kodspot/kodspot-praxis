// The one status vocabulary (DATA_MODEL.md section 6). Code names statuses through these, never
// as loose strings, and every change is recorded with recordStatus() in packages/db.

export const USER_STATUS = {
  invited: 'invited',
  active: 'active',
  blocked: 'blocked',
  deletionPending: 'deletion_pending',
  erased: 'erased',
} as const;
export type UserStatus = (typeof USER_STATUS)[keyof typeof USER_STATUS];

/** Ingredients, dishes, batches and other items that are archived, never deleted. */
export const ITEM_STATUS = { active: 'active', archived: 'archived' } as const;
export type ItemStatus = (typeof ITEM_STATUS)[keyof typeof ITEM_STATUS];

/** A lab session. Cancelling one archives it; students stop seeing it. */
export const SESSION_STATUS = {
  draft: 'draft',
  open: 'open',
  closed: 'closed',
  archived: 'archived',
} as const;
export type SessionStatus = (typeof SESSION_STATUS)[keyof typeof SESSION_STATUS];
