// The college's name, logo and app icons (Kishan, 16 Dec 2026; ADR-0030), through the API.
import { runWithTenant } from '@praxis/db';
import { runRetention } from '../../worker/src/erasure.ts';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeDbs,
  db,
  newCollege,
  newPerson,
  platformDb,
  startApp,
  strongSession,
  type College,
  type Person,
  type TestApp,
} from './helpers.ts';

let app: TestApp;
let a: College;
let b: College;
let principal: Person;
let boss: string;
let professor: string;

const call = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const bootstrap = async (college: College = a) =>
  (await app.inject(college.host, { method: 'GET', url: '/api/bootstrap' })).json<{
    tenant: { name: string; shortName: string; appName: string; logoId: string | null };
  }>().tenant;
/** A made-up logo: a red mark on a transparent field with a wide empty margin. */
const logoPng = async (side = 400) =>
  `data:image/png;base64,${(
    await sharp({
      create: {
        width: side,
        height: side,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite([
        {
          input: await sharp({
            create: { width: side / 2, height: side / 4, channels: 4, background: '#c0392b' },
          })
            .png()
            .toBuffer(),
          gravity: 'centre',
        },
      ])
      .png()
      .toBuffer()
  ).toString('base64')}`;

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
  principal = await newPerson(a, 'principal');
  boss = await strongSession(app, a, principal);
  professor = await strongSession(app, a, await newPerson(a, 'professor'));
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('J1.17 app icons', () => {
  it('serves every icon size as PNG, and a manifest naming them, a maskable one too', async () => {
    for (const [file, size] of [
      ['favicon-32.png', 32],
      ['icon-192.png', 192],
      ['icon-512.png', 512],
      ['maskable-512.png', 512],
      ['apple-180.png', 180],
    ] as const) {
      const icon = await app.inject(a.host, { method: 'GET', url: `/api/icon/${file}` });
      expect(icon.statusCode).toBe(200);
      expect(icon.headers['content-type']).toBe('image/png');
      const meta = await sharp(icon.rawPayload).metadata();
      expect([meta.width, meta.height]).toEqual([size, size]);
    }
    expect(
      (await app.inject(a.host, { method: 'GET', url: '/api/icon/other.png' })).statusCode,
    ).toBe(404);
    const manifest = (
      await app.inject(a.host, { method: 'GET', url: '/manifest.webmanifest' })
    ).json<{ icons: { src: string; sizes: string; purpose: string }[] }>();
    expect(manifest.icons.map((i) => [i.sizes, i.purpose])).toEqual([
      ['192x192', 'any'],
      ['512x512', 'any'],
      ['512x512', 'maskable'],
    ]);
  });
});

