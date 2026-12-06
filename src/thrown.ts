// What code outside Daemonix threw, or reported as an error. That can be any value, and
// reading the value can throw again, so nothing in this file throws.

import { inspect } from 'node:util';
import { z } from 'zod';
import type { Unchecked } from './parse';

const NOT_SHOWN = 'a value was thrown that cannot be shown';

// The parts of an Error that are logged. A message that is not text is shown the way
// Node.js prints the value. A stack trace that is not text is left out.
const errorSchema = z.object({
  message: z.string().catch(({ value }) => inspect(value)),
  stack: z.string().optional().catch(undefined),
});

/** What to log about a thrown value: a message, and the stack trace when there is one. */
export type Thrown = z.infer<typeof errorSchema>;

// Throws when the value cannot be read or printed.
function read(thrown: Unchecked): Thrown {
  if (thrown instanceof Error) {
    return errorSchema.parse(thrown);
  }
  return {
    message: `a value that is not an Error was thrown: ${inspect(thrown)}`,
  };
}

/** The message and the stack trace of a thrown value. Never throws. */
export function describeThrown(thrown: Unchecked): Thrown {
  try {
    return read(thrown);
  } catch {
    return { message: NOT_SHOWN };
  }
}

/**
 * The thrown value itself when it is an Error, and otherwise an Error that shows the value.
 * Never throws.
 */
export function asError(thrown: Unchecked): Error {
  try {
    return thrown instanceof Error
      ? thrown
      : new Error(describeThrown(thrown).message);
  } catch {
    return new Error(NOT_SHOWN);
  }
}
