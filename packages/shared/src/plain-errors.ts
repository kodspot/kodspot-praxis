// Plain words for every check that has no message of its own. Zod's own English ("Too small:
// expected string to have >=1 characters") reached the forms on screen (Kishan, 15 Dec 2026). A
// message written on a schema still wins over these.
import { z } from 'zod';

type Issue = Parameters<NonNullable<z.core.$ZodConfig['customError']>>[0];

const n = (value: unknown) => (typeof value === 'bigint' ? Number(value) : Number(value));

export function plainMessage(issue: Issue): string | undefined {
  switch (issue.code) {
    case 'invalid_type':
      if (issue.input === undefined || issue.input === null || issue.input === '')
        return 'Required.';
      return issue.expected === 'number' || issue.expected === 'int'
        ? 'Enter a number.'
        : 'This is not valid.';
    case 'too_small': {
      const min = n(issue.minimum);
      if (issue.origin === 'string')
        return min <= 1 ? 'Required.' : `Use at least ${min} characters.`;
      if (issue.origin === 'array' || issue.origin === 'set')
        return min <= 1 ? 'Add at least one.' : `Add at least ${min}.`;
      if (issue.origin === 'date') return 'This date is too early.';
      return issue.inclusive === false ? `Must be more than ${min}.` : `Must be ${min} or more.`;
    }
    case 'too_big': {
      const max = n(issue.maximum);
      if (issue.origin === 'string') return `Use at most ${max} characters.`;
      if (issue.origin === 'array' || issue.origin === 'set') return `At most ${max}.`;
      if (issue.origin === 'date') return 'This date is too late.';
      return issue.inclusive === false ? `Must be less than ${max}.` : `Must be ${max} or less.`;
    }
    case 'invalid_format':
      if (issue.input === '') return 'Required.';
      if (issue.format === 'email') return 'Enter a valid email address.';
      if (issue.format === 'date') return 'Enter a date.';
      if (issue.format === 'time') return 'Enter a time.';
      if (issue.format === 'uuid') return 'Choose one from the list.';
      return 'This is not in the right format.';
    case 'invalid_value':
      return 'Choose one of the options.';
    case 'not_multiple_of':
      return `Use steps of ${n(issue.divisor)}.`;
    default:
      return undefined;
  }
}

z.config({ customError: plainMessage });
