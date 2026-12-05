// "Improve my method" (J5.2, ADR-0007): one rewrite per tap, for the student's own draft record.
// A daily limit per student, a monthly budget per college, a 30-day cache, and a clear
// "unavailable" answer when the feature is off, the limit or budget is reached, or the provider fails.
import { createHash } from 'node:crypto';
import { sql, type Db } from '@praxis/db';
import { can, normalizeName, RECORD_STATUS } from '@praxis/shared';
import { z } from 'zod';
import { HttpError, type Router } from '../routes.ts';
import { costPaise, stripPersonal, Unavailable, type WritingProvider } from '../writing.ts';

const MAX_CHARS = 4000;
// What one call can cost at most (4,000 characters in, a reply of the same size), in paise.
const RESERVE_PAISE = costPaise(4000, 4000);
const CACHE_DAYS = 30;
const DEFAULTS = {
  'ai.enabled': true,
  'ai.daily_limit': 5,
  // ₹1,000 a month for the college, then the feature stops until the next month.
  'ai.monthly_stop_paise': 100_000,
} as const;

const unavailable = (reason: string, message: string) =>
  new HttpError(503, 'ai_unavailable', message, [{ path: 'reason', message: reason }]);

async function setting<K extends keyof typeof DEFAULTS>(
  db: Db,
  key: K,
): Promise<(typeof DEFAULTS)[K]> {
  const row = await db
    .selectFrom('tenant_settings')
    .select('value')
    .where('key', '=', key)
    .executeTakeFirst();
  const value: unknown = row?.value;
  const fallback = DEFAULTS[key];
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- checked against the default's type
  return typeof value === typeof fallback ? (value as (typeof DEFAULTS)[K]) : fallback;
}

