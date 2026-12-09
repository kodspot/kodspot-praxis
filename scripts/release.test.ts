// The release scripts refuse anything but dev or prod, a full commit hash and (for dev) the image by
// digest, before they touch the VM, Docker or AWS; prod refuses a commit dev never deployed
// successfully (ADR-0016). Bash on Linux only: on Windows `bash` may be WSL's.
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
const image = `ghcr.io/kodspot/kodspot-praxis@sha256:${'b'.repeat(64)}`;

describe.skipIf(process.platform === 'win32')('release scripts', () => {
  it.each([
    [[]],
    [['staging', sha]],
    [['prod', 'v1.0.0']],
    [['dev', sha.slice(0, 12), image]],
    [['dev', `${sha}; rm -rf /`, image]],
    [['dev', sha]],
    [['dev', sha, 'praxis:latest']],
    [['dev', sha, `${image}; id`]],
  ])('infra/release.sh refuses %j', (args) => {
    const result = run('infra/release.sh', args);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
  });

  it('prod refuses a commit dev never deployed successfully, before deploying anything', () => {
    // No /opt/praxis/released/<commit> on this machine: nothing was ever released to dev here.
    const result = run('infra/release.sh', ['prod', sha]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('release it to dev first');
    expect(result.stdout).toBe('');
  });

  it.each([
    [['staging', sha]],
    [['dev', 'abc', image]],
    [['dev', sha, 'praxis:latest']],
    [['prod', `${sha}x`]],
  ])('the SSM helper refuses %j', (args) => {
    expect(run('.github/scripts/ssm-release.sh', args, { INSTANCE_ID: 'i-0' }).status).toBe(2);
  });

  it('the SSM helper needs the instance', () => {
    expect(run('.github/scripts/ssm-release.sh', ['prod', sha]).status).not.toBe(0);
  });
});
