// The audit log is append-only and hash-chained per college, even under concurrent writes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWithTenant, sql } from '../src/index.ts';
import { appDb, closeDbs, createTenant, platformDb, type TestTenant } from './helpers.ts';

let a: TestTenant;
let b: TestTenant;

beforeAll(async () => {
  [a, b] = await Promise.all([createTenant(), createTenant()]);
});
afterAll(closeDbs);

const write = (tenant: TestTenant, n: number) =>
  runWithTenant(tenant.id, () =>
    appDb
      .insertInto('audit_log')
      .values({ action: 'test.write', entity_type: 'test', actor_kind: 'system', after: { n } })
      .execute(),
  );

/** Recomputes every hash and link of a college's chain. Returns the seqs that do not verify. */
const brokenLinks = (tenant: TestTenant) =>
  runWithTenant(tenant.id, async () => {
    const { rows } = await sql<{ seq: string }>`
      select seq from (
        select seq, hash, prev_hash, lag(hash) over (order by seq) as previous,
          sha256(coalesce(prev_hash, ''::bytea) || convert_to(audit_row_text(audit_log), 'UTF8')) as recomputed
        from audit_log) chain
      where hash <> recomputed or prev_hash is distinct from previous`.execute(appDb);
    return rows.map((r) => r.seq);
  });

describe('audit log', () => {
  it('chains concurrent writes into one unbroken sequence per college', async () => {
    await Promise.all(Array.from({ length: 30 }, (_, i) => write(i % 3 ? a : b, i)));
    const seqs = await runWithTenant(a.id, () =>
      appDb.selectFrom('audit_log').select('seq').orderBy('seq').execute(),
    );
    expect(seqs.map((r) => Number(r.seq))).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(await brokenLinks(a)).toEqual([]);
    expect(await brokenLinks(b)).toEqual([]);
  });

  it('detects a changed row, also text moved from one field into the next', async () => {
    await write(a, 99);
    // Only the owner could do this, by disabling the trigger. Simulate it on the recomputation instead.
    const { rows } = await runWithTenant(a.id, () =>
      sql<{ changed: boolean; moved: boolean }>`
        select
          sha256(coalesce(prev_hash, ''::bytea) || convert_to(
            audit_row_text(row(id, tenant_id, seq, at, actor_id, action, entity_type, entity_id,
              before, '{"n": 100}'::jsonb, request_id, prev_hash, hash, actor_kind)::audit_log),
            'UTF8')) = hash as changed,
          sha256(coalesce(prev_hash, ''::bytea) || convert_to(
            audit_row_text(row(id, tenant_id, seq, at, actor_id, action, entity_type, entity_id,
              before, null, after::text, prev_hash, hash, actor_kind)::audit_log),
            'UTF8')) = hash as moved
        from audit_log order by seq desc limit 1`.execute(appDb),
    );
    expect(rows[0]).toEqual({ changed: false, moved: false });
  });

  it("refuses a person's action that does not name the person", async () => {
    await expect(
      runWithTenant(a.id, () =>
        appDb
          .insertInto('audit_log')
          .values({ action: 'test.write', entity_type: 'test', actor_kind: 'user' })
          .execute(),
      ),
    ).rejects.toThrow(/audit_log_actor/);
  });

  it('names no person for entries made by the platform or a job', async () => {
    // The check runs before the foreign key, so the made-up id never gets that far.
    await expect(
      runWithTenant(a.id, () =>
        appDb
          .insertInto('audit_log')
          .values({
            action: 'test.write',
            entity_type: 'test',
            actor_kind: 'system',
            actor_id: '00000000-0000-7000-8000-000000000000',
          })
          .execute(),
      ),
    ).rejects.toThrow(/audit_log_actor/);
  });

  it('refuses updates and deletes, even for the platform role', async () => {
    await write(a, 1);
    await expect(
      runWithTenant(a.id, () => appDb.updateTable('audit_log').set({ action: 'x.y' }).execute()),
    ).rejects.toThrow(/permission denied/);
    await expect(platformDb.deleteFrom('audit_log').execute()).rejects.toThrow(
      /permission denied|append-only/,
    );
  });
});
