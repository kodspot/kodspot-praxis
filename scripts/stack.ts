// Local services without Docker: PostgreSQL 18 and Mailpit (catches every email; inbox at
// http://127.0.0.1:18025). `pnpm stack:up` starts them, `pnpm stack:down` stops them.
// PostgreSQL: EDB's portable build on Windows, the PGDG packages (or PG_BIN) on Linux.
// Mailpit: the release binary. Typst (the PDF journal, Phase 7): the release binary, used by the
// worker. Every download is checked against a pinned SHA-256.
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { basename, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ensureCluster } from '@praxis/db/cluster';
import { loadLocalEnv, localDir, need, pgBinDir, pgProgram, run } from './local.ts';

const PORT = 15432;
const ZIP_URL =
  'https://get.enterprisedb.com/postgresql/postgresql-18.7-1-windows-x64-binaries.zip';
const ZIP_SHA256 = 'ead0bbc27fb678fa24dcf86b738981323042abd073c744103bf7f3aed23f9a33';
const dataDir = join(localDir, 'pgdata');
const logFile = join(localDir, 'postgres.log');

// Written on every start, so a changed setting always applies. TCP only: socket files would go to
// a system folder that CI's user cannot write.
const SETTINGS = [
  `port = ${PORT}`,
  "listen_addresses = '127.0.0.1'",
  "unix_socket_directories = ''",
  "shared_buffers = '64MB'",
  'max_connections = 60',
  "timezone = 'UTC'",
  "log_timezone = 'UTC'",
];

function writeSettings(): void {
  writeFileSync(join(dataDir, 'praxis.conf'), `${SETTINGS.join('\n')}\n`);
  const main = join(dataDir, 'postgresql.conf');
  const include = "include_if_exists = 'praxis.conf'";
  if (!readFileSync(main, 'utf8').includes(include)) appendFileSync(main, `\n${include}\n`);
}

const MAILPIT =
  process.platform === 'win32'
    ? {
        url: 'https://github.com/axllent/mailpit/releases/download/v1.34.0/mailpit-windows-amd64.zip',
        sha256: '8f080d41374bf22686606374a0a483c8563c1bf29ae078179792392ff8c911d7',
        binary: 'mailpit.exe',
      }
    : {
        url: 'https://github.com/axllent/mailpit/releases/download/v1.34.0/mailpit-linux-amd64.tar.gz',
        sha256: 'af236b42f171b1c74f0ac5ff444f44d36f2f2ecc0134f5a2f1d4e307e56a0d2c',
        binary: 'mailpit',
      };
// Typst 0.15.1 (ADR-0011). Digests as GitHub publishes them for the release.
const TYPST =
  process.platform === 'win32'
    ? {
        url: 'https://github.com/typst/typst/releases/download/v0.15.1/typst-x86_64-pc-windows-msvc.zip',
        sha256: '19ce3551153c2fe7ee9fa2f95208310c8f4d3209fedb699e0333faf8913f6736',
      }
    : process.arch === 'arm64'
      ? {
          url: 'https://github.com/typst/typst/releases/download/v0.15.1/typst-aarch64-unknown-linux-musl.tar.xz',
          sha256: '5aa8d74a3d906e60ea12a66ac2f37f8eef1b14cbad7182a745e393a10c23dcee',
        }
      : {
          url: 'https://github.com/typst/typst/releases/download/v0.15.1/typst-x86_64-unknown-linux-musl.tar.xz',
          sha256: 'a6d077d0a95eed5a2eba715b2dae06be954f624ccbf85758a03f389ded33118c',
        };
export const typstBinary = join(
  localDir,
  'typst',
  process.platform === 'win32' ? 'typst.exe' : 'typst',
);
const MAIL_SMTP_PORT = 11025;
const MAIL_WEB_PORT = 18025;
const mailpitDir = join(localDir, 'mailpit');
const mailpitPid = join(localDir, 'mailpit.pid');
// Windows' own tar reads zip files; on Linux tar reads the gzip archive.
const tar =
  process.platform === 'win32'
    ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';

