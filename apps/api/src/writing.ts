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

/** Takes out what could identify someone before any text leaves the server. */
export function stripPersonal(text: string): string {
  return text.replaceAll(EMAIL, '[email]').replaceAll(PHONE, '[phone]');
}

const SYSTEM = `You improve a hotel-management student's write-up of a cooking method in a lab journal.
Fix spelling, grammar and clarity, and use clear numbered steps if the text is a list of steps.
Keep every ingredient, quantity, unit, temperature and time exactly as written. Do not add steps,
facts or advice. Keep the student's meaning. Reply with only the improved method, nothing else.`;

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
