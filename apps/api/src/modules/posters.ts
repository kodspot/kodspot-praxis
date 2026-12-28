// A lab's attendance poster (Kishan, 14 Dec 2026; ADR-0027): the principal prints it once and it
// stays on the lab's wall. Its QR code holds the college's address for the lab's poster code; a
// student's scan of it marks them for their practical in that lab at that time (attendance.ts).
// Every download is the same poster; replacing it gives a new code and the old one stops working.
import { randomBytes } from 'node:crypto';
import { writeAudit, type Db } from '@praxis/db';
import { ITEM_STATUS } from '@praxis/shared';
import { z } from 'zod';
import { renderPoster } from '../lab-poster.ts';
import { askerGone, CardsBusy } from '../share-card.ts';
import { HttpError, type Router } from '../routes.ts';
import { todayIn, zoneFor } from './sessions.ts';

const IdParams = z.object({ id: z.uuid() });

/** 16 random bytes: 22 letters, digits, - and _. */
const newCode = () => randomBytes(16).toString('base64url');

/** The address a poster's QR code holds: on this college's own host. */
export const posterUrl = (scheme: string, host: string, code: string) =>
  `${scheme}://${host}/scan/${code}`;

export function registerPosters(
  router: Router,
  db: Db,
  typst: string | undefined,
  scheme: 'http' | 'https',
): void {
  const labOf = async (id: string) => {
    const lab = await db
      .selectFrom('labs')
      .select(['id', 'name', 'status', 'poster_code'])
      .where('id', '=', id)
      .executeTakeFirst();
    if (!lab) throw new HttpError(404, 'not_found', 'There is no such lab.');
    if (lab.status !== ITEM_STATUS.active)
      throw new HttpError(409, 'archived', 'This lab is archived. Restore it first.');
    return lab;
  };

  router.guarded({
    method: 'GET',
    url: '/api/labs/:id/poster',
    permission: 'academic.manage',
    params: IdParams,
    rateLimit: { max: 60, timeWindow: '1 hour', per: 'session' },
    handler: async ({ user, params, req, reply }) => {
      // A poster no one waits for any more is not made (audit A71).
      const gone = askerGone(reply);
      if (!typst)
        throw new HttpError(503, 'unavailable', 'Posters are not set up on this server yet.');
      const lab = await labOf(params.id);
      let code = lab.poster_code;
      if (!code) {
        // The first print makes the lab's code; two at once keep the first one made.
        const made = await db.transaction().execute(async (trx) => {
          const row = await trx
            .updateTable('labs')
            .set({ poster_code: newCode() })
            .where('id', '=', lab.id)
            .where('poster_code', 'is', null)
            .returning('poster_code')
            .executeTakeFirst();
          if (row)
            await writeAudit(trx, {
              actorId: user.id,
              action: 'lab.poster_made',
              entityType: 'lab',
              entityId: lab.id,
              requestId: req.id,
            });
          return row?.poster_code ?? null;
        });
        code =
          made ??
          (
            await db
              .selectFrom('labs')
              .select('poster_code')
              .where('id', '=', lab.id)
              .executeTakeFirstOrThrow()
          ).poster_code;
      }
      if (!code) throw new Error('poster code missing');
      const tenant = req.tenant;
      if (!tenant) throw new Error('poster without a college');
      const today = todayIn(zoneFor(req));
      let pdf: Buffer | null;
      try {
        pdf = await renderPoster(
          typst,
          {
            college: tenant.name,
            lab: lab.name,
            url: posterUrl(scheme, req.headers.host ?? req.hostname, code),
            accent: tenant.accentColor ?? '#a84b1c',
            demo: tenant.slug.endsWith('demo'),
            printed: new Date(`${today}T12:00:00Z`).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
              timeZone: 'UTC',
            }),
          },
          gone,
        );
      } catch (error) {
        if (error instanceof CardsBusy)
          throw new HttpError(503, 'busy', 'Many posters are being made. Try again in a moment.');
        throw error;
      }
      if (!pdf) return reply.code(204).send();
      const file = lab.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'lab';
      return reply
        .header('cache-control', 'private, no-store')
        .header('content-type', 'application/pdf')
        .header('content-disposition', `attachment; filename="attendance-poster-${file}.pdf"`)
        .send(pdf);
    },
  });

  // A lost, damaged on purpose or misused poster: a new code; the old poster stops working.
  router.guarded({
    method: 'POST',
    url: '/api/labs/:id/poster/replace',
    permission: 'academic.manage',
    recentCheck: true,
    params: IdParams,
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, req }) => {
      const lab = await labOf(params.id);
      await db.transaction().execute(async (trx) => {
        await trx
          .updateTable('labs')
          .set({ poster_code: newCode() })
          .where('id', '=', lab.id)
          .execute();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'lab.poster_replaced',
          entityType: 'lab',
          entityId: lab.id,
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });
}
