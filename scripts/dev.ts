// `pnpm dev`: the API and the worker (both restart on change) and the web app with hot reload.
// Open http://demo.localhost:5173 or http://demo-b.localhost:5173. Ctrl+C stops both.
import { spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { loadLocalEnv, repo } from './local.ts';

loadLocalEnv();
const require = createRequire(join(repo, 'apps', 'web', 'package.json'));
const viteBin = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');

const children: ChildProcess[] = [
  // Restarts only on changes to our own code, not on node_modules.
  spawn(
    process.execPath,
    [
      ...['apps/api', 'packages'].flatMap((dir) => ['--watch-path', join(repo, dir)]),
      join(repo, 'apps', 'api', 'src', 'server.ts'),
    ],
    { stdio: 'inherit', env: { ...process.env, PORT: '3000' } },
  ),
  spawn(process.execPath, [viteBin], { stdio: 'inherit', cwd: join(repo, 'apps', 'web') }),
  // The worker sends the email; links in it point at the Vite port.
  spawn(
    process.execPath,
    [
      ...['apps/worker', 'packages'].flatMap((dir) => ['--watch-path', join(repo, dir)]),
      join(repo, 'apps', 'worker', 'src', 'main.ts'),
    ],
    { stdio: 'inherit', env: { ...process.env, APP_PUBLIC_PORT: '5173' } },
  ),
];

const stop = () => {
  for (const child of children) child.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of children) child.on('exit', (code) => code && stop());
