// The VM's health check and the backup heartbeat ping the external monitor plainly when all is well
// and /fail when not; with no monitor set up they alert no one. Docker, df and curl are stand-ins
// written here. Bash on Linux only: on Windows `bash` may be WSL's.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const infra = join(import.meta.dirname, '..', 'infra');
const url = 'https://hc.example/check';

/** A folder of stand-ins: curl records the address it was given, and what was posted to it. */
function standIns(): { dir: string; stub: (name: string, body: string) => void } {
  const dir = mkdtempSync(join(tmpdir(), 'praxis-monitor-'));
  const stub = (name: string, body: string) => {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  stub(
    'curl',
    `printf '%s\\n' "\${!#}" >> "${dir}/called"
[[ " $* " == *" --data-binary "* ]] && cat > "${dir}/body"
[[ -e "${dir}/curl-fails" ]] && exit 7; true`,
  );
  return { dir, stub };
}

const read = (dir: string, name: string) =>
  existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : undefined;

/** One "name state" line per container. */
const lines = (map: Record<string, string>) =>
  Object.entries(map)
    .map(([name, state]) => `${name} ${state}\n`)
    .join('');

function health({
  states = {},
  later,
  disk = 40,
  logs = {},
  notReady = [],
  monitor = true,
}: {
  /** Containers not listed are running and healthy; "missing" is one that does not exist. */
  states?: Record<string, string>;
  /** The states after the pause, when they differ from the first look. */
  later?: Record<string, string>;
  disk?: number;
  logs?: Record<string, string[]>;
  notReady?: string[];
  monitor?: boolean;
}) {
  const { dir, stub } = standIns();
  writeFileSync(join(dir, 'states'), lines(states));
  writeFileSync(join(dir, 'later'), lines(later ?? states));
  for (const [name, entries] of Object.entries(logs)) {
    writeFileSync(join(dir, `logs-${name}`), entries.map((entry) => `${entry}\n`).join(''));
  }
  // The first look at a container reads "states", any later look "later".
  stub(
    'docker',
    `case "$1" in
  inspect) name="\${!#}"; file=states; [[ -e "${dir}/seen-$name" ]] && file=later; touch "${dir}/seen-$name"
    line="$(grep "^$name " "${dir}/$file")" || { echo "running healthy"; exit 0; }
    [[ "\${line#* }" == missing ]] && exit 1
    echo "\${line#* } " ;;
  exec) [[ " ${notReady.join(' ')} " != *" $2 "* ]] ;;
  logs) cat "${dir}/logs-\${!#}" 2>/dev/null; true ;;
esac`,
  );
  stub('df', `echo "Use%"; echo " ${disk}%"`);
  if (monitor) writeFileSync(join(dir, 'url'), url);
  const result = spawnSync('bash', [join(infra, 'health.sh')], {
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env.PATH ?? ''}`,
      PRAXIS_HEALTH_URL_FILE: join(dir, 'url'),
      PRAXIS_HEALTH_RECHECK_SECONDS: '0',
    },
  });
  return {
    status: result.status,
    stdout: result.stdout,
    called: read(dir, 'called'),
    body: read(dir, 'body'),
  };
}

const error = '{"level":50,"msg":"x"}';

describe.skipIf(process.platform === 'win32')('infra/health.sh', () => {
  it('pings the monitor when all is well', () => {
    const run = health({});
    expect(run.status).toBe(0);
    expect(run.called).toBe(`${url}\n`);
    expect(run.body).toBeUndefined();
  });

  it('sends what is wrong to /fail: names and counts only', () => {
    const run = health({
      states: { 'praxis-prod-api-1': 'running unhealthy', 'praxis-dev-worker-1': 'missing' },
      disk: 91,
      logs: {
        'praxis-prod-api-1': Array.from({ length: 4 }, () => error),
        'praxis-prod-worker-1': [error, error],
      },
      notReady: ['praxis-dev-api-1'],
    });
    expect(run.called).toBe(`${url}/fail\n`);
    expect(run.body).toBe(
      [
        'disk 91% full',
        'prod: 6 errors logged in 16 minutes',
        'prod api: running unhealthy',
        'dev worker: missing',
        'dev: /readyz does not answer',
        '',
      ].join('\n'),
    );
  });

  it('takes a container that settles within the pause, as in a deploy or a reboot, for well', () => {
    const run = health({
      states: { 'praxis-prod-api-1': 'missing', 'praxis-dev-worker-1': 'running starting' },
      later: {},
    });
    expect(run.called).toBe(`${url}\n`);
  });

  it('reports a container still wrong after the pause as it is then', () => {
    const run = health({
      states: { 'praxis-prod-cloudflared-1': 'missing' },
      later: { 'praxis-prod-cloudflared-1': 'exited' },
    });
    expect(run.body).toBe('prod cloudflared: exited\n');
  });

  it('reports a broken audit chain at once, and a burst of refused sign-ins', () => {
    const run = health({
      logs: {
        'praxis-prod-worker-1': [
          '{"level":50,"msg":"AUDIT CHAIN BROKEN college=c at=7 of=9"}',
          '{"level":30,"msg":"AUDIT CHAIN HEAD college=d seq=3 hash=h"}',
        ],
        'praxis-prod-api-1': Array.from(
          { length: 50 },
          () => '{"level":40,"event":"sign_in","msg":"sign-in step refused"}',
        ),
      },
    });
    expect(run.body).toBe(
      'prod: audit chain broken (1)\nprod: 50 sign-in steps refused in 16 minutes\n',
    );
  });

  it('alerts no one until the monitor is set up, but says what it found', () => {
    const run = health({ disk: 91, monitor: false });
    expect(run.status).toBe(0);
    expect(run.called).toBeUndefined();
    expect(run.stdout).toBe('disk 91% full\n');
  });
});

function backup({ fails = false, pingFails = false, monitor = true } = {}) {
  const { dir, stub } = standIns();
  stub('docker', `[[ " $* " == *" backup "* && -e "${dir}/backup-fails" ]] && exit 1; true`);
  if (fails) writeFileSync(join(dir, 'backup-fails'), '');
  if (pingFails) writeFileSync(join(dir, 'curl-fails'), '');
  if (monitor) writeFileSync(join(dir, 'url'), url);
  const result = spawnSync('bash', [join(infra, 'backup.sh'), 'prod', 'diff'], {
    encoding: 'utf8',
    env: { PATH: `${dir}:${process.env.PATH ?? ''}`, PRAXIS_HEARTBEAT_FILE: join(dir, 'url') },
  });
  return { status: result.status, called: read(dir, 'called') };
}

describe.skipIf(process.platform === 'win32')('infra/backup.sh heartbeat', () => {
  it('pings after a backup', () => {
    expect(backup()).toEqual({ status: 0, called: `${url}\n` });
  });

  it('pings /fail when the backup fails, and still fails itself', () => {
    expect(backup({ fails: true })).toEqual({ status: 1, called: `${url}/fail\n` });
  });

  it('never fails a good backup because the monitor cannot be reached', () => {
    expect(backup({ pingFails: true }).status).toBe(0);
  });

  it('pings no one where no monitor is set up', () => {
    expect(backup({ monitor: false })).toEqual({ status: 0, called: undefined });
  });
});
