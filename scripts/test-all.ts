// `pnpm test:all`: every test layer in order, then one summary (TEST_PLAN.md section 2).
// Needs the local stack (`pnpm stack:up`). Keeps going after a failure so one run shows all of them.
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const LAYERS = [
  ['Type-check', 'typecheck'],
  ['Lint', 'lint'],
  ['Format', 'format:check'],
  ['Unit', 'test'],
  ['Integration', 'test:int'],
  ['Browser', 'e2e'],
] as const;

// pnpm sets npm_execpath to itself: a native program, or a JavaScript file run by Node.
const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error('Run this through pnpm: pnpm test:all');
const viaNode = /\.[cm]?js$/.test(pnpm);

const results: { layer: string; ok: boolean; seconds: string }[] = [];
for (const [layer, script] of LAYERS) {
  console.log(`\n=== ${layer} (pnpm ${script}) ===`);
  const started = performance.now();
  const run = spawnSync(
    viaNode ? process.execPath : pnpm,
    [...(viaNode ? [pnpm] : []), 'run', script],
    {
      stdio: 'inherit',
    },
  );
  results.push({
    layer,
    ok: run.status === 0,
    seconds: ((performance.now() - started) / 1000).toFixed(1),
  });
}

console.log('\n=== Summary ===');
for (const r of results)
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.layer.padEnd(12)} ${r.seconds.padStart(6)} s`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
