// When a vulnerability finding fails CI and when it is only reported (ADR-0031,
// .github/scripts/scans-block.sh). Bash on Linux only: on Windows `bash` may be WSL's.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, '..', '.github', 'scripts', 'scans-block.sh');

const git = (cwd: string, ...args: string[]) => {
  const done = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd,
    encoding: 'utf8',
  });
  if (done.status !== 0) throw new Error(done.stderr);
};

/** A repository whose pull request against `main` changes the files given. */
function pullRequest(files: string[]): string {
  const origin = mkdtempSync(join(tmpdir(), 'scans-origin-'));
  const work = mkdtempSync(join(tmpdir(), 'scans-work-'));
  git(origin, 'init', '--quiet', '--initial-branch=main');
  writeFileSync(join(origin, 'README.md'), 'one\n');
  git(origin, 'add', '.');
  git(origin, 'commit', '--quiet', '-m', 'base');
  git(work, 'clone', '--quiet', origin, '.');
  git(work, 'checkout', '--quiet', '-b', 'change');
  for (const file of files) {
    spawnSync('mkdir', ['-p', join(work, file, '..')]);
    writeFileSync(join(work, file), 'changed\n');
  }
  git(work, 'add', '.');
  git(work, 'commit', '--quiet', '-m', 'change');
  return work;
}
const code = (cwd: string, env: Record<string, string>) =>
  spawnSync('bash', [script], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', ...env },
  }).stdout.trim();

describe.skipIf(process.platform === 'win32')('scans-block.sh', () => {
  it('blocks the nightly run, and never a push to main', () => {
    const repo = pullRequest(['docs/a.md']);
    expect(code(repo, { GITHUB_EVENT_NAME: 'schedule' })).toBe('code=1');
    expect(code(repo, { GITHUB_EVENT_NAME: 'push' })).toBe('code=0');
  });

  it.each([
    [['pnpm-lock.yaml']],
    [['apps/api/package.json']],
    [['Dockerfile']],
    [['infra/db/Dockerfile']],
    [['infra/compose.yaml']],
    [['pnpm-workspace.yaml', 'docs/a.md']],
    [['.trivyignore.yaml']],
    [['.dockerignore']],
    [['tools/package-lock.json']],
    [['tools/requirements.txt']],
  ])('blocks a pull request that changes what we ship: %j', (files) => {
    const env = { GITHUB_EVENT_NAME: 'pull_request', BASE_REF: 'main' };
    expect(code(pullRequest(files), env)).toBe('code=1');
  });

  it.each([
    [['docs/a.md']],
    [['apps/api/src/app.ts', 'infra/deploy.sh']],
    [['notes/package.json.md']],
  ])('only reports on a pull request that does not: %j', (files) => {
    const env = { GITHUB_EVENT_NAME: 'pull_request', BASE_REF: 'main' };
    expect(code(pullRequest(files), env)).toBe('code=0');
  });

  it('a pull request with no base named fails, so the scan stays strict', () => {
    expect(code(pullRequest(['docs/a.md']), { GITHUB_EVENT_NAME: 'pull_request' })).toBe('');
  });
});
