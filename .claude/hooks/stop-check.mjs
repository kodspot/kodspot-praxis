// Stop hook: type-check and lint before Claude stops. Does nothing until package.json exists.
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root =
  process.env.CLAUDE_PROJECT_DIR ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const pkgPath = join(root, 'package.json');
if (!existsSync(pkgPath)) process.exit(0);

let input = {};
try {
  input = JSON.parse(readFileSync(0, 'utf8') || '{}');
} catch {
  // no stdin payload: treat as a first stop
}

const scripts = JSON.parse(readFileSync(pkgPath, 'utf8')).scripts ?? {};
const failures = [];
for (const name of ['typecheck', 'lint']) {
  if (!scripts[name]) continue;
  // The names are the two constants above. On Windows pnpm is a .cmd shim, which needs a shell.
  // nosemgrep: javascript.lang.security.audit.spawn-shell-true.spawn-shell-true
  const run = spawnSync(`pnpm -s ${name}`, { cwd: root, encoding: 'utf8', shell: true });
  if (run.status !== 0) {
    failures.push(`pnpm ${name} failed:\n${`${run.stdout ?? ''}${run.stderr ?? ''}`.slice(-4000)}`);
  }
}
if (failures.length === 0) process.exit(0);

// shortcut: blocks only the first stop, so a check that cannot pass does not loop forever
if (input.stop_hook_active) {
  console.log(
    JSON.stringify({
      systemMessage: 'Type-check or lint is still failing. Run pnpm typecheck and pnpm lint.',
    }),
  );
  process.exit(0);
}
console.error(failures.join('\n\n'));
process.exit(2); // exit code 2 blocks the stop and shows stderr to Claude
