// The callback a caller gives to run(), stop() or waitForShutdown(): what it must be, and how
// it is called. The callback is code from outside Daemonix, so nothing it does is trusted.

import { z } from 'zod';
import { PROCESS_TYPES } from './constants';
import { ContractError, show } from './contract';
import { callTrapped } from './outside';
import type { Unchecked } from './parse';
import { asError } from './thrown';

// What a callback is given first: null when the method succeeded, the Error when it failed.
const failureSchema = z.union([z.instanceof(Error), z.null()]);

const doneCallbackSchema = z.function({
  input: [failureSchema],
  output: z.void(),
});

// On success run() also reports the kind of process this one is.
const runCallbackSchema = z.function({
  input: [failureSchema, z.enum(PROCESS_TYPES).optional()],
  output: z.void(),
});

/** The callback of stop() and of waitForShutdown(). */
export type DoneCallback = z.infer<typeof doneCallbackSchema>;

/** The callback of run(). */
export type RunCallback = z.infer<typeof runCallbackSchema>;

// What each method takes: a callback, or no argument. Of a callback, a schema can check
// only that it is a function.
const takes = {
  run: runCallbackSchema.optional(),
  stop: doneCallbackSchema.optional(),
  waitForShutdown: doneCallbackSchema.optional(),
};

/** The name of a method that takes a callback. */
export type MethodWithCallback = keyof typeof takes;

/**
 * Throws a ContractError when a method was given something that is neither a callback
 * function nor nothing. Daemonix does not guess what the caller meant, and it has not
 * started anything when this throws.
 */
export function requireCallback(
  method: MethodWithCallback,
  given: Unchecked,
): void {
  if (takes[method].safeParse(given).success) {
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
