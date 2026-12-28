// Permission keys, default roles and the one authorisation check (ADR-0003, SECURITY.md section 4).
// Keys are code; roles, the role-to-permission map and per-person grants are data.

export const PERMISSIONS = {
  'profile.read': {
    module: 'core',
    description: 'See your own profile, sessions, passkeys and consents',
  },
  'people.read': {
    module: 'people',
    description: 'See people: all of them, or for a professor their own batches',
  },
  'people.manage': {
    module: 'people',
    description: 'Add, edit and import people, and change batches',
  },
  'permissions.manage': { module: 'people', description: 'Grant and revoke permissions' },
  'academic.read': { module: 'people', description: 'See programmes, batches, terms and subjects' },
  'academic.manage': {
    module: 'people',
    description: 'Set up programmes, batches, terms and subjects',
  },
  'consent.record': {
    module: 'people',
    description: 'Record parent letters for students under 18',
  },
  'catalogue.read': { module: 'catalogue', description: 'See ingredients and dishes' },
  'catalogue.edit': { module: 'catalogue', description: 'Edit ingredients and dishes' },
  'catalogue.courses': {
    module: 'catalogue',
    description: "Change the college's courses and the order they are served in",
  },
  'sessions.read': {
    module: 'sessions',
    description: 'See lab sessions: all, the batches you teach, or your own batch',
  },
  'records.read': {
    module: 'records',
    description: 'See lab records: all, the batches you teach, or your own',
  },
  'records.write': { module: 'records', description: 'Fill in your own lab records' },
  'attendance.manage': {
    module: 'attendance',
    description: 'Take and correct attendance: all batches, or the batches you teach',
  },
  'attendance.scan': {
    module: 'attendance',
    description: 'Mark your own attendance by scanning the code in class',
  },
  'journal.export': {
    module: 'journal',
    description: 'Export your own records as a printed journal (PDF)',
  },
  'records.review': {
    module: 'marking',
    description: 'Review, mark and return the lab records of the batches you teach',
  },
  'settings.manage': {
    module: 'core',
    description: "Change the college's settings, such as marking and what students see of it",
  },
  'sessions.manage': {
    module: 'sessions',
    description: 'Plan, change and cancel lab sessions: all batches, or the batches you teach',
  },
  'records.share': {
    module: 'sharing',
    description: 'Share a picture of your own dish to social media, with your consent',
  },
  'showcase.pick': {
    module: 'showcase',
    description:
      'Choose the best reviewed records of a dish for later batches to see: all batches, or the batches you teach',
  },
  'showcase.read': {
    module: 'showcase',
    description: "See other batches' showcased dishes: their photos and captions",
  },
  'announcements.publish': {
    module: 'announcements',
    description: 'Publish announcements to everyone, a role or a batch, and see who has read them',
  },
  'rights.raise': {
    module: 'people',
    description: 'Ask to see, correct or erase your own data, or raise a grievance, and follow it',
  },
  'rights.manage': {
    module: 'people',
    description: "Answer everyone's rights requests, and raise one on a person's behalf",
  },
  'audit.read': {
    module: 'people',
    description: 'Read the audit log and check that its chain is unbroken',
  },
  'stores.read': {
    module: 'stores',
    description: 'See the stores: what is in stock, what came in and what the practicals used',
  },
  'stores.manage': {
    module: 'stores',
    description: 'Keep a store you manage: receive, count and correct its stock',
  },
  'functions.read': {
    module: 'functions',
    description: 'See the banquet orders you plan or are put on',
  },
  'functions.manage': {
    module: 'functions',
    description:
      "Plan and run the college's banquet orders: the booking, the menu and the arrangements",
  },
  'functions.permit': {
    module: 'functions',
    description: 'Permit or refuse a banquet order, and withdraw the permission',
  },
  'reports.read': {
    module: 'core',
    description:
      "See the college's dashboard: numbers and trends across people, records, reviews and attendance",
  },
} as const satisfies Record<string, { module: string; description: string }>;

export type PermissionKey = keyof typeof PERMISSIONS;

export const ROLE_KEYS = [
  'principal',
  'professor',
  'student',
  'stores_manager',
  'chef',
  'super_admin',
] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

/**
 * Each college's built-in roles, kept equal to this after every migration (syncSystemRoles): a key
 * removed here leaves every college. No route changes a role; the principal adds or takes away a
 * GRANTABLE key for one person with a grant.
 */
