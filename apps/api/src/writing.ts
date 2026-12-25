// "Improve my method" behind one function (ADR-0007), so the provider can change in one place.
// Only the method text is sent, with emails and phone numbers taken out first; never a name,
// URN or college.
import Anthropic, { APIError } from '@anthropic-ai/sdk';

export interface Improved {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

/** Rewrites a method for grammar and clarity. Throws Unavailable when it cannot. */
export interface WritingProvider {
  readonly model: string;
  improve(text: string): Promise<Improved>;
}

/** The provider could not help (refused, failed, misconfigured): the screen says AI is unavailable. */
export class Unavailable extends Error {}

export const MODEL = 'claude-haiku-5-5';
// Claude Haiku 5.5 list price, per token, in US dollars (ADR-0007, 3 Dec 2026), and the rupee rate
// the budget uses.
const DOLLARS_PER_INPUT_TOKEN = 0.1 / 1_000_000;
const DOLLARS_PER_OUTPUT_TOKEN = 0.5 / 1_000_000;
const RUPEES_PER_DOLLAR = 95;

export function costPaise(inputTokens: number, outputTokens: number): number {
  const dollars = inputTokens * DOLLARS_PER_INPUT_TOKEN + outputTokens * DOLLARS_PER_OUTPUT_TOKEN;
  return Math.round(dollars * RUPEES_PER_DOLLAR * 100 * 10_000) / 10_000;
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// Ten or more digits with spaces, dots, dashes or brackets between: phone numbers, Indian or not.
const PHONE = /\+?\d(?:[\s().-]*\d){9,}/g;

const escape = (word: string) => word.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Text with what identifies someone swapped for placeholders, and how to put it back. */
export interface Stripped {
  text: string;
  /** The answer with each placeholder back as the student wrote it. */
  restore: (answer: string) => string;
}

const PLACEHOLDER = /\[\[P(\d{1,3})\]\]/g;

/**
 * Takes out what could identify someone before any text leaves the server (ADR-0007): emails,
 * phone numbers, and the words given (the student's name and each part of it, their URN, the
 * college's names and host), in any case, as whole words. Each becomes a numbered placeholder,
 * [[P1]], the same one for the same text, and the answer gets the student's own words back. So
 * nothing personal is sent, and a name that is also a cooking word ("Basil") is not lost.
 */
export function stripPersonal(text: string, known: readonly string[] = []): Stripped {
  const originals: string[] = [];
  const placeholder = (found: string) => {
    let at = originals.indexOf(found);
    if (at < 0) at = originals.push(found) - 1;
    return `[[P${at + 1}]]`;
  };
  let out = text.replaceAll(EMAIL, placeholder).replaceAll(PHONE, placeholder);
  // Longest first, so a full name goes before its parts. Short words ("al", "of") stay.
  // A word shaped like a placeholder ("P12") would match inside one, so it is left alone.
  // Only words the text holds, by a plain case-insensitive look first: a college's names are a few
  // thousand words, and a pattern for each would hold the server for a second (review).
  const lower = out.toLowerCase();
  const words = [
    ...new Set(known.map((w) => w.trim()).filter((w) => w.length >= 3 && !/^P\d+$/i.test(w))),
  ]
    // A word with letters beyond plain ASCII keeps its pattern: its case may fold in ways a plain
    // look misses.
    .filter((w) => lower.includes(w.toLowerCase()) || /[^\x20-\x7E]/.test(w))
    .toSorted((a, b) => b.length - a.length);
  for (const word of words)
    out = out.replaceAll(
      // Not a ReDoS risk: every special character in the word is escaped, so the pattern is a
      // literal between two fixed one-character checks and matches in linear time. The words
      // come from our own database (a name of at most 200 characters, a URN, the college's names).
      // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
      new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}(?![\\p{L}\\p{N}])`, 'giu'),
      placeholder,
    );
  return {
    text: out,
    restore: (answer) =>
      answer.replaceAll(PLACEHOLDER, (all, n: string) => originals[Number(n) - 1] ?? all),
  };
}

const SYSTEM = `You improve a hotel-management student's write-up of a cooking method in a lab journal.
Fix spelling, grammar and clarity, and use clear numbered steps if the text is a list of steps.
Keep every ingredient, quantity, unit, temperature and time exactly as written. Do not add steps,
facts or advice. Keep the student's meaning. Words replaced for privacy appear as [[P1]], [[P2]]
and so on: keep each exactly as written, where it belongs. Reply with only the improved method,
nothing else.`;

/** The real provider: Claude Haiku 5.5 through the official SDK, at low effort. */
export function anthropicProvider(apiKey: string): WritingProvider {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 30_000 });
  return {
    model: MODEL,
    async improve(text) {
      try {
        const response = await client.messages.create({
          model: MODEL,
          max_tokens: 4000,
          output_config: { effort: 'low' },
          system: SYSTEM,
          messages: [{ role: 'user', content: text }],
        });
        if (response.stop_reason === 'refusal') throw new Unavailable('refused');
        // Cut off at the length limit: half a method must never replace the student's.
        if (response.stop_reason === 'max_tokens') throw new Unavailable('cut off');
        const out = response.content
          .flatMap((block) => (block.type === 'text' ? [block.text] : []))
          .join('')
          .trim();
        if (!out) throw new Unavailable('empty');
        return {
          text: out,
          inputTokens: response.usage.input_tokens,
          outputTokens: response.usage.output_tokens,
        };
      } catch (error) {
        if (error instanceof Unavailable) throw error;
        // Rate limits, outages, a bad key: the student sees "AI unavailable"; the cause is logged.
        if (error instanceof APIError) throw new Unavailable(`provider ${error.status}`);
        throw error;
      }
    },
  };
}
