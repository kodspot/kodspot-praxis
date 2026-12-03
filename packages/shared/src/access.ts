// Permission keys, default roles and the one authorisation check (ADR-0003, SECURITY.md section 4).
// Keys are code; roles, the role-to-permission map and per-person grants are data.

export const PERMISSIONS = {
  'profile.read': { module: 'core', description: 'See your own profile, sessions and passkeys' },
} as const satisfies Record<string, { module: string; description: string }>;

export type PermissionKey = keyof typeof PERMISSIONS;

export const ROLE_KEYS = ['principal', 'professor', 'student', 'super_admin'] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

/** Given to a college's roles when the college is created. The principal can change them. */
export const DEFAULT_ROLES: Record<RoleKey, { name: string; permissions: PermissionKey[] }> = {
  principal: { name: 'Principal', permissions: ['profile.read'] },
  professor: { name: 'Professor', permissions: ['profile.read'] },
  student: { name: 'Student', permissions: ['profile.read'] },
  super_admin: { name: 'Super-admin', permissions: ['profile.read'] },
};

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
}

/** Record-level rules, added by modules: own records, own batches. */
export type ResourceRule = (user: RequestUser, resource: Record<string, unknown>) => boolean;
const RESOURCE_RULES: Partial<Record<PermissionKey, ResourceRule>> = {};

/** The one check every handler makes (SECURITY.md section 4). Deny by default. */
export function can(
  user: RequestUser | null,
  action: PermissionKey,
  resource?: Record<string, unknown>,
): boolean {
  if (!user || !user.permissions.has(action)) return false;
  const rule = RESOURCE_RULES[action];
  return rule && resource ? rule(user, resource) : true;
}
