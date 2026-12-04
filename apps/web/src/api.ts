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
}

export interface Bootstrap {
  tenant: { name: string; shortName: string; appName: string; accentColor: string | null };
  user: Me | null;
  devTools: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | undefined;
  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

/** Calls our API. Throws ApiError with the server's error code, or the network's error offline. */
export async function apiJson<T>(path: string, method: 'GET' | 'POST' = 'GET'): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: { accept: 'application/json' },
    credentials: 'same-origin',
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our API's error shape; every field is optional
    const error = (body ?? {}) as { error?: string; message?: string; requestId?: string };
    throw new ApiError(
      response.status,
      error.error ?? 'error',
      error.message ?? response.statusText,
      error.requestId,
    );
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server checks every response against its schema and strips unknown fields
  return body as T;
}

export const bootstrapQuery = queryOptions({
  queryKey: ['bootstrap'],
  queryFn: () => apiJson<Bootstrap>('/api/bootstrap'),
  staleTime: 60_000,
  retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
});

/** A text field from a submitted form. FormData values can also be files. */
export function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
}

export const isStaff = (me: Me) =>
  me.roles.some((r) => r === 'principal' || r === 'professor' || r === 'super_admin');
