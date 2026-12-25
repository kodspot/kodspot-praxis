// Serves the built web app from the same origin as the API (ADR-0001), with the college's name
// and colour in the page head. Files are sent by @fastify/static, which keeps every path inside
// the build folder; its own routes are off, so this module's one route declares its access.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, relative, resolve, sep } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import type { Router } from '../routes.ts';
import type { Tenant } from '../tenants.ts';

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );

/** The app's page and build files: not rate limited (app.ts), as they never reach the database. */
export const WEB_ROUTE = '/*';

export async function registerWeb(
  app: FastifyInstance,
  router: Router,
  distPath: string,
): Promise<void> {
  // Absolute, as the static plugin requires; WEB_DIST may be given relative to the working folder.
  const dist = resolve(distPath);
  if (!existsSync(join(dist, 'index.html'))) return;
  const template = readFileSync(join(dist, 'index.html'), 'utf8');
  // Functions, not strings, as replacements: a "$" in the name would be read as a pattern.
  const pageFor = (tenant: Tenant) =>
    template
      .replace('<title>Praxis</title>', () => `<title>${escapeHtml(tenant.appName)}</title>`)
      .replace(
        'content="#f6f1e7"',
        () => `content="${escapeHtml(tenant.accentColor ?? '#f6f1e7')}"`,
      );

  // Its own cache header is off: the route below decides it per file. A build file goes as its
  // brotli or gzip copy (scripts/precompress.ts) when the browser takes it: a third of the bytes.
  await app.register(fastifyStatic, {
    root: dist,
    serve: false,
    cacheControl: false,
    preCompressed: true,
  });

  router.open({
    method: 'GET',
    url: WEB_ROUTE,
    handler: async ({ req, reply }) => {
      const path = decodeURIComponent(req.url.split('?')[0] ?? '/');
      if (path.startsWith('/api/')) return reply.code(404).send({ error: 'not_found' });
      const file = normalize(join(dist, path));
      const isFile = file.startsWith(dist + sep) && existsSync(file) && statSync(file).isFile();
      if (isFile && path !== '/index.html') {
        // Hashed build files never change; everything else is checked on every visit.
        const immutable = path.startsWith('/assets/');
        reply.header(
          'cache-control',
          immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
        // The path is checked above to stay inside the build folder, and the plugin confines it again.
        // Forward slashes: on Windows relative() gives backslashes, which the plugin refuses.
        // nosemgrep: javascript.express.security.audit.express-res-sendfile.express-res-sendfile
        return reply.sendFile(relative(dist, file).split(sep).join('/'));
      }
      if (!req.tenant) throw new Error('page without a college');
      // no-transform: Cloudflare leaves the page as written, so it injects no analytics script
      // (the CSP would refuse it anyway; Kishan, 9 Dec 2026).
      return reply
        .type('text/html')
        .header('cache-control', 'no-cache, no-transform')
        .send(pageFor(req.tenant));
    },
  });
}