export const DEFAULT_ROLES: Record<RoleKey, { name: string; permissions: PermissionKey[] }> = {
  principal: {
    name: 'Principal',
    permissions: [
      'profile.read',
      'people.read',
      'people.manage',
      'permissions.manage',
      'academic.read',
      'academic.manage',
      'consent.record',
      'catalogue.read',
      'catalogue.edit',
      // Every dish and menu hangs on the courses: the principal's alone (Kishan, 15 Dec 2026).
      'catalogue.courses',
      'sessions.read',
      'sessions.manage',
      'records.read',
      'settings.manage',
      'attendance.manage',
      'announcements.publish',
      'showcase.pick',
      'showcase.read',
      'rights.raise',
      'rights.manage',
      'audit.read',
      'reports.read',
      'stores.read',
      'stores.manage',
      'functions.read',
      'functions.manage',
      'functions.permit',
    ],
  },
  professor: {
    name: 'Professor',
    permissions: [
      'profile.read',
      'people.read',
      'academic.read',
      'catalogue.read',
      // Recipes, ingredients and college rates by default (Kishan, 14 Dec 2026); the principal
      // can take it away from one professor with a deny grant.
      'catalogue.edit',
      'sessions.read',
      'sessions.manage',
      'records.read',
      'records.review',
      'attendance.manage',
      'showcase.pick',
      'rights.raise',
      // The functions they are put on (Phase 23b); planning them needs the principal's grant.
      'functions.read',
    ],
  },
  student: {
    name: 'Student',
    permissions: [
      'profile.read',
      'catalogue.read',
      'sessions.read',
      'records.read',
      'records.write',
      'journal.export',
      'attendance.scan',
      'records.share',
      'showcase.read',
      'rights.raise',
      // The functions they are put on, and nothing of the customer (Phase 23b).
      'functions.read',
    ],
  },
  // Keeps the stores it is given (Phase 21; Kishan, 21 Dec 2026). It sees ingredients and the
  // practicals' menus through the stores only: no people, no sheets, no batches.
  stores_manager: {
    name: 'Stores Manager',
    permissions: ['profile.read', 'catalogue.read', 'stores.read', 'stores.manage', 'rights.raise'],
  },
  // Cooks for the college's functions (Phase 23; Kishan, 24 Dec 2026): a sign-in of its own for a
  // chef who is not a professor. It sees recipes and the functions it is put on: no people, no
  // sheets, no batches, and of a function never the customer's contact or the price.
  chef: {
    name: 'Chef',
    permissions: ['profile.read', 'catalogue.read', 'functions.read', 'rights.raise'],
  },
  super_admin: { name: 'Super-admin', permissions: ['profile.read'] },
};

/** What a principal may grant to one person on top of their role (SECURITY.md section 4). */
export const GRANTABLE: readonly PermissionKey[] = [
  'catalogue.edit',
  'stores.read',
  'stores.manage',
  // A professor runs functions only when the principal allows it (Phase 23).
  'functions.read',
  'functions.manage',
];

/** What the API knows about the signed-in person on every request. */
export interface RequestUser {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  roles: string[];
  permissions: ReadonlySet<string>;
  mustChangePassword: boolean;
  /** Staff only: MFA is set up but this session has not used it yet. */
  mfaStepUpRequired: boolean;
  /** Staff only: no second factor and no passkey yet. */
  mfaEnrolmentRequired: boolean;
  /** When this session last checked a passkey or second factor. */
  strongAuthAt: Date | null;
  /** When this session last signed in with a passkey: the attendance fingerprint-or-face check. */
  passkeyAuthAt: Date | null;
  /** This session's id: never its token. */
  sessionId: string;
}

/** Record-level rules, added by modules: own records, own batches. */
export type ResourceRule = (user: RequestUser, resource: Record<string, unknown>) => boolean;
const RESOURCE_RULES: Partial<Record<PermissionKey, ResourceRule>> = {};

/** A module adds the record-level rule for its permission once, when it loads. */
export function setResourceRule(action: PermissionKey, rule: ResourceRule): void {
  RESOURCE_RULES[action] = rule;
}

/** The route-level check: does the person hold the permission at all? */
export function hasPermission(user: RequestUser | null, action: PermissionKey): boolean {
  return !!user && user.permissions.has(action);
}

/**
 * The one check every handler makes (SECURITY.md section 4). Deny by default: where a permission
 * has a record-level rule, a call without the record is refused.
 */
export function can(
  user: RequestUser | null,
  action: PermissionKey,
  resource?: Record<string, unknown>,
): boolean {
  if (!user || !hasPermission(user, action)) return false;
  const rule = RESOURCE_RULES[action];
  if (!rule) return true;
  return resource ? rule(user, resource) : false;
}
