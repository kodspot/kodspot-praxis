// Applies the SQL migrations a database has not run yet (ADR-0015, amendment of 21 Dec 2026).
// It replaces `dbmate up` on the servers, so the app image carries no Go program: every new flaw
// in Go used to stop every release. Same files, same bookkeeping table (`schema_migrations`), so
// dbmate still works on the PC for `new`, `rollback` and the schema dump.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

/** The up part of a migration file, and whether it runs inside a transaction (the default). */
export function upPart(file: string): { sql: string; transaction: boolean } {
  const up = /^-- migrate:up(.*)$/m.exec(file);
  if (!up) throw new Error('no "-- migrate:up" line');
  const before = file.slice(0, up.index);
  if (/^-- migrate:down/m.test(before))
    throw new Error('"-- migrate:down" comes before the up part');
  const rest = file.slice(up.index + up[0].length);
  const down = /^-- migrate:down.*$/m.exec(rest);
  return {
    sql: down ? rest.slice(0, down.index) : rest,
    transaction: !/\btransaction:false\b/.test(up[1] ?? ''),
  };
}

/** Runs every migration in `dir` that is not recorded yet, in file order. Returns their names. */
export async function migrateUp(url: string, dir: string): Promise<string[]> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    // One runner at a time: a second one waits here, then finds nothing left to do.
    await client.query('select pg_advisory_lock(727001)');
    // A migration that cannot get its lock fails the deploy, and the old app keeps running,
    // instead of holding every request behind it.
    await client.query("set lock_timeout = '15s'");
    await client.query(
      'create table if not exists public.schema_migrations (version character varying primary key)',
    );
    const { rows } = await client.query<{ version: string }>(
      'select version from public.schema_migrations',
    );
    const done = new Set(rows.map((row) => row.version));
    const applied: string[] = [];
    const files = readdirSync(dir)
      .filter((name) => /^\d+.*\.sql$/.test(name))
      .toSorted();
    for (const name of files) {
      const version = /^\d+/.exec(name)?.[0] ?? '';
      if (done.has(version)) continue;
      const { sql, transaction } = upPart(readFileSync(join(dir, name), 'utf8'));
      try {
        if (transaction) await client.query('begin');
        await client.query(sql);
        await client.query('insert into public.schema_migrations (version) values ($1)', [version]);
        if (transaction) await client.query('commit');
      } catch (error) {
        // A lost connection cannot roll back; the migration's own error is the one to report.
        if (transaction) await client.query('rollback').catch(() => {});
        throw new Error(
          `Migration ${name} failed: ${error instanceof Error ? error.message : 'error'}`,
          { cause: error },
        );
      }
      applied.push(name);
    }
    return applied;
  } finally {
    await client.end();
  }
}

/**
 * What a failed migration prints: its message and the database's error code, never the error's
 * detail, which names the row it failed on (a student's URN, email or phone). The message itself
 * can still quote a value ('invalid input syntax for type date: "…"'), so the deploy keeps all of
 * this output in a root-only file on the VM and prints none of it to the Actions log of the
 * public repository (audit A13).
 */
export function failureReport(error: unknown): string {
  if (!(error instanceof Error)) return 'The migration failed.';
  const cause: unknown = error.cause;
  const code = cause instanceof Error ? Reflect.get(cause, 'code') : undefined;
  return `${error.message}${typeof code === 'string' ? ` (code ${code})` : ''}`;
}
