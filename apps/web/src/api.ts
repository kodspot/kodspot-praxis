import { queryOptions } from '@tanstack/react-query';

export interface Me {
  id: string;
  name: string;
  email: string;
  roles: string[];
  permissions: string[];
  mustChangePassword: boolean;
  mfaEnrolmentRequired: boolean;
  mfaStepUpRequired: boolean;
  noticeRequired: boolean;
  /** Profile groups the college requires and this person has not given: asked next. */
  profileMissing?: string[];
  ageRequired?: boolean;
  /** What the person shows: their photo (by id) or avatar. */
  picture?: { avatar: string | null; photoId: string | null };
  /** Absent from a copy saved before it existed. */
  authenticatorApp?: boolean;
}

export const can = (me: Me, permission: string) => me.permissions.includes(permission);

export interface Bootstrap {
  tenant: {
    name: string;
    shortName: string;
    appName: string;
    accentColor: string | null;
    /** The logo's id (ADR-0030); null shows the monogram. */
    logoId?: string | null;
  };
  user: Me | null;
  /** The design preview at /dev/ui: on dev, and on a demo college. */
  designPreview: boolean;
  /** A demo college: its mark says so. Absent from a copy saved before it existed. */
  demo?: boolean;
  /** Absent from a copy saved before it existed. */
  captchaSiteKey?: string | null;
  /** The college's look for anyone who has not chosen one (Phase 15h); absent from an old copy. */
  defaultTheme?: string;
}

import { claimDevice, clearAll } from './offline/store.ts';
import { offlineFirst } from './offline/sync.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | undefined;
  /** Field problems, by field name. */
  readonly issues: Record<string, string>;
  constructor(
    status: number,
    code: string,
    message: string,
    requestId?: string,
    issues: { path: string; message: string }[] = [],
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.issues = Object.fromEntries(issues.map((i) => [i.path, i.message]));
  }
}

/** Calls our API. Throws ApiError with the server's error code, or the network's error offline. */
/** Raised on any 401 from the API; main.tsx asks again who is signed in. */
export const SIGNED_OUT = 'praxis:signed-out';

export async function apiJson<T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'GET',
  payload?: unknown,
): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: {
      accept: 'application/json',
      ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
    },
    credentials: 'same-origin',
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
  const body: unknown = await response.json().catch(() => null);
  // The session ended elsewhere (blocked, deleted, expired, signed out on another device): the app
  // learns it on its next call and shows the sign-in screen (J12.1).
  if (response.status === 401) window.dispatchEvent(new Event(SIGNED_OUT));
  if (!response.ok) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our API's error shape; every field is optional
    const error = (body ?? {}) as {
      error?: string;
      message?: string;
      requestId?: string;
      issues?: { path: string; message: string }[];
    };
    throw new ApiError(
      response.status,
      error.error ?? 'error',
      error.message ??
        (error.issues?.length ? 'Check the highlighted fields.' : response.statusText),
      error.requestId,
      error.issues,
    );
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server checks every response against its schema and strips unknown fields
  return body as T;
}

// Kept only while someone is signed in: signing in needs the network anyway.
const bootstrapBase = offlineFirst<Bootstrap>(
  ['bootstrap'],
  '/api/bootstrap',
  (data) => data.user !== null,
);

export const bootstrapQuery = queryOptions({
  ...bootstrapBase,
  queryFn: async () => {
    const data = await bootstrapBase.queryFn();
    // Whose device this is, before any screen reads from it: someone else starts from nothing,
    // and with no one signed in the copies of what they read go (waiting work stays for them).
    await (data.user ? claimDevice(data.user.id) : clearAll(['cache'])).catch(() => undefined);
    return data;
  },
  staleTime: 60_000,
  retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
});

/** A text field from a submitted form. FormData values can also be files. */
export function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
}

/**
 * Only the fields that differ from the copy the form opened with: a save never writes back a value
 * someone else changed meanwhile (audit A51).
 */
export const changedOnly = (body: Record<string, unknown>, before: object) =>
  Object.fromEntries(
    Object.entries(body).filter(([key, value]) => Reflect.get(before, key) !== value),
  );

export const isStaff = (me: Me) =>
  me.roles.some(
    (r) =>
      r === 'principal' ||
      r === 'professor' ||
      r === 'stores_manager' ||
      r === 'chef' ||
      r === 'super_admin',
  );
