// The route registry (ADR-0003). Every route goes through guarded() or open(). A route that
// declares neither a permission nor public access is refused at start-up (see app.ts).
import { STRONG_AUTH_WINDOW_MS } from '@praxis/auth';
import { runWithTenant } from '@praxis/db';
import { hasPermission, type PermissionKey, type RequestUser } from '@praxis/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest, HTTPMethods } from 'fastify';
import type { z } from 'zod';
import type { Tenant } from './tenants.ts';

export type Access = { permission: PermissionKey } | { public: true };
/** Screens a person may still reach while a forced step is pending. */
export type Gate = 'password_change' | 'mfa';
export type GateError =
  'password_change_required' | 'mfa_enrolment_required' | 'mfa_step_up_required';

declare module 'fastify' {
  interface FastifyRequest {
    tenant: Tenant | null;
  }
  interface FastifyContextConfig {
    access?: Access;
    noTenant?: boolean;
  }
}

type Out<S> = S extends z.ZodType ? z.output<S> : undefined;

/** For a check that depends on the request, such as changing someone's email. */
export function requireRecentCheck(user: RequestUser): void {
  if (Date.now() - (user.strongAuthAt?.getTime() ?? 0) >= STRONG_AUTH_WINDOW_MS) {
    throw new HttpError(
      403,
      'recent_check_required',
      'Confirm with your passkey or authenticator code first.',
    );
  }
}

/**
 * A unique-constraint race (two adds at once) becomes a 409 the form can show. The database's own
 * message is dropped: it quotes the duplicate value, such as an email.
 */
export async function uniqueOr409<T>(
  work: Promise<T>,
  message = 'Someone in this college already has this email or URN.',
  path?: string,
): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (Reflect.get(Object(error), 'code') === '23505') {
      throw new HttpError(409, 'conflict', message, path ? [{ path, message }] : []);
    }
    throw error;
  }
}

/** A refusal a handler throws: the status, a stable code for the client, and field problems. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly issues: { path: string; message: string }[];
  constructor(
    status: number,
    code: string,
    message: string,
    issues: { path: string; message: string }[] = [],
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.issues = issues;
  }
}

interface RouteBase<P, Q, B, R> {
  method: HTTPMethods | HTTPMethods[];
  url: string;
  params?: P;
  query?: Q;
  body?: B;
  /** When given, only the fields it declares leave the server. */
  response?: R;
  /**
   * A limit of its own in place of the app-wide one: per session (signed out, per IP), or per IP.
   * Never per college: it runs before the caller is known, so anyone could use a college's up.
   * `signedOutMax`: per session, a different allowance for an address without one.
   */
  rateLimit?: { max: number; signedOutMax?: number; timeWindow: string; per: 'session' | 'ip' };
}

export interface Input<P, Q, B> {
  req: FastifyRequest;
  reply: FastifyReply;
  params: Out<P>;
  query: Out<Q>;
  body: Out<B>;
}

type Result<R> = Promise<R extends z.ZodType ? z.input<R> : unknown>;

export interface Router {
  guarded: <
    P extends z.ZodType | undefined,
    Q extends z.ZodType | undefined,
    B extends z.ZodType | undefined,
    R extends z.ZodType | undefined,
  >(
    def: RouteBase<P, Q, B, R> & {
      permission: PermissionKey;
      allowDuring?: Gate[];
      /** Sensitive actions: a passkey or code check in the last 10 minutes (SECURITY.md section 2). */
      recentCheck?: true;
      handler: (input: Input<P, Q, B> & { user: RequestUser }) => Result<R>;
    },
  ) => void;
  open: <
    P extends z.ZodType | undefined,
    Q extends z.ZodType | undefined,
    B extends z.ZodType | undefined,
    R extends z.ZodType | undefined,
  >(
    def: RouteBase<P, Q, B, R> & {
      /**
       * Health checks and the SES report webhook only: no college is resolved from the host, and
       * the Origin check is skipped (app.ts). Such a route has no session, so it must prove its
       * caller itself, as the webhook does with SNS's signature.
       */
      noTenant?: boolean;
      handler: (
        input: Input<P, Q, B> & { getUser: () => Promise<RequestUser | null> },
      ) => Result<R>;
    },
  ) => void;
  readonly registered: readonly {
    method: HTTPMethods | HTTPMethods[];
    url: string;
    access: Access;
  }[];
}

function parse<S extends z.ZodType | undefined>(schema: S | undefined, value: unknown): Out<S> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the schema decides the type
  return (schema ? schema.parse(value) : undefined) as Out<S>;
}

export function gateFor(
  user: RequestUser,
  allowDuring: readonly Gate[] = [],
): { error: GateError; message: string } | null {
  // The factor check comes first: a session that has not proved its factor cannot even set the
  // password, so whoever reads a one-time password cannot take the account with it alone.
  if (user.mfaStepUpRequired && !allowDuring.includes('mfa')) {
    return {
      error: 'mfa_step_up_required',
      message: 'Confirm with your passkey or authenticator code first.',
    };
  }
  if (user.mustChangePassword && !allowDuring.includes('password_change')) {
    return { error: 'password_change_required', message: 'Choose a new password first.' };
  }
  if (user.mfaEnrolmentRequired && !allowDuring.includes('mfa')) {
    return {
      error: 'mfa_enrolment_required',
      message: 'Set up a passkey or an authenticator app first.',
    };
  }
  return null;
}

