// White-label per host (ADR-0010, ADR-0030): the college's name, logo and installed app. The
// principal names the college and uploads, replaces or removes its logo; every icon size a phone
// or browser asks for is made from the logo, or before there is one, from the college's monogram.
import { createHash } from 'node:crypto';
import { recordStatus, sql, writeAudit, type Db } from '@praxis/db';
import { uuidv7 } from '@praxis/shared';
import { keyFor, type Storage } from '@praxis/storage';
import { z } from 'zod';
import {
  ICONS,
  iconFrom,
  initials,
  isIconFile,
  logoMaster,
  monogramMaster,
  prepareLogo,
} from '../brand-icons.ts';
import { PhotoBusy } from '../photo-prepare.ts';
import { HttpError, type Router } from '../routes.ts';
import type { Tenant } from '../tenants.ts';

const escapeXml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c] ?? c,
  );

const isDemo = (tenant: Tenant) => tenant.slug.endsWith('demo');
/** What an icon is made from: changes with the logo, the initials, the colour or the demo mark. */
const versionOf = (tenant: Tenant) =>
  tenant.logoId ??
  `m${createHash('sha256')
    .update(`${initials(tenant.name)}|${tenant.accentColor ?? ''}|${isDemo(tenant)}`)
    .digest('base64url')
    .slice(0, 12)}`;

/**
 * Icons made or being made, by college, version and file; the oldest go first past the limit.
 * Kept as promises, so a page asking for five sizes at once starts one master, not five.
 */
const MADE_LIMIT = 300;
const made = new Map<string, Promise<Buffer>>();
const once = (key: string, make: () => Promise<Buffer>) => {
  const hit = made.get(key);
  if (hit) return hit;
  const work = make();
  made.set(key, work);
  work.catch(() => made.delete(key));
  if (made.size > MADE_LIMIT) made.delete(made.keys().next().value ?? '');
  return work;
};

const Branding = z.object({
  name: z.string(),
  shortName: z.string(),
  appName: z.string(),
  logo: z.string().nullable(),
});
const Plain = /^[^\p{Cc}]*$/u;
const Names = z.object({
  name: z.string().trim().min(3).max(200).regex(Plain, 'Letters, digits and punctuation only.'),
  // Shown in the header and under the installed app's icon: kept short.
  shortName: z.string().trim().min(2).max(40).regex(Plain, 'Letters, digits and punctuation only.'),
  appName: z.string().trim().min(2).max(40).regex(Plain, 'Letters, digits and punctuation only.'),
});
const IMAGE = /^data:image\/(png|jpeg|webp);base64,/;
const REFUSALS = {
  unreadable: 'This is not a PNG, JPEG or WebP image Praxis can read. Try another file.',
  small: 'This logo is too small: use one at least 96 pixels wide.',
  blank:
    'This logo shows no mark on white (it may be white on a clear background). Upload a version with colour.',
};

/** Earlier logos marked deleted, due now; their keys, to remove the files at once. */
async function dropLogos(trx: Db, actorId: string, keep?: string): Promise<string[]> {
  let query = trx
    .updateTable('media')
    .set({ status: 'deleted', delete_after: new Date() })
    .where('kind', '=', 'tenant_logo')
    .where('status', '=', 'ready');
  if (keep) query = query.where('id', '<>', keep);
  const due = await query.returning(['id', 'object_key']).execute();
  for (const row of due)
    await recordStatus(trx, {
      entityType: 'media',
      entityId: row.id,
      from: 'ready',
      to: 'deleted',
      actorId,
    });
  return due.map((row) => row.object_key);
}

