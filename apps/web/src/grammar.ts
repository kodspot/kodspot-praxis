// Spelling and grammar suggestions on the phone (J5.2, ADR-0007): Harper, in WebAssembly, in a
// worker. Loaded only when the student asks, because its file is large (about 8 MB compressed);
// the service worker keeps it after that, so it also works offline. Text never leaves the phone.
import type { Linter, Suggestion as HarperSuggestion } from 'harper.js';

export interface Suggestion {
  start: number;
  end: number;
  message: string;
  /** What the problem text would become, best first. Empty to remove it. */
  replacements: string[];
}

let linter: Promise<Linter> | undefined;

async function load(): Promise<Linter> {
  const [{ WorkerLinter }, { binary }] = await Promise.all([
    import('harper.js'),
    import('harper.js/binary'),
  ]);
  const created = new WorkerLinter({ binary });
  await created.setup();
  return created;
}

// Harper's suggestion kinds: replace the text, remove it, or insert after it.
const REMOVE = 1;
const INSERT_AFTER = 2;

function replacement(suggestion: HarperSuggestion, original: string): string {
  const kind: number = suggestion.kind();
  if (kind === REMOVE) return '';
  if (kind === INSERT_AFTER) return original + suggestion.get_replacement_text();
  return suggestion.get_replacement_text();
}

export async function check(text: string): Promise<Suggestion[]> {
  linter ??= load().catch((error: unknown) => {
    linter = undefined; // a failed download is tried again next time
    throw error;
  });
  const lints = await (await linter).lint(text);
  return lints.map((lint) => {
    const span = lint.span();
    const original = text.slice(span.start, span.end);
    return {
      start: span.start,
      end: span.end,
      message: lint.message(),
      replacements: lint
        .suggestions()
        .slice(0, 3)
        .map((s) => replacement(s, original)),
    };
  });
}
