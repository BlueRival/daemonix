// The app Daemonix runs: what it must look like, and how its methods are called.

import { z } from 'zod';
import { ContractError, show } from './contract';
import { parseWith, type Unchecked } from './parse';

// What done takes: no argument or null for success, an Error for failure.
const reportedSchema = z.union([z.instanceof(Error), z.null()]).optional();

// A Node.js style callback.
const doneSchema = z.function({ input: [reportedSchema], output: z.void() });

// What the promise of a method resolves with: no value.
const resolvedSchema = z.void();

// What a method returns: a Promise, or nothing when it calls the callback it is given.
const returnedSchema = z.union([
  z.instanceof(Promise<z.infer<typeof resolvedSchema>>),
  z.void(),
]);

// A method either returns a promise, or calls the callback it is given.
const methodSchema = z.function({
  input: [doneSchema],
  output: returnedSchema,
});

const appMethodsSchema = z.object({ init: methodSchema, dinit: methodSchema });

/** The app Daemonix runs. init() starts it in a worker process, dinit() stops it. */
export type App = z.infer<typeof appMethodsSchema>;

/** A method of the app: init or dinit. */
export type AppMethod = z.infer<typeof methodSchema>;

/** The name of a method of the app. */
export type MethodName = keyof App;

// The caller's own instance is kept as it is, so its methods keep their state. The schema
// only checks that both methods are there.
const appSchema = z.custom<App>(
  value => appMethodsSchema.safeParse(value).success,
  'expected an object with the methods init and dinit',
);

/** The app, checked. Throws when it is not an instance with init and dinit. */
export function parseApp(input: Unchecked): App {
  return parseWith(appSchema, input, 'daemonix requires an App instance');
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

// What calling a method gave: the value it returned, or the value it threw.
interface Gave {
  readonly threw: boolean;
  readonly value: Unchecked;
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
 * can come at any time, more than once, or never.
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
    const gave = this.#invoke(method);
    if (gave.threw) {
      this.#threw(gave.value);
    } else {
      this.#returned(gave.value);
    }
  }

  // Only the call of the method is inside the try, so nothing but what the method throws is
  // taken for it.
  #invoke(method: AppMethod): Gave {
    try {
      return { threw: false, value: method(this.#done) };
    } catch (thrown) {
      return { threw: true, value: thrown };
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
    const parsed = reportedSchema.safeParse(reported);
    if (!parsed.success) {
      this.#broke(`called done with ${show(reported)}. ${DONE_TAKES}`);
      return;
    }
    if (parsed.data instanceof Error) {
      this.#outcome.fail(parsed.data);
      return;
    }
    this.#outcome.succeed();
  };

  #returned(value: Unchecked): void {
    const parsed = returnedSchema.safeParse(value);
    if (!parsed.success) {
      this.#broke(`returned ${show(value)}. ${RETURNS}`);
      return;
    }
    if (!(parsed.data instanceof Promise)) {
      // Nothing was returned: the method reports through done.
      return;
    }
    if (this.#calledDone) {
      this.#broke(`returned a promise and also called done. ${ONE_WAY}`);
    }
    this.#returnedPromise = true;
    this.#follow(parsed.data);
  }

  // Waits for the promise through a promise of Daemonix's own. The `then` of the app's
  // promise can be anything: it can report twice, report during the call, or throw. The
  // promise made here takes the first outcome only, and hands it on after this call has
  // returned. A rejection always has a handler, so it is never an uncaught exception.
  #follow(promise: Promise<void>): void {
    const followed = new Promise<Unchecked>(resolve => {
      resolve(promise);
    });
    followed.then(this.#resolved, this.#rejected);
  }

  readonly #resolved = (value: Unchecked): void => {
    if (resolvedSchema.safeParse(value).success) {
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
