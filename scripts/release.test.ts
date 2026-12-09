// The release scripts refuse anything but dev or prod and a full commit hash, before they touch the
// VM, Docker or AWS (ADR-0016). Bash on Linux only: on Windows `bash` may be WSL's.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const repo = join(import.meta.dirname, '..');
const run = (script: string, args: string[], env: Record<string, string> = {}) =>
  spawnSync('bash', [join(repo, script), ...args], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', ...env },
  });
const sha = 'a'.repeat(40);

describe.skipIf(process.platform === 'win32')('release scripts', () => {
  it.each([
    [[]],
    [['staging', sha]],
    [['prod', 'v1.0.0']],
    [['dev', sha.slice(0, 12)]],
    [['dev', `${sha}; rm -rf /`]],
  ])('infra/release.sh refuses %j', (args) => {
    const result = run('infra/release.sh', args);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
  });

  it('the SSM helper needs the instance and refuses a short commit', () => {
    expect(run('.github/scripts/ssm-release.sh', ['dev', sha]).status).not.toBe(0);
    const short = run('.github/scripts/ssm-release.sh', ['dev', 'abc'], { INSTANCE_ID: 'i-0' });
    expect(short.status).toBe(2);
  });
});
