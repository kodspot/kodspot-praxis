// Local PostgreSQL 18 without Docker. `pnpm stack:up` starts it, `pnpm stack:down` stops it.
// On Windows it uses EDB's portable binaries, downloaded once into .local/ (no install, no admin).
// On Linux (CI) it uses the PGDG packages, or PG_BIN.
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
import { join } from 'node:path';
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

async function installWindowsBinaries(): Promise<void> {
  const zip = join(localDir, 'postgresql-18.7-1-windows-x64-binaries.zip');
  if (!existsSync(zip)) {
    console.log('Downloading PostgreSQL 18.7 portable binaries (about 390 MB, once)...');
    const response = await fetch(ZIP_URL);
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
      createWriteStream(`${zip}.part`),
    );
    if (hash.digest('hex') !== ZIP_SHA256) {
      rmSync(`${zip}.part`);
      throw new Error('The downloaded file does not match the pinned SHA-256. Not installed.');
    }
    // Rename only after the hash matched, so a half or wrong download is never used.
    await import('node:fs/promises').then((fs) => fs.rename(`${zip}.part`, zip));
  }
  const target = join(localDir, 'pg18');
  mkdirSync(target, { recursive: true });
  // Windows' own tar reads zip files. Only the server, its libraries and share data are needed.
  const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  run(tar, ['-xf', zip, '-C', target, 'pgsql/bin', 'pgsql/lib', 'pgsql/share']);
  rmSync(zip);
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
  console.log(`PostgreSQL 18 is running on 127.0.0.1:${PORT}. Stop it with \`pnpm stack:down\`.`);
}

function down(): void {
  if (!existsSync(dataDir)) return console.log('No local database.');
  const running =
    run(pgProgram('pg_ctl'), ['-D', dataDir, 'status'], { allowFail: true, quiet: true }) === 0;
  if (running) run(pgProgram('pg_ctl'), ['-D', dataDir, '-m', 'fast', '-w', 'stop']);
}

const command = process.argv[2];
if (command === 'up') await up();
else if (command === 'down') down();
else throw new Error('Usage: node scripts/stack.ts up|down');
