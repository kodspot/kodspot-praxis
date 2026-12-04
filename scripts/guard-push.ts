// Git pre-push guard: refuses any push that updates main.
// Git writes one line per pushed ref to stdin: <local ref> <local sha> <remote ref> <remote sha>
import { readFileSync } from 'node:fs';

export function pushesToMain(stdin: string): boolean {
  return stdin.split('\n').some((line) => line.split(' ')[2] === 'refs/heads/main');
}

if (import.meta.main && pushesToMain(readFileSync(0, 'utf8'))) {
  console.error(
    'Refused: main changes only through a merged pull request, after CI and the reviewer pass.',
  );
  process.exit(1);
}