/** Downloads to path, keeping the file only if its SHA-256 matches. */
async function download(url: string, path: string, sha256: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Download failed: HTTP ${response.status}`);
  const hash = createHash('sha256');
  await pipeline(
    response.body,
    new Transform({
      transform(chunk: Buffer, _encoding, done) {
        hash.update(chunk);
        done(null, chunk);
      },
    }),
    createWriteStream(`${path}.part`),
  );
  if (hash.digest('hex') !== sha256) {
    rmSync(`${path}.part`);
    throw new Error(`${basename(path)} does not match its pinned SHA-256. Not installed.`);
  }
  // Rename only after the hash matched, so a half or wrong download is never used.
  await import('node:fs/promises').then((fs) => fs.rename(`${path}.part`, path));
}

async function installWindowsBinaries(): Promise<void> {
  const zip = join(localDir, 'postgresql-18.7-1-windows-x64-binaries.zip');
  if (!existsSync(zip)) {
    console.log('Downloading PostgreSQL 18.7 portable binaries (about 390 MB, once)...');
    await download(ZIP_URL, zip, ZIP_SHA256);
  }
  const target = join(localDir, 'pg18');
  mkdirSync(target, { recursive: true });
  // Only the server, its libraries and share data are needed.
  run(tar, ['-xf', zip, '-C', target, 'pgsql/bin', 'pgsql/lib', 'pgsql/share']);
  rmSync(zip);
}

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port, timeout: 500 });
    socket.once('connect', () => resolve(socket.end() && true));
    socket.once('error', () => resolve(false));
    socket.once('timeout', () => resolve(socket.destroy() && false));
  });
}

/** Puts the pinned Typst next to the other local tools, once. */
async function installTypst(): Promise<void> {
  if (existsSync(typstBinary)) return;
  const archive = join(localDir, basename(new URL(TYPST.url).pathname));
  console.log('Downloading Typst 0.15.1 for the PDF journal (about 20 MB, once)...');
  await download(TYPST.url, archive, TYPST.sha256);
  mkdirSync(join(localDir, 'typst'), { recursive: true });
  run(tar, ['-xf', archive, '-C', join(localDir, 'typst'), '--strip-components=1']);
  rmSync(archive);
}

async function startMailpit(): Promise<void> {
  const binary = join(mailpitDir, MAILPIT.binary);
  if (!existsSync(binary)) {
    const archive = join(localDir, basename(new URL(MAILPIT.url).pathname));
    await download(MAILPIT.url, archive, MAILPIT.sha256);
    mkdirSync(mailpitDir, { recursive: true });
    run(tar, ['-xf', archive, '-C', mailpitDir]);
    rmSync(archive);
  }
  if (await portOpen(MAIL_SMTP_PORT)) return;
  const child = spawn(
    binary,
    [
      '--smtp',
      `127.0.0.1:${MAIL_SMTP_PORT}`,
      '--listen',
      `127.0.0.1:${MAIL_WEB_PORT}`,
      '--smtp-auth-accept-any',
      '--smtp-auth-allow-insecure',
    ],
    { detached: true, stdio: 'ignore' },
  );
  child.unref();
  writeFileSync(mailpitPid, String(child.pid));
  for (let i = 0; i < 50 && !(await portOpen(MAIL_SMTP_PORT)); i++) {
    await new Promise((done) => setTimeout(done, 200));
  }
}

function stopMailpit(): void {
  if (!existsSync(mailpitPid)) return;
  try {
    process.kill(Number(readFileSync(mailpitPid, 'utf8')));
  } catch {
    // Already stopped.
  }
  rmSync(mailpitPid, { force: true });
}

async function up(): Promise<void> {
  loadLocalEnv();
  mkdirSync(localDir, { recursive: true });
  if (!existsSync(pgProgram('pg_ctl'))) {
    if (process.platform !== 'win32') throw new Error(`PostgreSQL 18 not found in ${pgBinDir()}`);
    await installWindowsBinaries();
  }
  const superuserPassword = need('POSTGRES_PASSWORD');
  if (!existsSync(dataDir)) {
    const pwFile = join(localDir, 'initdb.pw');
    writeFileSync(pwFile, superuserPassword, { mode: 0o600 });
    try {
      run(pgProgram('initdb'), [
        '-D',
        dataDir,
        '-U',
        'postgres',
        `--pwfile=${pwFile}`,
        '-A',
        'scram-sha-256',
        '-E',
        'UTF8',
        '--no-locale',
      ]);
    } finally {
      rmSync(pwFile, { force: true });
    }
  }
  const running =
    run(pgProgram('pg_ctl'), ['-D', dataDir, 'status'], { allowFail: true, quiet: true }) === 0;
  if (!running) {
    writeSettings();
    const started = run(
      pgProgram('pg_ctl'),
      ['-D', dataDir, '-l', logFile, '-w', '-t', '60', 'start'],
      { allowFail: true, quiet: true },
    );
    if (started !== 0) {
      // The server log holds no secrets; its end says why the start failed.
      const tail = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').slice(-15) : [];
      throw new Error(`PostgreSQL did not start. Last lines of ${logFile}:\n${tail.join('\n')}`);
    }
  }
  await ensureCluster(
    `postgres://postgres:${encodeURIComponent(superuserPassword)}@127.0.0.1:${PORT}/postgres`,
    {
      owner: need('PRAXIS_OWNER_PASSWORD'),
      app: need('PRAXIS_APP_PASSWORD'),
      platform: need('PRAXIS_PLATFORM_PASSWORD'),
    },
    ['praxis', 'praxis_test'],
  );
  await startMailpit();
  await installTypst();
  console.log(`PostgreSQL 18 is running on 127.0.0.1:${PORT}.`);
  console.log(
    `Mailpit catches email on 127.0.0.1:${MAIL_SMTP_PORT}; read it at http://127.0.0.1:${MAIL_WEB_PORT}.`,
  );
  console.log('Stop both with `pnpm stack:down`.');
}

function down(): void {
  stopMailpit();
  if (!existsSync(dataDir)) return console.log('No local database.');
  const running =
    run(pgProgram('pg_ctl'), ['-D', dataDir, 'status'], { allowFail: true, quiet: true }) === 0;
  if (running) run(pgProgram('pg_ctl'), ['-D', dataDir, '-m', 'fast', '-w', 'stop']);
}

const command = process.argv[2];
if (command === 'up') await up();
else if (command === 'down') down();
else throw new Error('Usage: node scripts/stack.ts up|down');