describe('J1.17 the college’s name and logo', () => {
  it('lets the principal rename the college, shown at once, audited; no one else', async () => {
    const before = await bootstrap();
    const names = {
      name: 'Synthetic College of Hotel Management',
      shortName: 'Synthetic HM',
      appName: 'Synthetic Praxis',
    };
    expect((await call('PUT', '/api/branding', professor, names)).statusCode).toBe(403);
    const renamed = await call('PUT', '/api/branding', boss, names);
    expect(renamed.statusCode).toBe(200);
    expect(await bootstrap()).toMatchObject(names);
    // Another college is untouched.
    expect((await bootstrap(b)).name).not.toBe(names.name);
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['before', 'after'])
        .where('action', '=', 'branding.names_changed')
        .executeTakeFirstOrThrow(),
    );
    expect(audit).toMatchObject({ before: { name: before.name }, after: names });
  });

  it('takes a logo, trimmed and kept as JPEG, which the icons then show; replaced, the old goes', async () => {
    const first = await call('PUT', '/api/branding/logo', boss, { image: await logoPng() });
    expect(first.statusCode).toBe(200);
    const firstId = first.json<{ logo: string }>().logo;
    expect((await bootstrap()).logoId).toBe(firstId);
    const logo = await app.inject(a.host, { method: 'GET', url: '/api/brand/logo' });
    expect(logo.headers['content-type']).toBe('image/jpeg');
    // The empty margin is trimmed: the mark fills the logo (200 x 100 of the 400 x 400 field).
    const meta = await sharp(logo.rawPayload).metadata();
    expect([meta.width, meta.height]).toEqual([200, 100]);
    const manifest = (
      await app.inject(a.host, { method: 'GET', url: '/manifest.webmanifest' })
    ).json<{ icons: { src: string }[] }>();
    expect(manifest.icons[0]?.src).toContain(`v=${firstId}`);
    // The icon is the logo on white: its centre is red, its corner white.
    const icon = await app.inject(a.host, { method: 'GET', url: '/api/icon/maskable-512.png' });
    const { data } = await sharp(icon.rawPayload).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => [
      ...data.subarray((y * 512 + x) * 3, (y * 512 + x) * 3 + 3),
    ];
    expect(at(256, 256)[0]).toBeGreaterThan(150);
    expect(at(256, 256)[1]).toBeLessThan(100);
    expect(at(4, 4)).toEqual([255, 255, 255]);

    const second = await call('PUT', '/api/branding/logo', boss, { image: await logoPng(300) });
    const secondId = second.json<{ logo: string }>().logo;
    expect(secondId).not.toBe(firstId);
    const old = await runWithTenant(a.id, () =>
      db.selectFrom('media').select('id').where('id', '=', firstId).execute(),
    );
    expect(old).toEqual([]);
  });

  it('removes the logo: back to the monogram', async () => {
    const removed = await call('POST', '/api/branding/logo/remove', boss);
    expect(removed.json<{ logo: string | null }>().logo).toBeNull();
    expect((await bootstrap()).logoId).toBeNull();
    expect((await app.inject(a.host, { method: 'GET', url: '/api/brand/logo' })).statusCode).toBe(
      404,
    );
    expect(
      (await app.inject(a.host, { method: 'GET', url: '/api/icon/icon-192.png' })).statusCode,
    ).toBe(200);
  });

  it('refuses what is not an image, one too small, and a stale or non-principal session', async () => {
    const notImage = await call('PUT', '/api/branding/logo', boss, {
      image: `data:image/png;base64,${Buffer.from('not an image').toString('base64')}`,
    });
    expect(notImage.statusCode).toBe(400);
    expect(
      (await call('PUT', '/api/branding/logo', boss, { image: await logoPng(120) })).statusCode,
    ).toBe(400);
    expect(
      (await call('PUT', '/api/branding/logo', professor, { image: await logoPng() })).statusCode,
    ).toBe(403);
    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: new Date(Date.now() - 11 * 60_000) })
      .where('user_id', '=', principal.id)
      .execute();
    const stale = await call('PUT', '/api/branding', boss, {
      name: 'Late Name College',
      shortName: 'Late',
      appName: 'Late',
    });
    expect(stale.json<{ error: string }>().error).toBe('recent_check_required');
  });
});

describe('J1.17 logo checks', () => {
  it('reads the bytes, not the label: an SVG named PNG is refused, and a white mark on clear', async () => {
    // The test before left that principal's check stale: a fresh one.
    boss = await strongSession(app, a, await newPerson(a, 'principal'));
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="red"/></svg>',
    ).toString('base64');
    const named = await call('PUT', '/api/branding/logo', boss, {
      image: `data:image/png;base64,${svg}`,
    });
    expect(named.statusCode).toBe(400);
    const white = await sharp({
      create: { width: 400, height: 400, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .composite([
        {
          input: await sharp({
            create: { width: 200, height: 200, channels: 4, background: '#ffffff' },
          })
            .png()
            .toBuffer(),
          gravity: 'centre',
        },
      ])
      .png()
      .toBuffer();
    const blank = await call('PUT', '/api/branding/logo', boss, {
      image: `data:image/png;base64,${white.toString('base64')}`,
    });
    expect(blank.json<{ message: string }>().message).toMatch(/white on a clear background/);
  });

  it('lets the night remove a logo whose saving never finished', async () => {
    const key = `${a.id}/branding/01a27b40-0000-7000-8000-000000000001/logo.jpg`;
    await app.storage.put(key, Buffer.from('half-saved'));
    await runWithTenant(a.id, () =>
      db
        .insertInto('media')
        .values({
          kind: 'tenant_logo',
          object_key: key,
          content_type: 'image/jpeg',
          byte_size: 10,
          status: 'pending',
          delete_after: new Date(Date.now() - 60_000),
        })
        .execute(),
    );
    await runWithTenant(a.id, () => runRetention({ db, storage: app.storage }, new Date()));
    expect(await app.storage.get(key)).toBeNull();
  });
});
