// Bridges the API server to the auth library without the server importing the library.
import type { Auth } from './auth.ts';

export interface PlainRequest {
  method: string;
  /** Absolute URL, for example https://praxis.kodspot.online/api/auth/sign-in/email */
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

// Re-serialising the body changes its length, so the original length headers must not travel.
const DROPPED = new Set(['content-length', 'transfer-encoding', 'connection']);

export function toHeaders(raw: PlainRequest['headers']): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined || DROPPED.has(name)) continue;
    for (const one of Array.isArray(value) ? value : [value]) headers.append(name, one);
  }
  return headers;
}

export function handleAuthRequest(auth: Auth, request: PlainRequest): Promise<Response> {
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD' && request.body != null;
  return auth.handler(
    new Request(request.url, {
      method: request.method,
      headers: toHeaders(request.headers),
      ...(hasBody ? { body: JSON.stringify(request.body) } : {}),
    }),
  );
}

export interface SessionLookup {
  userId: string;
  token: string;
  /** Cookies the library wants refreshed on the response. */
  setCookies: string[];
}

/** The signed-in session for these request headers, or null. Verifies the signed cookie. */
export async function lookupSession(auth: Auth, headers: Headers): Promise<SessionLookup | null> {
  const result = await auth.api.getSession({ headers, returnHeaders: true });
  const setCookies = result.headers.getSetCookie();
  if (!result.response) return null;
  return {
    userId: result.response.user.id,
    token: result.response.session.token,
    setCookies,
  };
}
