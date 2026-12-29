import { z } from 'zod';

const TYPES: Record<string, string> = {
  string: 'Must be text.', number: 'Must be a number.', nan: 'Must be a number.', int: 'Must be a whole number.', boolean: 'Must be on or off.',
  array: 'Must be a list.', set: 'Must be a list.', date: 'Must be a date.',
};
const NOT_AS_EXPECTED = 'Not in the form expected.';

/**
 * What a form is told about a value where its schema has no words of its own. The validator's are written for whoever
 * wrote the schema ("Too big: expected string to have <=4000 characters"), and what is said here is read at the field.
 */
function plainIssue(issue: z.core.$ZodRawIssue): string {
  switch (issue.code) {
    case 'invalid_type':
      return issue.input === undefined || issue.input === null ? 'Required.' : TYPES[issue.expected] ?? NOT_AS_EXPECTED;
    case 'invalid_value':
      return 'Choose one of the values offered.';
    // What the first of several forms says: the one a person fills in, before a blank or a null.
    case 'invalid_union':
      return issue.errors?.flat()[0]?.message ?? 'Choose one of the values offered.';
    case 'too_big':
      if (issue.origin === 'string') return `Too long (limit ${issue.maximum} characters).`;
      if (issue.origin === 'array' || issue.origin === 'set') return `At most ${issue.maximum} at a time.`;
      return issue.inclusive ? `Must be at most ${issue.maximum}.` : `Must be less than ${issue.maximum}.`;
    case 'too_small':
      if (issue.origin === 'string') return Number(issue.minimum) > 1 ? `Must be at least ${issue.minimum} characters.` : 'Required.';
      if (issue.origin === 'array' || issue.origin === 'set') return `Choose at least ${Number(issue.minimum) > 1 ? issue.minimum : 'one'}.`;
      return issue.inclusive ? `Must be at least ${issue.minimum}.` : `Must be more than ${issue.minimum}.`;
    case 'unrecognized_keys':
      return `There is no such field: ${issue.keys.join(', ')}.`;
    default:
      return NOT_AS_EXPECTED;
  }
}

z.config({ customError: plainIssue });
