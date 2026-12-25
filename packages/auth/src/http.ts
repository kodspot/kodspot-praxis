// Bridges the API server to the auth library without the server importing the library.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Auth } from './auth.ts';

const SIGNED_COOKIES = {
  session_token: /(?:^|;\s*)(?:__Host-)?praxis\.session_token=([^;]+)/,
  two_factor: /(?:^|;\s*)(?:__Host-)?praxis\.two_factor=([^;]+)/,
};

/**
 * The session token in a Cookie header, only if the library signed it with our secret
 * (`<token>.<base64 HMAC-SHA256>`, URL-encoded). No database lookup: for rate-limit keys.
 */
export function signedSessionToken(
  cookieHeader: string | undefined,
  secret: string,
): string | null {
  return signedCookie(cookieHeader, 'session_token', secret);
}

/** A cookie of ours the library signed (the session's, or the one between password and code). */
export function signedCookie(
  cookieHeader: string | undefined,
  name: 'session_token' | 'two_factor',
  secret: string,
): string | null {
  const raw = SIGNED_COOKIES[name].exec(cookieHeader ?? '')?.[1];
  if (!raw) return null;
  let value: string;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const dot = value.lastIndexOf('.');
  if (dot < 1) return null;
  const token = value.slice(0, dot);
  const given = Buffer.from(value.slice(dot + 1), 'base64');
  const expected = createHmac('sha256', secret).update(token).digest();
  return given.length === expected.length && timingSafeEqual(given, expected) ? token : null;
}

export interface PlainRequest {
  method: string;
  /** Absolute URL, for example https://praxis.kodspot.app/api/auth/sign-in/email */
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
