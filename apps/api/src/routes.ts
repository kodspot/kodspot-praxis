// The route registry (ADR-0003). Every route goes through guarded() or open(). A route that
// declares neither a permission nor public access is refused at start-up (see app.ts).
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

interface RouteBase<P, Q, B, R> {
  method: HTTPMethods | HTTPMethods[];
  url: string;
  params?: P;
  query?: Q;
  body?: B;
  /** When given, only the fields it declares leave the server. */
  response?: R;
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
      /** Health checks only: no college is resolved from the host. */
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

export function createRouter(
  app: FastifyInstance,
  getUser: (req: FastifyRequest, reply: FastifyReply) => Promise<RequestUser | null>,
): Router {
  const registered: { method: HTTPMethods | HTTPMethods[]; url: string; access: Access }[] = [];

  function register<
    P extends z.ZodType | undefined,
    Q extends z.ZodType | undefined,
    B extends z.ZodType | undefined,
    R extends z.ZodType | undefined,
  >(
    def: RouteBase<P, Q, B, R> & { noTenant?: boolean },
    access: Access,
    run: (input: Input<P, Q, B>) => Promise<unknown>,
  ): void {
    registered.push({ method: def.method, url: def.url, access });
    app.route({
      method: def.method,
      url: def.url,
      config: { access, noTenant: def.noTenant ?? false },
      handler: async (req, reply) => {
        const work = async (): Promise<unknown> => {
          const result = await run({
            req,
            reply,
            params: parse<P>(def.params, req.params),
            query: parse<Q>(def.query, req.query),
            body: parse<B>(def.body, req.body),
          });
          if (reply.sent) return reply;
          return def.response ? def.response.parse(result) : result;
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
      register(def, { permission: def.permission }, async (input) => {
        const user = await getUser(input.req, input.reply);
        if (!user)
          return input.reply.code(401).send({ error: 'signed_out', message: 'Please sign in.' });
        const gate = gateFor(user, def.allowDuring);
        if (gate) return input.reply.code(403).send(gate);
        // Record-level rules are the handler's own can(user, action, record) call.
        if (!hasPermission(user, def.permission)) {
          input.req.log.warn(
            { userId: user.id, permission: def.permission, route: def.url },
            'access refused',
          );
          return input.reply
            .code(403)
            .send({ error: 'forbidden', message: 'You do not have permission to do this.' });
        }
        return def.handler({ ...input, user });
      });
    },
    open: (def) => {
      register(def, { public: true }, (input) =>
        def.handler({ ...input, getUser: () => getUser(input.req, input.reply) }),
      );
    },
  };
}
