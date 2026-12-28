import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  callApp,
  parseApp,
  type AppMethod,
  type Faults,
  type MethodName,
} from '../../src/app';
import type { Unchecked } from '../../src/validate';
import {
  NOT_AN_ERROR,
  promiseCallbacksHaveRun,
  promiseWithThen,
  type Settle,
  type UntypedMethod,
} from './mocks';

class App {
  async init(): Promise<void> {}
  async dinit(): Promise<void> {}
}

describe('parseApp', () => {
  it('returns the same instance, so its methods keep their own state', () => {
    const app = new App();

    assert.equal(parseApp(app), app);
  });

  it.each([
    ['nothing', undefined],
    ['a class in place of an instance', App],
    ['an object without dinit', { init: (): void => {} }],
    [
      'an object whose init is not a function',
      { init: 1, dinit: (): void => {} },
    ],
  ])('refuses %s', (_name, input) => {
    assert.throws(() => parseApp(input), {
      message: /^daemonix requires an App instance:/,
    });
  });
});

// A method from code written in JavaScript, as Daemonix gets it: only parseApp has seen it.
function untyped(method: UntypedMethod): AppMethod {
  return parseApp({ init: method, dinit: method }).init;
}

interface Uncaught {
  readonly thrown: Unchecked;
  readonly where: string;
}

// What a call of a method did, once every promise callback has run.
interface Seen {
  /** How the promise of callApp ended. Empty while the promise is still open. */
  readonly ended: readonly Unchecked[];
  /** The message of each broken contract that was reported. */
  readonly broken: readonly string[];
  readonly uncaught: readonly Uncaught[];
}

const SUCCEEDED = 'succeeded';

async function call(
  method: UntypedMethod,
  name: MethodName = 'init',
): Promise<Seen> {
  const ended: Unchecked[] = [];
  const broken: string[] = [];
  const uncaught: Uncaught[] = [];
  const faults: Faults = {
    broken: error => {
      broken.push(error.message);
    },
    uncaught: (thrown, where) => {
      uncaught.push({ thrown, where });
    },
  };
  callApp(name, untyped(method), faults).then(
    () => {
      ended.push(SUCCEEDED);
    },
    (caught: Unchecked) => {
      ended.push(caught);
    },
  );
  await promiseCallbacksHaveRun();
  return { ended, broken, uncaught };
}

const NOT_AN_ERROR_SHOWN =
  "{ name: 'NotAnError', message: 'only looks like an Error' }";

const DONE_TAKES =
  'done takes no argument or null for success, or an Error for failure.';
const ONCE = 'A method reports its outcome once.';
const ONE_WAY =
  'A method reports its outcome one way: it calls done, or it returns a Promise.';
const RETURNS =
  'A method returns nothing and calls done, or it returns a Promise.';
const RESOLVES = 'The promise of a method resolves with no value.';
const FAILS = 'A method fails with an Error.';

describe('callApp: a method that keeps the contract', () => {
  it('succeeds when the promise of an async method resolves with no value', async () => {
    const seen = await call(async () => {
      await Promise.resolve();
    });

    assert.deepEqual(seen, { ended: [SUCCEEDED], broken: [], uncaught: [] });
  });

  it.each([
    ['no argument', []],
    ['null', [null]],
    ['undefined', [undefined]],
  ])(
    'succeeds when a callback method calls done with %s',
    async (_what, values) => {
      const seen = await call(done => {
        done(...values);
      });

      assert.deepEqual(seen, { ended: [SUCCEEDED], broken: [], uncaught: [] });
    },
  );

  it('waits for a callback method that calls done later', async () => {
    const seen = await call(done => {
      setImmediate(done);
    });

    assert.deepEqual(seen, { ended: [SUCCEEDED], broken: [], uncaught: [] });
  });

  it('takes arguments after the first as they come', async () => {
    const seen = await call(done => {
      done(null, 'a result nobody asked for');
    });

    assert.deepEqual(seen, { ended: [SUCCEEDED], broken: [], uncaught: [] });
  });

  it('fails with the Error an async method rejects with', async () => {
    const failure = new Error('async failed');

    const seen = await call(async () => {
      await Promise.reject(failure);
    });

    assert.deepEqual(seen, { ended: [failure], broken: [], uncaught: [] });
  });

  it('fails with the Error a callback method passes to done', async () => {
    const failure = new Error('callback failed');

    const seen = await call(done => {
      done(failure);
    });

    assert.deepEqual(seen, { ended: [failure], broken: [], uncaught: [] });
  });

  it('fails with the Error a method throws before it reports', async () => {
    const failure = new Error('thrown');

    const seen = await call(() => {
      throw failure;
    });

    assert.deepEqual(seen, { ended: [failure], broken: [], uncaught: [] });
  });
});

