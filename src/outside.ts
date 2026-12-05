// Code from outside Daemonix: the app, the log function, and the callbacks its methods are
// given. Daemonix trusts nothing that code does. It can throw any value, return any value,
// and return a promise that does not behave as one. Everything here turns that into one
// outcome, handed on once.

import type { Unchecked } from './parse';

/** What a call of code from outside gave: the value it returned, or the value it threw. */
export interface Gave {
  readonly threw: boolean;
  readonly value: Unchecked;
}

/**
 * Calls code from outside with the given arguments, and never throws. Only that call is
 * inside the try, so nothing but what the code throws is taken for it.
 */
export function invoke<Given extends readonly Unchecked[]>(
  call: (...given: Given) => Unchecked,
  ...given: Given
): Gave {
  try {
    return { threw: false, value: call(...given) };
  } catch (thrown) {
    return { threw: true, value: thrown };
  }
}

/**
 * Waits for a value from outside, which may be a promise, through a promise of Daemonix's
 * own. The `then` of a promise from outside can be anything: it can report more than once,
 * report while it is called, or throw. The promise made here takes the first outcome only,
 * and hands it on after the call of `follow` has returned.
 */
export async function follow(value: Unchecked): Promise<Unchecked> {
  return await new Promise<Unchecked>(resolve => {
    resolve(value);
  });
}

/**
 * Calls code from outside, with the given arguments, whose outcome Daemonix does not wait
 * for, and never throws. What the code throws, or what a promise it returns is rejected
 * with, is handed to `failed`, once. A rejection with no handler is an uncaught exception in
 * Node.js; here it always has one.
 *
 * @param failed Must not throw.
 */
export function callTrapped<Given extends readonly Unchecked[]>(
  failed: (thrown: Unchecked) => void,
  call: (...given: Given) => Unchecked,
  ...given: Given
): void {
  const gave = invoke(call, ...given);
  if (gave.threw) {
    failed(gave.value);
    return;
  }
  follow(gave.value).then(undefined, failed);
}
