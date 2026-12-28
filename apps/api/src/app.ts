import { randomUUID } from 'node:crypto';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { signedSessionToken, toHeaders, type Auth } from '@praxis/auth';
import { vapidKeys, type Db, type Queue } from '@praxis/db';
import type { Storage } from '@praxis/storage';
import type { WritingProvider } from './writing.ts';
import type { Env, RequestUser } from '@praxis/shared';
import Fastify, {
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import { ZodError } from 'zod';
import { registerAcademic } from './modules/academic.ts';
import { registerCatalogue } from './modules/catalogue.ts';
import { registerAuth } from './modules/auth.ts';
import { registerBranding } from './modules/branding.ts';
import { registerCore } from './modules/core.ts';
import { registerInvites } from './modules/invites.ts';
import { registerPeople } from './modules/people.ts';
import { registerDashboard } from './modules/dashboard.ts';
import { registerPictures } from './modules/pictures.ts';
import { registerProfiles } from './modules/profiles.ts';
import {
  MAX_UPLOAD_BYTES,
  registerPhotos,
  UPLOAD_ROUTE,
  uploadAddressValid,
} from './modules/photos.ts';
import { registerPrivacy } from './modules/privacy.ts';
import { registerWriting } from './modules/writing.ts';
import { registerRecords } from './modules/records.ts';
import { registerMarking } from './modules/marking.ts';
import { registerJournal } from './modules/journal.ts';
import { registerAttendance, windowKey } from './modules/attendance.ts';
import { registerPhones } from './modules/phones.ts';
import { registerAnnouncements } from './modules/announcements.ts';
import { registerPosters } from './modules/posters.ts';
import { registerSharing } from './modules/sharing.ts';
import { registerShowcase } from './modules/showcase.ts';
import { registerRemoval } from './modules/removal.ts';
import { registerRights } from './modules/rights.ts';
import { registerAudit } from './modules/audit.ts';
import { registerSessions } from './modules/sessions.ts';
import { registerStock } from './modules/stock.ts';
import { registerUsage } from './modules/usage.ts';
import { registerStores } from './modules/stores.ts';
import { registerFunctionPapers } from './modules/function-papers.ts';
import { registerFunctionRecords } from './modules/function-records.ts';
import { registerFunctions } from './modules/functions.ts';
import { registerEmailEvents, type SnsFetch } from './modules/email-events.ts';
import { registerTestApi } from './modules/test-api.ts';
import { registerWeb, WEB_ROUTE } from './modules/web.ts';
import { loadRequestUser } from './request-user.ts';
import { createRouter, HttpError, type Router } from './routes.ts';
import { createTenantResolver } from './tenants.ts';

export interface AppOptions {
  env: Pick<Env, 'APP_ENV' | 'LOG_LEVEL' | 'TEST_API_SECRET' | 'AUTH_SECRET'> &
    Partial<
      Pick<
        Env,
        | 'DATA_ENCRYPTION_KEY'
        | 'VAPID_PUBLIC_KEY'
        | 'VAPID_PRIVATE_KEY'
        | 'VAPID_SUBJECT'
        | 'TURNSTILE_SITE_KEY'
        | 'SES_EVENTS_TOPIC_ARN'
      >
    >;
  db: Db;
  /** False until the database role is checked (audit A79): no college is served before. */
  roleChecked?: () => boolean;
  authFor: (origin: string, appName: string) => Auth;
  /** Sends background jobs (email); the worker runs them. */
  queue: Queue;
  /** Check passwords set through our own routes against known breaches. Off only in offline tests. */
  breachCheck: boolean;
  version?: string;
  logger?: FastifyServerOptions['logger'];
  /** Where the log lines go instead of stdout, with every other log setting kept: for tests. */
  logStream?: { write: (line: string) => void };
  /** The built web app to serve. Locally the Vite dev server serves it instead. */
  webDist?: string;
  /** Where files live. Absent until set up (S3 comes with Phase 0B): photo routes then say so. */
  storage?: Storage;
  /** How SES reports reach SNS's certificates and confirmation links: a stand-in in tests. */
  snsFetch?: SnsFetch;
  /** "Improve my method". Absent without a provider key: the feature then says it is unavailable. */
  writing?: WritingProvider;
  /** The Typst binary, for share cards (J9). Absent: the share screen says it is unavailable. */
  typst?: string;
}

/** Photo upload bytes the API holds at once, across all requests, until each one's answer is sent:
 * about two large originals (SECURITY.md section 6). */
const RECEIVING_BUDGET = 48 * 1024 * 1024;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const PERMISSIONS_POLICY =
  'camera=(self), geolocation=(self), microphone=(), payment=(), usb=(), serial=(), bluetooth=(), browsing-topics=()';

/** A route parameter or query value, before the route's own schema reads them. */
const param = (from: unknown, key: string): unknown => Reflect.get(Object(from), key);

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** The URL as logged: no query string, and no reset token in the path (SECURITY.md section 6). */
export function loggedUrl(url: string): string {
  return (url.split('?')[0] ?? '').replace(/(\/reset-password\/)[^/]+/, '$1[token]');
}

export async function buildApp(
  o: AppOptions,
): Promise<{ app: ReturnType<typeof Fastify>; router: Router }> {
  // Dev and prod are reached only through the Cloudflare Tunnel, over HTTPS.
  const secure = o.env.APP_ENV !== 'local';
  // Behind the tunnel, Cloudflare sets this header and nothing else can reach the app.
  const clientIp = (req: FastifyRequest) =>
    (secure ? firstHeader(req.headers['cf-connecting-ip']) : undefined) ?? req.ip;
  const app = Fastify({
    logger: o.logger ?? {
      level: o.env.LOG_LEVEL,
      ...(o.logStream ? { stream: o.logStream } : {}),
      // Logs carry ids, never cookies, tokens or personal data (SECURITY.md section 6).
      redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
      serializers: {
        req: (req: FastifyRequest) => ({
          method: req.method,
          url: loggedUrl(req.url),
          host: req.host,
          // The client, not the tunnel in front of the app (ASVS V15.3.4).
          remoteAddress: clientIp(req),
        }),
      },
    },
    genReqId: () => randomUUID(),
    bodyLimit: 1024 * 1024,
    // A request still arriving after 5 minutes, or silent for 2, is dropped: a stalled body holds
    // a connection and, for a photo, its share of the upload budget (audit A37). Five minutes
    // carry a 25 MB original at about 700 kbit/s; the live roster writes every 2 seconds.
    requestTimeout: 300_000,
    connectionTimeout: 120_000,
  });

  const originOf = (req: FastifyRequest) => `${secure ? 'https' : 'http'}://${req.host}`;
  const resolveTenant = createTenantResolver(o.db);

  // Every route declares its access, or the app does not start (ADR-0003).
  app.addHook('onRoute', (route) => {
    if (!route.config?.access) {
      throw new Error(
        `${String(route.method)} ${route.url} declares no permission and is not public`,
      );
    }
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'wasm-unsafe-eval'", 'https://challenges.cloudflare.com'],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'blob:', 'data:'],
        connectSrc: ["'self'", 'https://challenges.cloudflare.com'],
        frameSrc: ['https://challenges.cloudflare.com'],
        workerSrc: ["'self'", 'blob:'],
        manifestSrc: ["'self'"],
        fontSrc: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: secure ? [] : null,
      },
    },
    hsts: secure ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    crossOriginEmbedderPolicy: false, // the Turnstile frame would be blocked
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('permissions-policy', PERMISSIONS_POLICY);
    // API answers carry personal data: never stored by a browser or proxy (ASVS V14.3.2).
    if (req.url.startsWith('/api/') && !reply.hasHeader('cache-control'))
      reply.header('cache-control', 'no-store');
    return payload;
  });

  // Per session where there is one, else per IP. A whole class shares one IP at college. Only a
  // cookie we signed counts as a session: made-up ones would each get a fresh allowance.
  await app.register(rateLimit, {
    // 300 a minute for a session. Signed out, the whole class shares the college's one IP on its
    // first day (each phone loads the app and signs in), so an address gets 1,200; signing in has
    // its own stricter limits (SECURITY.md section 6). Only a key made from a session we signed is a
    // session (keyGenerator below).
    max: (_req, key) => (key.startsWith('s:') ? 300 : 1200),
    timeWindow: '1 minute',
    // Not the app itself: the page and its files, served by the web route from the build folder,
    // without the database. Each phone's service worker fetches all of them as it installs, and a
    // refused one fails the install (found 5 Dec 2026). Everything else counts, the API included.
    allowList: (req) => req.routeOptions.url === WEB_ROUTE && req.method === 'GET',
    keyGenerator: (req) => {
      const session = signedSessionToken(req.headers.cookie, o.env.AUTH_SECRET);
      return session ? `s:${session}` : `ip:${clientIp(req)}`;
    },
  });

  // Bytes of photo uploads held right now, across every request (below): counted from the first
  // byte until the request is answered (or dropped), since the route still holds the body while it
  // stores it.
  let receiving = 0;
  const held = new WeakMap<FastifyRequest, number>();
  const release = (req: FastifyRequest) => {
    const size = held.get(req);
    if (size === undefined) return;
    held.delete(req);
    receiving -= size;
  };
  app.addHook('onResponse', async (req) => release(req));
  app.addHook('onRequestAbort', async (req) => release(req));
  // Photo uploads arrive as the bytes themselves (J5.3), up to MAX_UPLOAD_BYTES, on the upload route only:
  // anywhere else such a body is refused before it is read.
  app.addContentTypeParser('image/jpeg', (req, payload, done) => {
    if (req.routeOptions.url !== UPLOAD_ROUTE) {
      done(Object.assign(new Error('Unsupported media type'), { statusCode: 415 }), undefined);
      return;
    }
    // The address and the declared size first: nothing is read for a forged, expired or
    // oversized upload (audit A37).
    const [id, expires, token] = [
      param(req.params, 'id'),
      Number(param(req.query, 'expires')),
      param(req.query, 'token'),
    ];
    if (
      typeof id !== 'string' ||
      typeof token !== 'string' ||
      !uploadAddressValid(o.env.AUTH_SECRET, id, expires, token)
    ) {
      done(new HttpError(403, 'bad_upload', 'This upload address is not valid.'), undefined);
      return;
    }
    if (Number(req.headers['content-length'] ?? 0) > MAX_UPLOAD_BYTES) {
      done(Object.assign(new Error('Photo too large'), { statusCode: 413 }), undefined);
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let finished = false;
    // Every byte counts against one budget for all uploads arriving at once, so many large
    // uploads together cannot exhaust the API's memory; past it, 503 and the phone retries.
    const finish = (error: Error | null, body?: Buffer) => {
      if (finished) return;
      finished = true;
      // A refused body is let go now; an accepted one is held until the answer is sent.
      if (error) receiving -= size;
      else held.set(req, size);
      done(error, body);
    };
    payload.on('data', (chunk: Buffer) => {
      if (finished) return;
      size += chunk.length;
      receiving += chunk.length;
      if (size > MAX_UPLOAD_BYTES || receiving > RECEIVING_BUDGET) {
        payload.destroy();
        finish(
          size > MAX_UPLOAD_BYTES
            ? Object.assign(new Error('Photo too large'), { statusCode: 413 })
            : new HttpError(503, 'busy', 'The server is busy. Try again in a moment.'),
        );
        return;
      }
      chunks.push(chunk);
    });
    payload.on('end', () => finish(null, Buffer.concat(chunks)));
    payload.on('error', (error) => finish(error));
    payload.on('close', () =>
      finish(Object.assign(new Error('Upload ended early'), { statusCode: 400 })),
    );
  });

  app.decorateRequest('tenant', null);
  app.addHook('onRequest', async (req, reply) => {
    if (req.routeOptions.config.noTenant) return undefined;
    if (o.roleChecked?.() === false)
      return reply
        .code(503)
        .send({ error: 'starting', message: 'The server is starting. Try again in a moment.' });
    // One spelling per college: lower case, and no port behind the tunnel. Every other spelling
    // would get its own origin and auth instance. Browsers always send the host in lower case.
    const canonical = req.host === req.host.toLowerCase() && (!secure || req.host === req.hostname);
    const tenant = canonical ? await resolveTenant(req.hostname) : null;
    if (!tenant) {
      return reply
        .code(404)
        .send({ error: 'unknown_host', message: 'There is no college at this address.' });
    }
    req.tenant = tenant;
    // Every later line of this request names its college (ASVS V16.2.1).
    req.log = reply.log = req.log.child({ tenantId: tenant.id });
    return undefined;
  });

  // CSRF: a state-changing request must come from this exact origin (SECURITY.md section 6).
  app.addHook('onRequest', async (req, reply) => {
    if (SAFE_METHODS.has(req.method)) return undefined;
    // No college, so no session for a forged request to ride on; the SES webhook checks SNS's
    // signature instead.
    if (req.routeOptions.config.noTenant) return undefined;
    if (req.headers.origin !== originOf(req)) {
      return reply.code(403).send({ error: 'bad_origin', message: 'Request refused.' });
    }
    return undefined;
  });

  const authFor = (req: FastifyRequest): Auth => {
    if (!req.tenant) throw new Error('auth needs a college');
    return o.authFor(originOf(req), req.tenant.appName);
  };
  // One lookup per request, however many times it is asked for.
  const users = new WeakMap<FastifyRequest, Promise<RequestUser | null>>();
  const getUser = (req: FastifyRequest, reply: FastifyReply): Promise<RequestUser | null> => {
    let pending = users.get(req);
    if (!pending) {
      pending = req.tenant
        ? loadRequestUser(o.db, authFor(req), toHeaders(req.headers)).then((loaded) => {
            for (const cookie of loaded.setCookies) reply.header('set-cookie', cookie);
            // And its person, once known.
            if (loaded.user) req.log = reply.log = req.log.child({ userId: loaded.user.id });
            return loaded.user;
          })
        : Promise.resolve(null);
      users.set(req, pending);
    }
    return pending;
  };

  // Before any route: an awaited plugin (the web build's) settles the routes declared so far with
  // the handler of that moment, and the app reads an error's code from `error` (acceptance, 14 Dec
  // 2026: on dev and prod every refusal came in Fastify's own shape).
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof HttpError) {
      // Busy, not broken: the phone tries again a moment later.
      if (error.status === 503) void reply.header('retry-after', '5');
      return reply.code(error.status).send({
        error: error.code,
        message: error.message,
        ...(error.issues.length > 0 ? { issues: error.issues } : {}),
      });
    }
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: 'invalid_request',
        issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const status =
      typeof error === 'object' && error !== null && 'statusCode' in error
        ? Number(error.statusCode)
        : 500;
    if (status >= 400 && status < 500) {
      return reply.code(status).send({
        error: 'bad_request',
        message: error instanceof Error ? error.message : 'Bad request',
      });
    }
    // A database error's message and detail can quote values (the email in a duplicate key):
    // for those, only the code, constraint and table are logged.
    const fromDatabase = typeof error === 'object' && error !== null && 'severity' in error;
    // A query cancelled at the statement time limit (it waited behind a long import, say): busy,
    // not broken, so the phone's sync tries again.
    if (fromDatabase && Reflect.get(error, 'code') === '57014') {
      req.log.warn({ db: { code: '57014' } }, 'query cancelled at the time limit');
      return reply
        .code(503)
        .header('retry-after', '5')
        .send({ error: 'busy', message: 'The server is busy. Try again in a moment.' });
    }
    req.log.error(
      fromDatabase
        ? {
            db: {
              code: Reflect.get(error, 'code'),
              constraint: Reflect.get(error, 'constraint'),
              table: Reflect.get(error, 'table'),
            },
          }
        : { err: error },
      'request failed',
    );
    return reply.code(500).send({ error: 'server_error', requestId: req.id });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found' }));

  const router = createRouter(app, getUser, clientIp);
  // Turnstile is off on the PC (server.ts), so the page shows no widget there.
  registerCore(
    router,
    o.db,
    o.version ?? 'local',
    o.env.APP_ENV !== 'prod',
    o.env.APP_ENV === 'local' ? null : (o.env.TURNSTILE_SITE_KEY ?? null),
  );
  registerEmailEvents(router, o.db, o.env.SES_EVENTS_TOPIC_ARN, o.snsFetch);
  registerAuth(router, { authFor, originOf, clientIp, logKey: o.env.AUTH_SECRET });
  registerBranding(router, o.db, o.storage, o.typst, () => resolveTenant.forget());
  registerPeople(router, o.db, o.queue, o.storage);
  registerProfiles(router, o.db);
  registerPictures(router, o.db, o.storage);
  registerDashboard(router, o.db);
  registerAcademic(router, o.db);
  registerCatalogue(router, o.db);
  registerSessions(router, o.db);
  registerStores(router, o.db);
  registerFunctions(router, o.db, o.queue);
  registerFunctionPapers(router, o.db, o.storage, o.typst);
  registerFunctionRecords(router, o.db, o.queue, o.storage, o.typst);
  registerStock(router, o.db);
  registerUsage(router, o.db);
  registerRecords(router, o.db);
  registerMarking(router, o.db);
  registerJournal(router, o.db, o.queue, o.storage);
  registerAttendance(router, o.db, o.storage, windowKey(o.env), secure, clientIp);
  registerPhones(router, o.db, o.queue);
  registerAnnouncements(router, o.db, o.queue, vapidKeys(o.env)?.publicKey ?? null);
  registerSharing(router, o.db, o.storage, o.typst);
  registerPosters(router, o.db, o.typst, o.env.APP_ENV === 'local' ? 'http' : 'https');
  registerShowcase(router, o.db, o.storage);
  registerRemoval(router, o.db, o.queue);
  registerRights(router, o.db, o.queue, o.storage);
  registerAudit(router, o.db);
  registerPhotos(router, o.db, o.storage, o.env.AUTH_SECRET, o.queue);
  registerWriting(router, o.db, o.writing);
  registerInvites(router, o.db, o.breachCheck);
  registerPrivacy(router, o.db);
  if (o.env.TEST_API_SECRET && o.env.APP_ENV !== 'prod')
    registerTestApi(router, o.db, o.env.TEST_API_SECRET);
  if (o.webDist) await registerWeb(app, router, o.webDist);

  return { app, router };
}