describe('callApp: a method that breaks the contract', () => {
  it.each<readonly [string, UntypedMethod, string]>([
    [
      'calls done with text',
      (done): void => {
        done('0');
      },
      `app.init() called done with '0'. ${DONE_TAKES}`,
    ],
    [
      'calls done with false',
      (done): void => {
        done(false);
      },
      `app.init() called done with false. ${DONE_TAKES}`,
    ],
    [
      'calls done with a value that only looks like an Error',
      (done): void => {
        done(NOT_AN_ERROR);
      },
      `app.init() called done with ${NOT_AN_ERROR_SHOWN}. ${DONE_TAKES}`,
    ],
    [
      'returns a value that is not a Promise',
      (): number => 42,
      `app.init() returned 42. ${RETURNS}`,
    ],
    ['returns null', (): null => null, `app.init() returned null. ${RETURNS}`],
    [
      'returns an object that has a then method and is not a Promise',
      (): object => ({ then: 'not a Promise' }),
      `app.init() returned { then: 'not a Promise' }. ${RETURNS}`,
    ],
    [
      'returns a promise that resolves with a value',
      async (): Promise<number> => await Promise.resolve(42),
      `app.init() returned a promise that resolved with 42. ${RESOLVES}`,
    ],
    [
      'returns a promise that is rejected with a value that is not an Error',
      async (): Promise<void> => {
        await Promise.reject(NOT_AN_ERROR);
      },
      `app.init() returned a promise that was rejected with ${NOT_AN_ERROR_SHOWN}. ${FAILS}`,
    ],
    [
      'throws a value that is not an Error',
      (): void => {
        throw NOT_AN_ERROR;
      },
      `app.init() threw ${NOT_AN_ERROR_SHOWN}. ${FAILS}`,
    ],
  ])(
    'reports it and leaves the promise open when the method %s',
    async (_what, method, broken) => {
      const seen = await call(method);

      assert.deepEqual(seen, {
        ended: [],
        broken: [`daemonix contract broken: ${broken}`],
        uncaught: [],
      });
    },
  );

  it('reports a second call of done, after the outcome of the first', async () => {
    const seen = await call(done => {
      done();
      done();
    });

    assert.deepEqual(seen, {
      ended: [SUCCEEDED],
      broken: [
        `daemonix contract broken: app.init() called done more than once. ${ONCE}`,
      ],
      uncaught: [],
    });
  });

  it('reports a method that calls done and then returns a promise', async () => {
    const seen = await call(async done => {
      done();
      await Promise.resolve();
    });

    assert.deepEqual(seen, {
      ended: [SUCCEEDED],
      broken: [
        `daemonix contract broken: app.init() returned a promise and also called done. ${ONE_WAY}`,
      ],
      uncaught: [],
    });
  });

  it('reports a method that returns a promise and then calls done', async () => {
    const seen = await call(async done => {
      await Promise.resolve();
      done();
    });

    assert.deepEqual(seen, {
      ended: [SUCCEEDED],
      broken: [
        `daemonix contract broken: app.init() returned a promise and also called done. ${ONE_WAY}`,
      ],
      uncaught: [],
    });
  });

  it('names the method that broke the contract', async () => {
    const seen = await call(done => {
      done('0');
    }, 'dinit');

    assert.deepEqual(seen.broken, [
      `daemonix contract broken: app.dinit() called done with '0'. ${DONE_TAKES}`,
    ]);
  });

  it('hands over what a method throws after it called done, with where', async () => {
    const failure = new Error('thrown after done');

    const seen = await call(done => {
      done();
      throw failure;
    });

    assert.deepEqual(seen, {
      ended: [SUCCEEDED],
      broken: [],
      uncaught: [
        { thrown: failure, where: 'in app.init() after it called done' },
      ],
    });
  });
});

describe('callApp: a promise that does not behave as one', () => {
  it('reports a promise that reports its outcome a second time, after the outcome of the first', async () => {
    const promise = promiseWithThen({
      value: (resolve: Settle): void => {
        resolve();
        resolve();
      },
    });

    const seen = await call((): object => promise);

    assert.deepEqual(seen, {
      ended: [SUCCEEDED],
      broken: [
        `daemonix contract broken: app.init() returned a promise that reported its outcome more than once. ${ONCE}`,
      ],
      uncaught: [],
    });
  });

  it('reports a promise that fails after it succeeded', async () => {
    const promise = promiseWithThen({
      value: (resolve: Settle, reject: Settle): void => {
        resolve();
        reject(new Error('failed after all'));
      },
    });

    const seen = await call((): object => promise);

    assert.deepEqual(seen, {
      ended: [SUCCEEDED],
      broken: [
        `daemonix contract broken: app.init() returned a promise that reported its outcome more than once. ${ONCE}`,
      ],
      uncaught: [],
    });
  });

  it('fails with the Error that the then method of the promise throws', async () => {
    const failure = new Error('then failed');
    const promise = promiseWithThen({
      value: (): never => {
        throw failure;
      },
    });

    const seen = await call((): object => promise);

    assert.deepEqual(seen, { ended: [failure], broken: [], uncaught: [] });
  });

  it('fails with the Error that reading the then method of the promise throws', async () => {
    const failure = new Error('then cannot be read');
    const promise = promiseWithThen({
      get: (): never => {
        throw failure;
      },
    });

    const seen = await call((): object => promise);

    assert.deepEqual(seen, { ended: [failure], broken: [], uncaught: [] });
  });
});
