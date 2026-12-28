// The contract between Daemonix and the code it is given: the app, and every function a
// caller passes in. Daemonix holds that code to the contract exactly. A value of the wrong
// type is not made to fit: it is a fault in the code that passed it, and the sooner that
// fault is seen, the cheaper it is to fix. So Daemonix says what it got and what the
// contract takes, and the process ends with an error code.

import { inspect } from 'node:util';
import type { Unchecked } from './validate';

const NOT_SHOWN = 'a value that cannot be shown';

/**
 * The code Daemonix was given broke the contract. The message says what the code did, and
 * what the contract takes.
 */
export class ContractError extends Error {
  static {
    // On the prototype, so the first line of the stack trace has it too: that line is made
    // while the Error is created, before a field of the new object could be set.
    this.prototype.name = 'ContractError';
  }

  /** @param broken What the code did, and what the contract takes. */
  constructor(broken: string) {
    super(`daemonix contract broken: ${broken}`);
  }
}

/** A value the way Node.js prints it. Printing a value can throw, so this does not. */
export function show(value: Unchecked): string {
  try {
    return inspect(value);
  } catch {
    return NOT_SHOWN;
  }
}
