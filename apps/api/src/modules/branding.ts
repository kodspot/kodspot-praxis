// White-label per host (ADR-0010): the installable app's manifest and icon come from the college.
// shortcut: the icon is a generated monogram SVG; uploaded logos and PNG sizes for iOS come with
// branding in Phase 1.
import type { Router } from '../routes.ts';

const escapeXml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c] ?? c,
  );

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter((w) => /^[A-Za-z]/.test(w) && !['of', 'and', 'the'].includes(w.toLowerCase()))
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || 'P'
  );
}

export function registerBranding(router: Router): void {
  router.open({
    method: 'GET',
    url: '/manifest.webmanifest',
    handler: async ({ req, reply }) => {
      const tenant = req.tenant;
      if (!tenant) throw new Error('manifest without a college');
      const theme = tenant.accentColor ?? '#a84b1c';
      reply.type('application/manifest+json');
      return {
        name: tenant.appName,
        short_name: tenant.shortName.slice(0, 12),
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#f6f1e7',
        theme_color: theme,
        icons: [
          { src: '/api/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
        ],
      };
    },
  });

  router.open({
    method: 'GET',
    url: '/api/icon.svg',
    handler: async ({ req, reply }) => {
      const tenant = req.tenant;
      if (!tenant) throw new Error('icon without a college');
      const fill = tenant.accentColor ?? '#a84b1c';
      reply.type('image/svg+xml').header('cache-control', 'public, max-age=3600');
      // A demo college's icon says so, until the college's own logo (Kishan, 14 Dec 2026).
      const demo = tenant.slug.endsWith('demo')
        ? // Inside the circle a maskable icon keeps (radius 40% of the side), so no launcher cuts it.
          '<rect y="342" width="512" height="88" fill="#1c1917"/><text x="256" y="408" text-anchor="middle" font-family="system-ui, sans-serif" font-size="60" font-weight="700" letter-spacing="8" fill="#ffffff">DEMO</text>'
        : '';
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><clipPath id="r"><rect width="512" height="512" rx="112"/></clipPath><g clip-path="url(#r)"><rect width="512" height="512" fill="${escapeXml(fill)}"/><text x="256" y="${demo ? 296 : 318}" text-anchor="middle" font-family="Georgia, serif" font-size="${demo ? 170 : 200}" font-weight="700" fill="#ffffff">${escapeXml(initials(tenant.name))}</text>${demo}</g></svg>`;
    },
  });
}
