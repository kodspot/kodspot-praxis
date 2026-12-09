// The VM's health check pings the external monitor plainly when all is well and /fail with what is
// wrong; with no monitor set up it alerts no one. Docker, df and curl are stand-ins written here.
// Bash on Linux only: on Windows `bash` may be WSL's.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, '..', 'infra', 'health.sh');
const url = 'https://hc.example/check';

function check({
  states = {},
  disk = 40,
  errors = 0,
  notReady = [],
  monitor = true,
}: {
  states?: Record<string, string>;
  disk?: number;
  errors?: number;
  notReady?: string[];
  monitor?: boolean;
}) {
  const dir = mkdtempSync(join(tmpdir(), 'praxis-health-'));
  const stub = (name: string, body: string) => {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  writeFileSync(
    join(dir, 'states'),
    Object.entries(states)
      .map(([name, state]) => `${name} ${state}\n`)
      .join(''),
  );
  // A container not listed is running and healthy; "missing" is one that does not exist.
  stub(
    'docker',
    `case "$1" in
  inspect) line="$(grep "^\${!#} " "${dir}/states")" || { echo "running healthy"; exit 0; }
    [[ "\${line#* }" == missing ]] && exit 1
    echo "\${line#* } " ;;
  exec) [[ " ${notReady.join(' ')} " != *" $2 "* ]] ;;
  logs) [[ "\${!#}" == *-api-1 ]] && for i in $(seq ${errors}); do echo '{"level":50,"msg":"x"}'; done; true ;;
esac`,
  );
  stub('df', `echo "Use%"; echo " ${disk}%"`);
  stub(
    'curl',
    `printf '%s\\n' "\${!#}" > "${dir}/called"
[[ " $* " == *" --data-binary "* ]] && cat > "${dir}/body"; true`,
  );
  if (monitor) writeFileSync(join(dir, 'url'), url);
  const result = spawnSync('bash', [script], {
    encoding: 'utf8',
    env: { PATH: `${dir}:${process.env.PATH ?? ''}`, PRAXIS_HEALTH_URL_FILE: join(dir, 'url') },
  });
  const read = (name: string) =>
    existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : undefined;
  return {
    status: result.status,
    stdout: result.stdout,
    called: read('called'),
    body: read('body'),
  };
}

describe.skipIf(process.platform === 'win32')('infra/health.sh', () => {
  it('pings the monitor when all is well', () => {
    const run = check({});
    expect(run.status).toBe(0);
    expect(run.called).toBe(`${url}\n`);
    expect(run.body).toBeUndefined();
  });

  it('sends what is wrong to /fail: names and counts only', () => {
    const run = check({
      states: { 'praxis-prod-api-1': 'running unhealthy', 'praxis-dev-worker-1': 'missing' },
      disk: 91,
      errors: 6,
      notReady: ['praxis-dev-api-1'],
    });
    expect(run.called).toBe(`${url}/fail\n`);
    expect(run.body).toBe(
      [
        'disk 91% full',
        'prod api: running unhealthy',
        'dev worker: missing',
        'dev: /readyz does not answer',
        'prod: 6 errors logged in 15 minutes',
        '',
      ].join('\n'),
    );
  });

  it('takes a container still starting, as in a deploy, for well', () => {
    expect(check({ states: { 'praxis-prod-api-1': 'running starting' } }).called).toBe(`${url}\n`);
  });

  it('reports a stopped container by its status alone', () => {
    const run = check({ states: { 'praxis-prod-cloudflared-1': 'exited' } });
    expect(run.body).toBe('prod cloudflared: exited\n');
  });

  it('alerts no one until the monitor is set up, but says what it found', () => {
    const run = check({ disk: 91, monitor: false });
    expect(run.status).toBe(0);
    expect(run.called).toBeUndefined();
    expect(run.stdout).toBe('disk 91% full\n');
  });
});