/** A route's own allowance; the app-wide key generator (app.ts) starts a session's key with "s:". */
function allowance({
  max,
  signedOutMax,
}: NonNullable<RouteBase<unknown, unknown, unknown, unknown>['rateLimit']>) {
  if (signedOutMax === undefined) return max;
  return (_req: FastifyRequest, key: string) => (key.startsWith('s:') ? max : signedOutMax);
}

export function createRouter(
  app: FastifyInstance,
  getUser: (req: FastifyRequest, reply: FastifyReply) => Promise<RequestUser | null>,
  /** The caller's address as the app reads it (Cloudflare's header behind the tunnel). */
  clientIp: (req: FastifyRequest) => string = (req) => req.ip,
): Router {
  const registered: { method: HTTPMethods | HTTPMethods[]; url: string; access: Access }[] = [];

  function register<
    P extends z.ZodType | undefined,
    Q extends z.ZodType | undefined,
    B extends z.ZodType | undefined,
    R extends z.ZodType | undefined,
    U,
  >(
    def: RouteBase<P, Q, B, R> & { noTenant?: boolean },
    access: Access,
    /** Runs before any input is read: a refusal never depends on the request's contents. */
    admit: (req: FastifyRequest, reply: FastifyReply) => Promise<U | undefined>,
    run: (input: Input<P, Q, B>, admitted: U) => Promise<unknown>,
  ): void {
    registered.push({ method: def.method, url: def.url, access });
    app.route({
      method: def.method,
      url: def.url,
      config: {
        access,
        noTenant: def.noTenant ?? false,
        ...(def.rateLimit
          ? {
              rateLimit: {
                max: allowance(def.rateLimit),
                timeWindow: def.rateLimit.timeWindow,
                ...(def.rateLimit.per === 'ip'
                  ? { keyGenerator: (req: FastifyRequest) => `ip:${clientIp(req)}` }
                  : {}),
              },
            }
          : {}),
      },
      handler: async (req, reply) => {
        const work = async (): Promise<unknown> => {
          const admitted = await admit(req, reply);
          if (admitted === undefined || reply.sent) return reply;
          const result = await run(
            {
              req,
              reply,
              params: parse<P>(def.params, req.params),
              query: parse<Q>(def.query, req.query),
              body: parse<B>(def.body, req.body),
            },
            admitted,
          );
          if (reply.sent) return reply;
          if (!def.response) return result;
          // A reply that breaks its own schema is our bug: a logged 500, which phones retry, never
          // a 400 the offline sync would take as final (review, 14 Dec 2026).
          const checked = def.response.safeParse(result);
          if (!checked.success)
            throw new Error(`The reply of ${String(def.method)} ${def.url} broke its schema`, {
              cause: checked.error,
            });
          return checked.data;
        };
        return req.tenant ? runWithTenant(req.tenant.id, work) : work();
      },
    });
  }

  return {
    registered,
    guarded: (def) => {
      if (def.permission === undefined)
        throw new Error(`${def.url}: guarded routes need a permission`);
      const admit = async (
        req: FastifyRequest,
        reply: FastifyReply,
      ): Promise<RequestUser | undefined> => {
        const user = await getUser(req, reply);
        if (!user) {
          void reply.code(401).send({ error: 'signed_out', message: 'Please sign in.' });
          return undefined;
        }
        const gate = gateFor(user, def.allowDuring);
        if (gate) {
          void reply.code(403).send(gate);
          return undefined;
        }
        // Record-level rules are the handler's own can(user, action, record) call.
        if (!hasPermission(user, def.permission)) {
          req.log.warn(
            { userId: user.id, permission: def.permission, route: def.url },
            'access refused',
          );
          void reply
            .code(403)
            .send({ error: 'forbidden', message: 'You do not have permission to do this.' });
          return undefined;
        }
        const checkedAt = user.strongAuthAt?.getTime() ?? 0;
        if (def.recentCheck && Date.now() - checkedAt >= STRONG_AUTH_WINDOW_MS) {
          void reply.code(403).send({
            error: 'recent_check_required',
            message: 'Confirm with your passkey or authenticator code first.',
          });
          return undefined;
        }
        return user;
      };
      register(def, { permission: def.permission }, admit, (input, user) =>
        def.handler({ ...input, user }),
      );
    },
    open: (def) => {
      register(
        def,
        { public: true },
        async () => null,
        (input) => def.handler({ ...input, getUser: () => getUser(input.req, input.reply) }),
      );
    },
  };
}

/** The id a form made when it opened is taken: it was saved, with other values (audit A77). */
export const alreadySaved = () =>
  new HttpError(
    409,
    'already_saved',
    'This was already saved, before your last change. Close it and look at what was saved.',
  );
