import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { failureReport, upPart } from './migrate.ts';

describe('upPart', () => {
  it('takes only the up part, inside a transaction unless the file says otherwise', () => {
    const file = '-- migrate:up\ncreate table a ();\n\n-- migrate:down\ndrop table a;\n';
    expect(upPart(file)).toEqual({ sql: '\ncreate table a ();\n\n', transaction: true });
    expect(upPart('-- migrate:up transaction:false\nselect 1;\n-- migrate:down\n')).toEqual({
      sql: '\nselect 1;\n',
      transaction: false,
    });
  });

  it('refuses a file with no up part, or with the down part first', () => {
    expect(() => upPart('create table a ();')).toThrow(/migrate:up/);
    expect(() => upPart('-- migrate:down\ndrop table a;\n-- migrate:up\nselect 1;')).toThrow(
      /before/,
    );
  });

  it('reads every migration in the repository, and never takes a down step with it', () => {
    const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
    const files = readdirSync(dir).filter((name) => name.endsWith('.sql'));
    expect(files.length).toBeGreaterThan(40);
    for (const name of files) {
      const { sql } = upPart(readFileSync(`${dir}${name}`, 'utf8'));
      expect(sql.trim()).not.toBe('');
      expect(sql).not.toMatch(/^-- migrate:/m);
    }
  });
});

describe('what a failed migration prints (audit A13)', () => {
  it('names the migration and the error, never the row it failed on', () => {
    const pg = Object.assign(
      new Error('duplicate key value violates unique constraint "users_urn_per_tenant"'),
      {
        code: '23505',
        detail: 'Key (tenant_id, urn)=(01a2, KLE21BHM001) already exists.',
      },
    );
    const failed = new Error('Migration 20990101_x.sql failed: duplicate key value', { cause: pg });
    const printed = failureReport(failed);
    expect(printed).toContain('20990101_x.sql');
    expect(printed).toContain('23505');
    expect(printed).not.toContain('KLE21BHM001');
    expect(printed).not.toContain('Key (');
  });
});
