// The callback a caller gives to run(), stop() or waitForShutdown(): what it must be, and how
// it is called. The callback is code from outside Daemonix, so nothing it does is trusted.

import { ContractError, show } from './contract';
import { callTrapped } from './outside';
import { asError } from './thrown';
import type { ProcessTypeValues } from './types';
import { isFunction, type Unchecked } from './validate';

/**
 * The callback of stop() and of waitForShutdown(). It is given null when the method
 * succeeded, and the Error when it failed.
 */
export type DoneCallback = (error: Error | null) => void;

/** The callback of run(). On success it is also given the kind of process this one is. */
export type RunCallback = (
  error: Error | null,
  type?: ProcessTypeValues,
) => void;

/** The name of a method that takes a callback. */
export type MethodWithCallback = 'run' | 'stop' | 'waitForShutdown';

/**
 * Throws a ContractError when a method was given something that is neither a callback
 * function nor nothing. Daemonix does not guess what the caller meant, and it has not
 * started anything when this throws.
 */
export function requireCallback(
  method: MethodWithCallback,
  given: Unchecked,
): void {
  if (given === undefined || isFunction(given)) {
    return;
  }
  throw new ContractError(
    `${method}() was called with ${show(given)}. ` +
      `${method}() takes a callback function, or no argument.`,
  );
}

/** A callback as Daemonix calls it: with null and the value, or with the Error. */
export type Callback<Value> = (error: Error | null, value?: Value) => void;

/**
 * Hands the outcome of a promise to a callback, once. Code outside Daemonix may fail with a
 * value that is not an Error; the callback is promised an Error, so it gets one that shows
 * the value.
 *
 * Nothing waits for the callback, so nothing can take what it throws, or what a promise it
 * returns is rejected with. That is handed to `failed`.
 *
 * @param failed Must not throw.
 */
export function report<Value>(
  outcome: Promise<Value>,
  done: Callback<Value>,
  failed: (thrown: Unchecked) => void,
): void {
  outcome.then(
    value => {
      callTrapped(failed, done, null, value);
    },
    caught => {
      callTrapped(failed, done, asError(caught));
    },
  );
}
