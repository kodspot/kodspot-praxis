// What changed between two versions of a text, word by word: for showing a student what "Improve
// my method" changed before they choose a version (J5.2).

export interface Piece {
  text: string;
  changed: boolean;
}

// Each word keeps the spaces after it, so the pieces join back into the exact text.
const words = (text: string) => text.match(/\S+\s*/g) ?? [];

/**
 * Both texts in pieces: in `before`, the words the other version dropped are marked; in `after`,
 * the words it added. Words compare without their spacing. Longest common subsequence, so a
 * method of 4,000 characters (about 700 words) takes well under a megabyte and a few milliseconds.
 */
export function wordDiff(before: string, after: string): { before: Piece[]; after: Piece[] } {
  const a = words(before);
  const b = words(after);
  const same = (i: number, j: number) => a[i]?.trim() === b[j]?.trim();
  // lengths[i][j]: the common words of a[i..] and b[j..], in one flat array.
  const width = b.length + 1;
  const lengths = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lengths[i * width + j] = same(i, j)
        ? (lengths[(i + 1) * width + j + 1] ?? 0) + 1
        : Math.max(lengths[(i + 1) * width + j] ?? 0, lengths[i * width + j + 1] ?? 0);
  const left: Piece[] = [];
  const right: Piece[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(i, j)) {
      left.push({ text: a[i] ?? '', changed: false });
      right.push({ text: b[j] ?? '', changed: false });
      i++;
      j++;
    } else if (
      j < b.length &&
      (i >= a.length || (lengths[i * width + j + 1] ?? 0) >= (lengths[(i + 1) * width + j] ?? 0))
    ) {
      right.push({ text: b[j] ?? '', changed: true });
      j++;
    } else {
      left.push({ text: a[i] ?? '', changed: true });
      i++;
    }
  }
  return { before: merge(left), after: merge(right) };
}

/** Neighbouring pieces of the same kind as one, so the screen has few elements. */
function merge(pieces: Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const piece of pieces) {
    const last = out.at(-1);
    if (last && last.changed === piece.changed) last.text += piece.text;
    else out.push({ ...piece });
  }
  return out;
}
