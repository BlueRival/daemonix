// Code from outside Daemonix: the app, the log function, and the callbacks its methods are
// given. Daemonix trusts nothing that code does. It can throw any value, return any value,
// and return a promise that does not behave as one. Everything here turns that into one
// outcome, handed on once.

import type { Unchecked } from './validate';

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

/** Takes what a promise from outside reports. */
export interface Reports {
  readonly resolved: (value: Unchecked) => void;
  readonly rejected: (reason: Unchecked) => void;
  /** The promise reported again, after its outcome. */
  readonly again: () => void;
}

type Report = (value: Unchecked) => void;

// Reading the then method of a promise, and calling it, are both code from outside.
function callThen(
  promise: Promise<Unchecked>,
  resolved: Report,
  rejected: Report,
): void {
  promise.then(resolved, rejected);
}

/**
 * Hands what a promise from outside reports to `reports`: its outcome once, and each report
 * after that as `again`.
 *
 * A promise of Node.js reports once, and later. A promise whose then method was replaced
 * can report any number of times, report while it is called, or throw. What the then method
 * throws, and what reading it throws, counts as one more report of a failure.
 */
export function watch(promise: Promise<Unchecked>, reports: Reports): void {
  let reported = false;
  const once =
    (report: Report): Report =>
    value => {
      if (reported) {
        reports.again();
        return;
      }
      reported = true;
      report(value);
    };
  const rejected = once(reports.rejected);
  const gave = invoke(callThen, promise, once(reports.resolved), rejected);
  if (gave.threw) {
    rejected(gave.value);
  }
}
