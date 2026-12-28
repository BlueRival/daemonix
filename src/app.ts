// The app Daemonix runs: what it must look like, and how its methods are called.

import { ContractError, show } from './contract';
import { invoke, watch } from './outside';
import { isFunction, isObject, type Unchecked } from './validate';

/**
 * A method of the app: init or dinit. It either returns a promise that resolves with no
 * value, or calls the Node.js style callback it is given: with no argument or null for
 * success, and with an Error for failure.
 */
export type AppMethod = (
  done: (error?: Error | null) => void,
) => Promise<void> | void;

/** The app Daemonix runs. init() starts it in a worker process, dinit() stops it. */
export interface App {
  init: AppMethod;
  dinit: AppMethod;
}

/** The name of a method of the app. */
export type MethodName = keyof App;

// The caller's own instance is kept as it is, so its methods keep their state. Only that
// both methods are there can be checked.
function isApp(value: Unchecked): value is App {
  return (
    isObject(value) && isFunction(value['init']) && isFunction(value['dinit'])
  );
}

/** The app, checked. Throws when it is not an instance with init and dinit. */
export function parseApp(input: Unchecked): App {
  if (isApp(input)) {
    return input;
  }
  throw new Error(
    'daemonix requires an App instance:\n  expected an object with the methods init and dinit',
  );
}

/** Takes what a method of the app does outside its outcome. */
export interface Faults {
  /** The method broke the contract. */
  readonly broken: (error: ContractError) => void;
  /**
   * The method threw at a point where no outcome can take the exception. `where` says where
   * that was.
   */
  readonly uncaught: (thrown: Unchecked, where: string) => void;
}

// How the promise of a call ends.
interface Outcome {
  readonly succeed: () => void;
  readonly fail: (error: Error) => void;
}

const DONE_TAKES =
  'done takes no argument or null for success, or an Error for failure.';
const ONCE = 'A method reports its outcome once.';
const ONE_WAY =
  'A method reports its outcome one way: it calls done, or it returns a Promise.';
const RETURNS =
  'A method returns nothing and calls done, or it returns a Promise.';
const RESOLVES = 'The promise of a method resolves with no value.';
const FAILS = 'A method fails with an Error.';

/**
 * One call of a method of the app, and every way the method can report.
 *
 * The contract: a method reports its outcome once, and one way. It calls done, with no
 * argument or null for success and with an Error for failure. Or it returns a Promise, that
 * resolves with no value for success and is rejected with an Error for failure. An Error it
 * throws before it has reported is a failure too. Anything else breaks the contract.
 *
 * Nothing the method does is trusted: each value is checked, and each of the ways to report
 * can come at any time, more than once, or never. A second report is a broken contract,
 * whichever way it comes: a second call of done, or a promise that reports again.
 */
class Call {
  readonly #name: MethodName;
  readonly #faults: Faults;
  readonly #outcome: Outcome;
  #calledDone = false;
  #returnedPromise = false;

  constructor(name: MethodName, faults: Faults, outcome: Outcome) {
    this.#name = name;
    this.#faults = faults;
    this.#outcome = outcome;
  }

  run(method: AppMethod): void {
    const gave = invoke(method, this.#done);
    if (gave.threw) {
      this.#threw(gave.value);
    } else {
      this.#returned(gave.value);
    }
  }

  // The callback the method is given. The ContractError is created inside this call, so its
  // stack trace leads to the line of the app that called done.
  readonly #done = (reported?: Unchecked): void => {
    if (this.#returnedPromise) {
      this.#broke(`returned a promise and also called done. ${ONE_WAY}`);
      return;
    }
    if (this.#calledDone) {
      this.#broke(`called done more than once. ${ONCE}`);
      return;
    }
    this.#calledDone = true;
    if (reported === undefined || reported === null) {
      this.#outcome.succeed();
      return;
    }
    if (reported instanceof Error) {
      this.#outcome.fail(reported);
      return;
    }
    this.#broke(`called done with ${show(reported)}. ${DONE_TAKES}`);
  };

  #returned(value: Unchecked): void {
    if (value === undefined) {
      // Nothing was returned: the method reports through done.
      return;
    }
    if (!(value instanceof Promise)) {
      this.#broke(`returned ${show(value)}. ${RETURNS}`);
      return;
    }
    if (this.#calledDone) {
      this.#broke(`returned a promise and also called done. ${ONE_WAY}`);
    }
    this.#returnedPromise = true;
    watch(value, {
      resolved: this.#resolved,
      rejected: this.#rejected,
      again: this.#reportedAgain,
    });
  }

  readonly #resolved = (value: Unchecked): void => {
    if (value === undefined) {
      this.#outcome.succeed();
      return;
    }
    this.#broke(
      `returned a promise that resolved with ${show(value)}. ${RESOLVES}`,
    );
  };

  readonly #rejected = (reason: Unchecked): void => {
    if (reason instanceof Error) {
      this.#outcome.fail(reason);
      return;
    }
    this.#broke(
      `returned a promise that was rejected with ${show(reason)}. ${FAILS}`,
    );
  };

  readonly #reportedAgain = (): void => {
    this.#broke(
      `returned a promise that reported its outcome more than once. ${ONCE}`,
    );
  };

  #threw(thrown: Unchecked): void {
    if (this.#calledDone) {
      // The outcome is already reported, so no outcome can take this exception.
      this.#faults.uncaught(
        thrown,
        `in app.${this.#name}() after it called done`,
      );
      return;
    }
    if (thrown instanceof Error) {
      this.#outcome.fail(thrown);
      return;
    }
    this.#broke(`threw ${show(thrown)}. ${FAILS}`);
  }

  #broke(how: string): void {
    this.#faults.broken(new ContractError(`app.${this.#name}() ${how}`));
  }
}

/**
 * Calls a method of the app and waits for its outcome. The promise resolves when the method
 * reports success, and is rejected with the Error the method fails with.
 *
 * A method that breaks the contract is handed to `faults`, which ends the process. No
 * outcome follows from a broken contract.
 */
export async function callApp(
  name: MethodName,
  method: AppMethod,
  faults: Faults,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const outcome: Outcome = {
      succeed: () => {
        resolve();
      },
      fail: reject,
    };
    new Call(name, faults, outcome).run(method);
  });
}