export function registerWriting(
  router: Router,
  db: Db,
  provider: WritingProvider | undefined,
): void {
  router.guarded({
    method: 'POST',
    url: '/api/records/:id/improve',
    permission: 'records.write',
    // SECURITY.md section 6: 30 a minute for the whole college.
    rateLimit: { max: 30, timeWindow: '1 minute', per: 'college' },
    params: z.object({ id: z.uuid() }),
    body: z.object({ text: z.string().trim().min(1).max(MAX_CHARS) }),
    response: z.object({ improved: z.string(), remaining: z.number() }),
    handler: async ({ user, params, body, req }) => {
      const record = await db
        .selectFrom('work_records')
        .select(['id', 'student_id', 'status'])
        .where('id', '=', params.id)
        .executeTakeFirst();
      if (!record || !can(user, 'records.write', { studentId: record.student_id }))
        throw new HttpError(404, 'not_found', 'There is no such record.');
      if (record.status !== RECORD_STATUS.draft)
        throw new HttpError(
          409,
          'locked',
          'This record is submitted and can no longer be changed.',
        );
      if (!provider || !(await setting(db, 'ai.enabled')))
        throw unavailable('off', 'AI help is not available at your college right now.');

      // Only the method, with anything that identifies someone taken out (ADR-0007): emails,
      // phone numbers, the student's name and URN, and the college's names and host.
      const person = await db
        .selectFrom('users')
        .select(['name', 'urn'])
        .where('id', '=', user.id)
        .executeTakeFirstOrThrow();
      const college = req.tenant;
      // The full name always goes. A part of it that is also a word of the college's catalogue
      // (Basil, Kesar, Jasmine) stays, or "basil leaves" would be sent as "[name] leaves".
      const parts = person.name
        .split(/\s+/)
        .map((p) => normalizeName(p))
        .filter((p) => p.length >= 3);
      const cooking =
        parts.length === 0
          ? new Set<string>()
          : new Set(
              (
                await sql<{ part: string }>`
                  select p.part from unnest(${parts}::text[]) as p(part)
                  where exists (
                    select 1 from ingredients i
                    where position(' ' || p.part || ' ' in ' ' || i.normalized_name || ' ') > 0
                       or exists (
                         select 1 from unnest(i.aliases) as a(alias)
                         where position(' ' || p.part || ' ' in ' ' || a.alias || ' ') > 0
                       )
                  )`.execute(db)
              ).rows.map((r) => r.part),
            );
      const text = stripPersonal(body.text, [
        person.name,
        ...parts.filter((p) => !cooking.has(p)),
        person.urn ?? '',
        college?.name ?? '',
        college?.shortName ?? '',
        college?.appName ?? '',
        req.hostname,
      ]);
      const hash = createHash('sha256').update(text).digest();
      const cached = await db
        .selectFrom('ai_cache')
        .select('output')
        .where('input_hash', '=', hash)
        .where('expires_at', '>', new Date())
        .executeTakeFirst();
      const limit = await setting(db, 'ai.daily_limit');
      const used = async (trx: Db) =>
        Number(
          (
            await trx
              .selectFrom('ai_usage')
              .select((eb) => eb.fn.countAll<string>().as('used'))
              .where('user_id', '=', user.id)
              .where('is_cache_hit', '=', false)
              .where(
                'created_at',
                '>=',
                sql<Date>`date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'`,
              )
              .executeTakeFirstOrThrow()
          ).used,
        );
      if (cached) {
        await db
          .insertInto('ai_usage')
          .values({
            user_id: user.id,
            feature: 'improve_method',
            model: provider.model,
            is_cache_hit: true,
            input_hash: hash,
          })
          .execute();
        return { improved: cached.output, remaining: Math.max(0, limit - (await used(db))) };
      }

      // The limit and the budget are checked, and a use reserved, under one lock for the college,
      // so taps sent at the same moment cannot all pass. The reservation is the most a call can
      // cost; it is replaced by what the call really cost, or removed if the call fails.
      const stop = await setting(db, 'ai.monthly_stop_paise');
      const reserved = await db.transaction().execute(async (trx) => {
        await sql`select pg_advisory_xact_lock(hashtextextended('ai:' || current_tenant_id()::text, 0))`.execute(
          trx,
        );
        if ((await used(trx)) >= limit)
          throw unavailable(
            'daily_limit',
            `You have used AI help ${limit} times today. It is back tomorrow.`,
          );
        const { spent } = await trx
          .selectFrom('ai_usage')
          .select(sql<string>`coalesce(sum(cost_paise), 0)`.as('spent'))
          .where(
            'created_at',
            '>=',
            sql<Date>`date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'`,
          )
          .executeTakeFirstOrThrow();
        if (Number(spent) + RESERVE_PAISE > stop)
          throw unavailable('budget', "Your college's AI help for this month is used up.");
        return trx
          .insertInto('ai_usage')
          .values({
            user_id: user.id,
            feature: 'improve_method',
            model: provider.model,
            cost_paise: RESERVE_PAISE,
            input_hash: hash,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
      });

      let improved;
      try {
        improved = await provider.improve(text);
      } catch (error) {
        await db.deleteFrom('ai_usage').where('id', '=', reserved.id).execute();
        if (error instanceof Unavailable)
          throw unavailable('provider', 'AI help is not available right now. Try again later.');
        throw error;
      }
      await db
        .updateTable('ai_usage')
        .set({
          input_tokens: improved.inputTokens,
          output_tokens: improved.outputTokens,
          cost_paise: costPaise(improved.inputTokens, improved.outputTokens),
        })
        .where('id', '=', reserved.id)
        .execute();
      await db
        .insertInto('ai_cache')
        .values({
          input_hash: hash,
          output: improved.text.slice(0, 20_000),
          expires_at: new Date(Date.now() + CACHE_DAYS * 86_400_000),
        })
        .onConflict((oc) =>
          oc.columns(['tenant_id', 'input_hash']).doUpdateSet({
            output: (eb) => eb.ref('excluded.output'),
            expires_at: (eb) => eb.ref('excluded.expires_at'),
          }),
        )
        .execute();
      return { improved: improved.text, remaining: Math.max(0, limit - (await used(db))) };
    },
  });
}
