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
