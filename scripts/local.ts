// Shared helpers for the local scripts. Values from .env.local are loaded, never printed.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';

export const repo = resolve(import.meta.dirname, '..');
export const localDir = join(repo, '.local');

export function loadLocalEnv(): void {
  const file = join(repo, '.env.local');
  if (!existsSync(file)) throw new Error('.env.local is missing. Run `pnpm setup:local` first.');
  process.loadEnvFile(file);
}

export function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set in .env.local`);
  return value;
}

/** Where the PostgreSQL 18 programs are: PG_BIN, the portable copy on Windows, or the PGDG install on Linux. */
export function pgBinDir(): string {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  if (process.platform === 'win32') return join(localDir, 'pg18', 'pgsql', 'bin');
  return '/usr/lib/postgresql/18/bin';
}

export function pgProgram(name: string): string {
  return join(pgBinDir(), process.platform === 'win32' ? `${name}.exe` : name);
}

/** Puts pg_dump on PATH for dbmate's schema dump. */
export function addPgToPath(): void {
  process.env.PATH = `${pgBinDir()}${delimiter}${process.env.PATH ?? ''}`;
}

/** Runs a program without a shell, showing its output. Throws if it fails. */
export function run(
  program: string,
  args: string[],
  options: { allowFail?: boolean; quiet?: boolean } = {},
): number {
  // quiet: the program gets no handle of ours. A server it starts would otherwise hold our output open.
  const result = spawnSync(program, args, {
    stdio: options.quiet ? 'ignore' : 'inherit',
    cwd: repo,
  });
  if (result.error) throw result.error;
  const status = result.status ?? 1;
  if (status !== 0 && !options.allowFail) {
    throw new Error(`${program.split(/[\\/]/).pop()} exited with ${status}`);
  }
  return status;
}
