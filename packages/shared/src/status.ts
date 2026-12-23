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

/** A rights request (PRIVACY.md section 6). Resolved and rejected are final. */
export const RIGHTS_STATUS = {
  open: 'open',
  inProgress: 'in_progress',
  resolved: 'resolved',
  rejected: 'rejected',
} as const;
export type RightsStatus = (typeof RIGHTS_STATUS)[keyof typeof RIGHTS_STATUS];
export const RIGHTS_TYPES = ['access', 'correction', 'erasure', 'grievance'] as const;
export type RightsType = (typeof RIGHTS_TYPES)[number];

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

/**
 * A function (Phase 23): a booking the college caters. Planned as a draft, sent to the principal,
 * permitted or refused; a permission can be withdrawn. A permitted function sent again because
 * its date, time, venue, price, kind or guest count changed is `awaiting` once more.
 */
export const FUNCTION_STATUS = {
  draft: 'draft',
  awaiting: 'awaiting',
  permitted: 'permitted',
  refused: 'refused',
  withdrawn: 'withdrawn',
  completed: 'completed',
  cancelled: 'cancelled',
} as const;
export type FunctionStatus = (typeof FUNCTION_STATUS)[keyof typeof FUNCTION_STATUS];

/** A student's record. Submitting (Phase 5) locks it; a review signs it off, a return reopens it. */
export const RECORD_STATUS = {
  draft: 'draft',
  submitted: 'submitted',
  reviewed: 'reviewed',
} as const;
export type RecordStatus = (typeof RECORD_STATUS)[keyof typeof RECORD_STATUS];

/** A professor's review of a record (J7). Only a signed-off review is shown to the student. */
export const ASSESSMENT_STATUS = { draft: 'draft', signedOff: 'signed_off' } as const;
export type AssessmentStatus = (typeof ASSESSMENT_STATUS)[keyof typeof ASSESSMENT_STATUS];

/** One student's attendance for a session (J6). */
export const ATTENDANCE_STATUS = {
  present: 'present',
  absent: 'absent',
  late: 'late',
  excused: 'excused',
} as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUS)[keyof typeof ATTENDANCE_STATUS];

/** A request for an ingredient the catalogue lacks. */
export const REQUEST_STATUS = {
  open: 'open',
  approved: 'approved',
  rejected: 'rejected',
  merged: 'merged',
} as const;
export type RequestStatus = (typeof REQUEST_STATUS)[keyof typeof REQUEST_STATUS];