export function registerBranding(
  router: Router,
  db: Db,
  storage: Storage | undefined,
  typst: string | undefined,
  forgetTenants: () => void,
): void {
  /** The logo's bytes, from the file store. */
  const logoBytes = async (tenant: Tenant) => {
    if (!tenant.logoId || !storage) return null;
    const row = await db
      .selectFrom('media')
      .select('object_key')
      .where('id', '=', tenant.logoId)
      .where('status', '=', 'ready')
      .executeTakeFirst();
    return row ? storage.get(row.object_key) : null;
  };

  const masterOf = (tenant: Tenant) =>
    once(`${tenant.id}|${versionOf(tenant)}|master`, async () => {
      const logo = await logoBytes(tenant);
      return logo
        ? logoMaster(logo)
        : monogramMaster(typst, {
            initials: initials(tenant.name),
            accent: tenant.accentColor,
            demo: isDemo(tenant),
          });
    });

  router.open({
    method: 'GET',
    url: '/manifest.webmanifest',
    handler: async ({ req, reply }) => {
      const tenant = req.tenant;
      if (!tenant) throw new Error('manifest without a college');
      const v = versionOf(tenant);
      const icon = (file: keyof typeof ICONS, purpose: 'any' | 'maskable') => ({
        src: `/api/icon/${file}?v=${v}`,
        sizes: `${ICONS[file].size}x${ICONS[file].size}`,
        type: 'image/png',
        purpose,
      });
      reply.type('application/manifest+json');
      return {
        name: tenant.appName,
        short_name: tenant.shortName.slice(0, 12),
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#f6f1e7',
        theme_color: tenant.accentColor ?? '#a84b1c',
        icons: [
          icon('icon-192.png', 'any'),
          icon('icon-512.png', 'any'),
          icon('maskable-512.png', 'maskable'),
        ],
      };
    },
  });

  // Every icon size, as PNG (iOS takes no SVG on the home screen).
  router.open({
    method: 'GET',
    url: '/api/icon/:file',
    params: z.object({ file: z.string().max(40) }),
    handler: async ({ req, params, reply }) => {
      const tenant = req.tenant;
      if (!tenant) throw new Error('icon without a college');
      if (!isIconFile(params.file)) throw new HttpError(404, 'not_found', 'There is no such icon.');
      const file = params.file;
      const bytes = await once(`${tenant.id}|${versionOf(tenant)}|${file}`, async () =>
        iconFrom(await masterOf(tenant), file),
      );
      return reply.type('image/png').header('cache-control', 'public, max-age=3600').send(bytes);
    },
  });

  // The monogram as SVG, for browsers that cached it before the PNG icons (kept as it was).
  router.open({
    method: 'GET',
    url: '/api/icon.svg',
    handler: async ({ req, reply }) => {
      const tenant = req.tenant;
      if (!tenant) throw new Error('icon without a college');
      const fill = tenant.accentColor ?? '#a84b1c';
      reply.type('image/svg+xml').header('cache-control', 'public, max-age=3600');
      // A demo college's icon says so, until the college's own logo (Kishan, 14 Dec 2026).
      const demo = isDemo(tenant)
        ? '<rect y="342" width="512" height="88" fill="#1c1917"/><text x="256" y="408" text-anchor="middle" font-family="system-ui, sans-serif" font-size="60" font-weight="700" letter-spacing="8" fill="#ffffff">DEMO</text>'
        : '';
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><clipPath id="r"><rect width="512" height="512" rx="112"/></clipPath><g clip-path="url(#r)"><rect width="512" height="512" fill="${escapeXml(fill)}"/><text x="256" y="${demo ? 296 : 318}" text-anchor="middle" font-family="Georgia, serif" font-size="${demo ? 170 : 200}" font-weight="700" fill="#ffffff">${escapeXml(initials(tenant.name))}</text>${demo}</g></svg>`;
    },
  });

  // The logo itself, for the header and the sign-in page (signed out too).
  router.open({
    method: 'GET',
    url: '/api/brand/logo',
    handler: async ({ req, reply }) => {
      const tenant = req.tenant;
      if (!tenant) throw new Error('logo without a college');
      const bytes = await logoBytes(tenant);
      if (!bytes) throw new HttpError(404, 'not_found', 'This college has no logo.');
      return reply.type('image/jpeg').header('cache-control', 'public, max-age=3600').send(bytes);
    },
  });

  const view = async (tenant: Tenant) => {
    const row = await db
      .selectFrom('tenants')
      .leftJoin('tenant_branding', 'tenant_branding.tenant_id', 'tenants.id')
      .select([
        'tenants.name',
        'tenants.short_name',
        'tenant_branding.app_name',
        'tenant_branding.logo_media_id',
      ])
      .where('tenants.id', '=', tenant.id)
      .executeTakeFirstOrThrow();
    return {
      name: row.name,
      shortName: row.short_name,
      appName: row.app_name ?? row.short_name,
      logo: row.logo_media_id,
    };
  };

  router.guarded({
    method: 'GET',
    url: '/api/branding',
    permission: 'settings.manage',
    response: Branding,
    handler: async ({ req }) => {
      if (!req.tenant) throw new Error('branding without a college');
      return view(req.tenant);
    },
  });

  // The college's names: on every screen, under the installed app's icon, and on the journal.
  router.guarded({
    method: 'PUT',
    url: '/api/branding',
    permission: 'settings.manage',
    recentCheck: true,
    body: Names,
    response: Branding,
    handler: async ({ user, body, req }) => {
      if (!req.tenant) throw new Error('branding without a college');
      const before = await view(req.tenant);
      await db.transaction().execute(async (trx) => {
        await sql`select set_college_names(${body.name}, ${body.shortName})`.execute(trx);
        await trx
          .insertInto('tenant_branding')
          .values({ app_name: body.appName })
          .onConflict((oc) => oc.column('tenant_id').doUpdateSet({ app_name: body.appName }))
          .execute();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'branding.names_changed',
          entityType: 'tenant',
          entityId: req.tenant?.id,
          before: { name: before.name, shortName: before.shortName, appName: before.appName },
          after: body,
          requestId: req.id,
        });
      });
      forgetTenants();
      return view(req.tenant);
    },
  });

  // A new logo replaces the old one; the old file goes at once (or that night).
  router.guarded({
    method: 'PUT',
    url: '/api/branding/logo',
    permission: 'settings.manage',
    recentCheck: true,
    rateLimit: { max: 20, timeWindow: '1 hour', per: 'session' },
    body: z.object({
      image: z.string().max(1_000_000).regex(IMAGE, 'Choose a PNG, JPEG or WebP image.'),
    }),
    response: Branding,
    handler: async ({ user, body, req }) => {
      const tenant = req.tenant;
      if (!tenant) throw new Error('branding without a college');
      if (!storage)
        throw new HttpError(503, 'unavailable', 'Files cannot be kept right now. Try again later.');
      const prepared = await prepareLogo(
        Buffer.from(body.image.replace(IMAGE, ''), 'base64'),
      ).catch((error: unknown) => {
        if (error instanceof PhotoBusy)
          throw new HttpError(503, 'busy', 'Busy with other pictures. Try again in a moment.');
        throw error;
      });
      if (!prepared.ok)
        throw new HttpError(400, 'bad_image', REFUSALS[prepared.why], [
          { path: 'image', message: REFUSALS[prepared.why] },
        ]);
      const { logo } = prepared;
      const id = uuidv7();
      const key = keyFor('tenant_logo', tenant.id, id, 'logo');
      // The row first, due within the hour: if anything below fails, the night still finds the file.
      await db
        .insertInto('media')
        .values({
          id,
          kind: 'tenant_logo',
          object_key: key,
          content_type: 'image/jpeg',
          byte_size: logo.length,
          sha256: createHash('sha256').update(logo).digest(),
          status: 'pending',
          delete_after: new Date(Date.now() + 60 * 60_000),
        })
        .execute();
      await storage.put(key, logo);
      const old = await db.transaction().execute(async (trx) => {
        await trx
          .updateTable('media')
          .set({ status: 'ready', delete_after: null })
          .where('id', '=', id)
          .execute();
        await recordStatus(trx, {
          entityType: 'media',
          entityId: id,
          from: 'pending',
          to: 'ready',
          actorId: user.id,
        });
        const dropped = await dropLogos(trx, user.id, id);
        await trx
          .insertInto('tenant_branding')
          .values({ app_name: tenant.appName, logo_media_id: id })
          .onConflict((oc) => oc.column('tenant_id').doUpdateSet({ logo_media_id: id }))
          .execute();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'branding.logo_set',
          entityType: 'media',
          entityId: id,
          requestId: req.id,
        });
        return dropped;
      });
      await removeFiles(old);
      forgetTenants();
      return view({ ...tenant, logoId: id });
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/branding/logo/remove',
    permission: 'settings.manage',
    recentCheck: true,
    response: Branding,
    handler: async ({ user, req }) => {
      const tenant = req.tenant;
      if (!tenant) throw new Error('branding without a college');
      const old = await db.transaction().execute(async (trx) => {
        await trx.updateTable('tenant_branding').set({ logo_media_id: null }).execute();
        const dropped = await dropLogos(trx, user.id);
        if (dropped.length > 0)
          await writeAudit(trx, {
            actorId: user.id,
            action: 'branding.logo_removed',
            entityType: 'tenant',
            entityId: tenant.id,
            requestId: req.id,
          });
        return dropped;
      });
      await removeFiles(old);
      forgetTenants();
      return view({ ...tenant, logoId: null });
    },
  });

  async function removeFiles(keys: string[]) {
    for (const key of keys) {
      try {
        await storage?.remove(key);
        await db.deleteFrom('media').where('object_key', '=', key).execute();
      } catch {
        // The nightly purge removes it (status deleted, due now).
      }
    }
  }
}
